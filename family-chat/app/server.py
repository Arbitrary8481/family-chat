#!/usr/bin/env python3
# eventlet.monkey_patch() has to run before anything else imports the
# stdlib modules it patches (socket, select, ssl, os, threading, time,
# ...) — importing e.g. sqlite3 or urllib first would leave those
# holding references to the real, blocking implementations, defeating
# the patch for exactly the code that needs it most.
import eventlet
eventlet.monkey_patch()

import ipaddress
import json
import logging
import math
import shutil
import tempfile
import time
import zipfile
import functools
import hmac
import html
import os
import re
import secrets
import socket
import sqlite3
import ssl
import http.client
import urllib.request
import urllib.parse
import urllib.error
from datetime import datetime, timedelta
from pathlib import Path
from flask import Flask, render_template, request, jsonify, send_from_directory, send_file, session, redirect, url_for
from flask_socketio import SocketIO, emit, join_room, leave_room, rooms
from werkzeug.exceptions import HTTPException
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename

import ha_bridge

logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S',
)
logger = logging.getLogger('family_chat')

app = Flask(__name__, template_folder='templates', static_folder='static')
# async_mode='eventlet' — briefly switched to 'threading' (2.20.0) to
# get off eventlet, which is deprecated upstream, but that broke real
# functionality: Flask-SocketIO's threading mode runs on Werkzeug's
# plain dev server, which has no native WebSocket support at all —
# every client falls back to HTTP long-polling, visible in the log as
# the same session id making a new /socket.io/ request every ~150ms,
# eventually followed by "Session is disconnected". Confirmed directly
# by Flask-SocketIO's own maintainer: threading mode works "without
# WebSocket for now." Eventlet's own WSGI server has genuine WebSocket
# support built in, which is what this app actually needs for real-time
# delivery to feel real-time rather than constant re-polling. Back on
# eventlet until there's a properly-tested alternative that doesn't
# regress this (e.g. threading mode + the simple-websocket package,
# which the same discussion mentions but with mixed reliability reports
# — not something to switch to without dedicated testing first).
# logger=True surfaces Socket.IO's own connect/disconnect/event activity in
# the log too, which is useful context alongside our own error logging below.
socketio = SocketIO(app, cors_allowed_origins="*", async_mode='eventlet', logger=True)

# Home Assistant's ingress proxy (the Supervisor) always connects from
# 172.30.32.2, and Home Assistant's app developer docs say an ingress app
# must refuse every other address. Without this, any other app container
# on Home Assistant's internal network could reach port 8099 directly
# and send its own X-Remote-User-* headers, posing as any family member,
# including the owner. The Supervisor replaces those headers on every
# request it forwards, so they can only be trusted from that address.
# Loopback is allowed too: only code inside this container can use it.
# INGRESS_ALLOWED_IPS (comma-separated) overrides the list, only for
# running the app outside Home Assistant during development.
INGRESS_ALLOWED_IPS = frozenset(
    ip.strip() for ip in os.environ.get(
        'INGRESS_ALLOWED_IPS', '172.30.32.2,127.0.0.1,::1').split(',') if ip.strip())
_refused_addresses = set()

def is_allowed_client(remote_addr):
    try:
        ip = ipaddress.ip_address(remote_addr or '')
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return str(ip) in INGRESS_ALLOWED_IPS

class IngressOnlyMiddleware:
    """Wraps the whole WSGI app, Socket.IO included, so nothing is served
    to a connection that didn't come through Home Assistant's ingress."""

    def __init__(self, wsgi_app):
        self.wsgi_app = wsgi_app

    def __call__(self, environ, start_response):
        remote_addr = environ.get('REMOTE_ADDR')
        if is_allowed_client(remote_addr):
            return self.wsgi_app(environ, start_response)
        if remote_addr not in _refused_addresses and len(_refused_addresses) < 100:
            _refused_addresses.add(remote_addr)
            logger.warning('Refused a connection from %s: Family Chat only accepts '
                           'connections through Home Assistant ingress.', remote_addr)
        start_response('403 Forbidden', [('Content-Type', 'text/plain; charset=utf-8')])
        return [b'Family Chat only accepts connections through Home Assistant.\n']

app.wsgi_app = IngressOnlyMiddleware(app.wsgi_app)

# Home Assistant writes app options to /data/options.json regardless of
# base image. This app never read it (run.sh just hardcoded env vars
# instead), so config.yaml options were silently ignored. Reading the file
# directly here makes username1/username2/theme/admin_password actually
# take effect, and still falls back to env vars for local/non-HA runs.
def _load_ha_options():
    options_file = Path('/data/options.json')
    if options_file.exists():
        try:
            with open(options_file) as f:
                return json.load(f)
        except (json.JSONDecodeError, OSError):
            pass
    return {}

_ha_options = _load_ha_options()

def get_option(key, env_key, default):
    if key in _ha_options and _ha_options[key] not in (None, ''):
        return _ha_options[key]
    return os.environ.get(env_key, default)

# --- Persistent storage location ---
#
# /data survives restarts, rebuilds, and updates -- but is genuinely NOT
# guaranteed to survive an uninstall/reinstall of the app itself. This isn't
# theoretical: multiple real, documented cases exist of other apps losing
# their /data-based storage exactly this way. /addon_config (mounted here,
# inside the container, at the fixed path /config -- see config.yaml's
# addon_config map option) is Home Assistant's own officially documented
# location specifically designed to survive that, confirmed directly against
# the current developer docs rather than assumed.
#
# Falls back to /data if /config isn't actually available yet -- this is
# the normal, expected state for any install that's only been Restarted,
# not Rebuilt, since a newly added map option only takes effect on a full
# Rebuild. Continuing to work against the old location in that case (rather
# than crashing) means this update itself is safe to apply via a plain
# Restart; the migration to /config simply happens whenever the next
# Rebuild actually occurs.
_NEW_DATA_DIR = Path('/config')
_OLD_DATA_DIR = Path('/data')

def _migrate_to_addon_config():
    """Copies (never moves) existing data from /data to /config. Copying
    rather than moving means /data's original data is always still
    completely intact regardless of how this goes -- an implicit backup
    for the duration of this transition, at negligible extra disk cost for
    a chat app's typical data size. Returns True on success, False if it
    failed partway (the caller falls back to /data for this run; any
    partial copy is cleaned up here so the next start retries cleanly
    rather than mistaking a half-finished copy for a completed migration)."""
    logger = logging.getLogger(__name__)
    try:
        if (_OLD_DATA_DIR / 'chat.db').exists():
            shutil.copy2(_OLD_DATA_DIR / 'chat.db', _NEW_DATA_DIR / 'chat.db')
        for wal_suffix in ('-wal', '-shm'):
            wal_file = _OLD_DATA_DIR / f'chat.db{wal_suffix}'
            if wal_file.exists():
                shutil.copy2(wal_file, _NEW_DATA_DIR / f'chat.db{wal_suffix}')
        if (_OLD_DATA_DIR / 'uploads').exists():
            shutil.copytree(_OLD_DATA_DIR / 'uploads', _NEW_DATA_DIR / 'uploads', dirs_exist_ok=True)
        if (_OLD_DATA_DIR / 'secret_key').exists():
            shutil.copy2(_OLD_DATA_DIR / 'secret_key', _NEW_DATA_DIR / 'secret_key')
    except OSError as e:
        logger.error(
            'Migrating persistent data from /data to /config failed partway (%s) -- '
            'nothing on /data was touched, so nothing was lost. Falling back to '
            '/data for this run; migration will retry automatically next start.', e)
        shutil.rmtree(_NEW_DATA_DIR / 'uploads', ignore_errors=True)
        for fname in ('chat.db', 'chat.db-wal', 'chat.db-shm', 'secret_key'):
            (_NEW_DATA_DIR / fname).unlink(missing_ok=True)
        return False
    logger.warning('Migrated persistent data from /data to /config successfully -- this app now uses /config going forward.')
    return True

def _resolve_data_dir():
    logger = logging.getLogger(__name__)
    # For running the server outside Home Assistant (local development and
    # tests), where neither /config nor /data exists: point this at any
    # writable directory. Inside Home Assistant this is never set.
    override = os.environ.get('FAMILY_CHAT_DATA_DIR')
    if override:
        override_dir = Path(override)
        override_dir.mkdir(parents=True, exist_ok=True)
        return override_dir
    try:
        _NEW_DATA_DIR.mkdir(parents=True, exist_ok=True)
        probe = _NEW_DATA_DIR / '.write_test'
        probe.write_text('ok')
        probe.unlink()
    except OSError:
        logger.warning(
            '/config is not available or not writable yet -- this app needs a '
            'Rebuild (not just Restart) to pick up the new persistent-storage '
            'location. Using /data for now; nothing else changes until that '
            'Rebuild happens.')
        return _OLD_DATA_DIR

    if (_NEW_DATA_DIR / 'chat.db').exists():
        # Already migrated in an earlier run.
        return _NEW_DATA_DIR

    if (_OLD_DATA_DIR / 'chat.db').exists():
        return _NEW_DATA_DIR if _migrate_to_addon_config() else _OLD_DATA_DIR

    # A genuinely fresh install, nothing to migrate.
    return _NEW_DATA_DIR

DATA_DIR = _resolve_data_dir()
DB_PATH = str(DATA_DIR / 'chat.db')

# Persist a random Flask session secret across restarts instead of using a
# hardcoded one (a hardcoded SECRET_KEY breaks session/cookie integrity,
# which matters now that the admin panel relies on signed session cookies).
_SECRET_KEY_FILE = DATA_DIR / 'secret_key'
if _SECRET_KEY_FILE.exists():
    app.config['SECRET_KEY'] = _SECRET_KEY_FILE.read_text().strip()
else:
    new_secret = secrets.token_hex(32)
    _SECRET_KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
    _SECRET_KEY_FILE.write_text(new_secret)
    app.config['SECRET_KEY'] = new_secret

# CodeQL flags the write above as "clear-text storage of sensitive
# information," and its literal suggestion (encrypt it) doesn't really
# apply here — this *is* the key; encrypting it would just mean
# persisting a second key to decrypt the first, which moves the problem
# rather than solving it. What actually matters for a signing key like
# this is restricting who can read the file at the OS level: only the
# owning user, not any other process on the host or anyone with read
# access to a filesystem-level backup. Applied unconditionally (not just
# when the file is first created) so it also retroactively covers a file
# an older version of this app already created before this existed.
try:
    _SECRET_KEY_FILE.chmod(0o600)
except OSError as e:
    logger.warning('Could not restrict permissions on %s: %s', _SECRET_KEY_FILE, e)

# Signed cookies (the session cookie, which is what the admin panel and
# nothing else in this app relies on) should never be sent over plain
# HTTP to a different site, or be readable by page JavaScript.
# SESSION_COOKIE_SECURE is deliberately left at Flask's default (off)
# rather than forced on: Home Assistant's ingress commonly terminates
# TLS upstream and proxies to this app over plain HTTP internally, so
# forcing Secure here would silently break the admin session entirely
# on the (very common) HA setup that isn't itself served over HTTPS.
app.config['SESSION_COOKIE_HTTPONLY'] = True
app.config['SESSION_COOKIE_SAMESITE'] = 'Lax'

# Configuration
THEME = get_option('theme', 'THEME', 'dark')
# Was previously read straight from an env var, bypassing get_option
# entirely — meaning the max_file_size option in the app's own
# configuration screen was silently ignored no matter what it was set
# to, and (see MAX_CONTENT_LENGTH below) wasn't actually enforced
# anywhere regardless.
MAX_FILE_SIZE = int(get_option('max_file_size', 'MAX_FILE_SIZE', 25)) * 1024 * 1024
# Flask rejects any request body over this size outright (413), before
# ever reading it into memory — this is what actually makes
# max_file_size mean something, rather than every upload being capped
# at a hardcoded 100MB regardless of what's configured. The padding
# accounts for multipart form overhead (boundaries, headers, the other
# non-file fields in the request) on top of the file content itself.
app.config['MAX_CONTENT_LENGTH'] = MAX_FILE_SIZE + (1 * 1024 * 1024)

ADMIN_PASSWORD = get_option('admin_password', 'ADMIN_PASSWORD', 'changeme')
ADMIN_PASSWORD_HASH = generate_password_hash(ADMIN_PASSWORD)
# "changeme" is printed in this app's own config and README, so anyone in
# the family could otherwise log in as admin, download every message in
# a backup, or replace the database. Admin login stays off until a real
# password is set. The server owner's moderation tools don't need it.
ADMIN_PASSWORD_UNSET = (ADMIN_PASSWORD or '').strip() in ('', 'changeme')
if ADMIN_PASSWORD_UNSET:
    logger.warning('admin_password is not set (still "changeme" or empty), so admin login '
                    'is turned off. Set it in the app configuration and restart the app.')

# Very small in-memory brute-force guard for the admin login form —
# previously unlimited, meaning an automated script could try passwords
# as fast as the network/CPU allowed. Deliberately NOT scoped per-IP:
# this app sits behind Home Assistant's ingress proxy, which may or may
# not forward the real client address depending on setup, so per-IP
# tracking could either do nothing (if every request looks like it's
# from the same internal proxy address) or accidentally lock out the
# whole family sharing one apparent address. There's exactly one admin
# password shared by trusted family members anyway, so a global cooldown
# after repeated failures is an acceptable trade-off: it meaningfully
# raises the bar against automated guessing, at the cost of (rarely)
# also delaying a legitimate next attempt for a few minutes.
_admin_login_failures = []
_ADMIN_LOGIN_MAX_FAILURES = 10
_ADMIN_LOGIN_WINDOW_SECONDS = 300

def _admin_login_rate_limited():
    cutoff = datetime.now().timestamp() - _ADMIN_LOGIN_WINDOW_SECONDS
    while _admin_login_failures and _admin_login_failures[0] < cutoff:
        _admin_login_failures.pop(0)
    return len(_admin_login_failures) >= _ADMIN_LOGIN_MAX_FAILURES

# GIPHY API key, kept server-side only — the browser talks to /api/giphy/*
# on this server, which forwards to GIPHY with the key attached. The key
# never appears in any response sent to the client.
GIPHY_API_KEY = get_option('giphy_api_key', 'GIPHY_API_KEY', '')
if not GIPHY_API_KEY:
    logger.warning('giphy_api_key is not set — the GIF picker will be disabled '
                    'until one is added in the app configuration.')

# Supervisor injects this automatically once the app has
# `homeassistant_api: true` in config.yaml, and it's what lets this app
# call Home Assistant's own REST API (proxied through the supervisor at
# http://supervisor/core/api/...) to trigger notify.* services — no
# separate push infrastructure of our own, no API key to configure. If
# that permission hasn't been granted (or the app hasn't been rebuilt
# since it was added), this is simply unset and notifications quietly
# stay unavailable rather than erroring.
SUPERVISOR_TOKEN = os.environ.get('SUPERVISOR_TOKEN', '')
if not SUPERVISOR_TOKEN:
    logger.warning('SUPERVISOR_TOKEN is not set — Home Assistant notifications will be '
                    'unavailable until this app is rebuilt with homeassistant_api access.')

# Cache-busting token for static assets (CSS/JS). This used to be
# computed once at process start, changing only on a container restart
# — which turned out not to be aggressive enough. Home Assistant's
# ingress iframe layer has now shown a pattern, across several separate
# incidents in this app's history, of not reliably honoring
# Cache-Control: no-store (see set_cache_headers()'s own comment for
# the earlier ones) — the *only* thing that reliably defeats a cache
# that ignores headers entirely is a URL that's never the same twice,
# which a once-per-restart version string doesn't provide: every page
# load within a session requested the exact same script.js?v=... URL,
# giving a header-ignoring cache something consistent to keep matching
# and re-serving stale. Computed fresh per request instead now — see
# index() — the same "unique on every load, not just every deploy"
# approach already used for this app's own fetch() calls.

# Inlined directly into index.html (see below) instead of served as a
# separate <link rel="stylesheet"> request. Home Assistant's ingress
# "soft" panel reload occasionally lets sub-resource requests (like the
# CSS file) race against the ingress session still being established,
# which can make the stylesheet fail to load until a manual refresh.
# Inlining it removes that race entirely — if the HTML document loaded at
# all, the styles are already in it, no second request required.
_STYLE_CSS_PATH = Path(__file__).parent / 'static' / 'style.css'
# Channel drag-and-drop styles, shared by the chat page and the admin panel.
_CHANNEL_DRAG_CSS_PATH = Path(__file__).parent / 'static' / 'channel-drag.css'
CHANNEL_DRAG_CSS = _CHANNEL_DRAG_CSS_PATH.read_text() if _CHANNEL_DRAG_CSS_PATH.exists() else ''
INLINE_CSS = (_STYLE_CSS_PATH.read_text() if _STYLE_CSS_PATH.exists() else '') + '\n' + CHANNEL_DRAG_CSS

# Upload directory
UPLOAD_FOLDER = DATA_DIR / 'uploads'
UPLOAD_FOLDER.mkdir(parents=True, exist_ok=True)
ALLOWED_EXTENSIONS = {
    'png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mp3',
    'wav', 'm4a', 'ogg', 'pdf', 'txt', 'md', 'doc', 'docx'
}
ALLOWED_AVATAR_EXTENSIONS = {'png', 'jpg', 'jpeg', 'gif', 'webp'}

def allowed_file(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS

# Database setup
def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    
    # Messages table with file support
    c.execute('''CREATE TABLE IF NOT EXISTS messages
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  sender TEXT NOT NULL,
                  content TEXT,
                  timestamp TEXT NOT NULL,
                  channel TEXT DEFAULT 'general',
                  message_type TEXT DEFAULT 'text',
                  file_url TEXT,
                  file_name TEXT,
                  file_size INTEGER,
                  mime_type TEXT,
                  sender_id TEXT)''')
    # sender_id didn't exist in older versions — add it if this DB predates
    # the alias feature, so existing installs upgrade without losing data.
    c.execute("PRAGMA table_info(messages)")
    if 'sender_id' not in [col[1] for col in c.fetchall()]:
        c.execute('ALTER TABLE messages ADD COLUMN sender_id TEXT')

    # Reply context — a snapshot (sender + a short summary) taken at
    # send time via summarize_message_for_notification(), not a live
    # join against the original message. That means a reply's quote
    # keeps showing correctly even if the original message is later
    # deleted, or falls outside the most recent 100 messages a channel
    # loads — see save_message() for where the snapshot actually gets
    # built. reply_to_id itself is kept alongside it purely so the
    # client can try to scroll to and highlight the original if it's
    # still on-screen; nothing server-side depends on it still existing.
    c.execute("PRAGMA table_info(messages)")
    existing_cols = [col[1] for col in c.fetchall()]
    if 'reply_to_id' not in existing_cols:
        c.execute('ALTER TABLE messages ADD COLUMN reply_to_id INTEGER')
    if 'reply_to_sender' not in existing_cols:
        c.execute('ALTER TABLE messages ADD COLUMN reply_to_sender TEXT')
    if 'reply_to_summary' not in existing_cols:
        c.execute('ALTER TABLE messages ADD COLUMN reply_to_summary TEXT')

    # Link preview — a JSON blob ({title, description, image, site_name})
    # fetched *after* the message is already saved and broadcast, not
    # before, so posting a message never has to wait on some external
    # site responding. Starts NULL and gets filled in later by a
    # background task (see queue_link_preview()); the client patches it
    # onto the already-rendered message live via a follow-up socket
    # event, and it's included automatically for anyone loading this
    # message from history afterward, same as the reply_to_* columns.
    if 'link_preview' not in existing_cols:
        c.execute('ALTER TABLE messages ADD COLUMN link_preview TEXT')

    # Set the first time a message is edited (see edit_message()); NULL
    # for a message that's never been touched. Purely a "was this ever
    # edited" flag and a timestamp for the (edited) label the client
    # shows next to one — there's no history of prior versions kept
    # anywhere, so an edit is a genuine, one-way overwrite of content.
    if 'edited_at' not in existing_cols:
        c.execute('ALTER TABLE messages ADD COLUMN edited_at TEXT')

    # Display name aliases, keyed by the stable Home Assistant user ID (not
    # by name, since names can change). Looked up at read time so renaming
    # someone updates every message they've ever sent, not just future
    # ones — see get_messages() and resolve_ha_identity().
    c.execute('''CREATE TABLE IF NOT EXISTS user_aliases
                 (user_id TEXT PRIMARY KEY, alias TEXT NOT NULL)''')

    # Self-service avatars, same keying and same "looked up at read time"
    # reasoning as user_aliases above — setting a new avatar picture
    # updates it on every past message too, not just future ones.
    c.execute('''CREATE TABLE IF NOT EXISTS user_avatars
                 (user_id TEXT PRIMARY KEY, avatar_url TEXT NOT NULL)''')

    # Tracks which calendar events were created through this app and by
    # whom — calendar.create_event doesn't hand back the new event's uid
    # in its response, so this gets populated by looking the event back
    # up right after creating it (see find_event_uid()). Events added
    # directly in Home Assistant, outside this app, simply won't have a
    # row here — the "Upcoming" panel shows them anyway, just without a
    # "added by" attribution, since that's not something HA itself
    # tracks and isn't knowable after the fact.
    c.execute('''CREATE TABLE IF NOT EXISTS calendar_event_log
                 (uid TEXT NOT NULL,
                  entity_id TEXT NOT NULL,
                  created_by_id TEXT,
                  created_by_name TEXT,
                  created_at TEXT NOT NULL,
                  PRIMARY KEY (uid, entity_id))''')

    # One row per (person, channel, message) they were @mentioned in and
    # haven't yet seen — rows get deleted wholesale for a channel the
    # moment that person actually views it, so a channel's count is
    # always just "how many rows are still here". Persisted rather than
    # tracked purely client-side/in-memory so it survives a reload, a
    # different device, or having been offline when the mention
    # actually happened — the same reasoning notify_message_subscribers()
    # already uses for push notifications.
    c.execute('''CREATE TABLE IF NOT EXISTS unread_mentions
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  user_id TEXT NOT NULL,
                  channel TEXT NOT NULL,
                  message_id INTEGER NOT NULL,
                  created_at TEXT NOT NULL)''')
    c.execute('CREATE INDEX IF NOT EXISTS idx_unread_mentions_user_channel ON unread_mentions(user_id, channel)')

    # A much simpler cousin of unread_mentions — one row per person per
    # channel, just "the highest message id you'd seen last time you
    # looked". A channel counts as having unread activity if it has any
    # message with a higher id than this, sent by someone other than
    # you. No per-message rows to accumulate here, unlike mentions,
    # since this only ever needs "is there anything newer", never a
    # count.
    c.execute('''CREATE TABLE IF NOT EXISTS channel_last_read
                 (user_id TEXT NOT NULL,
                  channel TEXT NOT NULL,
                  last_read_message_id INTEGER NOT NULL DEFAULT 0,
                  PRIMARY KEY (user_id, channel))''')

    # Custom emojis table
    c.execute('''CREATE TABLE IF NOT EXISTS custom_emojis
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  name TEXT UNIQUE NOT NULL,
                  file_path TEXT NOT NULL,
                  created_by TEXT,
                  created_at TEXT)''')
    
    # Reactions table
    c.execute('''CREATE TABLE IF NOT EXISTS reactions
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  message_id INTEGER,
                  emoji TEXT,
                  user TEXT,
                  FOREIGN KEY (message_id) REFERENCES messages(id))''')
    # user_id didn't exist in older versions — a reaction used to be
    # matched/toggled purely by the mutable display-name string in
    # `user`, the same trap messages.sender_id (above) already fixed for
    # deletes/edits/moves: a self-service alias with no uniqueness
    # constraint could collide with someone else's current name, letting
    # one person silently toggle another's reaction. `user` is kept
    # as-is (still written on every new reaction, and it's what a
    # pre-migration row — user_id NULL — falls back to for display), but
    # matching now happens on this stable id instead — see
    # handle_reaction() and get_messages()'s reaction-fetch.
    c.execute("PRAGMA table_info(reactions)")
    if 'user_id' not in [col[1] for col in c.fetchall()]:
        c.execute('ALTER TABLE reactions ADD COLUMN user_id TEXT')

    # Settings table (currently: display names for the two family members).
    # Seeded once from app options/env vars, then editable from /admin
    # without needing a container restart.
    c.execute('''CREATE TABLE IF NOT EXISTS settings
                 (key TEXT PRIMARY KEY, value TEXT NOT NULL)''')

    # Home Assistant users seen via ingress auth headers, so the admin
    # panel can offer "when this HA account is logged in, auto-sign-in as
    # <family member>" without the app needing to talk to HA's auth API.
    c.execute('''CREATE TABLE IF NOT EXISTS ha_users
                 (user_id TEXT PRIMARY KEY,
                  username TEXT,
                  display_name TEXT,
                  last_seen TEXT)''')

    # Channels — used to be four hardcoded entries in the HTML template.
    # Seeded with those same four defaults so nothing changes for existing
    # installs; from here on they're managed from the admin panel.
    c.execute('''CREATE TABLE IF NOT EXISTS channels
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  slug TEXT UNIQUE NOT NULL,
                  name TEXT NOT NULL,
                  icon TEXT NOT NULL DEFAULT '#')''')
    c.execute('SELECT COUNT(*) FROM channels')
    if c.fetchone()[0] == 0:
        c.executemany(
            'INSERT INTO channels (slug, name, icon) VALUES (?, ?, ?)',
            [
                ('general', 'general', '#'),
                ('plans', 'family-plans', '#'),
                ('memories', 'memories', '📸'),
                ('files', 'shared-files', '📁'),
            ]
        )

    # Channel categories — sidebar section headers a channel belongs
    # under (Discord-style). Only an admin can create one; anyone can
    # still add a channel, but only into a category that already
    # exists.
    c.execute('''CREATE TABLE IF NOT EXISTS channel_categories
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  name TEXT NOT NULL,
                  created_at TEXT NOT NULL)''')

    c.execute("PRAGMA table_info(channels)")
    if 'category_id' not in [col[1] for col in c.fetchall()]:
        c.execute('ALTER TABLE channels ADD COLUMN category_id INTEGER')

    # Added after channels already existed, on every install — nothing
    # created before this point has a category yet, and the sidebar now
    # always groups by category rather than falling back to a flat
    # list, so every existing channel needs a real home rather than
    # silently becoming invisible. Only creates the fallback category
    # if it's actually needed for something.
    c.execute('SELECT COUNT(*) FROM channels WHERE category_id IS NULL')
    if c.fetchone()[0] > 0:
        c.execute('SELECT id FROM channel_categories WHERE name = ?', ('General',))
        row = c.fetchone()
        if row:
            default_category_id = row[0]
        else:
            c.execute('INSERT INTO channel_categories (name, created_at) VALUES (?, ?)',
                       ('General', datetime.now().isoformat()))
            default_category_id = c.lastrowid
        c.execute('UPDATE channels SET category_id = ? WHERE category_id IS NULL', (default_category_id,))

    # Explicit sort order for reordering categories/channels — id order
    # alone can't represent an arbitrary admin-chosen order, only ever
    # "in the order they were created". Backfilled from whatever the
    # current id-based order already was, so a reorder feature added
    # after the fact doesn't silently reshuffle anything on upgrade.
    c.execute("PRAGMA table_info(channel_categories)")
    if 'position' not in [col[1] for col in c.fetchall()]:
        c.execute('ALTER TABLE channel_categories ADD COLUMN position INTEGER')
        c.execute('SELECT id FROM channel_categories ORDER BY id ASC')
        for i, (cat_id,) in enumerate(c.fetchall()):
            c.execute('UPDATE channel_categories SET position = ? WHERE id = ?', (i, cat_id))

    c.execute("PRAGMA table_info(channels)")
    if 'position' not in [col[1] for col in c.fetchall()]:
        c.execute('ALTER TABLE channels ADD COLUMN position INTEGER')
        # Position is scoped within a category (a channel only ever
        # moves among its own siblings, not across categories), so each
        # category's channels get their own independent 0, 1, 2...
        # sequence rather than one shared across the whole table.
        c.execute('SELECT DISTINCT category_id FROM channels')
        for (cat_id,) in c.fetchall():
            c.execute('SELECT id FROM channels WHERE category_id = ? ORDER BY id ASC', (cat_id,))
            for i, (ch_id,) in enumerate(c.fetchall()):
                c.execute('UPDATE channels SET position = ? WHERE id = ?', (i, ch_id))

    # Per-person notification preference, keyed by the same stable HA user
    # ID used everywhere else. notify_service is a Home Assistant
    # notify.* service name (e.g. "mobile_app_johns_iphone") created
    # automatically by the HA Companion App on that person's phone —
    # picked from a list fetched from HA rather than typed by hand. Push
    # delivery itself is entirely Home Assistant's; this app only
    # decides *whether* and *where* to call notify.<service> when a
    # message comes in — see notify_message_subscribers(). The `enabled`
    # column is a leftover from before per-channel subscriptions existed
    # (see notification_channel_subs below) — it's no longer read when
    # deciding who to notify, only during the one-time migration just
    # after this table, so it stays here rather than risking an ALTER
    # TABLE DROP COLUMN against installs already running the old schema.
    c.execute('''CREATE TABLE IF NOT EXISTS notification_prefs
                 (user_id TEXT PRIMARY KEY,
                  enabled INTEGER NOT NULL DEFAULT 0,
                  notify_service TEXT)''')

    # Which channels each person actually wants a notification for.
    # Presence of a row is the subscription itself — no separate on/off
    # flag needed per channel.
    c.execute('''CREATE TABLE IF NOT EXISTS notification_channel_subs
                 (user_id TEXT NOT NULL,
                  channel TEXT NOT NULL,
                  PRIMARY KEY (user_id, channel))''')

    # One-time migration: anyone who turned on the old all-channels
    # toggle before per-channel subscriptions existed gets subscribed to
    # every channel that exists right now, so upgrading doesn't silently
    # turn notifications off for them — they can narrow it down from
    # Settings afterward.
    c.execute('SELECT user_id FROM notification_prefs WHERE enabled = 1')
    legacy_enabled_users = [row[0] for row in c.fetchall()]
    if legacy_enabled_users:
        c.execute('SELECT slug FROM channels')
        all_slugs = [row[0] for row in c.fetchall()]
        for user_id in legacy_enabled_users:
            c.execute('SELECT COUNT(*) FROM notification_channel_subs WHERE user_id = ?', (user_id,))
            if c.fetchone()[0] == 0 and all_slugs:
                c.executemany(
                    'INSERT OR IGNORE INTO notification_channel_subs (user_id, channel) VALUES (?, ?)',
                    [(user_id, slug) for slug in all_slugs]
                )

    # Moderation log — one row per message deletion or move, for the
    # admin panel's Activity tab. Deliberately a frozen snapshot (the
    # sender's name, a short content summary) rather than a live
    # reference: a delete removes the actual message row outright, so
    # there'd be nothing left to join against, and a move's whole point
    # is that the message's channel changes later — logging what it
    # *was* at the moment of the action is what makes the log a record
    # of what happened rather than a query that reflects today's state.
    # Includes every deletion/move, not just admin/owner ones — actor_role
    # ('self'/'admin'/'owner') is what lets the Activity tab distinguish
    # "someone cleaned up their own message" from an actual moderation
    # override at a glance.
    c.execute('''CREATE TABLE IF NOT EXISTS moderation_log
                 (id INTEGER PRIMARY KEY AUTOINCREMENT,
                  action TEXT NOT NULL,
                  created_at TEXT NOT NULL,
                  message_id INTEGER NOT NULL,
                  message_sender TEXT NOT NULL,
                  message_sender_id TEXT,
                  message_summary TEXT NOT NULL,
                  channel TEXT NOT NULL,
                  target_channel TEXT,
                  actor_id TEXT,
                  actor_name TEXT NOT NULL,
                  actor_role TEXT NOT NULL)''')
    c.execute('CREATE INDEX IF NOT EXISTS idx_moderation_log_created ON moderation_log(created_at)')

    # Pinned messages — message_id is the primary key rather than a
    # separate autoincrement id, since a message is either pinned or it
    # isn't; there's nothing else to key a row on. channel is
    # denormalized from messages.channel (not just joined at read time)
    # so a pin survives correctly if the message is later moved — see
    # move_message(), which keeps this in sync the same way it already
    # does for unread_mentions.
    c.execute('''CREATE TABLE IF NOT EXISTS pinned_messages
                 (message_id INTEGER PRIMARY KEY,
                  channel TEXT NOT NULL,
                  pinned_by TEXT NOT NULL,
                  pinned_by_id TEXT,
                  pinned_at TEXT NOT NULL)''')
    c.execute('CREATE INDEX IF NOT EXISTS idx_pinned_messages_channel ON pinned_messages(channel)')

    # One row per person per option they picked on a poll message. Keyed
    # on the stable user_id (not the display name) for the same reason
    # reactions are: an alias has no uniqueness constraint.
    # Optional personal details each person can share from Settings →
    # Profile, shown on their profile card. Empty string means not shared.
    c.execute('''CREATE TABLE IF NOT EXISTS user_profiles
                 (user_id TEXT PRIMARY KEY,
                  birthdate TEXT NOT NULL DEFAULT '',
                  anniversary TEXT NOT NULL DEFAULT '',
                  phone TEXT NOT NULL DEFAULT '')''')

    c.execute('''CREATE TABLE IF NOT EXISTS poll_votes
                 (message_id INTEGER NOT NULL,
                  option_index INTEGER NOT NULL,
                  user_id TEXT NOT NULL,
                  user_name TEXT NOT NULL,
                  voted_at TEXT NOT NULL,
                  PRIMARY KEY (message_id, option_index, user_id))''')

    conn.commit()
    conn.close()

def get_setting(key, default=None):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT value FROM settings WHERE key = ?', (key,))
    row = c.fetchone()
    conn.close()
    return row[0] if row else default

def set_setting(key, value):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('INSERT INTO settings (key, value) VALUES (?, ?) '
              'ON CONFLICT(key) DO UPDATE SET value = excluded.value', (key, value))
    conn.commit()
    conn.close()

def get_owner_user_id():
    """The one HA account, if any, designated by an admin as the server
    owner — see is_privileged_user(). Stored in the generic settings
    table rather than a dedicated column since it's a single optional
    value, same reasoning as everything else kept there."""
    return get_setting('owner_user_id') or None

def is_owner(user_id):
    """True for the designated owner only. Deliberately does NOT check
    the admin session here — admin (password) and owner (identity) are
    two independent ways to qualify for the same privileges; callers
    combine them explicitly: `is_admin_session() or is_owner(requester_id)`."""
    owner_id = get_owner_user_id()
    return bool(user_id) and bool(owner_id) and user_id == owner_id

DEFAULT_SERVER_NAME = 'Family Home'
DEFAULT_SERVER_ICON = '🏠'

def get_server_identity():
    """The name/icon shown at the top of the channel sidebar — admin-only
    to change, via the admin panel. Falls back to the original hardcoded
    values so a fresh install looks exactly like it always did."""
    return {
        'name': get_setting('server_name') or DEFAULT_SERVER_NAME,
        'icon': get_setting('server_icon') or DEFAULT_SERVER_ICON,
    }

def set_server_identity(name, icon):
    name = (name or '').strip()[:40] or DEFAULT_SERVER_NAME
    icon = (icon or '').strip()[:8] or DEFAULT_SERVER_ICON
    set_setting('server_name', name)
    set_setting('server_icon', icon)

def record_ha_user(user_id, username, display_name):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT INTO ha_users (user_id, username, display_name, last_seen)
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT(user_id) DO UPDATE SET
                    username = excluded.username,
                    display_name = excluded.display_name,
                    last_seen = excluded.last_seen''',
              (user_id, username, display_name, datetime.now().isoformat()))
    conn.commit()
    conn.close()

def get_known_people():
    """Everyone who's ever opened the chat through Home Assistant, most
    recently seen first. Used for the member sidebar. There's no admin
    roster to maintain — this is just who's actually shown up, using
    each person's chosen alias if they've set one, else their HA display
    name (or username as a fallback)."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT h.user_id, h.display_name, h.username, ua.alias, av.avatar_url
                 FROM ha_users h
                 LEFT JOIN user_aliases ua ON ua.user_id = h.user_id
                 LEFT JOIN user_avatars av ON av.user_id = h.user_id
                 ORDER BY h.last_seen DESC''')
    rows = c.fetchall()
    conn.close()
    seen = set()
    people = []
    for user_id, display_name, username, alias, avatar_url in rows:
        name = (alias or '').strip() or (display_name or '').strip() or (username or '').strip()
        if name and name not in seen:
            seen.add(name)
            people.append({'name': name, 'avatar': avatar_url})
    return people

def get_alias(user_id):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT alias FROM user_aliases WHERE user_id = ?', (user_id,))
    row = c.fetchone()
    conn.close()
    return row[0] if row else None

def set_alias(user_id, alias):
    alias = (alias or '').strip()[:30]
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    if alias:
        c.execute('''INSERT INTO user_aliases (user_id, alias) VALUES (?, ?)
                     ON CONFLICT(user_id) DO UPDATE SET alias = excluded.alias''',
                  (user_id, alias))
    else:
        # Empty alias = revert to their real Home Assistant name.
        c.execute('DELETE FROM user_aliases WHERE user_id = ?', (user_id,))
    conn.commit()
    conn.close()

def get_avatar(user_id):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT avatar_url FROM user_avatars WHERE user_id = ?', (user_id,))
    row = c.fetchone()
    conn.close()
    return row[0] if row else None

PROFILE_FIELDS = ('birthdate', 'anniversary', 'phone')
_PHONE_PATTERN = re.compile(r'\+?[0-9][0-9 ().-]*')

def get_profile_details(user_id):
    """{'birthdate', 'anniversary', 'phone'} for a person, each '' if not
    shared. Dates are YYYY-MM-DD."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT birthdate, anniversary, phone FROM user_profiles WHERE user_id = ?', (user_id,))
    row = c.fetchone()
    conn.close()
    return dict(zip(PROFILE_FIELDS, row)) if row else dict.fromkeys(PROFILE_FIELDS, '')

def validate_profile_details(data):
    """Returns (details, error) from untrusted input. Each field may be
    empty to clear it."""
    details = {}
    for field in PROFILE_FIELDS:
        value = data.get(field, '')
        if value is None:
            value = ''
        if not isinstance(value, str):
            return None, 'Invalid value.'
        details[field] = value.strip()

    for field, label in (('birthdate', 'Birthdate'), ('anniversary', 'Anniversary date')):
        value = details[field]
        if not value:
            continue
        try:
            date = datetime.strptime(value, '%Y-%m-%d').date()
        except ValueError:
            return None, f'{label} must be a real date.'
        if date.year < 1900 or date > datetime.now().date():
            return None, f'{label} must be a date in the past.'

    phone = details['phone']
    if phone:
        digits = sum(ch.isdigit() for ch in phone)
        if len(phone) > 30 or not _PHONE_PATTERN.fullmatch(phone) or not 3 <= digits <= 20:
            return None, 'Phone number can only contain digits, spaces, ( ) - . and a leading +.'
    return details, None

def set_profile_details(user_id, details):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    if any(details.values()):
        c.execute('''INSERT INTO user_profiles (user_id, birthdate, anniversary, phone)
                     VALUES (?, ?, ?, ?)
                     ON CONFLICT(user_id) DO UPDATE SET
                        birthdate = excluded.birthdate,
                        anniversary = excluded.anniversary,
                        phone = excluded.phone''',
                  (user_id, details['birthdate'], details['anniversary'], details['phone']))
    else:
        c.execute('DELETE FROM user_profiles WHERE user_id = ?', (user_id,))
    conn.commit()
    conn.close()

def get_display_name(user_id):
    """The name shown for a person (alias, else Home Assistant display
    name, else username), or None if they've never opened the chat."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT h.display_name, h.username, ua.alias
                 FROM ha_users h
                 LEFT JOIN user_aliases ua ON ua.user_id = h.user_id
                 WHERE h.user_id = ?''', (user_id,))
    row = c.fetchone()
    conn.close()
    if not row:
        return None
    display_name, username, alias = row
    return (alias or '').strip() or (display_name or '').strip() or (username or '').strip() or None

# Home Assistant user id -> person.* entity, refreshed at most once a
# minute: opening a profile card shouldn't fetch every entity's state.
_PERSON_CACHE_SECONDS = 60
_person_entities_cache = {'fetched_at': None, 'by_user': {}}

def find_person_entity(user_id):
    """The Home Assistant person entity linked to this Home Assistant
    user, if it has something to locate them with (a tracked device or a
    GPS position); else None. A person entity names its user in its
    user_id attribute."""
    now = time.monotonic()
    fetched_at = _person_entities_cache['fetched_at']
    if fetched_at is None or now - fetched_at > _PERSON_CACHE_SECONDS:
        states, error = ha_api_request('GET', '/states')
        if error:
            return None
        by_user = {}
        for state in states or []:
            entity_id = state.get('entity_id', '')
            attributes = state.get('attributes') or {}
            linked_user = attributes.get('user_id')
            if (entity_id.startswith('person.') and linked_user
                    and (attributes.get('device_trackers') or attributes.get('latitude') is not None)):
                by_user[linked_user] = entity_id
        _person_entities_cache.update(fetched_at=now, by_user=by_user)
    return _person_entities_cache['by_user'].get(user_id)

def _resolve_upload_path(file_url):
    """Resolves a public /uploads/... URL to the on-disk path it names,
    or None if it isn't a genuine /uploads/ URL or would resolve outside
    UPLOAD_FOLDER (e.g. via a crafted '/uploads/../../etc/passwd')."""
    if not file_url or not file_url.startswith('/uploads/'):
        return None
    candidate = (UPLOAD_FOLDER / file_url[len('/uploads/'):]).resolve()
    if candidate.is_relative_to(UPLOAD_FOLDER.resolve()):
        return candidate
    return None

def unique_upload_path(stem, ext):
    """A path in UPLOAD_FOLDER that no file uses yet. Names carry a
    timestamp in seconds, so two uploads of the same file name in the same
    second (two people pasting a screenshot, both named image.png) would
    otherwise overwrite each other. Reserved by creating the file, so two
    uploads at once can't both get the same name."""
    for attempt in range(1000):
        path = UPLOAD_FOLDER / (f'{stem}{ext}' if attempt == 0 else f'{stem}_{attempt}{ext}')
        try:
            path.touch(exist_ok=False)
            return path
        except FileExistsError:
            continue
    path = UPLOAD_FOLDER / f'{stem}_{secrets.token_hex(8)}{ext}'
    path.touch()
    return path

def upload_still_used(file_url):
    conn = sqlite3.connect(DB_PATH)
    try:
        c = conn.cursor()
        for query in ('SELECT 1 FROM messages WHERE file_url = ? LIMIT 1',
                      'SELECT 1 FROM user_avatars WHERE avatar_url = ? LIMIT 1',
                      'SELECT 1 FROM custom_emojis WHERE file_path = ? LIMIT 1'):
            c.execute(query, (file_url,))
            if c.fetchone():
                return True
        return False
    finally:
        conn.close()

def remove_upload(file_url):
    """Deletes a file this app previously saved under UPLOAD_FOLDER, given
    its public /uploads/... URL. No-ops for anything else (e.g. an
    external GIPHY URL) — and resolves the path to confirm it can't have
    climbed outside the upload folder before deleting anything from disk.
    Call it after the row that used the file is gone: a file that any
    message, avatar or custom emoji still uses is kept. A message can
    point at any file already on the server, so without that check,
    someone could post a message pointing at another person's photo,
    avatar or emoji, delete their own message, and take the file with it."""
    candidate = _resolve_upload_path(file_url)
    if candidate and candidate.exists() and not upload_still_used(file_url):
        try:
            candidate.unlink()
        except OSError as e:
            logger.warning('Could not remove upload %s: %s', file_url, e)

def set_avatar(user_id, avatar_url):
    old_avatar_url = get_avatar(user_id)
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT INTO user_avatars (user_id, avatar_url) VALUES (?, ?)
                 ON CONFLICT(user_id) DO UPDATE SET avatar_url = excluded.avatar_url''',
              (user_id, avatar_url))
    conn.commit()
    conn.close()
    if old_avatar_url and old_avatar_url != avatar_url:
        remove_upload(old_avatar_url)

def delete_avatar(user_id):
    old_avatar_url = get_avatar(user_id)
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('DELETE FROM user_avatars WHERE user_id = ?', (user_id,))
    conn.commit()
    conn.close()
    remove_upload(old_avatar_url)

def get_known_ha_accounts():
    """Every HA account that's visited, with their real HA name and
    current alias (if any) — used by the admin panel's display-name
    management, which can edit anyone's alias, unlike the self-service
    settings menu which can only edit your own."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT h.user_id, h.display_name, h.username, ua.alias
                 FROM ha_users h
                 LEFT JOIN user_aliases ua ON ua.user_id = h.user_id
                 ORDER BY h.last_seen DESC''')
    rows = c.fetchall()
    conn.close()
    result = []
    for user_id, display_name, username, alias in rows:
        ha_name = (display_name or '').strip() or (username or '').strip() or 'HA User'
        result.append({'user_id': user_id, 'ha_name': ha_name, 'alias': alias or ''})
    return result

def slugify(text):
    slug = re.sub(r'[^a-z0-9]+', '-', text.strip().lower()).strip('-')
    return slug[:30]

def get_categories():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT id, name FROM channel_categories ORDER BY position ASC')
    rows = c.fetchall()
    conn.close()
    return [{'id': r[0], 'name': r[1]} for r in rows]

def add_category(name):
    name = name.strip()[:30]
    if not name:
        return None, 'Category name is required.'

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT 1 FROM channel_categories WHERE name = ?', (name,))
    if c.fetchone():
        conn.close()
        return None, 'A category with that name already exists.'
    # New categories land at the end of the list rather than at some
    # arbitrary position — least surprising default, and matches where
    # a newly-added channel lands within its own category below.
    c.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM channel_categories')
    next_position = c.fetchone()[0]
    c.execute('INSERT INTO channel_categories (name, created_at, position) VALUES (?, ?, ?)',
               (name, datetime.now().isoformat(), next_position))
    category_id = c.lastrowid
    conn.commit()
    conn.close()
    return category_id, None

def move_category(category_id, direction):
    try:
        category_id = int(category_id)
    except (TypeError, ValueError):
        return False, 'Invalid category.'
    if direction not in ('up', 'down'):
        return False, 'Invalid direction.'

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT id, position FROM channel_categories ORDER BY position ASC')
    rows = c.fetchall()
    ids = [r[0] for r in rows]
    if category_id not in ids:
        conn.close()
        return False, 'Category not found.'

    idx = ids.index(category_id)
    neighbor_idx = idx - 1 if direction == 'up' else idx + 1
    if neighbor_idx < 0 or neighbor_idx >= len(ids):
        # Already at the top/bottom — the UI disables the button for
        # this case, so reaching it at all means a stale page or a
        # direct API call. Either way, "nothing left to do" isn't
        # really an error, just a harmless no-op.
        conn.close()
        return True, None

    this_id, this_pos = rows[idx]
    neighbor_id, neighbor_pos = rows[neighbor_idx]
    c.execute('UPDATE channel_categories SET position = ? WHERE id = ?', (neighbor_pos, this_id))
    c.execute('UPDATE channel_categories SET position = ? WHERE id = ?', (this_pos, neighbor_id))
    conn.commit()
    conn.close()
    return True, None

def delete_category(category_id):
    try:
        category_id = int(category_id)
    except (TypeError, ValueError):
        return False, 'Invalid category.'

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # A category with channels still in it can't just vanish — those
    # channels would be left with a category_id pointing at nothing,
    # and the sidebar has no "uncategorized" fallback section to show
    # them in. Move or delete its channels first, same reasoning as
    # "can't delete the last channel" below.
    c.execute('SELECT COUNT(*) FROM channels WHERE category_id = ?', (category_id,))
    if c.fetchone()[0] > 0:
        conn.close()
        return False, "Move or delete this category's channels first."
    c.execute('SELECT COUNT(*) FROM channel_categories')
    if c.fetchone()[0] <= 1:
        conn.close()
        return False, "Can't delete the last remaining category — every channel needs one to belong to."
    c.execute('DELETE FROM channel_categories WHERE id = ?', (category_id,))
    conn.commit()
    conn.close()
    return True, None

def get_channels():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT ch.slug, ch.name, ch.icon, ch.category_id, cc.name
                 FROM channels ch
                 LEFT JOIN channel_categories cc ON cc.id = ch.category_id
                 ORDER BY cc.position ASC, ch.position ASC''')
    rows = c.fetchall()
    conn.close()
    return [{'slug': r[0], 'name': r[1], 'icon': r[2], 'category_id': r[3], 'category_name': r[4]} for r in rows]

def add_channel(name, icon, category_id):
    name = name.strip()[:30]
    icon = (icon.strip() or '#')[:8]
    slug = slugify(name)
    if not name or not slug:
        return None, 'Channel name is required.'

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()

    # A channel always belongs to a real category — admins create
    # categories, everyone else picks from what already exists.
    # Validated here against the actual table, not just trusted from
    # whatever the client's dropdown happened to submit.
    try:
        category_id = int(category_id)
    except (TypeError, ValueError):
        conn.close()
        return None, 'Choose a category for this channel.'
    c.execute('SELECT 1 FROM channel_categories WHERE id = ?', (category_id,))
    if not c.fetchone():
        conn.close()
        return None, 'Choose a valid category.'

    c.execute('SELECT 1 FROM channels WHERE slug = ?', (slug,))
    if c.fetchone():
        conn.close()
        return None, 'A channel with that name already exists.'
    # Position is scoped within the category (see reorder_channels()) —
    # a freshly-added channel lands at the end of its own category's
    # list, not the end of some single global ordering.
    c.execute('SELECT COALESCE(MAX(position), -1) + 1 FROM channels WHERE category_id = ?', (category_id,))
    next_position = c.fetchone()[0]
    c.execute('INSERT INTO channels (slug, name, icon, category_id, position) VALUES (?, ?, ?, ?, ?)',
               (slug, name, icon, category_id, next_position))
    conn.commit()
    conn.close()
    return slug, None

def reorder_channels(channels_by_category):
    """Used by the drag-and-drop channel lists (admin panel and the chat's
    Settings). A single drag can change two categories' orderings at once (the source category loses one channel and
    everything after it shifts up, the destination gains one and
    everything after the drop point shifts down), so a single relative
    swap isn't enough information to apply. The client always sends the
    complete picture instead: {category_id: [slug, slug, ...], ...}
    covering every category currently shown, each with its channels in
    their new order.

    Validated as an all-or-nothing replacement of every channel's
    (category_id, position) rather than trusted piecemeal — the
    submitted slugs must be exactly this instance's current channels,
    no more, no fewer, which catches a stale drag (another admin
    deleted or added a channel since this page was loaded) rather than
    silently losing or orphaning one."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()

    c.execute('SELECT id FROM channel_categories')
    valid_category_ids = {row[0] for row in c.fetchall()}
    c.execute('SELECT slug FROM channels')
    existing_slugs = {row[0] for row in c.fetchall()}

    submitted_slugs = set()
    submitted_count = 0
    parsed = {}
    for category_id, slugs in channels_by_category.items():
        try:
            category_id = int(category_id)
        except (TypeError, ValueError):
            conn.close()
            return False, 'Invalid category.'
        if category_id not in valid_category_ids:
            conn.close()
            return False, 'Unknown category.'
        if not isinstance(slugs, list) or not all(isinstance(s, str) for s in slugs):
            conn.close()
            return False, 'Invalid channel list.'
        for slug in slugs:
            if slug not in existing_slugs:
                conn.close()
                return False, 'Unknown channel.'
        submitted_slugs.update(slugs)
        submitted_count += len(slugs)
        parsed[category_id] = slugs

    # The count check catches a channel listed twice (in two categories,
    # say), which the set comparison alone would let through.
    if submitted_slugs != existing_slugs or submitted_count != len(existing_slugs):
        conn.close()
        return False, "That doesn't match this instance's current channels — reload and try again."

    for category_id, slugs in parsed.items():
        for position, slug in enumerate(slugs):
            c.execute('UPDATE channels SET category_id = ?, position = ? WHERE slug = ?',
                       (category_id, position, slug))
    conn.commit()
    conn.close()
    return True, None

def delete_channel(slug):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT COUNT(*) FROM channels')
    if c.fetchone()[0] <= 1:
        conn.close()
        return False, "Can't delete the last remaining channel."
    c.execute('DELETE FROM channels WHERE slug = ?', (slug,))
    conn.commit()
    conn.close()
    # Messages already posted in this channel are left in place (just no
    # longer reachable from the channel list) rather than deleted, so
    # re-creating a channel with the same slug would bring them back.
    return True, None

# Jumping to a message (from search, the pinned list or a reply's quote)
# loads a window of JUMP_WINDOW_MESSAGES on either side of it, rather
# than everything from it through the newest message: however far back
# it is, the jump costs the same. The client loads more in either
# direction as the person scrolls (before_id / after_id).
JUMP_WINDOW_MESSAGES = 30

def get_messages_around(channel, message_id, window=JUMP_WINDOW_MESSAGES):
    """Up to `window` messages before message_id, the message itself, and
    up to `window` after it, oldest first. None if it isn't in that
    channel."""
    conn = sqlite3.connect(DB_PATH)
    try:
        row = conn.execute('SELECT 1 FROM messages WHERE id = ? AND channel = ?',
                           (message_id, channel)).fetchone()
    finally:
        conn.close()
    if not row:
        return None
    older = get_messages(limit=window, channel=channel, before_id=message_id)
    rest = get_messages(limit=window + 1, channel=channel, after_id=message_id, include_anchor=True)
    return older + rest

def get_messages(limit=100, channel='general', before_id=None, after_id=None, include_anchor=False):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    # before_id / after_id (an existing message's id) are how "load older"
    # and "load newer" ask for the next page: a cursor rather than an
    # offset, since an offset would silently skip or repeat messages if
    # new ones get sent while someone's scrolling. Ordering (and so
    # paging) keys off timestamp, with ties broken by id so two messages
    # saved in the same instant never land on the wrong side of a page
    # boundary; the cursor compares on that same (timestamp, id) pair,
    # looked up from the anchor message. A message moved in from another
    # channel can have an id out of step with its timestamp, so comparing
    # ids alone (as before_id used to) could skip or repeat it.
    # include_anchor: with after_id, include the anchor message itself.
    select = '''SELECT m.*, ua.alias as current_alias, av.avatar_url
                  FROM messages m
                  LEFT JOIN user_aliases ua ON ua.user_id = m.sender_id
                  LEFT JOIN user_avatars av ON av.user_id = m.sender_id
                  WHERE m.channel = ?'''
    ascending = False
    anchor_id = before_id if before_id is not None else after_id
    anchor_ts = None
    if anchor_id is not None:
        row = c.execute('SELECT timestamp FROM messages WHERE id = ?', (anchor_id,)).fetchone()
        anchor_ts = row[0] if row else None
    if before_id is not None:
        if anchor_ts is None:
            # The anchor was deleted since the page was loaded: fall back
            # to the id alone, which is how it worked before.
            c.execute(select + ' AND m.id < ? ORDER BY m.timestamp DESC, m.id DESC LIMIT ?',
                      (channel, before_id, limit))
        else:
            c.execute(select + ''' AND (m.timestamp < ? OR (m.timestamp = ? AND m.id < ?))
                      ORDER BY m.timestamp DESC, m.id DESC LIMIT ?''',
                      (channel, anchor_ts, anchor_ts, before_id, limit))
    elif after_id is not None:
        ascending = True
        op = '>=' if include_anchor else '>'
        if anchor_ts is None:
            c.execute(select + f' AND m.id {op} ? ORDER BY m.timestamp ASC, m.id ASC LIMIT ?',
                      (channel, after_id, limit))
        else:
            c.execute(select + f''' AND (m.timestamp > ? OR (m.timestamp = ? AND m.id {op} ?))
                      ORDER BY m.timestamp ASC, m.id ASC LIMIT ?''',
                      (channel, anchor_ts, anchor_ts, after_id, limit))
    else:
        c.execute(select + ' ORDER BY m.timestamp DESC, m.id DESC LIMIT ?', (channel, limit))
    messages = c.fetchall()

    # Get columns
    columns = [description[0] for description in c.description]
    result = []
    message_ids = []
    for row in messages:
        msg = dict(zip(columns, row))
        # If the sender has since set (or been given) an alias, show that
        # instead of whatever name was frozen into the message at send
        # time — this is what makes a rename apply retroactively.
        if msg.get('current_alias'):
            msg['sender'] = msg['current_alias']
        del msg['current_alias']
        msg['reactions'] = {}
        msg['pinned'] = False
        # Stored as a JSON string (see queue_link_preview()) but handed
        # back to the client as a proper nested object rather than a
        # string it would have to parse itself a second time — None
        # for the (very common) case of a message with no preview yet,
        # rather than the literal string "null".
        if msg.get('link_preview'):
            try:
                msg['link_preview'] = json.loads(msg['link_preview'])
            except (json.JSONDecodeError, TypeError):
                msg['link_preview'] = None
        else:
            msg['link_preview'] = None
        result.append(msg)
        message_ids.append(msg['id'])

    # Reactions used to be folded into the message query with
    # GROUP_CONCAT(r.emoji || ':' || r.user), then unpacked client-side by
    # splitting on ':' and ','. That broke as soon as either value could
    # contain those characters — a reaction using a *custom* emoji is
    # stored as ":name:", which already contains colons, so splitting on
    # ':' produced an empty emoji and a mangled username (visible as a
    # reaction pill showing just a bare count with no emoji). Fetching
    # reactions as a separate, plain query and assembling them here in
    # Python sidesteps the whole class of delimiter-collision bugs,
    # regardless of what characters end up in an emoji name or username.
    if message_ids:
        placeholders = ','.join('?' * len(message_ids))
        # Display name is resolved here at read time via a join on the
        # stable user_id (falling back to the name frozen on the row
        # itself for a reaction placed before user_id existed) — the
        # same "renaming applies retroactively" pattern messages already
        # get from their own alias join above, and what lets a reaction
        # be matched/toggled by the reactor's real identity rather than
        # a mutable name string (see handle_reaction()).
        c.execute(f'''SELECT r.message_id, r.emoji, COALESCE(ua.alias, r.user) as display_name
                     FROM reactions r
                     LEFT JOIN user_aliases ua ON ua.user_id = r.user_id
                     WHERE r.message_id IN ({placeholders})''', message_ids)
        reactions_by_message = {}
        for message_id, emoji, user in c.fetchall():
            reactions_by_message.setdefault(message_id, {}).setdefault(emoji, []).append(user)
        for msg in result:
            msg['reactions'] = reactions_by_message.get(msg['id'], {})

        c.execute(f'SELECT message_id FROM pinned_messages WHERE message_id IN ({placeholders})', message_ids)
        pinned_ids = {row[0] for row in c.fetchall()}
        for msg in result:
            msg['pinned'] = msg['id'] in pinned_ids

        poll_ids = [msg['id'] for msg in result if msg.get('message_type') == 'poll']
        if poll_ids:
            votes = get_poll_votes(c, poll_ids)
            for msg in result:
                if msg.get('message_type') == 'poll':
                    msg['poll_votes'] = votes.get(msg['id'], {})

    conn.close()
    return result if ascending else list(reversed(result))

def get_poll_votes(c, message_ids):
    """{message_id: {option_index: [{'id', 'name'}, ...]}}, with each
    voter's current alias resolved at read time like reactions."""
    placeholders = ','.join('?' * len(message_ids))
    c.execute(f'''SELECT v.message_id, v.option_index, v.user_id, COALESCE(ua.alias, v.user_name)
                  FROM poll_votes v
                  LEFT JOIN user_aliases ua ON ua.user_id = v.user_id
                  WHERE v.message_id IN ({placeholders})
                  ORDER BY v.voted_at''', message_ids)
    votes = {}
    for message_id, option_index, user_id, name in c.fetchall():
        votes.setdefault(message_id, {}).setdefault(option_index, []).append({'id': user_id, 'name': name})
    return votes

def get_message_by_id(message_id):
    """Fetches one message in the same shape get_messages() hands back --
    used to broadcast a moved message to whoever's viewing its new
    channel, the same way publish_message() broadcasts a brand new one.
    Returns None if the message no longer exists (e.g. deleted out from
    under a move already in flight)."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT m.*, ua.alias as current_alias, av.avatar_url
                 FROM messages m
                 LEFT JOIN user_aliases ua ON ua.user_id = m.sender_id
                 LEFT JOIN user_avatars av ON av.user_id = m.sender_id
                 WHERE m.id = ?''', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None

    columns = [description[0] for description in c.description]
    msg = dict(zip(columns, row))
    if msg.get('current_alias'):
        msg['sender'] = msg['current_alias']
    del msg['current_alias']
    if msg.get('link_preview'):
        try:
            msg['link_preview'] = json.loads(msg['link_preview'])
        except (json.JSONDecodeError, TypeError):
            msg['link_preview'] = None
    else:
        msg['link_preview'] = None

    c.execute('''SELECT r.emoji, COALESCE(ua.alias, r.user) as display_name
                 FROM reactions r
                 LEFT JOIN user_aliases ua ON ua.user_id = r.user_id
                 WHERE r.message_id = ?''', (message_id,))
    reactions = {}
    for emoji, user in c.fetchall():
        reactions.setdefault(emoji, []).append(user)
    msg['reactions'] = reactions

    c.execute('SELECT 1 FROM pinned_messages WHERE message_id = ?', (message_id,))
    msg['pinned'] = c.fetchone() is not None

    if msg.get('message_type') == 'poll':
        msg['poll_votes'] = get_poll_votes(c, [message_id]).get(message_id, {})

    conn.close()
    return msg

def save_message(sender, content, channel='general', msg_type='text',
                 file_url=None, file_name=None, file_size=None, mime_type=None,
                 sender_id=None, reply_to_id=None):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()

    # A snapshot, not a live reference — taken once here at send time
    # so the reply keeps showing correctly even if the original message
    # is later deleted or falls outside the most recent 100 a channel
    # loads. Reusing summarize_message_for_notification() rather than a
    # separate truncation/type-summary implementation — it already
    # handles every message type correctly (plain text, GIFs, images,
    # files, calendar events), and this needs exactly the same thing a
    # notification body does: a short, honest description of whatever
    # that message actually was.
    reply_to_sender = None
    reply_to_summary = None
    if reply_to_id is not None:
        c.execute('SELECT sender, content, message_type, file_name FROM messages WHERE id = ? AND channel = ?',
                   (reply_to_id, channel))
        original = c.fetchone()
        if original:
            orig_sender, orig_content, orig_type, orig_file_name = original
            reply_to_sender = orig_sender
            reply_to_summary = summarize_message_for_notification(
                orig_content, orig_type, {'filename': orig_file_name} if orig_file_name else None)
        else:
            # Original doesn't exist (bad id) or isn't in this channel —
            # rather than rejecting the whole send over a reply
            # reference that's already gone stale, it just posts as a
            # normal message instead of blocking on it.
            reply_to_id = None

    timestamp = datetime.now().isoformat()
    c.execute('''INSERT INTO messages 
                 (sender, content, timestamp, channel, message_type, 
                  file_url, file_name, file_size, mime_type, sender_id,
                  reply_to_id, reply_to_sender, reply_to_summary) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
              (sender, content, timestamp, channel, msg_type,
               file_url, file_name, file_size, mime_type, sender_id,
               reply_to_id, reply_to_sender, reply_to_summary))
    msg_id = c.lastrowid
    conn.commit()
    conn.close()
    return msg_id

def record_moderation_action(action, message_id, sender, sender_id, channel, summary,
                              actor_id, actor_name, actor_role, target_channel=None):
    """Logs one deletion or move for the admin panel's Activity tab. A
    frozen snapshot, not a live reference — see the moderation_log table
    comment in init_db() for why."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT INTO moderation_log
                 (action, created_at, message_id, message_sender, message_sender_id,
                  message_summary, channel, target_channel, actor_id, actor_name, actor_role)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)''',
              (action, datetime.now().isoformat(), message_id, sender, sender_id,
               summary, channel, target_channel, actor_id, actor_name, actor_role))
    conn.commit()
    conn.close()

def get_moderation_log(limit=200):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT action, created_at, message_id, message_sender, message_summary,
                        channel, target_channel, actor_name, actor_role
                 FROM moderation_log ORDER BY id DESC LIMIT ?''', (limit,))
    columns = ['action', 'created_at', 'message_id', 'message_sender', 'message_summary',
               'channel', 'target_channel', 'actor_name', 'actor_role']
    result = [dict(zip(columns, row)) for row in c.fetchall()]
    conn.close()
    # Entries recorded before summaries were stripped still hold raw marks.
    for entry in result:
        entry['message_summary'] = strip_formatting(entry['message_summary'])
    return result

def _moderation_role(sender_id, requester_id, privileged_role):
    """'self' whenever the actor and the message's original sender are
    the same person, even if that person also happens to be an admin or
    the owner — that's a more useful, more honest label in the log than
    'admin' for someone simply cleaning up their own message. Only
    someone acting on *another* person's message is ever logged as
    'admin'/'owner', which is what privileged_role (computed by the
    socket handler, which already knows the session/identity state this
    function doesn't) actually represents."""
    if sender_id == requester_id:
        return 'self'
    return privileged_role or 'self'

def delete_message(message_id, requester_id, can_manage, actor_name, privileged_role):
    """Regular users can only delete their own messages (matched by the
    stable sender_id, not the display name — a renamed or reused alias
    shouldn't matter here). An admin (password session) or the
    designated owner (identity-based, see is_owner()) can delete
    anyone's — can_manage covers both, decided by the caller. Returns
    (channel, error); channel tells the caller which socket room to
    notify."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT sender, sender_id, channel, message_type, content, file_url, file_name
                 FROM messages WHERE id = ?''', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None, 'Message not found — it may have already been deleted.'

    sender, sender_id, channel, message_type, content, file_url, file_name = row
    if not can_manage and sender_id != requester_id:
        conn.close()
        return None, 'You can only delete your own messages.'

    c.execute('DELETE FROM reactions WHERE message_id = ?', (message_id,))
    c.execute('DELETE FROM pinned_messages WHERE message_id = ?', (message_id,))
    c.execute('DELETE FROM poll_votes WHERE message_id = ?', (message_id,))
    c.execute('DELETE FROM messages WHERE id = ?', (message_id,))
    conn.commit()
    conn.close()

    remove_upload(file_url)

    summary = summarize_message_for_notification(
        content, message_type, {'filename': file_name} if file_name else None)
    record_moderation_action('delete', message_id, sender, sender_id, channel, summary,
                              requester_id, actor_name, _moderation_role(sender_id, requester_id, privileged_role))
    return channel, None

def edit_message(message_id, requester_id, new_content):
    """Unlike delete_message(), there's no can_manage override here at
    all — only the original sender can ever edit their own message,
    regardless of admin or owner status. Silently rewriting what
    someone else appears to have said is a real trust concern in a way
    deleting a message outright isn't, so this stays strictly
    sender-only. Only a plain text message can be edited — there's no
    freeform text on a file, GIF, or calendar event to meaningfully
    change. Returns (channel, error); channel tells the caller which
    socket room to notify, same convention as delete_message()."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT sender_id, channel, message_type FROM messages WHERE id = ?', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None, 'Message not found — it may have been deleted.'

    sender_id, channel, msg_type = row
    if sender_id != requester_id:
        conn.close()
        return None, 'You can only edit your own messages.'
    if msg_type != 'text':
        conn.close()
        return None, "That message can't be edited."

    edited_at = datetime.now().isoformat()
    # link_preview is cleared, not just left as-is — the edited content
    # may no longer contain the link it was originally built from (or
    # may now contain a different one entirely), and the caller is
    # responsible for re-queuing a fresh preview attempt against the
    # new content, the same background-task pattern used for a brand
    # new message.
    c.execute('UPDATE messages SET content = ?, edited_at = ?, link_preview = NULL WHERE id = ?',
              (new_content, edited_at, message_id))
    conn.commit()
    conn.close()
    return channel, None

def move_message(message_id, requester_id, can_manage, new_channel, actor_name, privileged_role):
    """Relocates a message to a different channel -- the message itself
    (content, sender, id, reactions, timestamp) never changes, only
    which channel it lives in. Permission mirrors delete_message()
    rather than edit_message()'s stricter sender-only rule: moving
    doesn't change what a message says or who it's attributed to, so an
    admin or the owner can move anyone's, not just their own. Returns
    (old_channel, new_channel, error); old_channel/new_channel tell the
    caller which socket rooms to notify, same convention as
    delete_message() and edit_message() (and identical to each other,
    not an error, if the message was already in the requested
    channel -- the caller treats that as a no-op rather than
    broadcasting anything)."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT sender, sender_id, channel, message_type, content, file_name
                 FROM messages WHERE id = ?''', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None, None, 'Message not found — it may have already been deleted.'

    sender, sender_id, old_channel, message_type, content, file_name = row
    if not can_manage and sender_id != requester_id:
        conn.close()
        return None, None, 'You can only move your own messages.'

    # Validated against the real channels table -- an unknown/mistyped
    # channel is refused rather than silently doing nothing or (worse)
    # creating one, the same principle the Home Assistant bridge already
    # applies to its own channel field (see ha_bridge.resolve_channel).
    c.execute('SELECT 1 FROM channels WHERE slug = ?', (new_channel,))
    if not c.fetchone():
        conn.close()
        return None, None, f'There is no channel "{new_channel}".'

    if new_channel == old_channel:
        conn.close()
        return old_channel, new_channel, None

    c.execute('UPDATE messages SET channel = ? WHERE id = ?', (new_channel, message_id))
    # A pending @mention badge for this message follows it to the new
    # channel -- otherwise it would keep counting toward a channel the
    # message no longer lives in, and never toward the one it's actually
    # in now.
    c.execute('UPDATE unread_mentions SET channel = ? WHERE message_id = ? AND channel = ?',
              (new_channel, message_id, old_channel))
    # Same reasoning for a pin -- it's denormalized onto the pinned
    # message's own row (not just looked up via the message's current
    # channel) specifically so it stays correct if the message moves.
    c.execute('UPDATE pinned_messages SET channel = ? WHERE message_id = ? AND channel = ?',
              (new_channel, message_id, old_channel))
    conn.commit()
    conn.close()

    summary = summarize_message_for_notification(
        content, message_type, {'filename': file_name} if file_name else None)
    record_moderation_action('move', message_id, sender, sender_id, old_channel, summary,
                              requester_id, actor_name, _moderation_role(sender_id, requester_id, privileged_role),
                              target_channel=new_channel)
    return old_channel, new_channel, None

MAX_PINNED_PER_CHANNEL = 50

def pin_message(message_id, requester_id, requester_name):
    """Returns (channel, error). Open to anyone signed in, on any
    message -- unlike delete/edit/move there's no ownership question to
    gate this on, since pinning changes neither what a message says nor
    who it's attributed to; the same reasoning a reaction is already
    open to everyone. Pinning an already-pinned message is a silent
    no-op, not an error -- callers (a client that double-clicks, or two
    people pinning the same message near-simultaneously) shouldn't have
    to treat that as a failure."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT channel FROM messages WHERE id = ?', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None, 'Message not found — it may have been deleted.'
    channel = row[0]

    c.execute('SELECT 1 FROM pinned_messages WHERE message_id = ?', (message_id,))
    if c.fetchone():
        conn.close()
        return channel, None

    c.execute('SELECT COUNT(*) FROM pinned_messages WHERE channel = ?', (channel,))
    if c.fetchone()[0] >= MAX_PINNED_PER_CHANNEL:
        conn.close()
        return None, f'This channel already has {MAX_PINNED_PER_CHANNEL} pinned messages — unpin one before adding another.'

    c.execute('''INSERT INTO pinned_messages (message_id, channel, pinned_by, pinned_by_id, pinned_at)
                 VALUES (?, ?, ?, ?, ?)''',
              (message_id, channel, requester_name, requester_id, datetime.now().isoformat()))
    conn.commit()
    conn.close()
    return channel, None

def unpin_message(message_id):
    """Returns (channel, error) -- channel is None if the message wasn't
    pinned in the first place (a silent no-op, same reasoning as
    pin_message() above), which also tells the caller there's nothing
    to broadcast."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT channel FROM pinned_messages WHERE message_id = ?', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return None, None
    channel = row[0]
    c.execute('DELETE FROM pinned_messages WHERE message_id = ?', (message_id,))
    conn.commit()
    conn.close()
    return channel, None

def get_pinned_messages(channel):
    """Every pinned message in a channel, most recently pinned first --
    joined against the live messages/alias tables (not a frozen
    snapshot) so a rename shows up here the same way it retroactively
    updates everywhere else. summary uses the same short,
    type-aware description (a plain-text truncation, or "Sent a photo"/
    "Shared a file"/etc. for anything without freeform text) the
    moderation log and notifications already use, rather than the raw
    content -- meant for a quick-glance list, not a full re-render."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT m.id, COALESCE(ua.alias, m.sender) as sender, m.content, m.message_type,
                        m.file_name, m.timestamp, p.pinned_by, p.pinned_at
                 FROM pinned_messages p
                 JOIN messages m ON m.id = p.message_id
                 LEFT JOIN user_aliases ua ON ua.user_id = m.sender_id
                 WHERE p.channel = ?
                 ORDER BY p.pinned_at DESC''', (channel,))
    rows = c.fetchall()
    conn.close()
    results = []
    for msg_id, sender, content, message_type, file_name, timestamp, pinned_by, pinned_at in rows:
        results.append({
            'id': msg_id,
            'sender': sender,
            'summary': summarize_message_for_notification(
                content, message_type, {'filename': file_name} if file_name else None),
            'timestamp': timestamp,
            'pinned_by': pinned_by,
            'pinned_at': pinned_at,
        })
    return results

def get_custom_emojis():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT name, file_path FROM custom_emojis')
    emojis = {row[0]: row[1] for row in c.fetchall()}
    conn.close()
    return emojis

def save_custom_emoji(name, file_path, created_by):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    timestamp = datetime.now().isoformat()
    try:
        c.execute('INSERT INTO custom_emojis (name, file_path, created_by, created_at) VALUES (?, ?, ?, ?)',
                  (name, file_path, created_by, timestamp))
        conn.commit()
        conn.close()
        return True
    except sqlite3.IntegrityError:
        conn.close()
        return False

def ingress_redirect(path):
    """Home Assistant ingress serves this app under a dynamic prefix
    (e.g. /api/hassio_ingress/<token>) that's stripped before the request
    reaches this container. A plain redirect() to a root-relative path like
    "/admin" loses that prefix, so the browser ends up requesting "/admin"
    at the Home Assistant domain root instead -> 404. Ingress forwards the
    original prefix via the X-Ingress-Path header so we can rebuild the
    correct absolute URL. If the header is missing (e.g. direct, non-ingress
    access) or looks malformed, fall back to the plain path.

    The validation below is stricter than it looks like it needs to be:
    a prefix has to be a plain relative path, nothing else. The previous
    version only checked for a leading '/' and rejected ':', which
    blocks "http://evil.com" but not "//evil.com" — browsers treat a
    Location starting with "//" as a protocol-relative URL pointing at
    a different host entirely, using whatever scheme the current page
    loaded over. That string starts with '/' and contains no ':', so it
    sailed straight through the old check. Backslashes are normalized
    first too, since browsers commonly treat them as equivalent to
    forward slashes in a URL even though Python's urlparse does not —
    "/\\evil.com" wouldn't otherwise be recognized as the "//evil.com"
    it becomes once a browser gets hold of it.
    """
    prefix = request.headers.get('X-Ingress-Path', '').replace('\\', '/')
    parsed_prefix = urllib.parse.urlparse(prefix)
    prefix_is_valid = (prefix.startswith('/') and not prefix.startswith('//')
                        and not parsed_prefix.netloc and not parsed_prefix.scheme)

    # path is always a server-generated route (url_for(...)) in every
    # current caller, never user input — but validating it the same way
    # as prefix is what actually makes that a property of every caller,
    # not just an accident of how the function happens to be used
    # today. A future caller passing anything client-influenced here
    # would otherwise reopen the exact issue prefix's own validation
    # exists to close.
    safe_path = (path or '').replace('\\', '/')
    parsed_path = urllib.parse.urlparse(safe_path)
    path_is_valid = (safe_path.startswith('/') and not safe_path.startswith('//')
                      and not parsed_path.netloc and not parsed_path.scheme)

    # Every branch below either uses a value that just passed its own
    # validation check immediately above, or a hardcoded literal —
    # never a variable that was conditionally reassigned earlier and
    # then used further down. Behaviorally this is identical to
    # reassigning each tainted value to a safe fallback and making one
    # call at the end (which is what this function used to do), but
    # written this way instead because CodeQL's static analysis
    # reliably recognizes "redirect() called on a value that just
    # passed an explicit if-check in the same branch" as sanitized,
    # and did not reliably recognize the reassignment-based version —
    # it kept flagging this line even after prefix and safe_path were
    # both being fully validated.
    if prefix_is_valid and path_is_valid:
        return redirect(prefix + safe_path)
    if path_is_valid:
        return redirect(safe_path)
    if prefix_is_valid:
        return redirect(prefix + '/')
    return redirect('/')

@app.after_request
def set_cache_headers(response):
    # Every response from this app is either the live document itself
    # or something that can change from one moment to the next (a
    # message list, a script that just got updated, an uploaded file
    # that could theoretically be re-uploaded under the same name after
    # a delete) — none of it should ever be served from a cache.
    #
    # This used to be narrower: only /static/ got a header at all (just
    # "no-cache", which still permits caching *with* revalidation), and
    # the main document (index.html, served from "/") got nothing.
    # That gap is a real bug, not just theoretical — it's the second
    # time a "stale content through Home Assistant's ingress iframe,
    # only a hard refresh fixes it" report has come up in this app's
    # history (the first was the GIF button not appearing after it
    # shipped). Whatever's happening in that iframe layer isn't reliably
    # honoring "no-cache" revalidation, so this goes with the strictly
    # stronger "no-store" — never keep a copy at all, anywhere, full
    # stop — rather than continuing to rely on revalidation working
    # correctly through a proxy layer we don't control. The performance
    # cost of that (every asset re-downloaded in full on every load,
    # rather than a cheap conditional GET) is negligible at this app's
    # scale and is a small price for actually eliminating the bug class.
    response.headers['Cache-Control'] = 'no-store'
    # Stops a browser from guessing a different content type than what
    # this app actually declared — relevant mainly for /uploads/<file>,
    # the one place a response's body is arbitrary user-supplied data.
    # Deliberately not adding X-Frame-Options or a frame-ancestors CSP
    # here alongside it: this entire app is only ever meant to be
    # reached framed inside Home Assistant's own ingress iframe, so
    # anything restricting who's allowed to frame it risks breaking
    # that legitimate embedding rather than stopping an illegitimate
    # one — not a tradeoff worth making without being certain of every
    # origin ingress actually frames this from.
    response.headers['X-Content-Type-Options'] = 'nosniff'
    return response

def resolve_ha_identity():
    """The chat name is the logged-in Home Assistant user's own chosen
    alias if they've set one (via the settings menu, or set for them by
    an admin), otherwise their HA display name, otherwise their login
    username. Returns (ha_user_id, chat_name); chat_name is None only if
    there's no HA identity at all (e.g. accessed outside ingress)."""
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return None, None
    alias = get_alias(ha_user_id)
    if alias:
        return ha_user_id, alias
    display_name = request.headers.get('X-Remote-User-Display-Name', '').strip()
    username = request.headers.get('X-Remote-User-Name', '').strip()
    chat_name = (display_name or username or 'HA User')[:30]
    return ha_user_id, chat_name

# A new random value every time the app starts, stored in each admin
# session at login. The admin password can only be changed in the app's
# configuration, which takes a restart to apply, so changing it always
# logs out every existing admin session. Nothing here is derived from the
# password itself. The cost is that admins log in again after a restart.
_ADMIN_SESSION_TOKEN = secrets.token_hex(32)

def _admin_session_key():
    return _ADMIN_SESSION_TOKEN

def is_admin_session():
    if ADMIN_PASSWORD_UNSET or not session.get('is_admin'):
        return False
    return hmac.compare_digest(str(session.get('admin_key', '')), _admin_session_key())

def require_admin(view):
    @functools.wraps(view)
    def wrapped(*args, **kwargs):
        if not is_admin_session():
            return ingress_redirect(url_for('admin_panel'))
        return view(*args, **kwargs)
    return wrapped

@app.errorhandler(413)
def handle_too_large(e):
    # Without this, an over-limit upload gets Werkzeug's default HTML
    # error page instead of the JSON the upload UI actually knows how to
    # show as an error message.
    limit_mb = MAX_FILE_SIZE // (1024 * 1024)
    return jsonify({'error': f'File is too large — the limit is {limit_mb}MB.'}), 413

@app.errorhandler(Exception)
def handle_uncaught_exception(e):
    # A 404/405/400 is a normal HTTP answer, not a crash: keep its real
    # status instead of reporting it as a 500 and logging a traceback.
    if isinstance(e, HTTPException):
        if request.path.startswith('/api/'):
            return jsonify({'error': e.description}), e.code
        return e
    logger.exception('Unhandled exception on %s %s', request.method, request.path)
    if request.path.startswith('/api/'):
        return jsonify({'error': 'Internal server error — check the app log for details.'}), 500
    return 'Internal server error — check the app log for details.', 500

@app.route('/')
def index():
    # Home Assistant's ingress proxy adds these headers identifying the
    # logged-in HA user. They're only present when accessed through
    # ingress (sidebar/panel), and X-Remote-User-Name specifically isn't
    # guaranteed for every auth provider (e.g. command-line/OIDC) — so we
    # key off the more reliable X-Remote-User-Id and treat everything as
    # optional.
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if ha_user_id:
        ha_username = request.headers.get('X-Remote-User-Name', '')
        ha_display_name = request.headers.get('X-Remote-User-Display-Name', '')
        record_ha_user(ha_user_id, ha_username, ha_display_name)
    auto_user_id, auto_user = resolve_ha_identity()
    server_identity = get_server_identity()

    return render_template('index.html',
                          members=get_known_people(),
                          theme=THEME,
                          inline_css=INLINE_CSS,
                          channels=get_channels(),
                          categories=get_categories(),
                          auto_user=auto_user,
                          auto_user_id=auto_user_id,
                          auto_avatar=get_avatar(auto_user_id) if auto_user_id else None,
                          is_admin=is_admin_session(),
                          is_owner=is_owner(auto_user_id),
                          server_name=server_identity['name'],
                          server_icon=server_identity['icon'],
                          giphy_enabled=bool(GIPHY_API_KEY),
                          calendar_enabled=bool(SUPERVISOR_TOKEN))

@app.route('/api/channels')
def api_channels():
    return jsonify(get_channels())

@app.route('/api/categories')
def api_categories():
    return jsonify(get_categories())

@app.route('/api/channels/add', methods=['POST'])
def api_add_channel():
    # Adding a channel is self-service for any signed-in family member.
    # Deleting one is more disruptive (affects everyone, drops it out of
    # the sidebar for the whole family at once) — see api_delete_channel
    # below for who's allowed to do that. Categories are the other way
    # around: only an admin can create one (see admin_add_category),
    # but anyone can add a channel into one that already exists.
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    data = request.get_json(silent=True) or {}
    slug, error = add_channel(data.get('name', ''), data.get('icon', '#'), data.get('category_id'))
    if error:
        return jsonify({'error': error}), 400
    return jsonify({'success': True, 'slug': slug, 'channels': get_channels()})

@app.route('/api/channels/delete', methods=['POST'])
def api_delete_channel():
    # Self-service for the designated owner or an authenticated admin
    # session — anyone else still has to go through /admin (i.e.
    # doesn't have this capability at all without the admin password).
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not (is_admin_session() or is_owner(ha_user_id)):
        return jsonify({'error': 'Only the server owner or an admin can delete channels.'}), 403
    data = request.get_json(silent=True) or {}
    ok, error = delete_channel(data.get('slug', ''))
    if error:
        return jsonify({'error': error}), 400
    return jsonify({'success': True, 'channels': get_channels()})

@app.route('/api/channels/reorder', methods=['POST'])
def api_reorder_channels():
    # Owner-or-admin, same as deleting a channel: it only rearranges
    # what's already there. Takes the complete new order from a drag, see
    # reorder_channels().
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not (is_admin_session() or is_owner(ha_user_id)):
        return jsonify({'error': 'Only the server owner or an admin can reorder channels.'}), 403
    data = request.get_json(silent=True) or {}
    channels_by_category = data.get('channels')
    if not isinstance(channels_by_category, dict):
        return jsonify({'error': 'Invalid payload.'}), 400
    ok, error = reorder_channels(channels_by_category)
    if not ok:
        return jsonify({'error': error}), 400
    return jsonify({'success': True, 'channels': get_channels()})

@app.route('/api/categories/move', methods=['POST'])
def api_move_category():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not (is_admin_session() or is_owner(ha_user_id)):
        return jsonify({'error': 'Only the server owner or an admin can reorder categories.'}), 403
    data = request.get_json(silent=True) or {}
    ok, error = move_category(data.get('category_id', ''), data.get('direction', ''))
    if error:
        return jsonify({'error': error}), 400
    return jsonify({'success': True, 'categories': get_categories(), 'channels': get_channels()})

def _escape_like(s):
    # LIKE treats % and _ as wildcards — escape them so a search for a
    # literal "50%" or "file_name" doesn't behave unexpectedly.
    return s.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')

@app.route('/api/search')
def api_search():
    query = request.args.get('q', '').strip()
    if len(query) < 2:
        return jsonify([])

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT m.id, m.sender, m.content, m.timestamp, m.channel,
                        ua.alias as current_alias, m.message_type
                 FROM messages m
                 LEFT JOIN user_aliases ua ON ua.user_id = m.sender_id
                 WHERE m.content LIKE ? ESCAPE '\\'
                 ORDER BY m.timestamp DESC LIMIT 50''',
              (f'%{_escape_like(query)}%',))
    rows = c.fetchall()
    conn.close()

    channels_by_slug = {ch['slug']: ch for ch in get_channels()}
    results = []
    for msg_id, sender, content, timestamp, channel, alias, message_type in rows:
        ch = channels_by_slug.get(channel)
        # content is a JSON payload for calendar_event messages, not
        # display text (see api_create_calendar_event()) — would
        # otherwise show as raw JSON in search results.
        display_content = summarize_message_for_notification(content, message_type, None) if message_type in STRUCTURED_MESSAGE_TYPES else content
        results.append({
            'id': msg_id,
            'sender': alias or sender,
            'content': display_content,
            'timestamp': timestamp,
            'channel': channel,
            'channel_name': ch['name'] if ch else channel,
            'channel_icon': ch['icon'] if ch else '#',
        })
    return jsonify(results)

@app.route('/api/files')
def api_files():
    channel = request.args.get('channel', 'general')
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT m.id, m.sender, m.file_url, m.file_name, m.file_size, m.mime_type, m.timestamp,
                        ua.alias as current_alias
                 FROM messages m
                 LEFT JOIN user_aliases ua ON ua.user_id = m.sender_id
                 WHERE m.channel = ? AND m.file_url IS NOT NULL
                 ORDER BY m.timestamp DESC LIMIT 100''', (channel,))
    rows = c.fetchall()
    conn.close()

    results = []
    for msg_id, sender, file_url, file_name, file_size, mime_type, timestamp, alias in rows:
        results.append({
            'id': msg_id,
            'sender': alias or sender,
            'url': file_url,
            'filename': file_name,
            'size': file_size,
            'mime_type': mime_type,
            'timestamp': timestamp,
        })
    return jsonify(results)

@app.route('/api/pinned')
def api_pinned_messages():
    channel = request.args.get('channel', 'general')
    return jsonify(get_pinned_messages(channel))

@app.route('/api/me')
def api_me():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    display_name = request.headers.get('X-Remote-User-Display-Name', '').strip()
    username = request.headers.get('X-Remote-User-Name', '').strip()
    ha_name = display_name or username or 'HA User'
    return jsonify({
        'ha_name': ha_name,
        'alias': get_alias(ha_user_id) or '',
        'avatar_url': get_avatar(ha_user_id) or '',
        **get_profile_details(ha_user_id),
    })

@app.route('/api/my-profile', methods=['POST'])
def api_set_my_profile():
    # Like /api/my-alias: always the requester's own profile, from the
    # ingress headers, never an id from the request body.
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    details, error = validate_profile_details(request.get_json(silent=True) or {})
    if error:
        return jsonify({'error': error}), 400
    set_profile_details(ha_user_id, details)
    return jsonify({'success': True, **details})

@app.route('/api/profile/<user_id>')
def api_profile(user_id):
    # What clicking someone's name shows: their shared details, and the
    # Home Assistant person entity to show on the map, if any.
    if not request.headers.get('X-Remote-User-Id'):
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    name = get_display_name(user_id)
    if not name:
        return jsonify({'error': 'Unknown person.'}), 404
    return jsonify({
        'user_id': user_id,
        'name': name,
        'avatar_url': get_avatar(user_id) or '',
        **get_profile_details(user_id),
        'person_entity': find_person_entity(user_id),
    })

@app.route('/api/my-alias', methods=['POST'])
def api_set_my_alias():
    # The target is always the requester's own HA user ID, derived from
    # the ingress headers — never from anything in the request body — so
    # this endpoint can only ever change your own alias, not someone
    # else's. Changing anyone else's is admin-only (see /admin/aliases).
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    data = request.get_json(silent=True) or {}
    set_alias(ha_user_id, data.get('alias', ''))
    return jsonify({'success': True})

@app.route('/api/my-avatar', methods=['POST'])
def api_set_my_avatar():
    # Same shape as /api/my-alias: the target is always the requester's
    # own HA user ID from the ingress headers, never taken from the
    # request body, so this can only ever change your own avatar.
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    if 'file' not in request.files or request.files['file'].filename == '':
        return jsonify({'error': 'No image selected'}), 400

    file = request.files['file']
    # Deliberately not derived from file.filename — a client-supplied
    # filename is exactly the kind of untrusted input that shouldn't
    # flow into a path expression at all, extension or otherwise (this
    # reverted once already after being fixed; see CHANGELOG). Only the
    # declared mimetype, checked against a fixed server-side mapping,
    # ever decides the saved extension — an "evil.exe" upload with a
    # declared image/png mimetype saves as .png, never .exe, because
    # nothing about the filename itself is ever used here.
    mime_to_ext = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/gif': 'gif',
        'image/webp': 'webp',
    }
    ext = mime_to_ext.get((file.mimetype or '').lower(), '')
    if ext not in ALLOWED_AVATAR_EXTENSIONS:
        return jsonify({'error': 'Avatar must be a PNG, JPG, GIF, or WEBP image.'}), 400

    # Namespaced by the requester's own HA user ID (not client-supplied)
    # and timestamped, same collision-avoidance approach as /api/upload —
    # this is what makes a fresh upload actually replace the old avatar
    # everywhere it's shown, rather than getting cached under an
    # already-seen filename.
    safe_id = secure_filename(ha_user_id) or 'user'
    avatar_path = unique_upload_path(f"avatar_{safe_id}_{int(datetime.now().timestamp())}", f'.{ext}')
    filename = avatar_path.name
    file.save(avatar_path)
    avatar_url = f'/uploads/{filename}'
    set_avatar(ha_user_id, avatar_url)
    return jsonify({'success': True, 'avatar_url': avatar_url})

@app.route('/api/my-avatar', methods=['DELETE'])
def api_delete_my_avatar():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    delete_avatar(ha_user_id)
    return jsonify({'success': True})

@app.route('/admin')
def admin_panel():
    if not is_admin_session():
        return render_template('admin.html', logged_in=False, error=request.args.get('error'),
                               admin_password_unset=ADMIN_PASSWORD_UNSET)

    all_calendars, calendar_error = get_calendar_entities()
    allowed_ids = get_allowed_calendar_ids()
    calendars_with_state = []
    if all_calendars:
        for cal in all_calendars:
            # Unset (allowed_ids is None) means nothing's ever been
            # restricted — every calendar shows as checked by default,
            # communicating "everything is currently allowed" rather
            # than starting from an unexplained blank slate.
            checked = allowed_ids is None or cal['entity_id'] in allowed_ids
            calendars_with_state.append({**cal, 'checked': checked})

    channels = get_channels()
    # A logged move/delete's channel(s) may no longer exist by the time
    # this renders — deleting a channel just hides it, but a brand new
    # one reusing that slug later would otherwise make an old log entry
    # look like it happened in today's channel of the same name. Falling
    # back to the bare slug (rather than silently reusing whatever
    # channel currently has it) keeps a log entry honest about a channel
    # that's since been removed.
    channels_by_slug = {ch['slug']: ch for ch in channels}
    def _channel_display(slug):
        ch = channels_by_slug.get(slug)
        return f"{ch['icon']} {ch['name']}" if ch else f"#{slug}"
    moderation_log = get_moderation_log()
    for entry in moderation_log:
        entry['channel_display'] = _channel_display(entry['channel'])
        entry['target_channel_display'] = (
            _channel_display(entry['target_channel']) if entry['target_channel'] else None)

    disk_free_bytes = get_disk_free_bytes()

    return render_template('admin.html', logged_in=True,
                          channel_drag_css=CHANNEL_DRAG_CSS,
                          saved=request.args.get('saved'),
                          active_tab=request.args.get('tab', 'chatname'),
                          channels=channels,
                          categories=get_categories(),
                          channel_error=request.args.get('channel_error'),
                          import_error=request.args.get('import_error'),
                          import_success=request.args.get('import_success'),
                          ha_accounts=get_known_ha_accounts(),
                          current_owner_id=get_owner_user_id(),
                          server_identity=get_server_identity(),
                          all_calendars=calendars_with_state,
                          calendar_error=calendar_error,
                          moderation_log=moderation_log,
                          backup_size_display=_format_bytes(get_backup_size_estimate()),
                          disk_free_display=_format_bytes(disk_free_bytes) if disk_free_bytes is not None else None)

@app.route('/admin/calendars/set', methods=['POST'])
@require_admin
def admin_set_calendars():
    # A checkbox that's unchecked simply doesn't appear in the submitted
    # form data at all — getlist() only returns the ones that were
    # checked, which is exactly the allowed set.
    allowed = request.form.getlist('allowed_calendars')
    set_allowed_calendars(allowed)
    return ingress_redirect(url_for('admin_panel', saved='1', tab='calendars'))

@app.route('/admin/server-name/set', methods=['POST'])
@require_admin
def admin_set_server_name():
    set_server_identity(request.form.get('server_name', ''), request.form.get('server_icon', ''))
    return ingress_redirect(url_for('admin_panel', saved='1', tab='chatname'))

@app.route('/admin/owner/set', methods=['POST'])
@require_admin
def admin_set_owner():
    # Empty selection clears the owner entirely — set_setting stores ''
    # rather than deleting the row, which get_owner_user_id() already
    # treats as "no owner" via `or None`.
    owner_user_id = request.form.get('owner_user_id', '').strip()
    set_setting('owner_user_id', owner_user_id)
    return ingress_redirect(url_for('admin_panel', saved='1', tab='owner'))

@app.route('/admin/login', methods=['POST'])
def admin_login():
    if ADMIN_PASSWORD_UNSET:
        return ingress_redirect(url_for('admin_panel'))
    if _admin_login_rate_limited():
        logger.warning('Admin login blocked — too many recent failed attempts.')
        return ingress_redirect(url_for('admin_panel', error='Too many failed attempts. Try again in a few minutes.'))

    password = request.form.get('password', '')
    # Constant-time-safe comparison via check_password_hash (hmac.compare_digest internally)
    if check_password_hash(ADMIN_PASSWORD_HASH, password):
        _admin_login_failures.clear()
        session['is_admin'] = True
        session['admin_key'] = _admin_session_key()
        return ingress_redirect(url_for('admin_panel'))

    _admin_login_failures.append(datetime.now().timestamp())
    logger.warning('Failed admin login attempt (%d in the last %d minutes)',
                    len(_admin_login_failures), _ADMIN_LOGIN_WINDOW_SECONDS // 60)
    return ingress_redirect(url_for('admin_panel', error='Incorrect password'))

@app.route('/admin/logout', methods=['POST'])
def admin_logout():
    session.pop('is_admin', None)
    session.pop('admin_key', None)
    return ingress_redirect(url_for('index'))

@app.route('/admin/channels/delete', methods=['POST'])
@require_admin
def admin_delete_channel():
    slug = request.form.get('slug', '')
    ok, error = delete_channel(slug)
    if error:
        return ingress_redirect(url_for('admin_panel', channel_error=error, tab='channels'))
    return ingress_redirect(url_for('admin_panel', saved='1', tab='channels'))

@app.route('/admin/categories/add', methods=['POST'])
@require_admin
def admin_add_category():
    category_id, error = add_category(request.form.get('name', ''))
    if error:
        return ingress_redirect(url_for('admin_panel', channel_error=error, tab='channels'))
    return ingress_redirect(url_for('admin_panel', saved='1', tab='channels'))

@app.route('/admin/categories/move', methods=['POST'])
@require_admin
def admin_move_category():
    ok, error = move_category(request.form.get('category_id', ''), request.form.get('direction', ''))
    if error:
        return ingress_redirect(url_for('admin_panel', channel_error=error, tab='channels'))
    return ingress_redirect(url_for('admin_panel', saved='1', tab='channels'))

@app.route('/admin/categories/delete', methods=['POST'])
@require_admin
def admin_delete_category():
    ok, error = delete_category(request.form.get('category_id', ''))
    if error:
        return ingress_redirect(url_for('admin_panel', channel_error=error, tab='channels'))
    return ingress_redirect(url_for('admin_panel', saved='1', tab='channels'))

@app.route('/admin/aliases', methods=['POST'])
@require_admin
def admin_update_aliases():
    # Unlike /api/my-alias, this can target any known HA account — that's
    # what makes it admin-only. Each field is named alias_<user_id> so one
    # form submission can update everyone at once.
    for field, value in request.form.items():
        if not field.startswith('alias_'):
            continue
        user_id = field[len('alias_'):]
        set_alias(user_id, value)
    return ingress_redirect(url_for('admin_panel', saved='1', tab='aliases'))

def _format_bytes(n):
    # Mirrors formatFileSize() in static/script.js so a size reads the
    # same way everywhere in this app, whether it's server- or
    # client-rendered.
    if n == 0:
        return '0 Bytes'
    units = ['Bytes', 'KB', 'MB', 'GB']
    i = min(int(math.log(n, 1024)), len(units) - 1)
    return f'{n / (1024 ** i):.2f} {units[i]}'

def get_backup_size_estimate():
    """The raw, uncompressed size of what /admin/export would zip up —
    the database plus every uploaded file. Deliberately not the actual
    zip size: building the real zip just to measure it would mean
    doing export's own expensive work on every admin page load, and
    since most of what's in there (images, video, PDFs) is already a
    compressed format, zipping it rarely shrinks it by much anyway —
    this comes out a close, honestly-conservative estimate of the real
    download."""
    total = os.path.getsize(DB_PATH) if os.path.exists(DB_PATH) else 0
    if UPLOAD_FOLDER.exists():
        for root, _dirs, files in os.walk(UPLOAD_FOLDER):
            for fname in files:
                full_path = Path(root) / fname
                try:
                    total += full_path.stat().st_size
                except OSError:
                    continue
    return total

def get_disk_free_bytes():
    """Free space on whatever volume this app's own data directory
    (DATA_DIR) lives on. On a normal Home Assistant OS install that
    directory is bind-mounted straight from the host's real storage,
    so this reflects genuine free space on the system — not some
    container-local quota."""
    try:
        return shutil.disk_usage(DATA_DIR).free
    except OSError:
        return None

@app.route('/admin/export', methods=['POST'])
@require_admin
def admin_export():
    """Downloads a single zip containing everything this instance
    persists — the message database and every uploaded file (avatars,
    custom emoji, attachments) — as a self-contained backup an admin can
    keep somewhere safe, independent of Home Assistant's own backup
    system. POST rather than GET specifically so SESSION_COOKIE_SAMESITE
    = 'Lax' actually protects it — Lax still attaches the session cookie
    to a cross-site top-level GET navigation, so a GET here could be
    triggered by a malicious page an admin merely had open (forcing an
    unwanted backup download; the attacker's page still couldn't read
    the response cross-origin, but it's needless exposure a POST-only
    route doesn't have at all, for the one button on this whole page
    that used to be a plain link instead of a form like everything else
    here). Exists specifically so a family member who runs into the
    kind of repository/store trouble this app's own maintainer has hit
    has a simple, in-app way to protect their data before touching
    anything risky, and a way to get it back afterward via
    /admin/import."""
    tmp_dir = tempfile.mkdtemp()
    try:
        # sqlite3's own backup API, not a plain file copy — a live
        # database can be mid-write at the exact moment this runs (this
        # app has real, concurrent traffic), and a naive copy risks
        # capturing a torn, inconsistent snapshot. backup() guarantees a
        # complete, self-consistent copy regardless of what else is
        # happening to the source at the same time.
        tmp_db_path = os.path.join(tmp_dir, 'chat.db')
        source_conn = sqlite3.connect(DB_PATH)
        dest_conn = sqlite3.connect(tmp_db_path)
        with dest_conn:
            source_conn.backup(dest_conn)
        source_conn.close()
        dest_conn.close()

        zip_path = os.path.join(tmp_dir, 'export.zip')
        with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            zf.write(tmp_db_path, 'chat.db')
            if UPLOAD_FOLDER.exists():
                for root, _dirs, files in os.walk(UPLOAD_FOLDER):
                    for fname in files:
                        full_path = Path(root) / fname
                        arcname = Path('uploads') / full_path.relative_to(UPLOAD_FOLDER)
                        zf.write(full_path, str(arcname))
            zf.writestr('export_info.json', json.dumps({'exported_at': datetime.now().isoformat()}))

        timestamp = datetime.now().strftime('%Y-%m-%d_%H%M%S')
        response = send_file(zip_path, as_attachment=True,
                              download_name=f'family-chat-backup-{timestamp}.zip',
                              mimetype='application/zip')
        # send_file streams the response after this function returns, so
        # the temp directory can't be cleaned up until that's actually
        # finished — call_on_close defers it to exactly that point,
        # rather than deleting the zip out from under an in-progress
        # download or leaking it if cleanup ran eagerly instead.
        response.call_on_close(lambda: shutil.rmtree(tmp_dir, ignore_errors=True))
        return response
    except Exception:
        shutil.rmtree(tmp_dir, ignore_errors=True)
        raise

@app.route('/admin/import', methods=['POST'])
@require_admin
def admin_import():
    """Restores a zip produced by /admin/export, entirely replacing this
    instance's current messages and uploaded files. Requires explicit
    confirmation whenever there's existing data to lose, and every
    validation step below fails closed — rejecting anything that isn't
    unambiguously a real Family Chat backup — since the whole point of
    this feature is to be trustworthy in exactly the stressful moment
    someone actually needs it."""
    # The app-wide MAX_CONTENT_LENGTH (see its own definition above) is
    # sized for a single chat attachment, governed by the max_file_size
    # option — a full backup is the *cumulative* size of the entire
    # database plus every file ever uploaded, which for any real,
    # actively-used family chat is routinely much larger than that.
    # Left unset, this route would silently inherit that same small
    # cap, meaning a real backup could fail to even upload — exactly
    # the moment this feature exists to not fail. Overridden here,
    # per-request, rather than raising the global default, since
    # nothing else needs a limit this generous.
    request.max_content_length = 2 * 1024 * 1024 * 1024  # 2GB

    uploaded = request.files.get('backup_file')
    if not uploaded or not uploaded.filename:
        return ingress_redirect(url_for('admin_panel', tab='backup', import_error='No backup file was selected.'))

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT COUNT(*) FROM messages')
    existing_message_count = c.fetchone()[0]
    conn.close()

    if existing_message_count > 0 and request.form.get('confirm_replace') != 'on':
        return ingress_redirect(url_for('admin_panel', tab='backup',
            import_error=f'This instance already has {existing_message_count} message(s). '
                         'Check the confirmation box to replace them with the backup.'))

    tmp_dir = tempfile.mkdtemp()
    try:
        zip_path = os.path.join(tmp_dir, 'uploaded.zip')
        uploaded.save(zip_path)

        if not zipfile.is_zipfile(zip_path):
            return ingress_redirect(url_for('admin_panel', tab='backup', import_error="That file isn't a valid zip."))

        extract_dir = os.path.join(tmp_dir, 'extracted')
        os.makedirs(extract_dir, exist_ok=True)
        real_extract_dir = os.path.realpath(extract_dir)
        # A zip bomb -- a small file that's enormous once decompressed --
        # could otherwise fill /config before extractall() ever returns.
        # The upload itself is already capped (2GB, set above), but that
        # only bounds the *compressed* size; a crafted or just badly
        # corrupted archive can still expand to many times that. Summed
        # from each entry's own declared uncompressed size, which zipfile
        # reads from the central directory without decompressing
        # anything, so checking it costs nothing extract itself wouldn't.
        # 20GB comfortably covers any real family's actual backup (the
        # compressed upload is already capped at 2GB, and this app's own
        # media is rarely dense enough to expand past single-digit-x)
        # while still being a real, finite ceiling.
        MAX_EXTRACTED_BYTES = 20 * 1024 * 1024 * 1024
        MAX_EXTRACTED_ENTRIES = 100_000
        with zipfile.ZipFile(zip_path) as zf:
            infolist = zf.infolist()
            if len(infolist) > MAX_EXTRACTED_ENTRIES:
                return ingress_redirect(url_for('admin_panel', tab='backup',
                    import_error='That backup file has an unexpectedly large number of entries.'))
            total_uncompressed = sum(info.file_size for info in infolist)
            if total_uncompressed > MAX_EXTRACTED_BYTES:
                return ingress_redirect(url_for('admin_panel', tab='backup',
                    import_error='That backup file is far larger decompressed than any real backup should be.'))
            # A zip's own entry names can contain "../" sequences
            # designed to write outside the intended extraction folder
            # entirely (a "zip slip" attack) — Python's extractall()
            # does not guard against this itself, so every entry's
            # resolved destination is checked before anything is
            # extracted, not after.
            for info in infolist:
                member_path = os.path.realpath(os.path.join(extract_dir, info.filename))
                if not (member_path == real_extract_dir or member_path.startswith(real_extract_dir + os.sep)):
                    return ingress_redirect(url_for('admin_panel', tab='backup',
                        import_error='That backup file looks malformed or tampered with.'))
            zf.extractall(extract_dir)

        imported_db_path = os.path.join(extract_dir, 'chat.db')
        if not os.path.exists(imported_db_path):
            return ingress_redirect(url_for('admin_panel', tab='backup',
                import_error="That zip doesn't contain a chat.db — not a Family Chat backup."))

        # Confirms this is genuinely a Family Chat database, not just
        # any SQLite file that happened to be named chat.db — deeper
        # schema issues (an export from a much older version, say) are
        # left to init_db()'s own existing, already-robust migration
        # logic to handle on the next start, rather than duplicated here.
        try:
            test_conn = sqlite3.connect(imported_db_path)
            test_conn.execute('SELECT COUNT(*) FROM messages')
            test_conn.close()
        except sqlite3.Error:
            return ingress_redirect(url_for('admin_panel', tab='backup',
                import_error="That chat.db doesn't look like a valid Family Chat database."))

        # Copies over the existing files rather than deleting them
        # first — if something fails partway through (disk full,
        # etc.), this instance is never left with neither the old data
        # nor a complete new copy.
        shutil.copy2(imported_db_path, DB_PATH)
        # A backup from an older version may predate tables this version
        # queries unconditionally (e.g. poll_votes on every delete).
        init_db()

        imported_uploads = os.path.join(extract_dir, 'uploads')
        if os.path.isdir(imported_uploads):
            if UPLOAD_FOLDER.exists():
                shutil.rmtree(UPLOAD_FOLDER)
            shutil.copytree(imported_uploads, UPLOAD_FOLDER)

        logger.warning('Data restored from an uploaded backup by an admin — restart the app to ensure every connection picks up the new data cleanly.')
        return ingress_redirect(url_for('admin_panel', tab='backup', import_success='1'))
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

# Which channel a message is in now. A jump to a message (a reply's
# quote, a search result, a pin) uses this when the message isn't where
# it was expected, because it has since been moved to another channel.
# Every channel is open to everyone in the chat (search already covers
# them all), so this reveals nothing new.
@app.route('/api/message-channel/<int:message_id>')
def api_message_channel(message_id):
    conn = sqlite3.connect(DB_PATH)
    try:
        row = conn.execute('SELECT channel FROM messages WHERE id = ?', (message_id,)).fetchone()
    finally:
        conn.close()
    if not row:
        return jsonify({'error': 'not found'}), 404
    return jsonify({'channel': row[0]})

@app.route('/api/messages')
def get_messages_api():
    channel = request.args.get('channel', 'general')
    before_id = request.args.get('before_id', type=int)
    after_id = request.args.get('after_id', type=int)
    around_id = request.args.get('around_id', type=int)
    if around_id is not None:
        window = get_messages_around(channel, around_id)
        if window is not None:
            return jsonify(window)
        # Not in this channel (deleted or moved): the newest page, and
        # the client looks for where it went.
    return jsonify(get_messages(channel=channel, before_id=before_id, after_id=after_id))

@app.route('/api/emojis')
def get_emojis():
    return jsonify(get_custom_emojis())

@app.route('/api/upload', methods=['POST'])
def upload_file():
    # Every other state-changing route in this app independently checks
    # for a resolvable Home Assistant identity rather than relying
    # solely on "well, ingress gates the whole app anyway" — this route
    # was the one exception. Being consistent about it is cheap and
    # means this route degrades the same way the rest of the app does if
    # that outer assumption (no direct port exposure — see config.yaml)
    # were ever accidentally changed.
    if not request.headers.get('X-Remote-User-Id'):
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    if 'file' not in request.files:
        return jsonify({'error': 'No file provided'}), 400
    
    file = request.files['file']
    if file.filename == '':
        return jsonify({'error': 'No file selected'}), 400
    
    if file and allowed_file(file.filename):
        filename = secure_filename(file.filename)
        # Add timestamp to prevent collisions
        name, ext = os.path.splitext(filename)
        file_path = unique_upload_path(f"{name}_{int(datetime.now().timestamp())}", ext)
        filename = file_path.name
        file.save(file_path)
        
        # Get file info
        file_size = os.path.getsize(file_path)
        mime_type = file.content_type
        
        return jsonify({
            'success': True,
            'url': f'/uploads/{filename}',
            'filename': filename,
            'size': file_size,
            'mime_type': mime_type
        })
    
    return jsonify({'error': 'File type not allowed'}), 400

@app.route('/api/emoji/upload', methods=['POST'])
def upload_emoji():
    if not request.headers.get('X-Remote-User-Id'):
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    if 'file' not in request.files or 'name' not in request.form:
        return jsonify({'error': 'Missing file or name'}), 400
    
    file = request.files['file']
    name = request.form['name'].strip().replace(':', '')
    _, created_by = resolve_ha_identity()
    created_by = created_by or 'unknown'
    
    if not name or file.filename == '':
        return jsonify({'error': 'Invalid name or file'}), 400
    
    # Only allow images for emojis
    ext = file.filename.rsplit('.', 1)[1].lower() if '.' in file.filename else ''
    if ext not in ['png', 'jpg', 'jpeg', 'gif', 'webp']:
        return jsonify({'error': 'Only images allowed for emojis'}), 400
    
    # `name` is client-supplied and was, until now, dropped straight into
    # the filename with no sanitization beyond stripping ':' — the emoji_
    # prefix happens to make this not currently exploitable as a path
    # traversal (the OS requires each intermediate directory in a '../'
    # chain to actually exist, which "emoji_<garbage>" never does), but
    # relying on that is fragile and inconsistent with /api/upload, which
    # correctly uses secure_filename(). This closes it properly instead
    # of depending on that OS behavior remaining true.
    safe_name = secure_filename(name) or 'emoji'
    file_path = unique_upload_path(f"emoji_{safe_name}_{int(datetime.now().timestamp())}", f'.{ext}')
    filename = file_path.name
    file.save(file_path)
    
    if save_custom_emoji(f':{name}:', f'/uploads/{filename}', created_by):
        return jsonify({'success': True, 'name': f':{name}:', 'url': f'/uploads/{filename}'})
    else:
        os.remove(file_path)
        return jsonify({'error': 'Emoji name already exists'}), 400

@app.route('/uploads/<path:filename>')
def serve_file(filename):
    return send_from_directory(UPLOAD_FOLDER, filename)

LINK_PREVIEW_URL_PATTERN = re.compile(r'https?://[^\s<>"\']+')

def extract_single_url(text):
    """Returns the message's one URL, trimmed of trailing punctuation
    the same way linkifyText() does client-side (so the URL that gets
    previewed matches the one the person would actually click) — or
    None if the message contains zero URLs or more than one. Multiple
    links deliberately skip preview generation entirely rather than
    guessing which one matters; see queue_link_preview()'s caller."""
    matches = LINK_PREVIEW_URL_PATTERN.findall(text or '')
    if len(matches) != 1:
        return None
    return trim_url_trailing_punctuation(matches[0]) or None

def trim_url_trailing_punctuation(url):
    """Mirrors trimUrlTrailingPunctuation() in script.js. Counted once and
    walked backwards: re-counting on every step made a link followed by
    thousands of ")" take quadratic time."""
    opens = {')': url.count('('), ']': url.count('[')}
    closes = {')': url.count(')'), ']': url.count(']')}
    end = len(url)
    while end:
        ch = url[end - 1]
        if ch in '.,!?:;*':
            end -= 1
        elif ch in closes and opens[ch] < closes[ch]:
            closes[ch] -= 1
            end -= 1
        else:
            break
    return url[:end]

# Same rules as renderMessageText()/renderInlineText() in script.js.
# re.ASCII keeps \w matching JavaScript's ASCII-only \w. Each pattern has
# exactly one way to match a given span, so a long hostile message costs
# linear time, not quadratic (see the comment on BULLET_LINE in script.js).
_CODE_FENCE_OPEN = re.compile(r'^\s*```')
_CODE_FENCE_CLOSE = re.compile(r'^\s*```\s*$')
_BULLET_LINE = re.compile(r'^\s*[-*•]\s+(\S.*)$')
_NUMBERED_LINE = re.compile(r'^\s*\d{1,3}[.)]\s+\S.*$')
_INLINE_CODE = re.compile(r'(`{1,3})([^`\n]+?)\1')
_URL_IN_TEXT = re.compile(r'https?://[^\s<>"\'\x00]+')
_EMPHASIS_PATTERNS = [re.compile(p, re.ASCII) for p in (
    r'(?<![\w*])\*\*(?=[^\s*])((?:[^*\n]|\*(?!\*))+?)(?<=[^\s*])\*\*(?![\w*])',
    r'(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])',
    r'(?<![\w_])_(?=[^\s_])([^_\n]+?)(?<=\S)_(?![\w_])',
)]

def _strip_inline_formatting(text):
    code_spans = []
    urls = []

    def shield_code(m):
        code_spans.append(m.group(2))
        return f'\x00K{len(code_spans) - 1}\x00'

    def shield_url(m):
        url = trim_url_trailing_punctuation(m.group(0))
        if not url:
            return m.group(0)
        urls.append(url)
        return f'\x00U{len(urls) - 1}\x00' + m.group(0)[len(url):]

    text = _INLINE_CODE.sub(shield_code, text)
    text = _URL_IN_TEXT.sub(shield_url, text)
    for pattern in _EMPHASIS_PATTERNS:
        text = pattern.sub(r'\1', text)
    text = re.sub(r'\x00U(\d+)\x00', lambda m: urls[int(m.group(1))], text)
    return re.sub(r'\x00K(\d+)\x00', lambda m: code_spans[int(m.group(1))], text)

def strip_formatting(text):
    """A message's text without the formatting marks the chat hides when
    showing it (bold, italic, code, code fences, list dashes), for
    notifications and other plain-text summaries. Line breaks are kept;
    bullet items become "• item"."""
    lines = (text or '').replace('\x00', '').split('\n')
    out = []
    i = 0
    while i < len(lines):
        line = lines[i]
        if _CODE_FENCE_OPEN.match(line):
            close = next((j for j in range(i + 1, len(lines)) if _CODE_FENCE_CLOSE.match(lines[j])), None)
            if close is not None:
                out.extend(lines[i + 1:close])
                i = close + 1
                continue
        bullet = None if _NUMBERED_LINE.match(line) else _BULLET_LINE.match(line)
        out.append(f'• {_strip_inline_formatting(bullet.group(1))}' if bullet else _strip_inline_formatting(line))
        i += 1
    return '\n'.join(out)

def _safe_ips_for_hostname(hostname):
    """Every IP a hostname resolves to, or None if any one of them is
    internal/private/otherwise disallowed (Home Assistant's own local
    API, a router's admin page, cloud metadata endpoints, etc.) -- the
    shared resolve-and-check logic behind both is_safe_external_url()
    (a cheap yes/no for places that just need to decide whether to
    attempt a fetch at all) and the DNS-pinned connection classes below
    (which need the actual validated addresses, not just a boolean, so
    the connection that's ultimately made is guaranteed to go to one of
    the exact IPs that got checked here -- see _PinnedHTTPConnection
    for why that distinction matters)."""
    try:
        addrinfo = socket.getaddrinfo(hostname, None)
    except socket.gaierror:
        return None
    ips = []
    for family, _, _, _, sockaddr in addrinfo:
        try:
            ip = ipaddress.ip_address(sockaddr[0])
        except ValueError:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return None
        ips.append(sockaddr[0])
    return ips or None

def is_safe_external_url(url):
    """Blocks this app's own server from being tricked into fetching an
    internal/private network resource via a pasted link — checked
    against every IP a hostname actually resolves to, not just whether
    the hostname string itself looks internal, since a perfectly
    normal-looking hostname can still resolve to a private address.
    This alone is still only a point-in-time check -- see
    _PinnedHTTPConnection for the part that makes it actually hold at
    fetch time too -- but it's enough for callers that just need a
    cheap, early yes/no (deciding whether to attempt a fetch at all, or
    whether a redirect target is even worth considering)."""
    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in ('http', 'https'):
        return False
    hostname = parsed.hostname
    if not hostname:
        return False
    if hostname.lower() in ('localhost', '0.0.0.0'):
        return False
    return _safe_ips_for_hostname(hostname) is not None

class _DisallowedAddress(OSError):
    """Raised by the pinned connection classes below when a hostname's
    resolved address turns out to be internal/private -- deliberately
    an OSError subclass, not a bespoke exception, since that's what
    urllib's own HTTP(S) handlers already expect a connect() failure to
    raise, letting it propagate out through the normal
    urllib.error.URLError path every caller already catches."""

def _connect_to_one_of(ips, port, timeout, source_address):
    """Tries each already-validated IP in turn, the same
    try-the-next-one-on-failure behavior socket.create_connection()
    itself has when given a hostname to resolve -- a single hostname
    commonly resolves to several addresses (an IPv4 and an IPv6, say),
    and pinning to only ever the first one would lose that resilience
    (confirmed directly: this sandbox's own IPv6 connectivity is
    disabled, and a hostname whose first/preferred resolved address
    happened to be IPv6 would otherwise fail outright instead of
    falling back to its perfectly good IPv4 address)."""
    last_error = None
    for ip in ips:
        try:
            return socket.create_connection((ip, port), timeout, source_address)
        except OSError as e:
            last_error = e
    raise last_error

class _PinnedHTTPConnection(http.client.HTTPConnection):
    """A plain http.client.HTTPConnection resolves the host itself,
    inside connect() -- which is exactly the gap that let this app's
    own IP-allowlist check (_safe_ips_for_hostname, called once before
    the fetch) and the actual network connection (made moments later,
    by code with no memory of that check) resolve the *same hostname*
    to two *different* addresses: DNS rebinding. A domain under an
    attacker's control can answer the validation lookup with a public,
    allowed IP and the connection's own lookup -- a separate query,
    typically with a deliberately tiny or zero TTL -- with an internal
    one, passing the check while still connecting somewhere this app
    never meant to reach.

    The fix is DNS pinning: resolve and validate once, then connect
    directly to one of those exact validated addresses, so there is no
    second lookup left for an attacker's nameserver to answer
    differently. connect() below does exactly that -- it never calls
    socket.getaddrinfo(self.host, ...) at all, only
    socket.create_connection() against the already-resolved,
    already-checked self._pinned_ips."""

    def __init__(self, host, *args, **kwargs):
        super().__init__(host, *args, **kwargs)
        safe_ips = _safe_ips_for_hostname(self.host)
        if not safe_ips:
            raise _DisallowedAddress(f'{self.host} did not resolve to an allowed address')
        self._pinned_ips = safe_ips

    def connect(self):
        self.sock = _connect_to_one_of(self._pinned_ips, self.port, self.timeout, self.source_address)
        if self._tunnel_host:
            self._tunnel()

class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    """Same DNS-pinning fix as _PinnedHTTPConnection, for HTTPS -- the
    TCP connection itself goes to one of the pinned, validated IPs, but
    the TLS handshake still presents and verifies the *original*
    hostname (via server_hostname below), exactly as a normal HTTPS
    request would. Pinning the connection's destination doesn't mean
    trusting whatever answers there instead of the real site -- the
    certificate check still has to succeed against the hostname the
    link actually named, the same as always."""

    def __init__(self, host, *args, **kwargs):
        super().__init__(host, *args, **kwargs)
        safe_ips = _safe_ips_for_hostname(self.host)
        if not safe_ips:
            raise _DisallowedAddress(f'{self.host} did not resolve to an allowed address')
        self._pinned_ips = safe_ips

    def connect(self):
        sock = _connect_to_one_of(self._pinned_ips, self.port, self.timeout, self.source_address)
        if self._tunnel_host:
            self.sock = sock
            self._tunnel()
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)

class _PinnedHTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_PinnedHTTPConnection, req)

class _PinnedHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_PinnedHTTPSConnection, req, context=self._context)

class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """urllib's default redirect handling follows a 3xx Location header
    unconditionally -- is_safe_external_url() was only ever being
    checked once, against the URL a chat message actually contained,
    before the fetch. That let an attacker-controlled external site
    pass the initial check and then redirect the fetch to an internal
    address (Home Assistant's own API, a cloud metadata endpoint,
    another add-on's internal port) that is otherwise unreachable from
    outside this app's own network -- and have that response's
    title/description reflected into the chat as the link's preview.
    Re-checking every redirect target here, before it's followed,
    closes that off; max_redirections (inherited default: 10) is also
    lowered, since a link preview has no legitimate reason to need many
    hops. This is a fast, early rejection on top of (not instead of)
    the DNS-pinned connection classes above, which are what actually
    guarantee the hop's connection can't land somewhere different from
    what got checked here."""
    max_redirections = 5

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not is_safe_external_url(newurl):
            raise urllib.error.HTTPError(
                newurl, code, 'Refused to follow a redirect to a disallowed address', headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)

_SAFE_URL_OPENER = urllib.request.build_opener(_PinnedHTTPHandler, _PinnedHTTPSHandler, _SafeRedirectHandler)

YOUTUBE_HOSTS = {'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'music.youtube.com'}

def is_youtube_url(url):
    try:
        hostname = (urllib.parse.urlparse(url).hostname or '').lower()
    except ValueError:
        return False
    return hostname in YOUTUBE_HOSTS

def fetch_youtube_oembed(url):
    """YouTube's own oEmbed endpoint — official and far more reliable
    for a YouTube link specifically than scraping the page's Open Graph
    tags would be, and it's a public API needing no key."""
    oembed_url = f'https://www.youtube.com/oembed?url={urllib.parse.quote(url, safe="")}&format=json'
    try:
        req = urllib.request.Request(oembed_url, headers={'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode('utf-8'))
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as e:
        logger.warning('YouTube oEmbed fetch failed for %s: %s', url, e)
        return None
    return {
        'url': url,
        'title': (data.get('title') or '')[:200],
        'description': (data.get('author_name') or '')[:200],
        'image': data.get('thumbnail_url'),
        'site_name': 'YouTube',
    }

# Preview data is read with a small hand-written scanner rather than
# regular expressions over the whole page. The page comes from whatever
# site someone linked, and the patterns used before took time that grew
# with the square of the page size on crafted input: a 64 KB page could
# hold the server, which runs everything on one thread, for over six
# seconds. The scanner only moves forward through the page, so its cost
# grows in step with the page's size.
_HEAD_TAG_START = re.compile(r'<(meta|link|title)(?=[\s/>])', re.IGNORECASE)
_TITLE_END = re.compile(r'</title\s*>', re.IGNORECASE)
# An attribute name must start right after whitespace, a quote or a
# slash, so a long run of name characters is only ever tried once.
_TAG_ATTRIBUTE = re.compile(
    r'(?<![^\s"\'/])([^\s"\'<>/=]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+))')
_MAX_TAG_LENGTH = 2048
_MAX_HEAD_TAGS = 2000

def _scan_head_tags(html_source):
    """(meta attribute dicts, link attribute dicts, title text or None) for
    the page's <meta>, <link> and first <title> tags. Attribute names are
    lowercased and values HTML-unescaped."""
    metas, links, title = [], [], None
    pos = 0
    for _ in range(_MAX_HEAD_TAGS):
        match = _HEAD_TAG_START.search(html_source, pos)
        if not match:
            break
        tag_end = html_source.find('>', match.end())
        if tag_end == -1:
            break
        tag_name = match.group(1).lower()
        tag_text = html_source[match.end():tag_end]
        pos = tag_end + 1
        if tag_name == 'title':
            close = _TITLE_END.search(html_source, pos)
            if not close:
                break
            if title is None:
                title = re.sub(r'\s+', ' ', html.unescape(html_source[pos:close.start()][:1000])).strip()
            pos = close.end()
            continue
        if len(tag_text) > _MAX_TAG_LENGTH:
            continue
        attrs = {}
        for name, double, single, bare in _TAG_ATTRIBUTE.findall(tag_text):
            attrs.setdefault(name.lower(), html.unescape(double or single or bare))
        (metas if tag_name == 'meta' else links).append(attrs)
    return metas, links, title

# Identities the preview fetcher tries, in order. The first is a realistic
# browser: a self-identifying bot string used to be flatly rejected by a number
# of large sites (Amazon among them), so that stays the default and nothing
# changes for any site it already works on. The second is only tried when the
# first didn't come back with real Open Graph tags -- and it deliberately
# identifies itself honestly as a link previewer rather than borrowing another
# company's crawler name. Some sites (Facebook answers a browser-looking
# request from a server with HTTP 400; Instagram serves a login wall with no
# preview data) only hand their preview tags to a client that says it is a link
# previewer, which is exactly what this is.
_PREVIEW_USER_AGENTS = (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (compatible; FamilyChatLinkPreview/1.0)',
)

def _fetch_page_head(url, user_agent, max_bytes=65536, stop_markers=(b'</head>',), read_past_marker=0):
    """The first chunk of the page as text, or None if it couldn't be fetched
    or isn't HTML. A page's <head> is always near the very start of the
    document, so reading only the first 64 KB avoids downloading an entire
    (possibly huge) page just to find a few meta tags, and bounds how long a
    slow or oversized response can tie up this background task. Reading
    stops early once any of stop_markers (lowercase; </head> by default)
    has been seen, plus read_past_marker more bytes, so a larger max_bytes
    only costs more on pages that need it. YouTube is the exception that
    needs both: what its previews need sits in the page body, 800 KB in."""
    try:
        req = urllib.request.Request(url, headers={
            'User-Agent': user_agent,
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'en-US,en;q=0.9',
        })
        # _SAFE_URL_OPENER, not the default opener/urlopen() -- see
        # _SafeRedirectHandler above for why a redirect can't be
        # followed blindly here.
        with _SAFE_URL_OPENER.open(req, timeout=6) as resp:
            if 'text/html' not in resp.headers.get('Content-Type', ''):
                return None
            chunks = []
            total = 0
            # The timeout above is per read, so a slow site could otherwise
            # drip a large page out for a long time.
            deadline = time.monotonic() + 15
            stop_at = None
            while total < max_bytes and time.monotonic() < deadline:
                limit = max_bytes if stop_at is None else min(max_bytes, stop_at)
                if total >= limit:
                    break
                chunk = resp.read(min(65536, limit - total))
                if not chunk:
                    break
                chunks.append(chunk)
                total += len(chunk)
                if stop_at is None:
                    # Checked across the chunk boundary too, in case a
                    # marker is split between two reads.
                    overlap = max(len(m) for m in stop_markers) - 1
                    tail = ((chunks[-2][-overlap:] if len(chunks) > 1 else b'') + chunk).lower()
                    if any(m in tail for m in stop_markers):
                        stop_at = total + read_past_marker
            return b''.join(chunks).decode('utf-8', errors='replace')
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError) as e:
        logger.warning('Open Graph fetch failed for %s: %s', url, e)
        return None

def _extract_preview(url, html_source):
    """(preview or None, has_open_graph_title). Open Graph tags win; a page
    with none falls back to its plain <title> and <meta name="description">."""
    metas, _links, page_title = _scan_head_tags(html_source)
    tags = {}
    meta_description = None
    for attrs in metas:
        prop = attrs.get('property', '').lower()
        if prop.startswith('og:') and prop[3:] in ('title', 'description', 'image', 'site_name') and 'content' in attrs:
            tags.setdefault(prop[3:], attrs['content'])
        elif attrs.get('name', '').lower() == 'description' and meta_description is None:
            meta_description = attrs.get('content')

    # Values are already HTML-unescaped by the scanner ("&amp;", "&#064;"),
    # so a description doesn't show entities literally and an og:image URL
    # doesn't keep "&amp;" in its query string, which breaks signed image
    # links like Facebook's and Instagram's. Safe because the client escapes
    # every value again before displaying it.
    for key in list(tags):
        tags[key] = re.sub(r'\s+', ' ', tags[key]).strip()

    title = tags.get('title')
    description = tags.get('description')
    has_open_graph = bool(title)

    if not title:
        # No og:title -- fall back to the plain <title> tag every page has.
        title = page_title
    if not description and meta_description:
        description = re.sub(r'\s+', ' ', meta_description).strip()

    if not title:
        return None, False

    image = tags.get('image')
    if image:
        # og:image is often a relative path — resolved against the
        # page's own URL the same way a browser would.
        image = urllib.parse.urljoin(url, image)

    return {
        'url': url,
        'title': title[:200],
        'description': (description or '')[:300],
        'image': image,
        'site_name': tags.get('site_name') or (urllib.parse.urlparse(url).hostname or ''),
    }, has_open_graph

def fetch_open_graph_preview(url):
    """General fallback for any link that isn't specifically YouTube —
    reads the handful of standard Open Graph meta tags most sites
    already publish for exactly this purpose (the same tags Discord,
    Slack, and iMessage link previews all read).

    Tries each identity in _PREVIEW_USER_AGENTS in turn and stops at the first
    page that has real Open Graph tags (so an ordinary site costs exactly one
    request, as before). If none does, the best plainer result -- a page's
    ordinary <title> -- is used; if nothing at all, None."""
    best = None
    for user_agent in _PREVIEW_USER_AGENTS:
        html_source = _fetch_page_head(url, user_agent)
        if html_source is None:
            continue
        preview, has_open_graph = _extract_preview(url, html_source)
        if preview and has_open_graph:
            return preview
        if preview and best is None:
            best = preview
    return best

# YouTube's oEmbed only knows video links. A channel page, a channel's
# /live page (/channel/<id>/live, /@name/live) or a handle page gets a 404
# there (checked against YouTube in November 2026), so those are read
# from the page itself instead. What YouTube sends, about 800 KB in:
#   - a channel that isn't live: its channel page, with Open Graph tags
#     for the channel's name, description and picture;
#   - a channel that is live (or has a stream scheduled): the stream's
#     watch page, with no Open Graph tags at all, but with the like
#     button's data naming the video on screen. That video's ID goes back
#     to oEmbed for its title and thumbnail. (The page also preloads
#     related videos for autoplay, so the first video ID on the page isn't
#     necessarily the stream.)
YOUTUBE_PAGE_MAX_BYTES = 1536 * 1024
YOUTUBE_STOP_MARKERS = (b'property="og:image"', b'"likeendpoint":{"status":"like","target":{"videoid":"')
YOUTUBE_READ_PAST_MARKER = 16 * 1024
_YOUTUBE_LIKED_VIDEO = re.compile(r'"likeEndpoint":\{"status":"LIKE","target":\{"videoId":"([A-Za-z0-9_-]{11})"')

def _youtube_canonical_video_url(html_source):
    _metas, links, _title = _scan_head_tags(html_source)
    for attrs in links:
        if 'canonical' not in attrs.get('rel', '').lower().split():
            continue
        canonical = attrs.get('href', '').strip()
        try:
            parts = urllib.parse.urlsplit(canonical)
        except ValueError:
            return None
        if parts.scheme != 'https' or not is_youtube_url(canonical):
            return None
        if parts.path == '/watch' and urllib.parse.parse_qs(parts.query).get('v'):
            return canonical
        return None
    return None

def fetch_youtube_preview(url):
    preview = fetch_youtube_oembed(url)
    if preview:
        return preview
    html_source = _fetch_page_head(url, _PREVIEW_USER_AGENTS[0], max_bytes=YOUTUBE_PAGE_MAX_BYTES,
                                   stop_markers=YOUTUBE_STOP_MARKERS,
                                   read_past_marker=YOUTUBE_READ_PAST_MARKER)
    if html_source is None:
        return None
    liked = _YOUTUBE_LIKED_VIDEO.search(html_source)
    video_url = (f'https://www.youtube.com/watch?v={liked.group(1)}' if liked
                 else _youtube_canonical_video_url(html_source))
    if video_url and video_url != url:
        preview = fetch_youtube_oembed(video_url)
        if preview:
            # Keep the link people actually posted: a channel's /live link
            # keeps working after this stream ends, the stream's own may not.
            preview['url'] = url
            return preview
    preview, _ = _extract_preview(url, html_source)
    # A live page without its like data only has an empty " - YouTube" title.
    if not preview or preview['title'].strip() in ('- YouTube', 'YouTube'):
        return None
    preview['site_name'] = 'YouTube'
    return preview

def queue_link_preview(message_id, channel, content):
    """Runs in a background task (see socketio.start_background_task in
    handle_message()) — fetching a preview happens *after* the message
    is already saved and broadcast, never before, so posting a message
    never has to wait on some external site responding. Emits a
    follow-up event once a preview attempt is resolved (success or
    failure), which the client uses to patch it onto the message that's
    already on-screen."""
    url = extract_single_url(content)
    if not url:
        # No single link found — not an attempt that failed, simply
        # nothing to preview at all, so nothing gets shown.
        return

    if not is_safe_external_url(url):
        preview = None
    else:
        preview = fetch_youtube_preview(url) if is_youtube_url(url) else fetch_open_graph_preview(url)

    if not preview:
        # A real link was found and an attempt was genuinely made —
        # rather than a failure looking identical to "no link was ever
        # here," this stores and shows a small, honest fallback card
        # instead. Deliberately generic rather than saying exactly why
        # (a site rejecting the request, a timeout, and the SSRF
        # protection blocking an unsafe address all end up here
        # identically) — none of those specifics are meaningful or
        # appropriate to surface to whoever's reading the chat.
        preview = {'failed': True, 'url': url}

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('UPDATE messages SET link_preview = ? WHERE id = ?', (json.dumps(preview), message_id))
    conn.commit()
    conn.close()

    socketio.emit('link_preview_ready', {'message_id': message_id, 'preview': preview}, room=channel)

def _clamp_int(value, default, minimum, maximum):
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, n))

GIPHY_API_BASE = 'https://api.giphy.com/v1/gifs'

def giphy_get(path, params):
    """Proxy a request to the GIPHY API and shape the result down to what
    the picker needs. The API key is attached here, server-side, so it's
    never exposed to the browser — the client only ever calls our own
    /api/giphy/* routes."""
    if not GIPHY_API_KEY:
        return None, 'GIPHY is not configured. Add a GIPHY API key in the app configuration.'

    query = dict(params)
    query['api_key'] = GIPHY_API_KEY
    url = f'{GIPHY_API_BASE}/{path}?{urllib.parse.urlencode(query)}'

    try:
        req = urllib.request.Request(url, headers={'Accept': 'application/json'})
        with urllib.request.urlopen(req, timeout=8) as resp:
            payload = json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        logger.warning('GIPHY API returned HTTP %s for %s', e.code, path)
        if e.code in (401, 403):
            return None, 'GIPHY rejected the configured API key.'
        return None, 'GIPHY request failed.'
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        logger.warning('GIPHY API unreachable: %s', e)
        return None, 'Could not reach GIPHY — try again in a moment.'
    except json.JSONDecodeError as e:
        logger.warning('GIPHY API returned unparseable data: %s', e)
        return None, 'GIPHY returned an unexpected response.'

    gifs = []
    for item in payload.get('data', []):
        images = item.get('images', {})
        original = images.get('original', {})
        preview = images.get('fixed_width_small') or images.get('preview_gif') or original
        if not original.get('url'):
            continue
        gifs.append({
            'id': item.get('id'),
            'title': (item.get('title') or 'GIF')[:100],
            'url': original.get('url'),
            'preview_url': preview.get('url') or original.get('url'),
            'width': _clamp_int(original.get('width'), 0, 0, 10000),
            'height': _clamp_int(original.get('height'), 0, 0, 10000),
        })
    return gifs, None

@app.route('/api/giphy/trending')
def giphy_trending():
    limit = _clamp_int(request.args.get('limit'), 24, 1, 50)
    offset = _clamp_int(request.args.get('offset'), 0, 0, 4999)
    gifs, error = giphy_get('trending', {'limit': limit, 'offset': offset, 'rating': 'pg-13'})
    if error:
        return jsonify({'error': error}), 503
    return jsonify({'gifs': gifs})

@app.route('/api/giphy/search')
def giphy_search():
    q = request.args.get('q', '').strip()
    if not q:
        return giphy_trending()
    limit = _clamp_int(request.args.get('limit'), 24, 1, 50)
    offset = _clamp_int(request.args.get('offset'), 0, 0, 4999)
    gifs, error = giphy_get('search', {'q': q, 'limit': limit, 'offset': offset, 'rating': 'pg-13'})
    if error:
        return jsonify({'error': error}), 503
    return jsonify({'gifs': gifs})

# --- Home Assistant notifications ---
# Push delivery is entirely Home Assistant's own (via the HA Companion
# App's notify.* services, e.g. notify.mobile_app_johns_iphone) — this
# app just decides whether and where to call one when a message comes
# in. Requests go through the supervisor's Home Assistant API proxy
# rather than a direct connection, authenticated with the token the
# supervisor injects automatically once `homeassistant_api: true` is set.
# Overridable only so the server can be run outside Home Assistant against a
# real instance during development; in an app it is always the Supervisor proxy.
HA_API_BASE = os.environ.get('HA_API_BASE', 'http://supervisor/core/api')
HA_WS_URL = os.environ.get('HA_WS_URL', 'ws://supervisor/core/websocket')

def ha_api_request(method, path, json_body=None, timeout=5):
    """Proxy a request to Home Assistant's core REST API. Returns
    (data, error) — data is None on any failure, with error set to a
    message safe to show the person (never the token or raw exception)."""
    if not SUPERVISOR_TOKEN:
        return None, 'This app was not built with Home Assistant API access — add "homeassistant_api: true" to its configuration and rebuild it.'

    url = f'{HA_API_BASE}{path}'
    headers = {
        'Authorization': f'Bearer {SUPERVISOR_TOKEN}',
        'Content-Type': 'application/json',
    }
    data = json.dumps(json_body).encode('utf-8') if json_body is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            return (json.loads(body) if body else {}), None
    except urllib.error.HTTPError as e:
        logger.warning('Home Assistant API returned HTTP %s for %s %s', e.code, method, path)
        if e.code in (401, 403):
            return None, 'Home Assistant rejected this request — the app may need to be rebuilt after enabling API access.'
        return None, 'Home Assistant returned an error for that request.'
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        logger.warning('Home Assistant API unreachable: %s', e)
        return None, 'Could not reach Home Assistant.'
    except json.JSONDecodeError as e:
        logger.warning('Home Assistant API returned unparseable data: %s', e)
        return None, 'Home Assistant returned an unexpected response.'

_own_slug_cache = None

def get_own_slug():
    """This app's own installed slug (e.g. "c2f85679_family_chat" — the
    hash Supervisor derives from this repo's URL, prefixed onto the
    slug set in config.yaml), needed to build a stable link straight to
    this app for notification deep links (see notify_message_subscribers()).
    Deliberately not reusing ha_api_request() — /addons/self/info is a
    Supervisor API call, a different base URL than the Home Assistant
    Core API that function is specifically for, and — per Home
    Assistant's own developer docs — /addons/self/* is one of a handful
    of calls every app can make with just its SUPERVISOR_TOKEN,
    regardless of whether hassio_api is set. Cached after the first
    successful call, since this app's own slug can't change while it's
    running."""
    global _own_slug_cache
    if _own_slug_cache is not None:
        return _own_slug_cache
    if not SUPERVISOR_TOKEN:
        return None
    req = urllib.request.Request('http://supervisor/addons/self/info', headers={
        'Authorization': f'Bearer {SUPERVISOR_TOKEN}',
    })
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            payload = json.loads(resp.read())
            slug = (payload.get('data') or {}).get('slug')
            if slug:
                _own_slug_cache = slug
            return slug
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, json.JSONDecodeError) as e:
        logger.warning('Could not determine this app\'s own slug (notification deep links will be skipped): %s', e)
        return None

# Home Assistant Core is updated without restarting this app, so the
# version is re-read after this long rather than cached for good.
HA_VERSION_TTL_SECONDS = 3600
_ha_version_cache = None  # ((year, month), monotonic time read)

def get_ha_version():
    """(year, month) of the running Home Assistant, e.g. (2026, 11), or
    None if it can't be read. Only successful reads are cached."""
    global _ha_version_cache
    if (_ha_version_cache is not None
            and time.monotonic() - _ha_version_cache[1] < HA_VERSION_TTL_SECONDS):
        return _ha_version_cache[0]
    config, _ = ha_api_request('GET', '/config')
    version = config.get('version') if isinstance(config, dict) else None
    match = re.match(r'(\d+)\.(\d+)', version if isinstance(version, str) else '')
    if not match:
        return None
    _ha_version_cache = ((int(match.group(1)), int(match.group(2))), time.monotonic())
    return _ha_version_cache[0]

def ha_uses_app_panel():
    """Whether Home Assistant opens apps at /app/<slug> (2026.2 and later,
    when the Supervisor panel and its /hassio/ingress/<slug> route were
    removed) rather than /hassio/ingress/<slug>. Assumes the newer layout
    if the version can't be read."""
    version = get_ha_version()
    return version is None or version >= (2026, 2)

def notification_link(channel=None):
    """The Home Assistant page a tapped notification should open, or None
    if this app's slug is unknown. On 2026.2+ the app panel passes any
    path after /app/<slug> to the app (see handleHomeAssistantRoute() in
    script.js), which is how /channel/<slug> opens the right channel.
    Older versions can only open the app itself."""
    own_slug = get_own_slug()
    if not own_slug:
        return None
    if not ha_uses_app_panel():
        return f'/hassio/ingress/{own_slug}'
    link = f'/app/{own_slug}'
    if channel:
        link += f'/channel/{urllib.parse.quote(channel, safe="")}'
    return link

# A saved device is either a notify.<name> service (what the Companion App
# creates for each phone) or a notify entity, stored with this prefix.
# Notify entities are how newer integrations send messages: Telegram bot
# chats replace the legacy Telegram notify services removed in Home
# Assistant 2026.11, and Discord channels became notify entities in the
# same release. They're sent with notify.send_message, which only takes a
# title and a message, so a tapped one can't open the chat.
NOTIFY_ENTITY_PREFIX = 'entity:'
_NOTIFY_ENTITY_ID = re.compile(r'notify\.[a-z0-9_]+')

def is_valid_notify_target(value):
    if value.startswith(NOTIFY_ENTITY_PREFIX):
        return bool(_NOTIFY_ENTITY_ID.fullmatch(value[len(NOTIFY_ENTITY_PREFIX):]))
    return bool(re.fullmatch(r'(notify\.)?[a-zA-Z0-9_]+', value))

def send_ha_notification(notify_service, title, message, channel=None):
    """Calls notify.<service> in Home Assistant, or notify.send_message for
    a notify entity (see NOTIFY_ENTITY_PREFIX). notify_service may be
    given with or without the "notify." prefix. channel, if given, is the
    chat channel this notification is about — used to build a clickAction
    so tapping the notification opens this app directly instead of
    landing on Home Assistant's main dashboard. Returns (ok, error)."""
    target = (notify_service or '').strip()
    if target.startswith(NOTIFY_ENTITY_PREFIX):
        entity_id = target[len(NOTIFY_ENTITY_PREFIX):]
        if not _NOTIFY_ENTITY_ID.fullmatch(entity_id):
            return False, 'Invalid device.'
        _, error = ha_api_request('POST', '/services/notify/send_message',
                                  {'entity_id': entity_id, 'title': title, 'message': message})
        return (error is None), error
    service = target
    if service.startswith('notify.'):
        service = service[len('notify.'):]
    if not service:
        return False, 'No device selected.'
    # notify_service ultimately comes from client-supplied JSON (see
    # api_set_notify_prefs/api_notify_test below) and gets interpolated
    # straight into the path of a privileged, server-side request to
    # Home Assistant's own API — one made with this app's Supervisor
    # token, not the requesting person's own credentials. Without this,
    # a value like "../../states" or "../homeassistant/restart" would be
    # sent as part of that URL essentially unvalidated; whether it can
    # actually escape the /services/notify/ prefix depends on internals
    # of Supervisor's own request routing that this app has no
    # control over and shouldn't have to trust. A strict allowlist here
    # closes that off entirely regardless of how that routing behaves —
    # real HA service/entity name segments are only ever lowercase
    # letters, digits, and underscores, so anything else is rejected
    # outright rather than attempting to sanitize it.
    if not re.fullmatch(r'[a-zA-Z0-9_]+', service):
        return False, 'Invalid device.'

    payload = {'title': title, 'message': message}
    # The Companion App opens this page when the notification is tapped:
    # Android reads clickAction, iOS reads url.
    link = notification_link(channel)
    if link:
        payload['data'] = {'clickAction': link, 'url': link}

    _, error = ha_api_request('POST', f'/services/notify/{service}', payload)
    return (error is None), error

def get_notify_service(user_id):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT notify_service FROM notification_prefs WHERE user_id = ?', (user_id,))
    row = c.fetchone()
    conn.close()
    return (row[0] if row else '') or ''

def set_notify_service(user_id, notify_service):
    notify_service = (notify_service or '').strip()[:100]
    # Same allowlist as send_ha_notification, enforced here too so an
    # invalid value can't even be saved in the first place — this isn't
    # purely redundant with the check at call time: rejecting early
    # gives the person an immediate, specific error instead of a
    # notification that silently never arrives.
    if notify_service and not is_valid_notify_target(notify_service):
        notify_service = ''
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT INTO notification_prefs (user_id, enabled, notify_service) VALUES (?, 0, ?)
                 ON CONFLICT(user_id) DO UPDATE SET notify_service = excluded.notify_service''',
              (user_id, notify_service))
    conn.commit()
    conn.close()

def get_subscribed_channels(user_id):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT channel FROM notification_channel_subs WHERE user_id = ?', (user_id,))
    channels = [row[0] for row in c.fetchall()]
    conn.close()
    return channels

def set_subscribed_channels(user_id, channels):
    # Silently drop anything that isn't a real channel slug, rather than
    # erroring — the request body is client-supplied, and a stale channel
    # (deleted since the page loaded) shouldn't block saving the rest.
    valid_slugs = {ch['slug'] for ch in get_channels()}
    channels = [ch for ch in (channels or []) if ch in valid_slugs]
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('DELETE FROM notification_channel_subs WHERE user_id = ?', (user_id,))
    if channels:
        c.executemany('INSERT INTO notification_channel_subs (user_id, channel) VALUES (?, ?)',
                       [(user_id, ch) for ch in channels])
    conn.commit()
    conn.close()

def get_subscribers_for_channel(channel, exclude_user_id=None):
    """(user_id, notify_service) for everyone subscribed to this specific
    channel who's also picked a device — excluding the given user, since
    a sender shouldn't be notified about their own message."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT s.user_id, p.notify_service
                 FROM notification_channel_subs s
                 JOIN notification_prefs p ON p.user_id = s.user_id
                 WHERE s.channel = ?''', (channel,))
    rows = c.fetchall()
    conn.close()
    return [(uid, svc) for uid, svc in rows if svc and uid != exclude_user_id]

# Message types whose content is a JSON payload rather than typed text.
STRUCTURED_MESSAGE_TYPES = {'calendar_event', 'poll'}

def summarize_message_for_notification(content, msg_type, file_info):
    if msg_type == 'calendar_event':
        # content is a JSON payload here, not display text (see
        # api_create_calendar_event()) — has to be handled before the
        # generic `if content:` branch below, which would otherwise just
        # return the raw JSON as the notification body.
        try:
            event = json.loads(content)
        except (json.JSONDecodeError, TypeError):
            return 'Added a calendar event'
        when = event.get('start', '')
        if event.get('all_day') and when:
            try:
                when = datetime.strptime(when, '%Y-%m-%d').strftime('%a, %b %-d')
            except ValueError:
                pass
        elif when:
            try:
                when = datetime.strptime(when, '%Y-%m-%d %H:%M:%S').strftime('%a, %b %-d · %-I:%M %p')
            except ValueError:
                pass
        title = event.get('title', 'Untitled event')
        return f'📅 Added: {title} — {when}' if when else f'📅 Added: {title}'
    if msg_type == 'poll':
        try:
            question = json.loads(content).get('question', '')
        except (json.JSONDecodeError, TypeError, AttributeError):
            question = ''
        return f'📊 Poll: {question}' if question else 'Started a poll'
    content = strip_formatting(content).strip()
    if content:
        return content if len(content) <= 200 else content[:197] + '…'
    if msg_type == 'gif':
        return 'Sent a GIF'
    if msg_type == 'image':
        return 'Sent a photo'
    if msg_type == 'video':
        return 'Sent a video'
    if msg_type == 'voice':
        return 'Sent a voice message'
    if msg_type == 'file':
        name = (file_info or {}).get('filename')
        return f'Shared {name}' if name else 'Shared a file'
    return 'Sent a message'

def get_mentionable_users():
    """(user_id, name) for everyone who's ever opened the chat, using the
    exact same canonical name (alias, else HA display name, else
    username) get_known_people() shows in the member list — so a
    mention always matches what's actually displayed on screen, not
    some other identity string the person typing it would have no way
    to know. Unlike get_known_people(), this keeps user_id (needed to
    actually notify someone) rather than deduping purely by name."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT h.user_id, h.display_name, h.username, ua.alias
                 FROM ha_users h
                 LEFT JOIN user_aliases ua ON ua.user_id = h.user_id''')
    rows = c.fetchall()
    conn.close()
    people = []
    for user_id, display_name, username, alias in rows:
        name = (alias or '').strip() or (display_name or '').strip() or (username or '').strip()
        if name:
            people.append({'user_id': user_id, 'name': name})
    return people

def find_mentioned_user_ids(content, exclude_user_id=None):
    """Which known people got @mentioned in a message — matched by exact
    name (longest first, so "@John Smith" matches the whole thing rather
    than just "@John" if both happen to be known names) followed by a
    word boundary, case-sensitive, since two different family members
    could plausibly have names differing only in case. A sender
    @mentioning themselves doesn't notify them a second time on top of
    however their own message already reached them."""
    if not content or '@' not in content:
        return []
    people = [p for p in get_mentionable_users() if p['user_id'] != exclude_user_id]
    if not people:
        return []
    people.sort(key=lambda p: len(p['name']), reverse=True)
    mentioned_ids = []
    for person in people:
        # (?!\w) rather than \b — see the matching comment in
        # highlightMentions() in script.js for why: \b alone silently
        # fails to match a name that itself ends in punctuation (e.g.
        # "A.J."), since it needs a word/non-word transition that a
        # trailing non-word character followed by another non-word
        # character (a space) can never provide.
        pattern = r'@' + re.escape(person['name']) + r'(?!\w)'
        if re.search(pattern, content):
            mentioned_ids.append(person['user_id'])
    return mentioned_ids

def record_unread_mentions(channel, message_id, content, msg_type, exclude_user_id):
    """Records that specific people were @mentioned in a message, for
    the channel-list badge to count later. Deliberately separate from
    notify_message_subscribers()'s own mention detection — different
    lifetime (this persists until the channel is actually viewed;
    notifications fire once and are done) even though both start from
    the same find_mentioned_user_ids() call. calendar_event content is
    a JSON payload, not typed text, so there's nothing to scan there —
    same reasoning as the notification path."""
    if msg_type in STRUCTURED_MESSAGE_TYPES:
        return
    mentioned_ids = find_mentioned_user_ids(content, exclude_user_id=exclude_user_id)
    if not mentioned_ids:
        return
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    now = datetime.now().isoformat()
    c.executemany(
        'INSERT INTO unread_mentions (user_id, channel, message_id, created_at) VALUES (?, ?, ?, ?)',
        [(uid, channel, message_id, now) for uid in mentioned_ids]
    )
    conn.commit()
    conn.close()

def get_unread_mention_counts(user_id):
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT channel, COUNT(*) FROM unread_mentions WHERE user_id = ? GROUP BY channel', (user_id,))
    rows = c.fetchall()
    conn.close()
    return {channel: count for channel, count in rows}

def mark_channel_read(user_id, channel):
    """Called every time someone actually views a channel — clears
    their pending @mentions there (unread_mentions) and, separately,
    records the highest message id in the channel right now as their
    new "last read" point (channel_last_read), which is what the
    general new-message indicator is based on. One call covers both,
    since both represent the exact same real-world moment: you looked
    at this channel."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('DELETE FROM unread_mentions WHERE user_id = ? AND channel = ?', (user_id, channel))
    c.execute('SELECT MAX(id) FROM messages WHERE channel = ?', (channel,))
    max_id = (c.fetchone() or (0,))[0] or 0
    c.execute('''INSERT INTO channel_last_read (user_id, channel, last_read_message_id) VALUES (?, ?, ?)
                 ON CONFLICT(user_id, channel) DO UPDATE SET last_read_message_id = excluded.last_read_message_id
                 WHERE excluded.last_read_message_id > channel_last_read.last_read_message_id''',
              (user_id, channel, max_id))
    conn.commit()
    conn.close()

def get_unread_channels(user_id):
    """Which channels have a message newer than this person's own last
    read point, sent by someone other than them — their own messages
    don't count as "new" for themselves, the same way sending a message
    doesn't leave you with an unread badge for your own words."""
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''SELECT DISTINCT m.channel
                 FROM messages m
                 LEFT JOIN channel_last_read r ON r.user_id = ? AND r.channel = m.channel
                 WHERE m.id > COALESCE(r.last_read_message_id, 0)
                 AND (m.sender_id IS NULL OR m.sender_id != ?)''',
              (user_id, user_id))
    rows = c.fetchall()
    conn.close()
    return [row[0] for row in rows]

@app.route('/api/mentions/unread-counts')
def api_unread_mention_counts():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    return jsonify(get_unread_mention_counts(ha_user_id))

@app.route('/api/channels/unread-status')
def api_unread_channel_status():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    return jsonify(get_unread_channels(ha_user_id))

@app.route('/api/mentions/mark-read', methods=['POST'])
def api_mark_mentions_read():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    data = request.get_json(silent=True) or {}
    channel = (data.get('channel') or '').strip()
    if not channel:
        return jsonify({'error': 'Missing channel'}), 400
    mark_channel_read(ha_user_id, channel)
    return jsonify({'success': True})

def notify_message_subscribers(channel, sender, sender_id, content, msg_type, file_info):
    """Best-effort — a slow or failed notification should never affect
    message delivery in the chat itself, which has already happened by
    the time this is called."""
    if not SUPERVISOR_TOKEN:
        logger.info('Skipping notifications for a message in #%s — SUPERVISOR_TOKEN not set', channel)
        return

    channel_obj = next((c for c in get_channels() if c['slug'] == channel), None)
    channel_name = channel_obj['name'] if channel_obj else channel
    body = summarize_message_for_notification(content, msg_type, file_info)

    subscribers = dict(get_subscribers_for_channel(channel, exclude_user_id=sender_id))

    # Being @mentioned is a stronger, more personal signal than general
    # channel activity — it notifies you even if you never subscribed to
    # that particular channel at all, the same way it would in any other
    # chat app. Excludes only calendar_event messages, since that type's
    # content is a JSON payload, not something a person actually typed —
    # every other type (text, or a caption on an image/file/gif) is real
    # typed content worth scanning.
    mentioned_ids = find_mentioned_user_ids(content, exclude_user_id=sender_id) if msg_type not in STRUCTURED_MESSAGE_TYPES else []
    prefs_cache = {}
    for user_id in mentioned_ids:
        if user_id in subscribers:
            continue  # already getting a notification below; don't send two
        service = get_notify_service(user_id)
        if service:
            prefs_cache[user_id] = service

    if not subscribers and not prefs_cache:
        # Logged at INFO rather than staying silent — otherwise "nobody
        # is subscribed to this channel" and "this function never ran"
        # look identical in the log, which makes exactly this situation
        # (message sent, no notification, nothing to go on) impossible
        # to diagnose from the log alone.
        logger.info('No notification subscribers for #%s (message from %s)', channel, sender)
        return

    title = f'{sender} in #{channel_name}'
    for user_id, notify_service in subscribers.items():
        ok, error = send_ha_notification(notify_service, title, body, channel=channel)
        if ok:
            logger.info('Notified %s via %s for a message in #%s', user_id, notify_service, channel)
        else:
            logger.warning('Notification to %s via %s failed: %s', user_id, notify_service, error)

    mention_title = f'{sender} mentioned you in #{channel_name}'
    for user_id, notify_service in prefs_cache.items():
        ok, error = send_ha_notification(notify_service, mention_title, body, channel=channel)
        if ok:
            logger.info('Notified %s via %s for being mentioned in #%s', user_id, notify_service, channel)
        else:
            logger.warning('Mention notification to %s via %s failed: %s', user_id, notify_service, error)

@app.route('/api/notify/services')
def api_notify_services():
    """notify.* services currently registered in Home Assistant — mainly
    one per device with the HA Companion App installed (e.g.
    notify.mobile_app_johns_iphone) — plus notify entities (Telegram bot
    chats, Discord channels and others), so settings can offer a dropdown
    instead of making someone type a service name by hand."""
    data, error = ha_api_request('GET', '/services')
    if error:
        return jsonify({'error': error}), 503
    services = []
    for domain_entry in data or []:
        if domain_entry.get('domain') == 'notify':
            # send_message isn't a device: it's how notify entities, listed
            # separately below, are reached.
            services = sorted(name for name in domain_entry.get('services', {}).keys()
                              if name != 'send_message')
            break
    entities = []
    states, states_error = ha_api_request('GET', '/states')
    for state in (states or []) if not states_error else []:
        entity_id = state.get('entity_id', '')
        if _NOTIFY_ENTITY_ID.fullmatch(entity_id) and state.get('state') != 'unavailable':
            name = (state.get('attributes') or {}).get('friendly_name') or entity_id
            entities.append({'value': NOTIFY_ENTITY_PREFIX + entity_id, 'name': name})
    entities.sort(key=lambda e: e['name'].lower())
    return jsonify({'services': services, 'entities': entities})

@app.route('/api/notify/prefs')
def api_get_notify_prefs():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    return jsonify({
        'notify_service': get_notify_service(ha_user_id),
        'channels': get_subscribed_channels(ha_user_id),
    })

@app.route('/api/notify/prefs', methods=['POST'])
def api_set_notify_prefs():
    # Same shape as /api/my-alias: the target is always the requester's
    # own HA user ID from the ingress headers, never taken from the
    # request body, so this can only ever change your own preference.
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    data = request.get_json(silent=True) or {}
    notify_service = (data.get('notify_service') or '').strip()
    channels = data.get('channels', [])
    if not isinstance(channels, list):
        channels = []
    if channels and not notify_service:
        return jsonify({'error': 'Choose a device before subscribing to any channels.'}), 400
    # Real HA service names (what the dropdown in Settings is actually
    # populated with) only ever look like this — anything else here
    # didn't come from that dropdown.
    if notify_service and not is_valid_notify_target(notify_service):
        return jsonify({'error': 'That device selection is not valid.'}), 400
    set_notify_service(ha_user_id, notify_service)
    set_subscribed_channels(ha_user_id, channels)
    return jsonify({'success': True})

@app.route('/api/notify/test', methods=['POST'])
def api_notify_test():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    data = request.get_json(silent=True) or {}
    notify_service = (data.get('notify_service') or '').strip()
    if not notify_service:
        return jsonify({'error': 'Choose a device first.'}), 400
    _, sender = resolve_ha_identity()
    ok, error = send_ha_notification(
        notify_service, 'Family Chat',
        f'Test notification for {sender or "you"} — this is what new messages will look like.'
    )
    if not ok:
        return jsonify({'error': error}), 503
    return jsonify({'success': True})

# --- Calendar ---
# Creates real events on Home Assistant's own calendars via
# calendar.create_event — the same ha_api_request() plumbing already
# used for notify.* calls, just a different service. No separate
# integration or credentials of its own.

def get_calendar_entities():
    """Every calendar.* entity currently registered in Home Assistant,
    with a friendly display name. This is the *complete*, unrestricted
    list — used for the Upcoming panel (viewing every calendar's events
    is a separate concern from which ones people can add to) and as the
    source get_addable_calendar_entities() filters down from. Don't use
    this directly to validate a submitted entity_id for creating an
    event — use get_addable_calendar_entities() for that, which is the
    one that respects an admin's restriction."""
    data, error = ha_api_request('GET', '/states')
    if error:
        return None, error
    registry_names = get_calendar_registry_names()
    calendars = []
    for state in data or []:
        entity_id = state.get('entity_id', '')
        if entity_id.startswith('calendar.'):
            attributes = state.get('attributes') or {}
            name = (
                registry_names.get(entity_id)
                or attributes.get('friendly_name')
                or entity_id
            )
            calendars.append({
                'entity_id': entity_id,
                'name': name,
                'can_create': calendar_can_create_events(attributes),
                'is_group': calendar_is_group(attributes),
            })
    calendars.sort(key=lambda c: c['name'].lower())
    return calendars, None

# Home Assistant 2026.11 composes entity names as "<device> <entity>"
# and plans to deprecate the friendly_name attribute, pointing templates
# at entity_name() and device_name() instead. The names are rendered
# through /api/template, but only on 2026.11 and later: entity_name()
# exists from 2026.4, and using it earlier would rename some calendars
# before Home Assistant's own dashboards do. Anything else (an older or
# unknown version, a failed render) keeps friendly_name exactly as before.
CALENDAR_NAMING_MIN_VERSION = (2026, 11)
CALENDAR_NAMES_TEMPLATE = (
    '{%- set ns = namespace(out=[]) -%}'
    '{%- for s in states.calendar -%}'
    '{%- set ns.out = ns.out + [{"entity_id": s.entity_id,'
    ' "entity": entity_name(s.entity_id),'
    ' "device": device_name(s.entity_id)}] -%}'
    '{%- endfor -%}'
    '{{ ns.out | to_json }}'
)

# After a failed render, wait this long before trying again, so a
# problem doesn't log a warning every time someone opens a calendar.
CALENDAR_NAMES_RETRY_SECONDS = 3600
_calendar_names_failed_at = None

def compose_entity_display_name(entity_name, device_name):
    """Mirror how Home Assistant 2026.11 shows an entity: the device name
    followed by the entity's own name. Returns None when there is
    nothing to go on, so the caller can fall back to friendly_name."""
    entity_name = (entity_name or '').strip()
    device_name = (device_name or '').strip()
    if not entity_name:
        return device_name or None
    if not device_name or entity_name == device_name:
        return entity_name
    # A name someone set by hand may already start with the device name.
    if entity_name.lower().startswith(device_name.lower() + ' '):
        return entity_name
    return f'{device_name} {entity_name}'

def get_calendar_registry_names():
    """{entity_id: display name} for every calendar Home Assistant can
    name the new way. Empty when that isn't possible, which callers
    treat as "use friendly_name"."""
    global _calendar_names_failed_at
    version = get_ha_version()
    if version is None or version < CALENDAR_NAMING_MIN_VERSION:
        return {}
    if (_calendar_names_failed_at is not None
            and time.monotonic() - _calendar_names_failed_at < CALENDAR_NAMES_RETRY_SECONDS):
        return {}
    data, error = ha_api_request('POST', '/template', {'template': CALENDAR_NAMES_TEMPLATE})
    if error or not isinstance(data, list):
        _calendar_names_failed_at = time.monotonic()
        return {}
    _calendar_names_failed_at = None
    names = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        entity_id = item.get('entity_id')
        name = compose_entity_display_name(item.get('entity'), item.get('device'))
        if isinstance(entity_id, str) and name:
            names[entity_id] = name
    return names

# Home Assistant's CalendarEntityFeature.CREATE_EVENT. Home Assistant
# itself refuses calendar.create_event on a calendar without it, such as
# a holiday calendar, a subscribed feed, or a calendar group.
CALENDAR_FEATURE_CREATE_EVENT = 1

def calendar_can_create_events(attributes):
    features = attributes.get('supported_features')
    return isinstance(features, int) and bool(features & CALENDAR_FEATURE_CREATE_EVENT)

def calendar_is_group(attributes):
    """A calendar group (new in Home Assistant 2026.11) shows the events of
    its member calendars, which it lists in its entity_id attribute."""
    members = attributes.get('entity_id')
    return isinstance(members, list) and any(
        isinstance(m, str) and m.startswith('calendar.') for m in members)

def get_allowed_calendar_ids():
    """None means no restriction has ever been configured — every real
    calendar is addable, which is what makes this an opt-in admin
    feature rather than something that silently breaks a fresh install
    until someone visits the admin panel. An empty list is different
    from None: that's an admin having explicitly unchecked everything,
    which is a valid (if unusual) choice to make and is honored as-is,
    not treated as "unset"."""
    raw = get_setting('allowed_calendars')
    if raw is None:
        return None
    try:
        return set(json.loads(raw))
    except (json.JSONDecodeError, TypeError):
        return None

def set_allowed_calendars(entity_ids):
    set_setting('allowed_calendars', json.dumps(sorted(set(entity_ids))))

def get_addable_calendar_entities():
    """Calendars people can actually create new events on — every
    calendar in Home Assistant that accepts new events (not a holiday
    calendar, a subscribed feed or a calendar group), unless an admin has restricted the list
    from the admin panel's Calendars tab, in which case only those
    remain. This is the one both the add-event dropdown and (more
    importantly) the server-side validation in
    api_create_calendar_event() should use — using the unrestricted
    get_calendar_entities() for validation would make the admin
    restriction purely cosmetic, since a crafted request could still
    name any real calendar."""
    calendars, error = get_calendar_entities()
    if error:
        return None, error
    calendars = [c for c in calendars if c['can_create']]
    allowed_ids = get_allowed_calendar_ids()
    if allowed_ids is None:
        return calendars, None
    return [c for c in calendars if c['entity_id'] in allowed_ids], None

@app.route('/api/calendars')
def api_calendars():
    calendars, error = get_addable_calendar_entities()
    if error:
        return jsonify({'error': error}), 503
    return jsonify({'calendars': calendars})

def get_calendar_events(entity_id, start_dt, end_dt):
    """Real events for one calendar between two datetimes, straight from
    Home Assistant's dedicated calendar REST endpoint (not the
    calendar.get_events *action* — that one's response doesn't include
    each event's uid, and the uid is exactly what makes attributing an
    event back to whoever added it through this app possible)."""
    params = urllib.parse.urlencode({
        'start': start_dt.strftime('%Y-%m-%dT%H:%M:%S'),
        'end': end_dt.strftime('%Y-%m-%dT%H:%M:%S'),
    })
    data, error = ha_api_request('GET', f'/calendars/{entity_id}?{params}')
    if error:
        return None, error
    return data or [], None

def find_event_uid(entity_id, title, all_day, start):
    """Looks a just-created event back up by querying a narrow window
    around its own start time and matching on title — the only reliable
    way to learn its uid, since calendar.create_event's own response
    doesn't include one. Best-effort: if nothing matches (a slightly
    unusual calendar integration, a timezone quirk, whatever), this
    simply returns None and the event just won't have an "added by"
    attribution later, same as any event added directly in HA."""
    try:
        if all_day:
            start_dt = datetime.strptime(start, '%Y-%m-%d')
            window_start = start_dt - timedelta(hours=12)
            window_end = start_dt + timedelta(days=2)
        else:
            start_dt = datetime.strptime(start, '%Y-%m-%d %H:%M:%S')
            window_start = start_dt - timedelta(minutes=2)
            window_end = start_dt + timedelta(minutes=2)
    except ValueError:
        return None

    events, error = get_calendar_events(entity_id, window_start, window_end)
    if error or not events:
        return None
    for event in events:
        if (event.get('summary') or '').strip() == title.strip():
            return event.get('uid')
    return None

def log_calendar_event_creation(uid, entity_id, user_id, user_name):
    if not uid:
        return
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''INSERT OR REPLACE INTO calendar_event_log
                 (uid, entity_id, created_by_id, created_by_name, created_at)
                 VALUES (?, ?, ?, ?, ?)''',
              (uid, entity_id, user_id, user_name, datetime.now().isoformat()))
    conn.commit()
    conn.close()

def get_event_creators(uids_by_entity):
    """Bulk-fetches {(uid, entity_id): created_by_name} for a batch of
    events at once — used when building the Upcoming panel, so it's one
    query for the whole list rather than one per event."""
    if not uids_by_entity:
        return {}
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    creators = {}
    for entity_id, uids in uids_by_entity.items():
        if not uids:
            continue
        placeholders = ','.join('?' * len(uids))
        c.execute(f'SELECT uid, created_by_name FROM calendar_event_log '
                  f'WHERE entity_id = ? AND uid IN ({placeholders})',
                  [entity_id] + list(uids))
        for uid, name in c.fetchall():
            creators[(uid, entity_id)] = name
    conn.close()
    return creators

@app.route('/api/calendar/upcoming')
def api_calendar_upcoming():
    """Everything on every Home Assistant calendar over the next 60
    days, aggregated into one list and sorted by when it actually
    happens — not by when it was posted in chat, and not limited to
    events that happened to come through this app at all. That's the
    whole point of this view versus just looking at a channel: it shows
    the real calendar, exactly as Home Assistant has it."""
    calendars, error = get_calendar_entities()
    if error:
        return jsonify({'error': error}), 503

    now = datetime.now()
    window_end = now + timedelta(days=60)
    uids_by_entity = {}
    all_events = []

    for cal in calendars:
        # A calendar group's events are its members' events, which are
        # listed under their own calendars already.
        if cal['is_group']:
            continue
        events, cal_error = get_calendar_events(cal['entity_id'], now, window_end)
        if cal_error:
            continue  # one misbehaving calendar shouldn't blank out all the others
        for event in events:
            start = event.get('start') or {}
            end = event.get('end') or {}
            all_day = 'date' in start
            start_value = start.get('date') or start.get('dateTime') or ''
            end_value = end.get('date') or end.get('dateTime') or ''
            uid = event.get('uid')
            all_events.append({
                'uid': uid,
                'entity_id': cal['entity_id'],
                'calendar_name': cal['name'],
                'title': event.get('summary') or 'Untitled event',
                'location': event.get('location') or '',
                'description': event.get('description') or '',
                'all_day': all_day,
                'start': start_value,
                'end': end_value,
            })
            if uid:
                uids_by_entity.setdefault(cal['entity_id'], []).append(uid)

    creators = get_event_creators(uids_by_entity)
    for event in all_events:
        event['added_by'] = creators.get((event['uid'], event['entity_id']))
        del event['uid']  # internal only, not needed client-side

    all_events.sort(key=lambda e: e['start'])
    return jsonify({'events': all_events[:25]})

@app.route('/api/calendar/create-event', methods=['POST'])
def api_create_calendar_event():
    ha_user_id = request.headers.get('X-Remote-User-Id')
    if not ha_user_id:
        return jsonify({'error': 'Not accessed through Home Assistant'}), 403
    _, sender = resolve_ha_identity()

    data = request.get_json(silent=True) or {}
    entity_id = (data.get('entity_id') or '').strip()
    title = (data.get('title') or '').strip()[:200]
    all_day = bool(data.get('all_day'))
    start = (data.get('start') or '').strip()
    end = (data.get('end') or '').strip()
    location = (data.get('location') or '').strip()[:200]
    description = (data.get('description') or '').strip()[:2000]
    channel = (data.get('channel') or '').strip()

    if not title:
        return jsonify({'error': 'Give the appointment a title.'}), 400
    if not start:
        return jsonify({'error': 'Choose a start date.' if all_day else 'Choose a start date and time.'}), 400

    # entity_id and channel are both validated against the real, current
    # lists rather than trusted as-is. Using get_addable_calendar_entities()
    # here specifically — not the unrestricted get_calendar_entities() —
    # is what actually enforces an admin's calendar restriction; using
    # the unrestricted list would make that restriction purely cosmetic,
    # since a crafted request could still name any real calendar.
    calendars, cal_error = get_addable_calendar_entities()
    if cal_error:
        return jsonify({'error': cal_error}), 503
    if entity_id not in {c['entity_id'] for c in calendars}:
        return jsonify({'error': 'Choose a valid calendar.'}), 400

    valid_channels = {c['slug'] for c in get_channels()}
    if channel not in valid_channels:
        channel = 'general'

    event_body = {'entity_id': entity_id, 'summary': title}
    if location:
        event_body['location'] = location
    if description:
        event_body['description'] = description

    if all_day:
        # HA's end date is exclusive (a single-day all-day event on
        # 2024-03-10 needs an end date of 2024-03-11) — if the form only
        # collected a start date (the common case: a one-day event), the
        # end is computed here rather than requiring the person to
        # understand and manually enter "the day after."
        if not end:
            try:
                start_date = datetime.strptime(start, '%Y-%m-%d')
                end = (start_date + timedelta(days=1)).strftime('%Y-%m-%d')
            except ValueError:
                return jsonify({'error': 'Invalid start date.'}), 400
        event_body['start_date'] = start
        event_body['end_date'] = end
    else:
        if not end:
            return jsonify({'error': 'Choose an end time.'}), 400
        event_body['start_date_time'] = start
        event_body['end_date_time'] = end

    _, error = ha_api_request('POST', '/services/calendar/create_event', event_body)
    if error:
        return jsonify({'error': error}), 503

    # Best-effort attribution — the event is already successfully
    # created in Home Assistant regardless of whether this lookup
    # succeeds, so nothing here should ever fail the request itself.
    uid = find_event_uid(entity_id, title, all_day, start)
    log_calendar_event_creation(uid, entity_id, ha_user_id, sender)

    # Posts the same way any other message does — saved, then broadcast
    # to whichever channel's room it belongs to — except this request
    # came in over plain HTTP, not an active socket connection, so it
    # uses socketio.emit() (the SocketIO instance's own method) rather
    # than the bare emit() imported from flask_socketio, which only
    # works from inside an actual @socketio.on(...) handler's request
    # context. content is a small JSON payload, not display text — the
    # client renders it as a card; see buildCalendarEventHtml() in
    # script.js. summarize_message_for_notification() and the search
    # endpoint both know how to turn this same payload into a plain-text
    # summary for contexts that can't render the card.
    #
    # entity_id/calendar_name/description are included so the details
    # modal (see openCalendarEventDetails() client-side) has something
    # to show beyond the card's own title/when/location — events posted
    # before this was added just won't have these fields, which the
    # modal handles by simply omitting that row rather than erroring.
    calendar_name = next((c['name'] for c in calendars if c['entity_id'] == entity_id), '')
    event_payload = {
        'title': title, 'all_day': all_day, 'start': start, 'end': end, 'location': location,
        'entity_id': entity_id, 'calendar_name': calendar_name, 'description': description,
    }
    msg_id = save_message(sender, json.dumps(event_payload), channel, 'calendar_event', sender_id=ha_user_id)
    socketio.emit('new_message', {
        'id': msg_id,
        'sender': sender,
        'sender_id': ha_user_id,
        'avatar_url': get_avatar(ha_user_id) if ha_user_id else None,
        'content': json.dumps(event_payload),
        'timestamp': datetime.now().isoformat(),
        'channel': channel,
        'type': 'calendar_event',
        'file': None,
        'reactions': {}
    }, room=channel)
    notify_message_subscribers(channel, sender, ha_user_id, json.dumps(event_payload), 'calendar_event', None)

    return jsonify({'success': True, 'channel': channel})

def log_socket_errors(handler):
    """Socket.IO event handlers don't go through Flask's normal error
    handling — an unhandled exception in one can otherwise just vanish
    with the client never knowing anything happened. This logs the full
    traceback and tells the client something went wrong, instead of a
    message silently failing to send."""
    @functools.wraps(handler)
    def wrapped(*args, **kwargs):
        try:
            return handler(*args, **kwargs)
        except Exception:
            logger.exception('Unhandled error in socket handler %s', handler.__name__)
            try:
                emit('server_error', {
                    'message': "That didn't go through — check the app log for details."
                })
            except Exception:
                pass
    return wrapped

@socketio.on('connect')
@log_socket_errors
def handle_connect(auth=None):
    logger.info('Client connected')

@socketio.on('join')
@log_socket_errors
def on_join(data):
    room = data.get('room', 'general')
    # Switching channels previously only ever *joined* the new room and
    # never left the old one — a session that visited every channel over
    # time would end up subscribed to all of them simultaneously, so
    # messages posted anywhere would land in whichever channel you
    # happened to be looking at. Every socket's own default room is its
    # sid, which must stay untouched; leave everything else before
    # joining the requested channel so a connection is only ever in the
    # one channel room it's actually viewing.
    for r in list(rooms()):
        if r != request.sid:
            leave_room(r)
    join_room(room)
    emit('joined', {'room': room})

def publish_message(sender, sender_id, content, channel, msg_type='text',
                    file_info=None, reply_to_id=None):
    """Save a message, broadcast it to everyone viewing the channel, and
    notify subscribers -- the whole path a message takes once it has been
    accepted. Shared by people typing in the chat (send_message, below) and
    by Home Assistant automations (see ha_bridge.py), so both get identical
    behavior: unread counts, @mentions, push notifications, link previews.
    Uses socketio.emit rather than the request-scoped emit(), because the
    Home Assistant path runs in a background task with no socket request.
    Returns the new message's id."""
    file_url = file_info.get('url') if file_info else None
    file_name = file_info.get('filename') if file_info else None
    file_size = file_info.get('size') if file_info else None
    mime_type = file_info.get('mime_type') if file_info else None
    
    msg_id = save_message(sender, content, channel, msg_type,
                         file_url, file_name, file_size, mime_type,
                         sender_id=sender_id, reply_to_id=reply_to_id)
    record_unread_mentions(channel, msg_id, content, msg_type, sender_id)

    # Read back the reply snapshot save_message() just built (if any)
    # rather than duplicating that lookup/summarization logic here —
    # this is the one message the sender's own client hasn't already
    # seen rendered locally, so the broadcast has to carry it.
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT reply_to_id, reply_to_sender, reply_to_summary FROM messages WHERE id = ?', (msg_id,))
    saved_reply_to_id, saved_reply_to_sender, saved_reply_to_summary = c.fetchone()
    conn.close()
    
    socketio.emit('new_message', {
        'id': msg_id,
        'sender': sender,
        'sender_id': sender_id,
        'avatar_url': get_avatar(sender_id) if sender_id else None,
        'content': content,
        'timestamp': datetime.now().isoformat(),
        'channel': channel,
        'type': msg_type,
        'file': file_info,
        'reactions': {},
        'reply_to_id': saved_reply_to_id,
        'reply_to_sender': saved_reply_to_sender,
        'reply_to_summary': saved_reply_to_summary,
    }, room=channel)

    # In-app delivery above has already happened — this reaches people
    # who subscribed to push notifications, whether or not the chat is
    # even open on their phone right now. Deliberately last: never let a
    # slow/failed notification delay the message actually showing up.
    notify_message_subscribers(channel, sender, sender_id, content, msg_type, file_info)

    # Same reasoning as the notification call just above — runs as a
    # background task specifically so fetching some external site never
    # delays the message itself showing up; queue_link_preview() emits
    # its own separate, follow-up event once (if) a preview is actually
    # found. Only ever attempted for plain text messages — a link
    # incidentally present in a calendar_event's JSON payload, for
    # instance, isn't the kind of thing this feature is for.
    if msg_type == 'text':
        socketio.start_background_task(queue_link_preview, msg_id, channel, content)
    return msg_id

# The only message types the send_message socket event may legitimately
# produce -- calendar_event messages are created solely by
# api_create_calendar_event(), a separate, already-validated REST route,
# never through this event.
ALLOWED_MESSAGE_TYPES = {'text', 'image', 'video', 'gif', 'file', 'voice'}

def is_giphy_url(url):
    """GIFs come from the GIPHY picker, so only GIPHY's own addresses are
    accepted. Any other address would be loaded by everyone who views the
    channel, which would let a hand-crafted message show any outside
    image and log the address of everyone who sees it."""
    if not isinstance(url, str):
        return False
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (parts.hostname or '').lower()
    return (parts.scheme == 'https' and not parts.username and not parts.password
            and (host == 'giphy.com' or host.endswith('.giphy.com')))

def validate_outgoing_file(msg_type, file_info):
    """A send_message socket payload is otherwise-untrusted client
    input. Before this existed, msg_type/file_info were stored and
    broadcast verbatim -- nothing stopped a hand-crafted socket event
    (bypassing /api/upload entirely, e.g. sent straight from a browser
    console) from claiming an arbitrary external URL was a file this
    server hosts. That's not just a data-integrity concern: a forged
    'file' message renders as a clickable, filename-and-size-labelled
    "shared file" card pointing at file.url, letting it disguise a
    phishing link as a legitimate attachment from a trusted family
    member; and the image/video render path interpolates file.url into
    an inline onclick handler, where a URL containing a quote and
    parentheses can break out of the JS string entity-encoding alone
    doesn't fully neutralize there. Requiring file.url to be a real,
    already-uploaded file closes both off at the source. gif is the one
    deliberate exception -- a GIF is always expected to point at GIPHY's
    own CDN, never anything this server hosts, matching how the picker
    already sends one. Returns an error string, or None if file_info is
    fine to store/broadcast as-is."""
    if msg_type not in ALLOWED_MESSAGE_TYPES:
        return 'Not a valid message type.'
    if msg_type == 'voice':
        mime_type = file_info.get('mime_type') if isinstance(file_info, dict) else None
        if not isinstance(mime_type, str) or not mime_type.startswith('audio/'):
            return 'Invalid voice message.'
    if not file_info:
        return None
    url = file_info.get('url') if isinstance(file_info, dict) else None
    if msg_type == 'gif':
        if not is_giphy_url(url):
            return 'Invalid GIF.'
        return None
    resolved = _resolve_upload_path(url) if isinstance(url, str) else None
    if not resolved or not resolved.is_file():
        return "That file wasn't found — try uploading it again."
    return None

@socketio.on('send_message')
@log_socket_errors
def handle_message(data):
    # Identity is resolved server-side from the Home Assistant ingress
    # headers, not taken from the client payload — otherwise anyone could
    # still claim to be a different family member by editing the socket
    # message, defeating the point of removing the manual picker.
    sender_id, sender = resolve_ha_identity()
    content = (data.get('content') or '').strip()
    channel = data.get('channel', 'general')
    msg_type = data.get('type', 'text')
    file_info = data.get('file', None)
    reply_to_id = data.get('reply_to_id')

    if not sender:
        logger.warning('send_message from a request with no resolvable HA identity (sender_id=%s)', sender_id)
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return

    # Validated against the real channels table, the same principle
    # move_message() and the Home Assistant bridge already apply to
    # their own channel field — unlike those, this was never checked
    # at all: a hand-crafted socket event (bypassing the UI entirely)
    # could store and broadcast a message under any string, including
    # one no real channel uses. Harmless on its own (there's no
    # per-channel access control a bogus channel would bypass), but it
    # left an orphan message sitting in the database under a channel
    # name that would never show up in the sidebar for anyone to see
    # or clean up.
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('SELECT 1 FROM channels WHERE slug = ?', (channel,))
    channel_is_real = c.fetchone() is not None
    conn.close()
    if not channel_is_real:
        emit('server_error', {'message': f'There is no channel "{channel}".'})
        return

    file_error = validate_outgoing_file(msg_type, file_info)
    if file_error:
        emit('server_error', {'message': file_error})
        return

    # Nothing previously capped message length — an unbounded socket
    # payload gets stored as-is and broadcast to everyone in the
    # channel, then re-fetched on every future page load by every
    # member, so this is both a storage-bloat and bandwidth concern, not
    # just a display one. Raised from an original 4000 to 20000 to
    # comfortably cover a real reported use case (pasting a whole
    # conversation copied from elsewhere) — still a generous ceiling
    # relative to anything resembling ordinary chat messages, not an
    # attempt to finely tune the exact right number. The message
    # textarea's own maxlength (see index.html) has to be kept in sync
    # with this — that HTML attribute is what a paste actually hits
    # first, silently truncating before content ever reaches this check
    # at all if the two numbers ever drift apart.
    if len(content) > 20000:
        emit('server_error', {'message': 'That message is too long (20,000 characters max).'})
        return
    if not content and not file_info:
        return

    publish_message(sender, sender_id, content, channel, msg_type, file_info, reply_to_id)

@socketio.on('typing')
@log_socket_errors
def handle_typing(data):
    channel = data.get('channel')
    sender_id, sender = resolve_ha_identity()
    if not channel or not sender_id:
        return
    # include_self=False -- the person typing already sees their own
    # composer; this is purely for everyone else's view of the channel.
    # No DB write at all (unlike every other event in this file) --
    # who's currently typing is inherently transient, ephemeral state
    # with nothing worth persisting past the next stop_typing/timeout.
    emit('typing', {'sender_id': sender_id, 'sender': sender}, room=channel, include_self=False)

@socketio.on('stop_typing')
@log_socket_errors
def handle_stop_typing(data):
    channel = data.get('channel')
    sender_id, _ = resolve_ha_identity()
    if not channel or not sender_id:
        return
    emit('stop_typing', {'sender_id': sender_id}, room=channel, include_self=False)

MAX_REACTION_LENGTH = 64

@socketio.on('add_reaction')
@log_socket_errors
def handle_reaction(data):
    message_id = data.get('message_id')
    emoji = data.get('emoji')
    requester_id, requester_name = resolve_ha_identity()

    if not (message_id and emoji and requester_id):
        return
    # A real reaction is one emoji or a :custom_emoji: name. Without a cap,
    # a hand-crafted event could store a huge string on every message.
    if not isinstance(emoji, str) or len(emoji) > MAX_REACTION_LENGTH:
        return

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()

    c.execute('SELECT channel FROM messages WHERE id = ?', (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return
    channel = row[0]

    # A reaction click is a toggle: clicking the same emoji you've
    # already placed on this message removes it again — this is what the
    # "active"/highlighted pill styling in the UI has always implied, but
    # the server previously just inserted a new row every time, so a
    # second click silently added a duplicate instead of un-reacting.
    #
    # Matched on the stable requester_id, not the display name — a
    # reaction used to be keyed purely by `user` (the resolved name),
    # and since a self-service alias has no uniqueness constraint,
    # anyone could set their alias to another family member's current
    # display name and then toggle/spoof *that person's* reactions
    # (removing one they genuinely placed, or adding one that renders as
    # theirs). Every other action here (delete/edit/move a message)
    # already avoided this exact trap by matching on sender_id instead
    # of the sender's name — this brings reactions in line with that.
    c.execute('SELECT id FROM reactions WHERE message_id = ? AND emoji = ? AND user_id = ?',
              (message_id, emoji, requester_id))
    existing = c.fetchone()
    if existing:
        c.execute('DELETE FROM reactions WHERE id = ?', (existing[0],))
        added = False
    else:
        c.execute('INSERT INTO reactions (message_id, emoji, user, user_id) VALUES (?, ?, ?, ?)',
                  (message_id, emoji, requester_name, requester_id))
        added = True
    conn.commit()
    conn.close()

    emit('reaction_updated', {
        'message_id': message_id,
        'emoji': emoji,
        'user': requester_name,
        'added': added
    }, room=channel)

POLL_MAX_QUESTION_LENGTH = 300
POLL_MAX_OPTION_LENGTH = 100
POLL_MAX_OPTIONS = 10

def validate_poll(data):
    """Returns (poll_payload, error) from an untrusted create_poll event."""
    question = data.get('question')
    question = question.strip() if isinstance(question, str) else ''
    raw_options = data.get('options')
    options = []
    seen = set()
    for option in raw_options if isinstance(raw_options, list) else []:
        if not isinstance(option, str) or not option.strip():
            continue
        option = option.strip()
        if option.lower() in seen:
            continue
        seen.add(option.lower())
        options.append(option)

    if not question:
        return None, 'Give the poll a question.'
    if len(question) > POLL_MAX_QUESTION_LENGTH:
        return None, f'Keep the question under {POLL_MAX_QUESTION_LENGTH} characters.'
    if len(options) < 2:
        return None, 'A poll needs at least two different options.'
    if len(options) > POLL_MAX_OPTIONS:
        return None, f'A poll can have at most {POLL_MAX_OPTIONS} options.'
    if any(len(o) > POLL_MAX_OPTION_LENGTH for o in options):
        return None, f'Keep each option under {POLL_MAX_OPTION_LENGTH} characters.'
    return {'question': question, 'options': options, 'multiple': data.get('multiple') is True}, None

@socketio.on('create_poll')
@log_socket_errors
def handle_create_poll(data):
    sender_id, sender = resolve_ha_identity()
    if not sender:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return
    data = data if isinstance(data, dict) else {}
    channel = data.get('channel')
    if channel not in {c['slug'] for c in get_channels()}:
        emit('server_error', {'message': f'There is no channel "{channel}".'})
        return
    poll, error = validate_poll(data)
    if error:
        emit('server_error', {'message': error})
        return
    # ensure_ascii=False keeps non-English questions searchable, since
    # /api/search matches against the stored content.
    publish_message(sender, sender_id, json.dumps(poll, ensure_ascii=False), channel, 'poll')

@socketio.on('poll_vote')
@log_socket_errors
def handle_poll_vote(data):
    voter_id, voter_name = resolve_ha_identity()
    if not voter_id:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return
    data = data if isinstance(data, dict) else {}
    try:
        message_id = int(data.get('message_id'))
        option_index = int(data.get('option_index'))
    except (TypeError, ValueError):
        return

    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute("SELECT channel, content FROM messages WHERE id = ? AND message_type = 'poll'", (message_id,))
    row = c.fetchone()
    if not row:
        conn.close()
        return
    channel, content = row
    try:
        poll = json.loads(content)
        option_count = len(poll['options'])
    except (json.JSONDecodeError, TypeError, KeyError):
        conn.close()
        return
    if not 0 <= option_index < option_count:
        conn.close()
        return

    # Clicking an option you already picked takes the vote back. On a
    # single-answer poll, picking a different option moves your vote.
    c.execute('SELECT option_index FROM poll_votes WHERE message_id = ? AND user_id = ?', (message_id, voter_id))
    current = {r[0] for r in c.fetchall()}
    if option_index in current:
        c.execute('DELETE FROM poll_votes WHERE message_id = ? AND user_id = ? AND option_index = ?',
                  (message_id, voter_id, option_index))
    else:
        if not poll.get('multiple'):
            c.execute('DELETE FROM poll_votes WHERE message_id = ? AND user_id = ?', (message_id, voter_id))
        c.execute('INSERT INTO poll_votes (message_id, option_index, user_id, user_name, voted_at) VALUES (?, ?, ?, ?, ?)',
                  (message_id, option_index, voter_id, voter_name or 'Someone', datetime.now().isoformat()))
    conn.commit()
    votes = get_poll_votes(c, [message_id]).get(message_id, {})
    conn.close()

    emit('poll_updated', {'message_id': message_id, 'votes': votes}, room=channel)

@socketio.on('delete_message')
@log_socket_errors
def handle_delete_message(data):
    message_id = data.get('message_id')
    requester_id, requester_name = resolve_ha_identity()
    admin_session = is_admin_session()
    owner_flag = is_owner(requester_id)
    can_manage = admin_session or owner_flag
    privileged_role = 'admin' if admin_session else ('owner' if owner_flag else None)

    if not message_id:
        return
    if not requester_id and not can_manage:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return

    channel, error = delete_message(message_id, requester_id, can_manage,
                                     requester_name or 'Admin', privileged_role)
    if error:
        emit('server_error', {'message': error})
        return

    emit('message_deleted', {'message_id': message_id}, room=channel)

@socketio.on('edit_message')
@log_socket_errors
def handle_edit_message(data):
    message_id = data.get('message_id')
    # Same reasoning as send_message() — identity comes from the
    # server-resolved HA session, never trusted from the client payload,
    # so nobody can edit a message by simply claiming a different
    # sender_id in the socket call.
    requester_id, requester_name = resolve_ha_identity()
    new_content = (data.get('content') or '').strip()

    if not message_id:
        return
    if not requester_id:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return
    # An edit that empties a message out isn't treated as an implicit
    # delete — that's what the delete button is already for, and
    # silently repurposing an empty edit to do the same thing would be
    # surprising, undocumented behavior nobody asked for.
    if not new_content:
        emit('server_error', {'message': "A message can't be edited down to nothing — delete it instead if that's the goal."})
        return
    # Same ceiling as a brand new message (see send_message()) — kept
    # in sync with it rather than introducing a second, separate limit
    # that could quietly drift out of step with the composer's own
    # maxlength.
    if len(new_content) > 20000:
        emit('server_error', {'message': 'That message is too long (20,000 characters max).'})
        return

    channel, error = edit_message(message_id, requester_id, new_content)
    if error:
        emit('server_error', {'message': error})
        return

    edited_at = datetime.now().isoformat()
    emit('message_edited', {
        'message_id': message_id,
        'content': new_content,
        'edited_at': edited_at,
    }, room=channel)

    # Same reasoning as send_message()'s own call — runs as a background
    # task so fetching some external site never delays the edit itself
    # taking effect, and queue_link_preview() emits its own follow-up
    # event once (if) a preview is found for whatever the message says
    # now. The stale preview from before the edit was already cleared
    # by edit_message() itself.
    socketio.start_background_task(queue_link_preview, message_id, channel, new_content)

@socketio.on('move_message')
@log_socket_errors
def handle_move_message(data):
    message_id = data.get('message_id')
    new_channel = (data.get('channel') or '').strip()
    requester_id, requester_name = resolve_ha_identity()
    admin_session = is_admin_session()
    owner_flag = is_owner(requester_id)
    can_manage = admin_session or owner_flag
    privileged_role = 'admin' if admin_session else ('owner' if owner_flag else None)

    if not message_id or not new_channel:
        return
    if not requester_id and not can_manage:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return

    old_channel, moved_channel, error = move_message(message_id, requester_id, can_manage, new_channel,
                                                       requester_name or 'Admin', privileged_role)
    if error:
        emit('server_error', {'message': error})
        return
    if old_channel == moved_channel:
        # Already there -- nothing changed, nothing to broadcast.
        return

    # Two separate broadcasts, not one -- old_channel and moved_channel
    # are two different socket rooms with (generally) different people
    # actually looking at them. Whoever's viewing old_channel needs the
    # message to disappear from their view; whoever's viewing
    # moved_channel needs it to appear in theirs. Someone viewing
    # neither doesn't hear about it live at all -- they'll simply see it
    # in its new channel next time they open that channel, same as any
    # message sent while they weren't looking.
    emit('message_removed', {'message_id': message_id}, room=old_channel)

    message = get_message_by_id(message_id)
    if message:
        emit('message_moved_in', message, room=moved_channel)

@socketio.on('pin_message')
@log_socket_errors
def handle_pin_message(data):
    message_id = data.get('message_id')
    requester_id, requester_name = resolve_ha_identity()

    if not message_id:
        return
    if not requester_id:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return

    channel, error = pin_message(message_id, requester_id, requester_name)
    if error:
        emit('server_error', {'message': error})
        return

    emit('message_pinned', {'message_id': message_id, 'pinned_by': requester_name}, room=channel)

@socketio.on('unpin_message')
@log_socket_errors
def handle_unpin_message(data):
    message_id = data.get('message_id')
    requester_id, _ = resolve_ha_identity()

    if not message_id:
        return
    if not requester_id:
        emit('server_error', {'message': "Couldn't identify you as a Home Assistant user — try reloading the page."})
        return

    channel, error = unpin_message(message_id)
    if error:
        emit('server_error', {'message': error})
        return
    if not channel:
        # Wasn't pinned in the first place -- nothing changed, nothing
        # to broadcast (same "already in this state" no-op as move_message()).
        return

    emit('message_unpinned', {'message_id': message_id}, room=channel)

# --- Home Assistant -> Family Chat (see ha_bridge.py for the full picture) ---

def post_from_home_assistant(sender, content, channel):
    """One message from an automation, posted through the same path as a
    person's message, under the fixed bot sender id."""
    return publish_message(sender, ha_bridge.BOT_SENDER_ID, content, channel)

def report_bridge_result(result):
    """Tell Home Assistant how a post went, as an event, so a failure shows
    up in the automation's trace rather than only in this app's log."""
    _, error = ha_api_request('POST', f'/events/{ha_bridge.RESULT_EVENT}', result)
    if error:
        logger.warning('Could not report a Home Assistant post result: %s', error)

def start_ha_event_bridge():
    if not SUPERVISOR_TOKEN:
        logger.info('Home Assistant event bridge not started: no SUPERVISOR_TOKEN '
                    '(needs "homeassistant_api: true" and a Rebuild).')
        return
    bridge = ha_bridge.EventBridge(
        token=SUPERVISOR_TOKEN,
        ws_url=HA_WS_URL,
        get_channels=get_channels,
        post_message=post_from_home_assistant,
        report_result=report_bridge_result,
        spawn=socketio.start_background_task,
        sleep=eventlet.sleep,
    )
    socketio.start_background_task(bridge.run_forever)

if __name__ == '__main__':
    init_db()
    start_ha_event_bridge()
    socketio.run(app, host='0.0.0.0', port=8099, debug=False)
