# Changelog

## 2.58.2

### Changed
- **Jumping to a message has no limit on how far back it can go, and is quick however far back that is.** Clicking a search result or a pinned message now loads just the 30 messages before and after it, instead of everything from it to the newest. Scroll up or down from there and more load as you go. 2.58.1 could only reach 1,000 messages back and took a few seconds that far back on a phone.
- **While you're looking at older messages after a jump**, new messages from others don't appear in the middle of what you're reading. They're counted on the scroll-to-bottom button, which takes you to the newest messages. If you send a message yourself, the chat goes to the newest so you can see it.

### Fixed
- **Tapping the quote in a reply takes you to the original message, however far back it is.** It used to do nothing at all if the original was older than the newest 100 messages.
- **Jumps follow a message that's been moved.** If the original of a reply, a search result or a pinned message has since been moved to another channel, the jump goes to that channel instead of saying it couldn't be found.
- **Loading older messages could skip or repeat a message moved in from another channel.** Pages now follow the same order the chat is shown in.

## 2.58.1

### Fixed
- **Search results take you to the message.** Only the newest 100 messages of a channel are loaded when you open it, so clicking a search result for anything older found nothing and left you at the bottom of the chat. Clicking a result now loads the channel back to that message, scrolls to it and highlights it, in whichever channel it's in. Results from up to 1,000 messages back can be reached; for anything older, or a message that's been deleted, you're told it couldn't be found instead of being dropped at the bottom.
- **Pinned messages too.** Clicking an older pinned message had the same problem, and it's fixed the same way.

## 2.58.0

### Added
- **An optional Christmas theme.** Turn it on in Settings → Profile → Appearance. It adds pine-green and cream colors over your dark or light theme, a string of twinkling lights along the top of the chat and channel list, a 🎄 by the chat's name, and gently falling snow. Snow has its own switch if you'd like the colors without it, and it never gets in the way of tapping messages or buttons.
- It's a choice for each person on each device. Turning it on for yourself on the family tablet doesn't turn it on for anyone else who uses the tablet.
- If your device is set to reduce motion, the snow and the twinkling are left out and the colors and lights stay.

## 2.57.1

### Fixed
- **You can zoom into images on your phone.** The full-size image viewer had no zoom of its own, and the Home Assistant app turns off pinch-to-zoom for pages by default, so photos couldn't be zoomed at all. The viewer now has its own zoom: pinch to zoom up to 5×, double-tap to zoom in on a spot or back out, and drag to move around a zoomed photo. On a computer, use the mouse wheel or trackpad pinch, double-click, and drag.

### Changed
- **Tapping the photo itself no longer closes the viewer**, so a tap meant for zooming doesn't close it by accident. Tap the dark area around the photo, the × button, or press Escape on a computer.
- The × button has a darker background so it stays visible over a zoomed-in photo.

## 2.57.0

Updates for Home Assistant 2026.11, from its final release notes.

### Added
- **Notify entities can receive notifications.** Settings → Notifications now lists notify entities by name under "Notification entities", alongside phones and other `notify` services. Home Assistant 2026.11 removed the legacy Telegram notify services, and Telegram bot chats are their replacement. Discord channels became notify entities in the same release. They're sent with `notify.send_message`, which only takes a title and a message, so tapping one doesn't open the chat.
- **A warning when your notification device is gone.** If the device you chose no longer exists in Home Assistant (a removed phone, or a legacy Telegram service after updating to 2026.11), Settings says so and asks you to choose another. Before, it quietly showed "Choose a device…" while notifications failed.

### Fixed
- **Calendar groups don't list events twice.** Home Assistant 2026.11 can combine calendars into a group, which repeats its members' events. The Upcoming panel now skips groups, so each event shows once, under its own calendar.
- **Only calendars that accept new events are offered when adding an event.** Holiday calendars, subscribed feeds and calendar groups don't take new events, and Home Assistant refused them with an error. They're now left out of the add-event list, and shown greyed out in the admin panel's Calendars tab.

### Changed
- **README:** brought up to date with versions 2.56.0 to 2.57.0, a new "Home Assistant 2026.11" section, a new screenshot, and a correction: YouTube links show a title and thumbnail, not an embedded player.

## 2.56.3

### Fixed
- **YouTube channel and live links get a preview.** Previews for YouTube links came only from YouTube's oEmbed service, which only works for video links. A channel link or a channel's live link (like the "just went live" posts from Home Assistant) always failed. Family Chat now reads the YouTube page itself when oEmbed can't help. If the channel is live, the preview shows the stream's title and thumbnail, and the card still opens the link that was posted. If not, it shows the channel's name and picture.
- **A failed preview no longer says "Request timed out".** It said that for every failure, including a site refusing the request or a page with nothing to preview. It now says "No preview available".

### Security
- **A linked web page could freeze the chat for everyone.** Reading a page's preview tags took time that grew with the square of the page's size on crafted pages. A hostile 64 KB page held the server for over six seconds, and the server handles everyone's connections on one thread. Preview tags are now read with a scanner whose time grows only in step with the page's size: a hostile 1 MB page takes about a tenth of a second.

## 2.56.2

### Fixed
- **Adding a reaction to the last message no longer hides it behind the message box.** The reaction row made the message taller without scrolling the chat, so it ended up underneath the box you type in. If you're at the bottom of the chat, it now stays at the bottom when a message changes size from a reaction, a poll vote, an edit, or being pinned. If you've scrolled up to read older messages, your place is kept.

## 2.56.1

### Changed
- **Calendar names follow Home Assistant 2026.11's new entity naming.** Home Assistant 2026.11 names an entity by its device name followed by the entity's own name, and plans to retire the `friendly_name` attribute that Family Chat used for calendar names. On 2026.11 and later, calendar pickers, the Upcoming panel and the admin Calendars tab get names from Home Assistant's `entity_name()` and `device_name()`, so they match what Home Assistant's own dashboards show. A calendar that is the main entity of its device shows just the device name.

### Notes
- Nothing changes before Home Assistant 2026.11. Earlier versions, or a version Family Chat can't read, keep the `friendly_name` names exactly as before. The version is checked again every hour, so the new names appear after you update Home Assistant without restarting Family Chat.
- Some calendar names may change on 2026.11 even if you don't rename anything, the same way they change on Home Assistant's own dashboards.
- Saved calendar settings use entity IDs, which don't change.
- Notification links use the same hourly version check. Before, the version was read once, so an update to 2026.2 or later needed a Family Chat restart to switch links to the new app page.

## 2.56.0

### Security
Fixes from a full security review. Details are in SECURITY.md.
- **Only Home Assistant can connect to the app now.** Other apps on Home Assistant's internal network could connect to Family Chat directly and claim to be any family member, including the server owner. Every connection that doesn't come from Home Assistant's ingress proxy is now refused, as Home Assistant's developer docs require.
- **Deleting a message no longer deletes a file someone else is still using.** A message could point at another person's photo, avatar or custom emoji, and deleting that message deleted the file too.
- **Admin login is off until an admin password is set.** The default `changeme` (or an empty password) no longer logs anyone in. The admin page says how to set a password. Admin sessions now end when the app restarts, which a password change requires, so changing the password logs out everyone already logged in as admin.
- **GIF messages must come from GIPHY.** A hand-crafted message could show an image from any website, which would learn the address of everyone who viewed it.
- **Reactions are limited to 64 characters**, so a hand-crafted reaction can't store a huge string.
- **Two uploads with the same file name in the same second no longer overwrite each other.** This can happen when two people paste screenshots at the same moment.

### Upgrade notes
- If the admin password is still `changeme`, set a new one in the app's Configuration tab and restart the app to use the admin panel. The server owner's moderation tools don't need it.
- Admins need to log in again after each restart or update of the app.

## 2.55.1

### Changed
- **"Where am I?" now shows the map over the chat instead of switching to Home Assistant's Map page.** It opens Home Assistant's location window for that person, which includes a map of where they are, right on top of Family Chat. Closing it puts you straight back in the conversation. On Home Assistant 2026.2 and later the chat isn't reloaded. On older versions the page reloads once with the window open. If the chat is opened outside Home Assistant, the button still opens Home Assistant's map in a new tab.

### Notes
- Tested against a stand-in for Home Assistant's app page, including the older-version behavior. Not yet tried on a real install, so it's worth checking how the window fits on a phone.

## 2.55.0

### Added
- **Profile details.** Settings → Profile has three new, optional fields: birthdate, anniversary date and phone number. Clear a field and save to stop sharing it. Dates can't be in the future, and a phone number can only contain digits, spaces, `( ) - .` and a leading `+`.
- **Profile cards.** Clicking someone's name in the chat (or the avatar next to it) opens a card over the chat with their photo, name and whatever they've shared. The phone number is a tap-to-call link. If they haven't shared anything, the card says so. It closes with ×, Escape, a click elsewhere, or switching channels.
- **"Where am I?"** If a person in Home Assistant is linked to someone's Home Assistant login and has a tracked device or a GPS position, their card has a "Where am I?" button. It opens the Home Assistant map with that person's location window on top. Home Assistant's own access rules apply there, as on any other page.

### Notes
- Anything shared in these fields is visible to everyone in the chat, which the Settings page says next to the fields.
- On Home Assistant 2026.2 and later, the map opens inside the Home Assistant window without reloading it. On older versions, the whole Home Assistant page goes to the map instead. Only the newer path was tested against a stand-in for Home Assistant's app page; the older one wasn't tested on a real install.
- Who is linked to which person is looked up from Home Assistant at most once a minute, so a newly linked device can take up to a minute to show its button.
- 12 new automated tests cover the field checks, saving only ever changing your own profile, clearing, the card's data and the person lookup. All 79 tests pass.

## 2.54.0

### Added
- **Drag a file onto the chat to share it.** While you drag a file over the chat, a "Drop to share in #channel" box shows where it will go. Dropping it opens the same preview-and-caption dialog as the 📎 button and pasting a screenshot, with the same file-type and size limits. One file at a time: if you drop several, a note says so and the first one is shared.
- A file dropped anywhere on the page is no longer opened by the browser itself, which used to navigate away from the chat. While a dialog such as Settings is open, dropped files are ignored, so nothing is shared by surprise.

## 2.53.0

### Changed
- **The channel list in Settings → Channels now works like the admin panel's: drag and drop.** Channels are grouped under their categories. The server owner, or anyone signed into the admin panel, can grab a channel by its ⠿ handle and drop it anywhere, within its category or into another one. This replaces the one-step ▲▼ buttons, and works with touch as well as a mouse. Everyone else sees the same grouped list, read-only. Categories still reorder with ▲▼, as in the admin panel. The sidebar updates right after a drop.
- Both pages now share one copy of the drag-and-drop code and styles, so they can't drift apart.

### Fixed
- Saving a new channel order now rejects a list that names the same channel twice. Before, that could slip past the check that every channel is accounted for.

### Removed
- The old one-step channel move endpoints (`/api/channels/move`, `/admin/channels/move`), which nothing uses any more. The admin-only `/admin/channels/reorder` is replaced by `/api/channels/reorder`, which the server owner can also use.

### Notes
- 5 new tests cover who can reorder (owner and admins yes, others no), moving a channel into another category, and rejecting stale, unknown or duplicated channel lists. All 67 tests pass. Tested in a browser with mouse and touch, in Settings and in the admin panel.

## 2.52.2

### Fixed
- **Message previews showed raw formatting marks**, like `**Saturday**` or `` `sunscreen` ``. They're now plain text, with list items as `• item`, in:
  - the quote on a reply and the "Replying to…" bar above the message box
  - push notifications
  - the 📌 pinned messages list
  - the admin Activity log

  Marks are removed exactly where a message would hide them, so `snake_case`, `5*3*2` and links are left as typed. Older replies, pins and Activity log entries are cleaned up too.

### Security
- **A specially crafted message could make the chat or the server slow to a crawl.** Some of the formatting patterns (lists, bold, italic) could match the same text in many ways, so a long message full of spaces or unclosed `*`/`_` marks took time that grew with the square of its length. Measured on a 20,000-character message:
  - up to 170ms in the browser for each message shown
  - up to 1.2 seconds on the server for each notification, pin list or Activity log that summarized it, stalling the server for everyone

  The same happened with a link followed by thousands of `)` or `]`, in the link-trimming code that link previews have always used. Each pattern now has only one way to match, and those cases take 1–4ms. GitHub's CodeQL scan flagged the list patterns. The others were found by timing worst-case messages after that.
- One visible side effect: bold text can't contain `**`, and italic text can't contain its own marker. So `_snake_case_` is no longer shown in italics as a whole. `**bold *italic* inside**` still works.

### Notes
- The server has its own copy of the browser's mark-removal rules, for notifications, pins and the Activity log. A check across 13 sample messages gave identical results in both. 4 new automated tests cover the server side; all 60 tests pass.

## 2.52.1

### Fixed
- **Tapping a notification showed "Unable to connect to Home Assistant" instead of opening the chat.** Notifications linked to `/hassio/ingress/<app>`, a page Home Assistant removed in 2026.2 along with the old Supervisor panel. Apps now open at `/app/<app>`. Notifications now link to `/app/<app>/channel/<channel>`, and the chat opens straight to the channel the message was posted in. On versions before 2026.2 the old link is still used, which opens the chat on its usual channel.
- **Tapping a notification on an iPhone didn't open the chat at all.** Only Android's `clickAction` field was set; the iPhone Companion App reads `url`. Both are set now.

### Notes
- Home Assistant passes the `/channel/<channel>` part of the address to the app inside its page. The chat then switches channel and resets the address to the plain app page, so a reload, or rotating the phone, doesn't keep pulling you back to that channel.
- Tested against a stand-in for Home Assistant's app page that behaves like its current frontend code, plus 6 new automated tests for the link and the notification data. It hasn't been tested on a real phone yet.

## 2.52.0

### Added
- **Polls.** A new 📊 button in the message bar opens a small form: a question, 2–10 options, and an "Allow more than one answer" switch. Everyone in the channel can vote by tapping an option. Votes update live for everyone, each option shows its count, a bar for its share of voters and who picked it, and your own picks are marked. Tapping an option you already picked takes the vote back; on a one-answer poll, tapping a different option moves your vote. Polls can be pinned, moved to another channel (votes go with them) and deleted (votes are deleted with them). A poll shows as "📊 Poll: question" in notifications, search, replies, the pinned list and the admin Activity log.
- **Voice messages.** Hold the new 🎤 button to record, let go to send. Slide your finger (or mouse) well away from the button before letting go to cancel. A quick tap shows a "hold to record" hint instead of sending, and recordings stop and send on their own after 5 minutes. Voice messages play inline, and starting one pauses any other that's playing.
- **Basic message formatting:** `**bold**`, `*italic*` or `_italic_`, `` `inline code` ``, ``` fenced code blocks, and lists (lines starting with `- ` or `1. `). Formatting markers have to sit at word boundaries, so `snake_case`, `5*3*2` and custom emoji names like `:smug_face:` are left alone, and links, @mentions and phone numbers still work inside formatted text. Text inside code is shown exactly as typed. Editing a message shows the original markers again.
- **Unsent drafts are kept per channel.** Text you've typed but not sent now stays with its channel when you switch away, comes back when you return, and survives a reload. Previously the text stayed in the box and followed you into whichever channel you opened next. Drafts are stored in the browser, separately for each person signed in on it, and are cleared once sent.

### Fixed
- **The "is typing…" indicator pushed the newest message out of view.** When it appeared it added a row above the message box, shrinking the message list. It now sits in the empty space just below the message box, so nothing moves when it appears.
- **Every "page not found" or "method not allowed" response was reported as a 500 server error**, with a traceback in the log, because the catch-all error handler also caught Flask's normal HTTP errors. Those now return their real status codes.
- Restoring a backup made by an older version now adds any missing database tables right away, instead of on the next restart.
- A link wrapped in bold (`**https://…**`) no longer includes the asterisks in the link or its preview.
- **The light theme showed sender names, the "Welcome to #channel" heading and other headings as white text on a white background.** It never overrode the dark theme's near-white text colors. It now sets dark values for them, plus lighter selected/hover backgrounds for the channel list. The dark theme is unchanged.

### Notes
- **Voice messages need Home Assistant to be opened over HTTPS** (for example through Home Assistant Cloud, or with your own certificate). Browsers only allow microphone access on secure connections, so on a plain `http://` address the 🎤 button explains this instead of recording. The Home Assistant companion app also needs microphone permission. Recording was tested in Chromium with a simulated microphone, including press-and-hold on a phone-sized touch screen. It hasn't been tested on a real iPhone or Android phone yet.
- Android phones and desktop browsers record WebM audio; iPhones record M4A. Older iPhones and iPads may not be able to play WebM recordings.
- The message bar can now hold up to seven buttons. Spacing tightens on narrow screens so they all fit on a 320px-wide phone.
- 11 new automated tests cover poll validation, voting (moving, taking back and multiple-answer votes, ignored invalid votes, cleanup on delete), voice-message validation and the new summaries. All 50 tests pass.

## 2.51.1

### Security
- **DNS-rebinding bypass of the link-preview fetcher's SSRF protection.** The 2.45.1 fix validated a pasted URL's hostname once before fetching, but the actual HTTP connection re-resolved that same hostname independently — a window an attacker's own nameserver could exploit by answering the two lookups differently (a public IP for the validation check, then an internal/loopback/link-local address for the real connection moments later), reaching an otherwise-unreachable internal service the same way the original redirect-based SSRF did. The fetcher now resolves a hostname exactly once and pins the real connection to that validated address, while still presenting and verifying the original hostname for TLS — closing the gap structurally rather than by re-checking faster.
- **A crafted backup file could trigger a decompression bomb during restore.** `/admin/import` extracted an uploaded zip without first checking how large it would actually be once decompressed, or how many entries it contained — a file that's tiny on disk but declares an enormous uncompressed size (or an enormous number of entries) could exhaust disk space or memory during `extractall()`. The declared total uncompressed size and entry count are now checked against generous ceilings before any extraction happens, rejecting anything implausible for a real backup with a clear error instead of attempting the extraction.
- **A hand-crafted `send_message` socket event could store a message under a channel that doesn't exist.** Every other way of changing a message's channel already validates it against the real channels table; this path never did, letting a forged socket call (bypassing the UI) leave an orphaned message under an arbitrary channel name that would never appear in anyone's sidebar to find or clean up. The channel is now validated the same way before the message is stored.
- **`/admin/export`'s backup download was reachable via a plain GET**, which `SESSION_COOKIE_SAMESITE=Lax` doesn't protect against the way it does a POST — a cross-site top-level navigation (an attacker's page redirecting or linking a logged-in admin to it) could still trigger a download. It's now POST-only, triggered by a real form submission the same way every other state-changing admin action already works, closing that residual CSRF gap.
- **Added `X-Content-Type-Options: nosniff`** to every response, a cheap, safe hardening measure against content-type sniffing. `X-Frame-Options`/CSP `frame-ancestors` were deliberately not added — this app is only ever meant to be framed inside Home Assistant's own ingress iframe, and either header risks breaking that legitimate embedding.

### Notes
- All five fixes were found by a full application security review and independently re-verified with live tests against the real server before being applied. The DNS-rebinding fix in particular was verified at three levels: a direct fetch to a loopback address is blocked, a malicious redirect from an allowed-looking external host to a disallowed internal one is blocked while legitimate redirects still work, and — most directly — a successful fetch triggers exactly one hostname resolution, proving the connection itself never gets a second chance to see a different answer. The decompression-bomb guard was verified against a zip crafted to declare a 24 GiB uncompressed total (and separately, 100,001 entries) while weighing under a kilobyte on disk, confirmed rejected, alongside a real exported backup confirmed to still import cleanly with no false positive. All 39 pre-existing automated tests still pass unchanged.

## 2.51.0

### Added
- **Channels in the admin panel can now be reordered by drag-and-drop**, replacing the old one-step-at-a-time ▲▼ buttons. Grab a channel by its ⠿ handle to drop it anywhere — within its own category to reorder, or into a different category entirely to move it there in the same motion. Works with touch as well as a mouse (built on pointer events rather than the browser's native drag-and-drop, which has a long history of being unreliable on touchscreens), since this panel gets opened from a phone over ingress as often as a desktop. Categories themselves still reorder with the ▲▼ buttons, since only channels can move *between* groups — the part a drag gesture actually earns its keep over a button for.

### Fixed
- The mobile "can't tap reply/emoji" report from the last couple of releases turned out to be neither of the two fixes shipped for it — it was the Home Assistant companion app's own WebView cache on that specific phone, serving old JS/CSS from before this session's mobile fixes even after the add-on itself was rebuilt. Confirmed resolved after clearing the app's cache on-device. 2.50.5 and 2.50.6's actual fixes (iOS tap dispatch, double-tap-zoom gesture conflict) are still real, correct fixes for their respective platforms — they just weren't what this particular report was hitting.

## 2.50.6

### Fixed
- **2.50.5 didn't fix the actual report — it targeted the wrong platform.** The follow-up came from a Samsung Galaxy S24: the action bar *does* open on tap now, but the buttons inside it (Reply, emoji, etc.) still don't respond. That's a different, Android-shaped version of the same class of bug: tapping a message to open the bar, then tapping a button inside it, is two taps landing close together in both time and position — exactly what a mobile browser's double-tap-to-zoom gesture recognizer looks for, and with nothing telling it otherwise, the second tap can get captured as half of a zoom gesture instead of firing as an ordinary click. `touch-action: manipulation` on both the message and each action button tells the browser this is tap/pan-only, never double-tap-zoom, so a tap always resolves immediately instead of waiting to see if a second one completes a gesture. 2.50.5's iOS fix stays in place alongside it — a real, separate iOS quirk, just not what this particular report turned out to be hitting.
- **Caveat:** this is reasoned from a well-documented mobile browser gesture-conflict pattern, not reproduced directly — the sandbox this was built in can't fully simulate a real touchscreen's double-tap-zoom gesture recognition the way an actual device does. Please confirm on the Galaxy S24 (and ideally one other device) before considering this closed.

## 2.50.5

### Fixed
- **On mobile, the reply/emoji/pin action buttons on a message couldn't be tapped at all.** Opening them is a tap on the message itself, handled by a delegated click listener — but iOS WebKit (Safari and the Home Assistant iOS companion app) only dispatches a synthetic `click` for a tap on an otherwise plain, non-interactive element like a message if it looks clickable to begin with, in practice meaning it needs its own `cursor: pointer`. `.message` had none, so that listener never ran on iOS and the action bar never opened — even though the identical tap already worked everywhere else. `-webkit-tap-highlight-color: transparent` goes with it, so turning on `cursor: pointer` doesn't also turn on iOS's default gray tap-flash across the whole message on every tap.

## 2.50.4

### Fixed
- **2.50.3's fix didn't hold for anyone with a real uploaded avatar photo.** It was verified against test accounts using the plain letter-initial fallback avatar, which has no size of its own and shrank exactly as intended — but a real avatar photo renders as an actual `<img>` sized at `height: 100%`, and against an auto-height parent that can't resolve to a percentage, so it fell back to the image's own aspect ratio instead. Since this app's own avatar cropper always produces a square photo, that reconstructed exactly 40px again at a 40px-wide circle — silently undoing the fix for every account with a real profile picture, which is to say most real accounts, while looking fixed on paper. Reproduced directly with a real uploaded square avatar this time; a grouped continuation's avatar image no longer has a height for its aspect ratio to fall back to.

## 2.50.3

### Fixed
- **Grouped messages still looked inconsistently spaced even with padding at 0.** The real cause turned out to have nothing to do with padding: a message's hidden avatar circle (kept at a fixed 40px so the text column still lines up even when the avatar itself isn't shown) was forcing the *entire message row* to stay 40px tall, no matter how little content a grouped continuation actually had. A message with a visible header is already close to 40px tall on its own, so this was invisible there — but a grouped continuation hides its header entirely, leaving one real line of text (~22px) sitting inside a row forced to stay 40px, with dead empty space below it. That dead space is what was still reading as an inconsistent gap between consecutive messages from the same sender, confirmed by reproducing it with ten rapid-fire messages sent a couple seconds apart and watching every one after the first land 20px from the last instead of a consistent 2px. The avatar's height no longer stays pinned to 40px for a grouped message, so the row actually shrinks to match its real content.

## 2.50.2

### Fixed
- **Message spacing was too loose within a single sender's own run of messages.** The previous fix (2.50.1) gave every grouped continuation a small 2px padding to stop it from sitting flush against the message above — but for a sender's messages that are genuinely meant to read as one condensed block, that extra padding made the whole conversation look evenly spaced out rather than tightly grouped by person. Continuations are back to a hard 0 padding of their own, relying on nothing but the message list's constant 2px gap between every message — condensed within one sender's block, with a new sender's own avatar/name header still providing the clear break between people.

## 2.50.1

### Fixed
- **Inconsistent spacing between messages.** A continuation message (grouped with the one above it from the same sender, within a few minutes) sat only 2px from it, while a message starting a new group sat a full 52px below the previous one — a 25x swing driven by combining the message list's own fixed gap with each message's padding, which had gone all the way to 0 for a grouped continuation. In a conversation that mixes short, close-together messages with longer ones spaced further apart (so some pairs land inside the grouping window and some don't), that produced exactly what was reported: some messages reading as nearly fused into the one above while sitting right next to others with generous breathing room, for no reason a reader could follow. Grouped continuations now keep a small, consistent gap instead of collapsing to zero — still visibly tighter than a new sender block, just not flush against unrelated text above it.

## 2.50.0

### Added
- **The admin Backup tab now shows an estimated backup size and the system's free disk space.** Computed live every time the tab is opened — the database's current size plus every uploaded file (avatars, custom emoji, attachments) — rather than needing a cached daily job, since summing file sizes is cheap enough to do on every page view. It's deliberately the *raw* size, not the real zip's compressed size: building the actual zip just to measure it would mean doing `/admin/export`'s own expensive work on every admin page load, and since most of what's backed up (images, video, PDFs) barely compresses anyway, the raw total is a close, honestly-conservative estimate of what the real download will be — called out as a heads-up right next to the number. Free space reflects whatever volume this app's own data directory lives on, which on a standard Home Assistant OS install is the real host disk.

## 2.49.1

### Fixed
- **The "Send File" caption dialog didn't fit phone-width screens.** The caption field and its Send/Cancel buttons shared one row exactly like on desktop, which left too little width for a phone: confirmed on a 375px-wide screen that the row overflowed its container and the Cancel button got clipped off the right edge of the dialog entirely, past reach of a tap. The caption field and buttons now stack into their own full-width rows below 768px, the same treatment the composer's own send/attach row already gets at that width.

## 2.49.0

### Added
- **A "now typing…" indicator.** When someone starts typing in a channel, everyone else currently viewing it sees a small indicator at the bottom of the message list — `Name is typing...` for one person, or `Multiple people are typing...` once a second person joins in, rather than trying to list every name at once. It appears within a keystroke of someone starting to type and clears itself automatically: a few seconds after they stop typing, immediately once they send the message, or right away if they switch to a different channel (or another channel entirely, so their old one doesn't keep showing them as typing there).
- No typing state is persisted anywhere — it's purely a live broadcast between whoever's currently in a channel together, the same way this app already treats presence. A dropped connection or a closed tab can't leave a stale "is typing" stuck on-screen either, since each person's indicator carries its own short server-side timeout as a backstop alongside the normal stop signal.

## 2.48.0

### Added
- **Pin messages to a channel.** A new 📌 button sits alongside reply/react/edit/move/delete on every message — open to anyone signed in, on any message, since pinning doesn't change what a message says or who it's attributed to (the same reasoning a reaction is already open to everyone). A pinned message gets a small marker in the channel itself and shows up in a new 📌 Pinned Messages panel (next to Search in the channel header), which lists everything pinned in the current channel, most recently pinned first, with who pinned it and when. Clicking an entry jumps to and briefly highlights the message if it's currently loaded; a ✕ on each row unpins it directly from the panel.
- Pinning/unpinning updates live for everyone currently in the channel — not just the person who did it — the same way a reaction or a move already does.
- A pin follows a message if it's later moved to another channel, and is cleaned up automatically if the message is deleted — it never gets left pointing at a channel or a message that no longer has it.
- Capped at 50 pinned messages per channel, so a channel's pinned list can't grow without bound; unpin one before adding another once you hit it.

## 2.47.0

### Added
- **A phone number typed into a message is now a tap-to-call link**, same as a URL already is. Recognizes plain US/Canada numbers with or without formatting — `555-123-4567`, `(415) 555-2671`, `4155552671`, `1-800-555-0199` — an optional extension (`555-123-4567 ext. 234`), and international numbers with a `+` country code, formatted or not (`+44 20 7946 0958`, `+442079460958`). The link dials only the actual digits (plus the `+` for an international number); separators, parentheses, and any extension are stripped from the dial target, not the visible text. A small 📞 marks it as a call rather than a page link, which matters most on exactly the device (a phone) where that distinction changes what tapping it does.
- Deliberately conservative about what counts as a phone number, to avoid linking things that just happen to look numeric: an unformatted (no dashes/spaces/parens) run of digits is only ever treated as a phone number when it's exactly 10 or 11 digits *and* shaped like a real NANP number (area code and exchange code both starting 2-9) — so an order number, ID, or IP address doesn't get a dialer link. A number embedded inside a URL (a path segment, a query string) is left alone; it's already part of that URL's own link.

## 2.46.1

### Fixed
- **The emoji picker's Recent (and any other short) tab showed its emoji spread across huge gaps instead of a normal, tightly-packed grid.** CSS Grid's default row alignment stretches implicit rows to fill all of the container's available height, split evenly across however many rows exist — fine when there are enough emoji to fill the picker, but with only one or two rows (Recent right after being cleared, or a narrow search match) each row got stretched to a large fraction of the picker's height, so the actual emoji — centered within their own oversized row — ended up looking randomly scattered rather than sitting together. `.gif-grid` already avoided this exact trap; `.emoji-grid` just hadn't gotten the same fix. Verified in a real browser: reproduced the reported gap with the same recent-emoji list from the report, confirmed the fix packs every row tightly at the top with no visual change to a fully-populated category like People.

## 2.46.0

### Changed
- **The admin panel is now one standard size regardless of which tab is open.** Switching between a short tab (Chat Name) and a long one (Channels, Activity) used to visibly resize the whole dialog, since its height simply followed whatever the active tab's content needed. It now has a fixed height that scales with the viewport — `clamp(420px, 70vh, 600px)` — so it stays consistent across tabs on any given screen, shrinks gracefully on a short window before it would overflow, and caps out at 600px on a tall one. A tab with more content than fits scrolls within its own panel instead of growing the dialog, same as before; a short tab just leaves blank space below rather than the dialog shrinking to match it. Applies on mobile too, where the tab row stacks above the content within that same fixed height.

## 2.45.1

### Security
- **SSRF in the link-preview fetcher via an unvalidated HTTP redirect.** A pasted URL's hostname was checked against private/loopback/link-local/reserved ranges exactly once, before the fetch — but the fetch itself followed redirects automatically with no re-check against the redirect target. An external site that passed the initial check could 302 the fetch to an internal address (Home Assistant's own API, a cloud metadata endpoint, another add-on's internal port) and have that response's title/description reflected into the chat as the link's own preview, exposing content of a service that's otherwise unreachable from outside this app. Every redirect hop is now re-validated the same way the original URL is, before being followed.
- **Stored XSS via a message's file URL breaking out of an inline `onclick` handler.** An image/video message's "view full size" and shared-media-grid thumbnails built their click handler as `onclick="openImageViewer('${url}')"` — HTML-attribute escaping alone doesn't fully protect that context, since a browser decodes the attribute before parsing it as JS, and a URL containing a quote and parentheses could terminate the string early and run arbitrary JS in anyone who clicked the image. The URL now goes in a `data-*` attribute, read by a delegated click handler, the same pattern this app already uses for reaction pills and reply quotes — never interpolated into an inline handler at all. Verified with a live, real-click browser test against the exact payload, confirmed it executes against the old code and doesn't against the fix.
- **A `send_message` socket event's `file`/`type` fields were stored and broadcast with no server-side validation**, letting a hand-crafted socket call (bypassing the upload UI entirely) claim an arbitrary external URL was a file this server hosts — closing off both the XSS above at its source and a separate risk where a forged `file`-type message could disguise a phishing link as a legitimate shared attachment (a real filename and size, styled identically to a genuine upload). A `file` message's URL must now actually reference a file this server wrote via `/api/upload`; GIF messages are unaffected, since they're always expected to point at GIPHY's own CDN rather than anything this server hosts.
- **Reactions could be spoofed by exploiting alias collisions.** A reaction was matched/toggled by the reactor's *display name* rather than their stable Home Assistant identity — and since a self-service display name has no uniqueness constraint, anyone could set their own alias to exactly match another family member's current name, then silently remove a reaction that person genuinely placed, or add one that rendered as theirs. Reactions are now matched on the same stable id every other privileged action (delete/edit/move a message) already used for exactly this reason; the display name shown for a reaction is still resolved at read time, so a later rename still applies retroactively the same as before.

### Notes
- All four fixes were found by a full application security review and independently re-verified (including live functional tests against the real server, a real browser, and — for the reaction fix — an actual two-account alias-collision attempt) before being applied. All 39 pre-existing automated tests still pass unchanged.

## 2.45.0

### Added
- **An Activity tab in the admin panel, showing every message deletion and move**, most recent first: what the message said (or a short description for a photo/video/file/GIF/calendar event), who sent it, which channel, and who took the action — including whether it was someone cleaning up their own message versus an admin or the server owner acting on someone else's. Covers both self-service actions and moderation overrides in one place, rather than only the latter, so it's a real record of what happened to messages, not just a watch-list for abuse.
- **A deleted message's content is preserved in the log even though it's gone from the chat itself** — a snapshot taken at the moment of deletion, specifically so there's still a record of what was removed and by whom. A moved message keeps working exactly as it did before (this only adds a record of the move); its content is untouched.
- An entry's channel(s) still display sensibly even if that channel has since been deleted — falls back to showing the bare slug rather than misattributing the entry to a different, newer channel that happens to reuse the same name.

### Notes
- Only actions taken from this version onward are recorded — nothing is backfilled for deletions or moves that already happened before this shipped, since the message rows a delete would need to summarize are already gone.

## 2.44.0

### Added
- **Messages can now be moved to a different channel.** A "Move to another channel" button (📤) sits alongside reply/react/edit/delete on any message you can already delete — your own, or any message if you're an admin or the server owner — and opens a small picker listing the channel's real channels. Reactions, the message's id, and its content all stay exactly as they were; only which channel it lives in changes. Editing stays untouched — moving a message doesn't say anything different than it did before, so it doesn't need edit's stricter sender-only rule.
- **A pending @mention badge follows a moved message to its new channel**, so the unread count stays accurate instead of continuing to count toward a channel the message no longer lives in.
- **Everyone currently viewing either channel sees it live**: it disappears from the source channel and appears in the destination channel immediately, inserted at its correct chronological position (not just appended to the bottom) — a moved message can be older than everything already loaded there. Nobody gets a new notification for it; it's the same message, just relocated, the same principle an edit already follows.
- An unknown or mistyped destination channel is refused, with no channel silently created — the same principle the Home Assistant bridge already applies to its own channel field.

### Notes
- Replies pointing at a moved message are left where they are. A reply's quoted sender/text is a snapshot taken at send time, not a live reference, so it keeps rendering correctly regardless of which channel its original later moves to — the same reasoning that already lets a reply survive its original being deleted.
- No visible trail is left on a moved message (no "moved from #channel" label) — it reads exactly like it was always posted where it ended up.

## 2.43.2

### Fixed
- **Link previews now work for Facebook and Instagram** (and other sites that hand their preview data only to a client that says it is a link previewer). Facebook answers a browser-looking request from a server with an outright HTTP 400, and Instagram answers with a login page that has no preview data, so both ended in the generic failed card. The fetcher now tries its browser identity first, exactly as before, so no site that already worked is affected and an ordinary site still costs one request. Only if that doesn't come back with real Open Graph tags does it try once more, identifying itself honestly as `Mozilla/5.0 (compatible; FamilyChatLinkPreview/1.0)`. It does not borrow another company's crawler name (`facebookexternalhit`, `Discordbot` and the like). If both attempts find only a plain `<title>`, that is still used, as in 2.43.1. Amazon, which used to give a bare "Amazon.com", now shows the real product title and description.
- **Preview text and images no longer show raw HTML entities.** Titles, descriptions and site names inside meta tags arrive HTML-escaped (`&#064;`, `&#x2022;`, `&amp;`) and were being shown literally, so a description read "…NASA (&#064;nasa)…". They are decoded now (the client still escapes every value before displaying it). This also fixes preview **images**: an `og:image` link carried a literal `&amp;` in its query string, which corrupts the signature on Facebook's and Instagram's image links — checked against the live sites: the decoded link loads (HTTP 200) and the old one is refused (HTTP 403).

### Added
- **Tests for link previews** (`tests/test_link_preview.py`): a fake site in its own process behaves like Facebook (400 to a browser, real tags to a previewer) and like Instagram (a login wall to a browser), and the tests check that a normal site still costs one request, that an honest name is used and no other company's is borrowed, that Open Graph tags beat a login page's plain title, and that entities are decoded in every value including image URLs. They need the app's own dependencies and are skipped if those aren't installed.

### Notes
- Some sites still won't preview: the New York Times and similar refuse everything except a few big companies' own crawler names, and Reddit gives an honest previewer only its plain title. Working around those would mean pretending to be someone else's crawler, which this deliberately doesn't do.

## 2.43.1

### Fixed
- **Link previews failed with the generic "Request timed out" card for any site that doesn't publish Open Graph meta tags**, even when the page loaded fine and had a perfectly normal `<title>` and `<meta name="description">` — it just never had `og:title`/`og:description` specifically, which is all the preview fetcher ever looked for. Now falls back to the plain `<title>` tag and `<meta name="description">` when a page has no Open Graph tags at all, so those sites get a real (if plainer, no image) preview card instead of the same generic failure a real timeout or a blocked address gets. Open Graph tags still win whenever a site has them. Verified directly against a real page that only has plain title/description tags, one with reversed attribute order, one with only a `<title>` and no description, and one with genuinely nothing to show (which correctly still falls back to the failed card) — plus confirmed a page's `og:` tags still take priority over its plain ones when both are present.

## 2.43.0

### Added
- **Home Assistant automations can now post into any channel.** An automation fires a Home Assistant event, `family_chat_post`, with a `channel` and a `message` (and optionally a `title` and `sender`) — and Family Chat posts it. Because it uses Home Assistant's own event bus and this app's existing Supervisor connection, there's nothing to configure: no extra port, no URL, no token, and no YAML to edit. The channel can be given as its slug or its display name (`plans` or `family-plans`, `#` and capitalization ignored) and is required — there is deliberately no default channel, so an alert never lands somewhere the automation's author didn't choose. A channel that doesn't exist is refused rather than created (and the error lists the real ones), so a typo can't quietly spawn a new one. See "Home Assistant Automations" in the README.
- **A message from Home Assistant goes through exactly the same path as one a person types** — the new shared `publish_message()` — so unread counts, @mentions and each person's own per-channel push-notification preferences all apply as usual. There's no separate notification logic to keep in sync.
- **A `BOT` tag on messages posted by Home Assistant**, so one is never mistaken for a person even when an automation gives it a person-like sender name. Admins and the server owner can delete these messages; nobody can edit them (edit stays strictly sender-only).
- **Every post reports back.** After handling an event Family Chat fires `family_chat_post_result` (`ok`, `channel`, `message_id` or `error`), so a refused post — unknown channel, missing message — shows up in the automation's trace and logbook instead of only in this app's log.
- **A ready-made Home Assistant script in the README**, with a free-text channel field so it works on any install however its channels are named, plus a note on turning the field into a dropdown of your own channels.
- **A first automated test suite** for the new code (`tests/test_ha_bridge.py`, standard library only): channel matching, validation, rate limiting, and the connection's authentication, reconnect and keep-alive handling.

### Changed
- **`send_message` now delegates its save/broadcast/notify steps to `publish_message()`.** Behavior for people typing in the chat is unchanged (verified by sending a message as a signed-in person and checking it was broadcast, stored, and attributed to them); the extraction is what lets Home Assistant posts share it. The broadcast uses `socketio.emit(..., room=channel)` instead of the request-scoped `emit()`, since Home Assistant posts run as a background task with no socket request behind them.
- **New dependency: `websocket-client`**, for the connection to Home Assistant's event stream. Installed when the app image rebuilds on update.

### Notes
- **Delivery is best-effort**, like Home Assistant's event bus itself: an event fired while Family Chat or Home Assistant is restarting isn't replayed (the bridge reconnects on its own, with a growing pause up to a minute). Alerts that must never be missed should keep a second channel, such as a phone push.
- **A misbehaving automation can't bury a channel:** more than 30 posts in 60 seconds are dropped, and each drop is reported with an error.
- **A failure in the bridge never affects the chat.** It runs as its own background task, and if it can't connect or is blocked, it logs and retries while everything else keeps working.
- **Running the server outside Home Assistant** (development/tests) is now possible: set `FAMILY_CHAT_DATA_DIR` to a writable folder, and optionally `SUPERVISOR_TOKEN`, `HA_API_BASE` and `HA_WS_URL` to point at a real Home Assistant. None of these are ever set inside Home Assistant.

## 2.42.2

### Fixed
- **On mobile, the reply/react/edit/delete buttons sat on top of every message's content at all times**, not just when actually wanted — a side effect of an earlier fix that made them permanently visible on touch devices, since `:hover` alone left them completely unreachable there. Now hidden by default there too, and revealed with a tap instead: tapping a message opens its own action bar (closing whichever other one was open — only one shown at a time), tapping elsewhere closes it again. Careful not to swallow every other tap target a message can contain in the process — an image, a file download link, a reaction pill, a reply quote, and the action buttons themselves all keep working exactly as they did, confirmed directly against each one individually, including that tapping a button inside the now-open bar still fires that button's own action rather than just closing the bar out from under it.

## 2.42.1

### Fixed
- **CodeQL flagged a client-side cross-site scripting gap in the "Welcome to #channel!" message**, introduced in 2.42.0's notification deep-link feature — the channel name was interpolated into an `innerHTML` template without escaping. Not currently exploitable in practice, since channel slugs are strictly validated server-side to `[a-z0-9-]` and can never actually contain HTML-injection characters — but that made this a case of an `innerHTML` sink trusting an upstream value to always be safe rather than escaping at the point of use, which is exactly the kind of thing that breaks silently later if that upstream guarantee ever changes. Fixed by escaping it there directly, matching how every other place in the app already handles this. Verified directly: normal channel names still render correctly, and a hypothetical malicious value is safely shown as inert text rather than executing.

## 2.42.0

### Added
- **Tapping a notification now opens this app directly, instead of landing on Home Assistant's main dashboard.** Uses `/addons/self/info`, one of a handful of Supervisor API calls Home Assistant's own developer docs confirm every app can make with no extra permission or rebuild required, to look up this app's own installed slug and build a stable link straight to it. Also attempts to jump to the specific channel the message came from — attached as a query parameter, since there's currently no supported way to know for certain whether that survives Home Assistant's own session-establishing redirect into the app; confirmed this degrades gracefully either way; worst case, the notification still opens this app directly rather than the dashboard, which is the reliable part either way. Verified directly: the slug lookup, the notification payload it builds (with and without a channel, including one needing URL-encoding), and the frontend reading it back out of the address bar and clearing it afterward so a later reload doesn't keep forcing the same channel.

## 2.41.4

### Changed
- **README rewritten** to match a more thorough, structured version drafted earlier — a table of contents, feature tables organized by category, an Architecture section, and dedicated Permissions/Security/Troubleshooting sections. Brought fully current in the process rather than copied as-is: every "add-on" reference updated to "app", every security and permissions claim (session cookie settings, the exact brute-force lockout numbers, dependency versions) verified directly against the actual code rather than assumed, and the feature list and changelog highlights caught up with everything shipped since this draft was first written — editing, backup & restore, message grouping, date dividers, and more.

## 2.41.3

### Fixed
- **A link preview arriving would leave the view stuck short of the bottom too** — actually a more direct case of the same bug class fixed a version ago (2.41.2) for images and custom emoji: this one had no scroll handling at all, not just an incomplete one. The preview itself is fetched as a background task and can arrive well after the message first appeared, so a card with its own title, description, and thumbnail could show up with nobody ever scrolled down to see it. Confirmed directly: the old handler left a real, measurable gap the instant the card was inserted, before its thumbnail had even started loading; the fix closes that gap immediately, and closes it again once the thumbnail itself finishes loading in later. A person scrolled away reading history when a preview happens to arrive is correctly left alone, same as every other fix in this series.

## 2.41.2

### Fixed
- **Posting an image or a custom emoji wouldn't scroll all the way to the bottom.** The same underlying bug class already fixed twice for opening a channel (2.40.1, 2.40.4), just at a different trigger point that had been missed: a brand new message arriving live used a plain scroll-to-bottom call that measured the page's height before an attached image (or a custom emoji, also an `<img>` under the hood) had actually finished loading in, landing short once it did. Now uses the same image-aware scrolling already built and tested for the channel-open case. Verified directly against the exact reported scenario: confirmed the old code left a real, measurable gap, and the fix closes it to zero — while confirming a live message arriving while someone's scrolled away reading history still correctly leaves their view alone.

## 2.41.1

### Changed
- **README overhaul** — added a real screenshot of the app right at the top, and brought the Features list up to date with everything that's actually shipped since it was last touched: replies, editing, link previews, backup & restore, and categories were all genuinely missing from it despite being real, working features for a while now.

## 2.41.0

### Added
- **Editing your own messages.** A pencil icon next to reply/react/delete on any of your own plain text messages — click it to edit inline, Enter to save, Shift+Enter for a newline, Escape to cancel. An "(edited)" label appears next to the timestamp afterward, visible to everyone. Deliberately sender-only with no admin or owner override, unlike delete — silently rewriting what someone else appears to have said is a real trust concern, not just a moderation convenience, so this is strictly limited to the original sender regardless of admin status (confirmed directly: the underlying function has no override parameter at all, not just an unused one). Only plain text messages are editable — there's no freeform text on a file, GIF, or calendar event to meaningfully change, and no time limit on how long after sending a message can still be edited. A link preview re-evaluates against the edited content (added, changed, or removed), the same background fetch already used for a brand new message. An existing reply's quoted snapshot doesn't retroactively change if the original gets edited later, matching how it already behaves if the original is deleted instead. No new notification fires from an edit, even one that adds a mention that wasn't there originally.

## 2.40.4

### Fixed
- **Opening a channel would consistently land a bit short of the true bottom**, showing the scroll-to-bottom button even though nothing had actually been scrolled. A direct side effect of the previous scroll-bounce fix (2.40.1): that fix made a late-loading image only re-scroll if the view was still near the bottom — correct for someone scrolling up long after a channel settled, but wrong for the initial load itself, where several avatars across a freshly-loaded batch of messages can easily still be loading at once, and the very first one to finish could already see a gap bigger than the threshold from *other* images not done yet — even though nobody had touched the scrollbar. A short settling window (1.5s) right after a fresh load or channel switch now re-scrolls unconditionally regardless of gap size, since nothing in that window can genuinely be "the user scrolled away" — they can't have moved from content that only just appeared. Verified both halves directly: the reported gap is gone, and scrolling up well after a channel has settled still correctly stays put rather than snapping back down.

## 2.40.3

### Fixed
- **The /data → /config storage migration was failing on every real instance with a "Permission denied: '/data/uploads'" error.** Root cause: the AppArmor rule for that directory only ever granted write access, not read — correct at the time it was added (2.32.3, fixing a completely different problem, directory creation), since nothing needed to *list* the directory's contents back then. The migration (and the backup export feature, same underlying need) both do exactly that — enumerate every uploaded file to copy or zip it — which write-only access can't support. Both the /data and /config copies of this rule now grant read too. This one needs a full **Rebuild**, not a Restart, to take effect — AppArmor profiles are only applied at that point. Nothing was ever at risk from this in the meantime — the migration's own failure handling (already in place since it was first built) left /data completely untouched and simply kept running from there, exactly as it's designed to.

## 2.40.2

### Fixed
- **Switching channels didn't always reliably land at the bottom.** Clicking through a couple of channels quickly — an entirely normal thing to do — started a fetch for each one, but nothing stopped an earlier, slower response from resolving *after* a newer one and applying its (now-stale) messages and scroll position on top of whatever channel was actually open by the time it arrived. Now each channel switch is tagged with its own sequence number, and a response belonging to a channel the person already clicked away from is discarded rather than applied. Verified directly by simulating the exact race — an older response deliberately resolved after a newer one — and confirmed the stale messages never appear and the correct channel's own message is what's actually shown.

## 2.40.1

### Added
- **The date now shows next to the time in each message's own timestamp** (e.g. "Jon Sep 9, 06:59 PM"), not just in the divider between days. The compact, hover-only timestamp on grouped continuation messages deliberately keeps just the time — grouping never crosses a day boundary, so it's always covered by its group's own header or the divider above it.

### Fixed
- **Scrolling up with the mouse wheel to read older messages would immediately snap back to the bottom, unless the scrollbar had been used first.** Root cause: on channels with photos or other attachments, images use lazy loading, and a mechanism meant to keep the view pinned to the bottom while images finish loading in was attaching itself to *every* image in the whole channel, not just ones actually near the bottom — including long-scrolled-past ones that hadn't even started loading yet. Scrolling up brought one of those into view, it started loading, and the instant it finished, the view got yanked back down — which also explains why the scrollbar seemed to "fix" it: by then, those images had usually already finished loading from the earlier attempts. Now only re-scrolls if actually still at the bottom when an image finishes — verified directly, both that scrolling away no longer gets overridden, and that landing precisely at the bottom as images load in still works as intended.

## 2.40.0

### Added
- **Date dividers between messages from different days**, Discord-style — "Today", "Yesterday", or the full date for anything older, shown once per day rather than repeated on every message. Also fixes a subtle edge case in last version's message grouping: two messages from the same person a few minutes apart, but happening to straddle midnight, no longer get grouped together — a new day always gets its own clearly-dated header now, regardless of how recently the same person last posted. Verified this holds correctly while scrolling up to load older history too, including a batch that spans several day boundaries at once and correctly repositions a divider that was already there before the older messages loaded in.

## 2.39.4

### Fixed
- **A real family's actual-sized backup could fail to even upload during a restore.** The app-wide upload size limit is sized for a single chat attachment (governed by the `max_file_size` option, 25MB by default) — but a full backup is the *cumulative* size of the entire database plus every file ever shared, which for any actively-used family chat routinely exceeds that. The restore route now has its own, much larger limit, independent of the per-attachment one. Verified directly: a 30MB backup that would have been flatly rejected before now uploads and restores correctly.
- **"add-on" terminology cleaned up throughout the app itself** — not just the docs (covered in an earlier release), but every user-facing error message, log line, and the admin panel's own UI text, including a backup-restore instruction that was pointing at the wrong, outdated Settings menu path. Found and fixed during a full repository review, alongside a handful of unused imports left over from earlier refactors (confirmed via static analysis, not just a guess) and a rigorous check that no other function anywhere in the codebase has a similar undefined-reference bug to the one that broke GIF search a couple of versions back — none found.

## 2.39.3

### Fixed
- **The GIF picker's results were genuinely overlapping, not just tightly packed** — confirmed directly by measuring actual rendered tile positions: a row could start rendering before the row above it had even finished, a CSS Grid + `aspect-ratio` interaction quirk, not just insufficient spacing. Switched to an explicit tile height, which resolved it completely — verified afterward with the same direct position measurements, confirming zero overlaps and a clean, even gap on every side. Kept the existing two-column layout, just meaningfully more breathing room between tiles (6px → 14px) and around the grid's own edges.

## 2.39.2

### Fixed
- **A custom emoji's :name: shortcode typed or inserted into an actual message showed as literal text instead of the image** — the Recent tab and reactions were already fixed for this earlier, but the message text itself never had this logic at all. A known emoji's shortcode now renders as the real image; anything else that happens to look like `:word:` but isn't an actual uploaded emoji is correctly left as plain text. Caught and fixed a real bug of my own during testing before shipping this: a `:name:`-shaped segment embedded inside a URL (e.g. a link whose path happens to contain something matching an uploaded emoji's name) was corrupting that link's HTML entirely — fixed by having this explicitly skip over URL segments rather than just hoping the ordering worked out.

## 2.39.1

### Fixed
- **GIF search and trending were completely broken** — `GIPHY_API_BASE` was referenced but never actually defined, a genuine regression introduced back around v2.36.0 (when the link preview feature's code was inserted directly above it, and the original constant was accidentally dropped in the process rather than kept). This is on me — it went unnoticed because none of my own testing since then happened to exercise the GIF picker specifically. Fixed and this time verified end-to-end against the real Flask routes, not just the function in isolation, plus a broader pass checking several other features for the same class of mistake.

## 2.39.0

### Added
- **Consecutive messages from the same person are now grouped**, Discord-style — only the first shows the avatar and name/timestamp, the rest just show their content, tightening up a channel where someone posts several times in a row. Grouping breaks the moment anyone else posts, and also breaks after about 7 minutes even from the same sender, so a message posted hours later still gets its own clearly-timestamped header rather than silently attaching to whatever they last said. A reply always keeps its own header regardless, since the reply quote already points at a specific earlier message. Hovering a grouped message reveals a small timestamp in the space the avatar would normally occupy. Also applies correctly while scrolling up to load older history — an already-loaded message can retroactively become grouped once an older message from the same sender loads in above it.

## 2.38.4

### Changed
- Added an Attribution section to the README, noting Claude (Anthropic) is used to help build and maintain this project.

## 2.38.3

### Changed
- **Documentation and changelog updated to say "app" instead of "add-on," matching Home Assistant's own 2026.2 terminology rename** (confirmed directly against Home Assistant's own release blog and current developer docs) — including navigation instructions, which now correctly say Settings → Apps rather than the old Settings → Add-ons. Purely a terminology pass across the README and this changelog; nothing about how the app itself works changed.

## 2.38.2

### Added
- **A failed link preview now shows a small "Request timed out" card, styled to match a successful one, instead of silently showing nothing.** Applies whenever a real link was found and an attempt was genuinely made — a site rejecting the request, a timeout, or (rarer) the SSRF protection blocking an unsafe address — all deliberately shown identically, without exposing which one actually happened. Still links through to the real page, since a failed preview fetch doesn't mean the page itself is unreachable for an actual browser. Messages with no link, or more than one, are unaffected — nothing was attempted for those, so nothing changes.

## 2.38.1

### Fixed
- **Link previews weren't showing up for Amazon links** (and likely other large sites with similar bot-detection). The preview fetcher was identifying itself with an honest but self-labeled bot User-Agent, which a number of sites reject outright before ever serving the page. Open Graph tags exist specifically so link-preview features can read them — the same way Discord's, Slack's, and iMessage's own preview fetchers already do — and they're rendered directly into a page's initial HTML rather than requiring JavaScript, so a realistic browser identification is what was actually needed here, not any deeper scraping logic. Verified the fix doesn't change anything about how the actual Open Graph parsing works — only the request headers changed.

## 2.38.0

### Added
- **Backup & Restore, from the admin panel.** A new tab lets an admin download a single file containing everything this instance stores — every message, and every uploaded avatar, custom emoji, and attachment — independent of Home Assistant's own backup system. Meant specifically as a safety net before doing anything risky to the underlying Home Assistant instance (a repository removal, an uninstall/reinstall, etc.), with a way to bring everything back afterward through the same tab. Restoring always requires explicit confirmation when there's existing data it would replace, validates that an uploaded file is genuinely a Family Chat backup before touching anything (rejecting malformed zips, missing or invalid databases, and zip files crafted to write outside the intended folder), and never deletes the current data until the new data has been fully validated first.

## 2.37.1

### Added
- **Message data now survives an uninstall/reinstall, not just restarts and rebuilds.** Previously everything lived under `/data`, which — confirmed by multiple real, documented cases of other apps losing exactly this way — is not guaranteed to survive the app itself being removed and reinstalled (as opposed to just restarted or rebuilt). Messages, uploaded files (avatars, custom emoji, attachments), and the session key now live under `/config` (the `addon_config` mount, added to this release's `map` options), which Home Assistant's own developer documentation specifically describes as designed to survive that. **Existing installs migrate automatically, once, the first time this update actually takes effect** (which requires a Rebuild, not just a Restart, since a newly added `map` option only takes effect on a full Rebuild) — nothing to do manually. The original data at `/data` is left completely untouched during migration, as a safety net, rather than deleted. If `/config` isn't available yet (i.e. only Restarted so far), everything keeps working exactly as before against `/data` until the Rebuild happens.

## 2.36.2

### Fixed
- **The composer became nearly unusable on phone-width screens** — a short, ordinary message would wrap into a narrow column just a few characters wide and balloon the whole box's height, covering most of the chat. Root cause confirmed directly: the five action buttons (attach/GIF/calendar/emoji/send) sitting in one row alongside the text field left the field itself only 65px of actual width on a 360px-wide screen. Fixed by splitting the composer into two rows specifically on phone-width screens — the text field full-width on its own line, every button together on the line below — verified this brings a realistic message back to a single line at that same width, confirmed the button row itself doesn't overflow even at the narrowest common phone width (320px), and confirmed desktop's layout is completely unchanged.

## 2.36.1

### Fixed
- **A custom emoji showed as its plain :name: text instead of the actual image** in two places: the Recent tab (once you'd actually used it once), and as a reaction on a message. The Custom tab and emoji search were already handling this correctly — both explicitly know which emoji they're showing is custom. Recent and reactions didn't; they always assumed every emoji was a plain Unicode character, since a custom emoji's *name* looks like ordinary text right up until you know to check it against the uploaded emoji list. Both now correctly render the actual image, using the same shared logic in both places.

## 2.36.0

### Added
- **Link previews.** Posting a message with a single link now shows a preview card (title, description, image, source) a moment after the message itself sends — never delays the message, since the fetch happens in the background and patches the preview in live once it's ready. YouTube links use YouTube's own oEmbed API specifically (more reliable than scraping the page); everything else reads standard Open Graph tags, the same metadata most sites already publish for this exact purpose. A message with more than one link skips preview generation entirely, by design. Includes SSRF protection as a non-negotiable part of the feature, not an afterthought — every hostname's actual resolved IP is checked before fetching anything, blocking private/internal network ranges, loopback, link-local, and cloud metadata addresses, so a pasted link can never trick this app's own server into reaching into your home network or Home Assistant's local API.

## 2.35.2

### Changed
- **Message length limit raised from 4,000 to 20,000 characters**, to comfortably cover a real reported case — pasting a whole conversation copied from elsewhere to share it. Also fixed a real gap this surfaced: the message box's own HTML `maxlength` was set to 2,000, *lower* than the old server-side limit — meaning a long paste was already being silently cut off by the browser before it ever reached the server-side check at all, regardless of what that check's number was. Both are now kept in sync at 20,000.

## 2.35.1

### Fixed
- **New features intermittently missing on first load in Firefox until a manual refresh** (most recently noticed as the Reply button). The server-rendered `?v=` cache-busting query string on `script.js`/`socket.io.min.js` only ever worked if *this HTML page itself* was fetched fresh — Home Assistant's ingress iframe layer has a documented history in this app of not reliably honoring even `Cache-Control: no-store` for the page document. A stale copy of the page would carry an equally stale, already-baked version string, silently defeating the whole mechanism regardless of what the header said. Both script tags now use `document.write()` with a value computed the moment that code actually runs in the browser, not one baked in server-side — verified this stays genuinely fresh across repeated loads of the *same unchanged* HTML file, and confirmed (against a real running instance, real socket.io library included) that this doesn't disturb load order or break `DOMContentLoaded`-based startup.

## 2.35.0

### Added
- **Older message history now loads as you scroll up.** Every channel used to hard-cap at its 100 most recent messages with no way to see anything older — for an active channel that's often just a few days. Scrolling near the top now fetches and prepends the next page automatically, without visibly jumping the view (the scroll position is adjusted by exactly however much content was just added above it). Uses cursor-based pagination (a message id, not an offset) specifically so it can't skip or duplicate a message if new ones arrive while someone's scrolled back through history.

## 2.34.1

### Fixed
- **The Settings window resized every time you switched tabs.** It was only ever given a `max-height`, not an actual fixed height — so it shrank or grew to fit whichever tab's content happened to be showing (Profile's short form vs. Channels' potentially long category/channel list). Both the desktop and mobile versions now use a genuine fixed height, with the existing internal scrolling picking up any tab whose content runs longer than that — verified by measuring the modal's actual rendered height was pixel-identical across a short tab and a deliberately long one (15 rows), not just eyeballed.

## 2.34.0

### Added
- **Reply to a specific message.** Click ↩️ on any message to quote it — a preview bar shows above the composer with who you're replying to and a short summary, and the sent message carries that context along with it, shown as a small quoted strip above your own message. Works for every message type (text, images, GIFs, files, calendar events), reusing the same summarization logic that already powers push notification text. The quote is a snapshot taken at send time, not a live link — it keeps showing correctly even if the original message is later deleted. Clicking a quote jumps to and briefly highlights the original if it's still loaded on-screen; if it's an older message that isn't (a channel only keeps the most recent 100 loaded), the quote text is still there, it just can't scroll to it. Switching channels while a reply is queued up cancels it, since the original wouldn't even be visible in the new channel.

## 2.33.0

### Added
- **Click a calendar event to see its full details.** Works for both a calendar_event card in the chat feed and an entry in the Upcoming panel — opens a modal with the date/time, location, calendar name, who added it (Upcoming panel only), and description. Chat-posted events now also save their calendar and description (previously that data reached Home Assistant's calendar but wasn't kept in the chat message itself) — events posted before this update just won't have that in their modal, everything else still shows normally. Deliberately doesn't link out to Home Assistant's own calendar view — HA has no way to deep-link a specific event, only a general month/week view, so the in-app modal is the whole feature rather than a fallback for a weaker option.

## 2.32.3

### Changed
- **AppArmor switched back to enforcing mode on the `/data/uploads/` fix from 2.32.2, at explicit request, without the usual complain-mode re-verification step.** Every previous enforce-mode failure on this profile was only ever caught because complain mode let the app keep running long enough to observe what broke — if this fix is also incomplete, the app won't start at all. Test specifically against a fresh `/data` with no pre-existing `uploads` folder, since that's the one condition this fix was written for and the one no prior verification has covered.

## 2.32.2

### Fixed
- **AppArmor reverted to complain mode — a fresh install couldn't start at all.** `PermissionError: [Errno 13] Permission denied: '/data/uploads'`, reported by someone trying this app for the first time on their own server. `/data/uploads/** rwk,` only ever covered files already inside that directory — AppArmor treats creating the directory itself as a separate operation, needing its own rule with a trailing slash. Every server this had run on so far already had `/data/uploads` sitting there from before this rule ever existed, so `Path.mkdir(exist_ok=True)` was always a silent no-op — only a genuinely fresh install, with no pre-existing uploads folder, was ever going to hit this. Added `/data/uploads/ w,`.

## 2.32.1

### Fixed
- **Composer buttons (GIF, calendar, emoji, send) weren't vertically aligned with each other.** `.gif-btn` has always had different padding and a visible border than the other plain icon buttons, giving it different actual dimensions — combined with the row using `align-items: flex-end`, that difference showed up as visible misalignment rather than being absorbed invisibly. Fixed at the root rather than just nudging one button: every button in the row now shares an explicit height so they're all identical regardless of their individual padding/border, and the row itself switched to `align-items: center`. Verified with an actual headless-browser render rather than reasoning about the CSS alone — every button now measures pixel-identical (36px tall, same vertical center).

## 2.32.0

### Added
- **Reorder channels and categories.** Up/down buttons in the admin panel (Channels tab) for both admins and, from their own Settings → Channels tab, the server owner — matching who's already allowed to delete a channel, not the narrower admin-only rule for creating a category. A channel only ever reorders among the other channels in its own category; moving a channel between categories entirely isn't part of this. Existing installs get a migration that assigns positions matching whatever order things already displayed in, so nothing visually shuffles on upgrade.

## 2.31.2

### Fixed
- **The category dropdown fix from earlier never actually made it through the last sync.** Confirmed by direct comparison against a full copy of the deployed script.js: every other piece of the categories feature landed correctly (the endpoint, `loadChannelsSettings()`, `loadChannelCategoriesForAddForm()`, the sidebar grouping) — but `switchSettingsTab()` was still the version from before the fix, missing the one line that re-triggers loading when you switch to the Channels tab after the modal's initial open. No new code here; this is the same fix as before, repackaged as a full zip to avoid another partial sync.

## 2.31.0

### Added
- **Channel categories.** The sidebar now groups channels under category headers (Discord-style). Only an admin can create or remove a category, from the admin panel — anyone can still add a channel themselves, same as before, but now has to pick which existing category it belongs to. Existing installs get migrated automatically: every channel that existed before this update lands in a new "General" category created just for that purpose, so nothing changes visually on upgrade beyond the new header. A category with channels still in it can't be deleted, and there always has to be at least one category, for the same reason there always has to be at least one channel — nothing can be left without a place to belong.

## 2.30.4

### Changed
- **AppArmor switched back to enforcing mode**, on the `/etc/ssl/**` fix from 2.30.3. Verified with real usage covering GIPHY specifically (the feature that surfaced the gap) and the calendar (the other outbound-HTTPS feature this app has), on top of the standard restart-plus-full-feature-pass.

## 2.30.3

### Fixed
- **AppArmor reverted to complain mode — GIPHY (and potentially any outbound HTTPS call) was failing certificate verification.** `GIPHY API unreachable: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: unable to get local issuer certificate`. Python's `ssl` module on this image looks for CA certificates at `/etc/ssl/certs/` and `/etc/ssl/cert.pem` — neither path had ever been granted by this profile, only `/etc/resolv.conf`. Added `/etc/ssl/** r,`. This affects every outbound HTTPS call this app makes, not just GIPHY specifically (Home Assistant's own Supervisor API calls use the same certificate verification), so it's worth testing both when re-verifying, not just the one that surfaced it.

## 2.30.2

### Fixed
- **Re-deploy only, no code changes.** GitHub's `main` branch was found to be missing the entire avatar cropper feature from `app/static/script.js` — not just the HTML modal piece identified in 2.30.1, the whole feature, despite an earlier check (from the browser, not GitHub directly) appearing to show it present. Given two separate files (`script.js`, then `index.html`) have each independently failed to sync correctly across several attempts, this is packaged the same as before but the recommended fix this time is a full-folder replacement rather than a per-file one — delete `family-chat/` from the repo entirely, commit that, then copy this zip's `family-chat/` folder back in as a single new commit. That removes any possibility of some files updating while others silently don't, which is the pattern every previous attempt at fixing this individually has run into.

## 2.30.1

### Fixed
- **Re-deploy only — the 2.30.0 avatar cropper's HTML never actually landed in the deployed app.** `script.js` deployed correctly this time (confirmed present in the browser's loaded source, including the cropper functions), but `index.html` — specifically the `avatarCropModal` element — didn't, confirmed directly via `document.getElementById('avatarCropModal')` returning `null` in the browser console. Same underlying pattern as the earlier script.js sync issue, just landing on a different file this time. No code changes in this version; it's the same 2.30.0 content, re-packaged.

## 2.30.0

### Added
- **Avatar cropper.** Picking a photo for your avatar now opens a circular crop tool instead of uploading whatever you selected as-is — drag to reposition, use the zoom slider to scale, then Save. Built as a plain canvas-based tool (no external library), matching this app's existing pattern for its other custom pickers. Animated GIFs deliberately skip the cropper and upload directly as before, since rendering to a canvas only ever captures one static frame and would silently strip the animation — everything else (PNG/JPEG/WEBP) goes through cropping. The crop math (keeping the photo always fully covering the circular frame, however it's dragged or zoomed) was verified directly against a battery of cases — wide, tall, square, and undersized source images, minimum and maximum zoom, and recovery from a drag pushed intentionally out of bounds — all confirmed to never leave a gap or sample outside the original image's edges.

## 2.29.13

### Changed
- **AppArmor switched back to enforcing mode**, on the broadened `/usr/local/` rule from 2.29.12. Verified with a deliberate restart — both prior enforce-mode failures were startup-time crashes, so this is the scenario that actually matters — followed by the full feature pass (chat, upload, avatar, admin panel, calendar, GIF). Both clean. `dmesg` wasn't used as evidence this time, given it's proven unreliable for this specific class of failure across two separate incidents; a clean restart plus working features was the real bar here.

## 2.29.12

### Changed
- **Rethought the AppArmor troubleshooting approach entirely, rather than a third narrow guess.** dmesg has never actually surfaced a usable denial for either Python-startup crash this profile has caused — most likely a rapidly-repeating crash loop pushing relevant lines out of its limited buffer, and/or the host's `auditd` intercepting kernel audit events before they reach the generic ring buffer dmesg reads from. Continuing to ask for that data wasn't going to work. Instead of trying a third time to precisely enumerate which specific path under `/usr/local/` was still missing, broadened the rule to cover that whole tree — the interpreter, its shared library, the standard library, any installed packages. Everything there is trusted, base-image-provided code, never anything user-supplied, so this isn't a meaningful security tradeoff; this profile's real value is in restricting `/data` access and network/capability use, not in micromanaging which stdlib files a trusted interpreter can read. Still in complain mode — needs the full real-usage verification again before enforcing is reconsidered.

## 2.29.11

### Fixed
- **AppArmor enforcing mode broke Python's own startup entirely** — "Fatal Python error: init_fs_encoding" / "ModuleNotFoundError: No module named 'encodings'", before any application code runs. Reverted to complain mode immediately to restore service. Not guessing at the specific missing rule this time — see the next update once real evidence (a dmesg check from the actual failure) comes in.

## 2.29.10

### Changed
- **AppArmor switched back to enforcing mode**, on the strongest verification this profile has had. The two earlier "clean" complain-mode passes turned out to have a real, separate explanation for why they might not have been trustworthy: Home Assistant Supervisor's own local git clone of this repository had fallen out of sync with GitHub (see 2.29.9), meaning the code actually running during those checks may not have matched what was intended. That's now fixed — confirmed via a genuinely fresh clone. Re-verified from that build: real usage across every feature this app has, specifically including a deliberate container restart (the exact scenario the earlier missing-library-rule bug lived in), followed by the full feature pass including the avatar-in-message check. `dmesg` stayed clean of any AppArmor activity throughout.

## 2.29.9

### Fixed
- **The deployed `script.js` had been silently out of date for months, across many versions.** Traced the avatar-in-messages bug all the way down and confirmed via direct inspection of the live browser's loaded source: the actually-running file had no `avatarInnerHtml()` function at all, no mentions feature, no mention badges or unread channel indicators, and `saveMyAlias()` still called plain `location.reload()` instead of the `forceFreshReload()` fix from 2.29.8. Meanwhile `server.py` and `config.yaml` were confirmed correctly up to date. Whatever's been applying these zips to the actual repo has apparently been failing specifically on this one file, version after version, while everything else landed fine. This version is unchanged from 2.29.8's actual intended content — it's not new work, it's making sure `script.js` genuinely gets there this time. If applying this doesn't work either, delete `app/static/script.js` from the repo first and add the new one fresh, rather than overwriting in place.

## 2.29.8

### Fixed
- **Avatars needing a second manual refresh after changing one, in Firefox specifically (not Chrome).** Every other place in this app that needed to guarantee a genuinely fresh response — the script tag's own version, every fetch() call — works by making the URL different every single time, never by trusting reload/cache behavior alone, given Home Assistant's ingress layer's well-documented history of not reliably honoring `Cache-Control: no-store`. `location.reload()` (used after saving your display name, uploading an avatar, or removing one) was the one place that principle was never applied — it reloads the *exact same* URL every time, so if anything along the way ever cached that response even once, reload had nothing to force a fresh fetch with. Firefox-specific rather than universal is consistent with browsers genuinely differing in how aggressively they fall back to their own caching heuristics when a proxy's headers can't be fully trusted. Replaced with a navigation to a URL carrying a fresh, unique query parameter instead, guaranteeing a genuinely new request regardless of browser or what's in between.

## 2.29.7

### Fixed
- **Full re-sync, not a new fix.** The last several updates were delivered as individual files (`Dockerfile`, `apparmor.txt`, `config.yaml`) rather than a complete zip, and at least one of those individually-delivered fixes (the Dockerfile base-image pin) apparently didn't fully carry forward into the actual deployed repo, causing the same crash to resurface after seemingly being fixed. The "avatars need a second manual refresh after changing your photo" report just now looks like the same underlying pattern — the per-request cache-busting fix from 2.28.3 not being confirmed present in what's actually running. Rather than patch individual files again and hope, this version is a complete, verified snapshot of everything: the AppArmor fix (complain mode, with the corrected `/usr/local/lib/` rule), the Dockerfile pin, the arch list cleanup, and the cache-busting fixes, all confirmed consistent together in one place before packaging.

## 2.29.6

### Fixed
- **The actual cause of the repeated startup crash — AppArmor, not the base image.** The Dockerfile pin from 2.29.2 was correct all along and never the problem; re-examining the full timeline (crash exactly when enforcing turned on, gone exactly when it went back to complain mode, back exactly when enforcing was re-enabled — with the Dockerfile unchanged throughout) makes clear this was misdiagnosed. `apparmor.txt` never actually granted access to `/usr/local/lib/` itself — only the `/usr/local/lib/python3.11/` subdirectory — so the interpreter's own shared library (`libpython3.11.so.1.0`, which lives directly in `/usr/local/lib/`) was never covered by the profile. Fixed the rule and reverted to complain mode again pending real re-verification, rather than trusting reasoning alone a third time.

## 2.29.5

### Fixed
- **The base-image crash from 2.29.2 came back** — same exact error (`Error loading shared library libpython3.11.so.1.0`). The Dockerfile pin fixing it was never re-delivered after that version; only `apparmor.txt` and `config.yaml` went out individually in the two updates since, and the Dockerfile fix apparently didn't carry forward into the actual deployed repo. Re-sending the pinned Dockerfile (`FROM python:3.11-alpine3.19`) along with this version bump so Supervisor actually rebuilds against it.

## 2.29.4

### Changed
- **AppArmor switched back to enforcing mode.** Re-verified on the fixed base image (2.29.3) with a full real-usage pass — chat, file upload, avatar upload, the admin panel, adding a calendar event, posting a GIF — the same breadth as the first verification. `dmesg` stayed clean of any AppArmor activity throughout, meaning nothing fell outside the profile's rules. This is the second time this profile has cleared full verification (once before the base-image issue, once after it was fixed), so the container is now genuinely confined again, not just observed.

## 2.29.3

### Changed
- **Removed `armv7` from the supported architecture list**, resolving the "uses deprecated 'arch' values" warning in the Supervisor log. This isn't specific to this app — Home Assistant officially sunset all 32-bit architectures (`armhf`, `armv7`, `i386`) in May 2025, and Supervisor now warns on any app still listing them. `amd64` and `aarch64` (the two current, supported architectures this app already listed) are unaffected.

## 2.29.2

### Fixed
- **App completely failed to start** — crash-looping on `Error loading shared library libpython3.11.so.1.0: No such file or directory` / `Error relocating /usr/local/bin/python: Py_BytesMain: symbol not found`. This is not this app's own code failing — it's a well-documented, widely-reported bug in the `python:3.11-alpine` Docker base image itself when that (unpinned) tag resolves to Alpine 3.20 or newer (docker-library/python#927, #930 on GitHub; the identical issue affects the `python:3.12-alpine` tag too). The Dockerfile's build always runs with `--pull`, fetching whatever that tag currently points to on every single rebuild — this app had been running fine on it for a long stretch, then broke the moment a rebuild happened to land on a newer, broken Alpine release. Fixed by pinning to `python:3.11-alpine3.19` specifically, the version the community has confirmed does not have this problem, instead of the always-moving `python:3.11-alpine`.
- **AppArmor reverted from enforcing back to complain mode** (2.29.1 → this) as a precaution while the above gets confirmed fixed on a real instance — not because there's real evidence it was the actual cause. AppArmor denying access produces "Permission denied," not "No such file or directory," which doesn't match this specific failure, and the fix above addresses a well-documented cause unrelated to it. Reverted anyway since there was no way to be fully certain from outside a real running instance, and complain mode costs nothing to fall back to. Once this version is confirmed stable, this should go back through the same real-usage verification as before — not be switched back to enforcing on faith alone.

## 2.29.1

### Changed
- **AppArmor profile switched from complain mode to full enforcement.** 2.29.0 shipped it in complain mode deliberately, since it had never been run against a real instance. Since then: confirmed it actually loads (Supervisor's log showed `Adding/updating AppArmor profile: c2f85679_family_chat`), then deliberately exercised every distinct feature this app has — chat, file upload, avatar upload, the admin panel, adding a calendar event (outbound to Home Assistant's own Supervisor API), and posting a GIF (outbound to GIPHY) — not just the common chat path. `dmesg` stayed clean of any AppArmor activity throughout, which in complain mode specifically means nothing fell outside the profile's rules (complain mode logs exactly what *would've* been denied — it doesn't log ordinary permitted activity, so a clean result after real, broad usage is genuine evidence the profile is complete, not just an absence of testing). Now actually confining the container instead of only logging.

## 2.29.0

### Added
- **Custom AppArmor profile** (`apparmor.txt`), scoping the container down to only what it actually needs to run: its own code (read-only), `/data` for the SQLite database and uploaded files, and network access for the ingress port plus outbound calls to Home Assistant's Supervisor API and GIPHY. Built from this app's actual Dockerfile and known file/network footprint, following Home Assistant's own documented process for a custom app profile — but shipped in AppArmor's "complain" mode (logs anything the profile doesn't explicitly allow, rather than blocking it) rather than full enforcement, since it hasn't been run against a real instance yet to confirm the rules are complete. See the comments at the top of `apparmor.txt` for exactly how to verify it and then switch it to enforcing.

## 2.28.3

### Fixed
- **The actual root cause of "F5 doesn't help, only a hard refresh does"** — found from that exact detail. Every `fetch()` call in this app already gets a unique timestamp in its URL, which should make those immune to caching regardless of F5 vs. hard refresh; if the problem persisted through F5 anyway, the fetch calls weren't the real culprit. The `<script src="...script.js?v=...">` tag was: that version number only ever changed once per container restart, so within a single running session, every normal page load requested the *exact same URL* — giving Home Assistant's ingress layer (already documented, twice before, as not reliably honoring `Cache-Control: no-store`) something consistent to keep matching and re-serving stale. A hard refresh works because it forces the browser to bypass its own cache regardless of URL; a normal F5 has no reason to, since nothing about the URL told it anything had changed. Now computed fresh on every single page load, not just every restart — the same "never the same URL twice" approach already used for the fetch calls, just finally applied to the one request that was still missing it.

## 2.28.2

### Fixed
- **2.28.1 made things worse, not better — avatars and the calendar stopped loading entirely rather than just being stale.** That fix added two things together: a unique timestamp on each request URL, and the fetch-level `cache: 'no-store'` option. The timestamp alone is what actually defeats caching (nothing to serve from cache when the URL is different every time, regardless of whether anything in between is honoring headers correctly) — the `cache: 'no-store'` option was meant as pure belt-and-suspenders on top of that. Removed it again: it's the one concrete thing that changed between "eventually loads with a refresh" and "doesn't load at all," and is the most plausible explanation for Home Assistant's ingress layer handling that specific request option worse than it handles a merely-uncached URL. The timestamp-based cache-busting stays in place on all six of the fetches it was added to in 2.28.1 — that part of the fix should still be doing real work.

## 2.28.1

### Fixed
- **Avatars and the calendar panel sometimes not loading without a manual refresh, on some sessions/devices.** The calendar's own fetch already had a defensive fix for this (added when it hit the same symptom earlier) — Home Assistant's ingress iframe layer has a known history of not reliably honoring `Cache-Control: no-store` for in-page fetches, so on top of that header, the request URL itself is now made unique with a timestamp, and the browser's own fetch cache is bypassed too. That same protection just hadn't been applied everywhere else it was equally needed. Applied it to every other load-critical fetch: the message history request (which is what actually carries each message's avatar), the emoji list, and — arguably more important, since it runs on an unattended 30-second timer hitting the exact same URL every time — both mention-badge and unread-channel-indicator polling, where a single cached response could otherwise get silently re-served forever, defeating the entire point of polling for freshness.

## 2.28.0

### Added
- **Unread channel indicators.** A channel's name turns bold when there's a new message there since you last looked — deliberately a plainer, simpler signal than the numbered @mention badge, the same way Discord and Slack keep "something happened here" visually distinct from "you were specifically called out." Your own messages never mark a channel as unread for yourself. Built on the same "last read" tracking the mention badges already use (a single mark-read call now clears both at once), and updates through the same three touchpoints established in 2.27.1: page load, switching channels, and a light 30-second poll — not instant for a channel you're not actively viewing, same underlying reason as the mention badges (the app only keeps a live connection to whichever channel's room is currently open), but no longer stuck until a manual reload either.

## 2.27.1

### Fixed
- **Mention badges only ever updated at page load, not while actually using the app.** My own release notes for 2.27.0 said badges would catch up "the next time you switch to it or reload" — the reload half was true, the switching half wasn't actually wired up. `switchChannel()` only ever marked the *newly active* channel as read; nothing re-fetched counts for the others, so a mention that happened in a channel you weren't looking at stayed invisible until a hard reload no matter how much you navigated around in the meantime. Fixed by re-fetching on every channel switch, and added a light 30-second poll on top of that so a badge can appear even if you never switch channels at all — not fully instant for a channel you're not viewing (still bound by the same single-active-room limitation from 2.27.0), but no longer stuck until a manual reload either.

## 2.27.0

### Added
- **Mention badges.** A small red count now appears next to a channel's name in the sidebar showing how many times you've been @mentioned there since you last viewed it — clears automatically the moment you switch to that channel. The count is tracked server-side (not just in memory), so it survives a reload and isn't lost if a mention happened while you weren't connected at all. One honest limitation worth knowing: since the app only ever keeps you connected to whichever channel's room you're currently viewing, a mention in a channel you're *not* looking at won't update its badge instantly — it'll show up the next time you switch to it or reload, rather than live. The push notification for being mentioned (already in place) still fires instantly regardless; this is specifically about the in-app badge.

## 2.26.1

### Fixed
- **The Upcoming calendar panel didn't load until a hard refresh, and its own ⟳ button appeared to do nothing.** The server already sends `Cache-Control: no-store` on this response, but Home Assistant's ingress iframe layer has a history of not reliably honoring cache-control headers for in-page fetches (the same bug class as two earlier fixes in this app's history). `loadUpcomingEvents()` now appends a timestamp query parameter to every request and sets `cache: 'no-store'` on the fetch itself, so there's no repeatable URL for anything upstream to serve a stale, cached copy of — on first load or on any later manual refresh.

## 2.26.0

### Added
- **@mentions.** Type `@` in the message box and a picker of family members appears, filtered as you keep typing — arrow keys to navigate, Enter/Tab/click to pick, Escape to dismiss. Mentioned names show up highlighted in the chat feed and in search results, matched against real member names so `@name` inside an ordinary email address is never mistaken for one. More importantly, being mentioned actually notifies you — even in a channel you never subscribed to — since being personally called out is a stronger signal than general channel activity, the same way it works in any other chat app. If you're already subscribed to that channel too, you still only get one notification, not two.

## 2.25.1

### Added
- **Shift+Enter now adds a line break in the message box instead of sending.** The message box was a single-line `<input>`, which can't hold a line break at all regardless of any key combination — Shift+Enter had nowhere to put one. Switched to an auto-growing textarea (starts single-line, expands as you add lines, caps at a scrollable height for very long messages) so there's actually somewhere for the line break to go. Enter alone still sends, same as always.

## 2.25.0

### Added
- **Admin-restricted calendar list.** New "Calendars" tab in the admin panel — check/uncheck which of Home Assistant's calendars people are allowed to add new events to from the chat's 📅 button. Unrestricted by default (every calendar checked, matching how it's always worked) — this is purely opt-in, a fresh install or an admin who never visits this tab sees no change. The restriction is enforced server-side, not just hidden from the dropdown: a crafted request naming a calendar that isn't on the allowed list is rejected before Home Assistant's API is ever called, verified directly. The "Upcoming" panel in the sidebar is deliberately unaffected by this — it keeps showing events from every calendar regardless, since viewing what's already on the calendar is a different concern from controlling where new things can be added.

## 2.24.2

### Fixed
- **Calendar events showed as raw JSON text instead of the card**, for anyone who wasn't watching live when it was posted — which in practice is most people, most of the time, since it only worked correctly for whoever had the chat open at the exact moment it was created. The card-rendering check looked for a field called `type`, which live socket messages do have, but history loaded from `/api/messages` (i.e. anyone opening or reloading the app afterward) comes back with that same value under the field `message_type` — the actual database column name — not `type`. Fixed by normalizing both possible field names once, rather than patching just the one comparison that broke, so nothing added later falls into the same gap.

## 2.24.1

### Changed
- **The Upcoming panel now takes up a fixed bottom third of the member sidebar and scrolls independently**, instead of just growing with the rest of the sidebar's content. The member list and Family Photos above it scroll in their own region too — a long member list no longer pushes the calendar panel out of view, and a long event list no longer pushes the member list up. Visually set apart with its own background shade and a divider line, so it reads as its own distinct box rather than just more sidebar content.

## 2.24.0

### Added
- **Upcoming events panel**, at the bottom of the member list (below Family Photos). Shows what's actually on Home Assistant's calendars over the next 60 days — aggregated across *every* calendar, sorted by when things actually happen rather than by post date, and including events added directly in Home Assistant, not just ones that came through this app's own calendar form. Anything created through the 📅 button shows who added it; anything already in Home Assistant shows without attribution, since that isn't something HA itself tracks. Refreshes automatically right after you add something through the form, or manually via the ⟳ button. Hidden entirely when this app doesn't have Home Assistant API access, same as the calendar button itself.
  - Technical note: `calendar.create_event` doesn't hand back the new event's ID, so attribution works by looking the event back up right after creating it (a narrow time-window query matched by title) and recording its real ID — a small new table tracks this mapping. If that lookup ever misses for some reason, the event still shows up correctly, just without a name attached, same as anything added outside this app.

## 2.23.1

### Fixed
- **The Starts/Ends date-time fields in the calendar form overflowed the modal.** They were laid out as two columns side by side, but native `datetime-local` inputs need more width than half a 500px modal to render "mm/dd/yyyy, --:-- -- AM/PM" plus the picker icon without clipping. Now stacked vertically instead — one full-width field per row — which sidesteps the problem entirely regardless of modal width, locale date format, or browser rendering differences.
- **The calendar button's icon didn't line up with the others in the composer row.** The 📅 emoji renders with different vertical proportions than simpler icons/emoji across platforms, throwing off its alignment next to the GIF/emoji/send buttons. Replaced with a plain SVG calendar icon at the same size and style as the other icon-based buttons (attach, send) — consistent alignment everywhere, not just wherever this happened to render evenly.

## 2.23.0

### Added
- **Calendar events.** A 📅 button in the message composer (always available, not tied to any one channel) opens a form to add a real event to one of Home Assistant's own calendars — title, all-day or a specific time range, location, and notes — using the same `calendar.create_event` action you'd otherwise trigger from an automation or the Calendar dashboard. No separate calendar of its own; it's a form in front of the one(s) already in Home Assistant, picked from a live dropdown of whatever calendar entities exist. On success it posts a small confirmation card into whichever channel you choose (defaults to the one you're currently viewing) — shows up instantly for everyone the same way any other message does, works with search, and triggers push notifications the same way too. Requires this app's existing `homeassistant_api` access (same permission the notification feature already uses) — the button is hidden until that's available. Both the target calendar and the target channel are validated server-side against Home Assistant's and this app's own current lists before ever being used, not just trusted from the request.

## 2.22.0

### Added
- **Avatars.** Settings → Profile now has an "Upload photo" button next to your display name — pick a PNG, JPG, GIF, or WEBP and it replaces the initial-letter circle everywhere: the sidebar user panel, the member list, and every message you've sent (past and future alike), the same "looked up at read time, applies retroactively" approach the existing display-name alias already uses. A "Remove" button reverts to the plain initial. Self-service only, same as your alias — an admin can't set someone else's avatar for them. Old avatar files are cleaned up from disk automatically when replaced or removed.

## 2.21.11

### Security
- **Open redirect via the `X-Ingress-Path` header (CodeQL: `py/url-redirection`).** The existing validation (must start with `/`, must not contain `:`) blocked absolute URLs like `http://evil.com`, but not protocol-relative ones like `//evil.com` — that string starts with `/` and has no colon, so it passed straight through. Browsers treat a redirect `Location` starting with `//` as pointing at a different host entirely, using whichever scheme the current page loaded over — a working open-redirect vector despite technically satisfying the old check. Fixed with a proper validation: reject anything with a `//` prefix, a URL scheme, or a host component (via `urlparse`), and normalize backslashes first, since browsers treat them as equivalent to forward slashes even though Python's `urlparse` does not. Verified directly against the real endpoint with `//evil.com`, `/\\evil.com`, `http://evil.com`, and `https://evil.com` — all now fall back to the safe in-app path — while confirming legitimate ingress prefixes and direct (no-header) access still work exactly as before.

## 2.21.10

### Security
- **CodeQL flagged the Flask session secret being written to disk unencrypted.** The literal suggestion (encrypt it) doesn't really apply to a signing key — encrypting it would just mean persisting a second key to decrypt the first, moving the problem rather than solving it. The actual, practical mitigation is restricting who can read the file at the OS level, which was missing: the file is now written with `0600` permissions (owner read/write only, nobody else). Applied retroactively too — an existing install's secret file (created by an older version, without this restriction) gets it applied on next start, without regenerating the secret itself, which would have invalidated everyone's session.

## 2.21.9

### Security
- **Flask bumped to `>=3.1.3`**, addressing a cache-poisoning-adjacent issue where accessing `session` via certain patterns (the `in` operator, checking keys without values) could skip setting the `Vary: Cookie` header a caching proxy needs to avoid serving one person's cached page to someone else. Checked first: this app was never actually exploitable by it — every response already gets an explicit `Cache-Control: no-store` (from an earlier security pass), which independently blocks the caching this bug relies on, and the app only ever accesses `session` via `.get()`, never the vulnerable key-only pattern. Bumped anyway rather than leave a known-fixed CVE sitting in a pinned version doing nothing for anyone.
- **This surfaced a real, unrelated breaking incompatibility**: `flask-socketio==5.3.6` (pinned exactly, not a minimum) turned out to be fundamentally broken against Flask 3.1.3's internal session handling — a real-time connection would fail outright (`AttributeError: property 'session' of 'RequestContext' object has no setter`), not something a REST-only smoke test would ever catch. Bumped to `flask-socketio>=5.6.1` to fix it, and verified with an actual live Socket.IO client end to end (genuine WebSocket transport, room join, message round-trip, held-open stability, clean disconnect) against a completely fresh install — not just confirming the server process starts.

## 2.21.8

### Security
- **python-socketio bumped to `>=5.16.2`**, addressing two CVEs: the pickle-deserialization RCE fixed in 5.14.0 (this app runs single-server with no message queue, so it was never actually exploitable here, but the fix is free) and a more recent memory-exhaustion DoS (5.16.2) where a client could submit a binary message, deliberately withhold its attachments, and leave the partial message held in server memory indefinitely — the fix requires binary packets to come from an authenticated client and cleans up any partial message left behind when a client disconnects. Verified with a live Socket.IO connection (real WebSocket transport, room join, message round-trip, clean disconnect) against a completely fresh install of the updated dependency set.

## 2.21.7

### Fixed
- **Opening the channel drawer on mobile garbled the header text** — the previous fix (raising the header above the drawer so its toggle button stayed clickable) caused the header to visually overlap the drawer's own "🏠 [server name]" heading, since both occupied the same strip at the top of the screen. Reverted that approach in favor of a proper fix: a dedicated ✕ close button now lives inside the drawer itself, next to the settings pencil in the user panel at the bottom. The header goes back to sitting normally behind the drawer (no more text collision), and closing the drawer no longer depends on being able to see or tap anything in the header while it's open — the close button, tapping the dimmed backdrop, or picking a channel all still work.

## 2.21.6

### Fixed
- **The channel-list toggle button appeared to vanish on mobile — it was actually being covered up.** The header had no explicit stacking order, so when the channel drawer was open (a full-height overlay from the left edge, covering the header's left portion), it rendered on top of the very button you'd tap to close it, making it look like the button had disappeared entirely rather than just being open. The header now always stays above the drawer, so the toggle button (and the rest of the header) is reachable no matter what state the drawer is in.

## 2.21.5

### Fixed
- **The channel-list toggle button used the ☰ hamburger icon — the same icon Home Assistant's own frontend uses for its own navigation drawer.** On mobile, where HA shows its own app bar around the app's content, this made it easy to tap HA's own menu instead of the chat's button, or just be confused about which one you were looking at. Replaced with a distinct sidebar-toggle icon (a panel with a divider line) that doesn't look like a generic app menu.

## 2.21.4

### Removed
- **The Discord-style "server picker" rail** (the narrow strip with the Home icon on the far left) — this app only ever has the one workspace, so it never did anything besides take up space. Removed entirely, along with several related CSS rules that turned out to be fully dead code already (`.server-divider`, `.add-server` — styled for elements that were never actually in the page). The channel sidebar now sits flush against the left edge on both desktop and mobile; the mobile drawer's toggle button lives solely in the header now.

## 2.21.3

### Changed
- **The server-list rail (Home icon + channel toggle) now collapses to zero width on mobile along with the channel drawer**, instead of permanently reserving 60px whether the drawer was open or not. Collapsed = the chat gets the full screen width, no dead space; opening the drawer (from the header's ☰, which stays reachable either way) brings the rail back alongside it, same as before.

## 2.21.2

### Added
- **A second, persistent way to open/close the channel drawer on mobile** — a ☰ button on the server-list rail (the narrow always-visible bar on the far left), alongside the existing one in the header. It stays put regardless of scroll position and can't get covered by anything, making it a more reliable target than the header button alone. Both buttons now stay in sync and reflect whether the drawer is currently open. Desktop is unaffected — this button only appears on phone-width screens.

## 2.21.1

### Fixed
- **Reverted the eventlet → threading migration from 2.20.0 — it broke real-time messaging.** Flask-SocketIO's `threading` async mode runs on Werkzeug's plain development server, which has no native WebSocket support at all. Every client silently fell back to HTTP long-polling: visible in the app log as the same session making a new `/socket.io/` request every ~150ms, eventually followed by `'Session is disconnected'`. Confirmed directly by Flask-SocketIO's own maintainer in their issue tracker: threading mode works "without WebSocket for now." Back on eventlet (still the CVE-2025-58068-patched `>=0.40.3` from 2.19.0, with `monkey_patch()` correctly called first) — verified with a live connection that stays on genuine WebSocket transport with zero polling traffic while connected, not just "the server boots." The deprecation warning in the log is back too; that trade was the right one to reverse. A non-eventlet path may be worth revisiting later (Flask-SocketIO mentions threading mode plus the `simple-websocket` package as a possible fix, though with mixed reliability reports) — but not as a same-day swap without dedicated testing.

## 2.21.0

### Fixed
- **The channel sidebar was completely inaccessible on any phone-width screen.** The mobile CSS was toggling a class (`.channel-sidebar.open`) that no JavaScript anywhere ever actually set — a leftover from before the desktop collapse/expand feature existed. On mobile the sidebar was permanently stuck off-screen with no way to open it at all. It's now a proper slide-over drawer using the same ☰ button and collapse system already used on desktop, with a dimmed backdrop you can tap to close it. First-time mobile visitors land on the chat with the drawer closed by default (desktop is unaffected — still opens by default there, as before); anyone who's explicitly toggled it either way has that choice remembered regardless of screen size.
- **The 😊 react / 🗑️ delete buttons on messages only ever appeared on hover** — completely unreachable on any touchscreen, since tapping a message doesn't produce a hover state the way a mouse does. Now shown permanently on touch devices and narrow screens.
- Picking a channel from the mobile drawer now closes it afterward, instead of leaving it covering the channel you just switched to.
- The 👥 member-list toggle button is now hidden on screens where the member list itself is already auto-hidden (below 1200px) — it used to stay visible and tappable while doing nothing.
- The static "Family communication center" subtitle next to the channel name is hidden on phone-width screens to make room for the buttons that actually do something.

## 2.20.0

### Changed
- **Migrated off eventlet entirely**, in favor of Flask-SocketIO's `threading` async mode. Eventlet is maintenance-only upstream (security/bugfixes only, no new features, and its own docs recommend new/ongoing projects avoid it) — this app now uses real OS threads instead of eventlet's green threads to get the same practical property (a slow request doesn't stall every other connected client), with no monkey-patching and no eventlet dependency at all. Verified with a live server boot, a genuine concurrency test (a 2-second slow request run alongside a fast one, confirming the fast one isn't blocked), and a real Socket.IO client connecting, joining a room, and successfully upgrading to a live WebSocket transport — all in a clean environment with eventlet not even installed.
- One tradeoff that comes with this: threading mode runs on Werkzeug's own server rather than a dedicated production WSGI server, which normally isn't recommended for handling untrusted traffic directly. That's an acceptable trade here specifically because this app is never reached directly — Home Assistant's ingress proxy is the only thing that ever talks to it (no direct port mapping — see config.yaml), and that proxy is the actual internet/LAN-facing component. Documented clearly in code in case that assumption ever needs to be revisited.

## 2.19.0

### Security
A full security review of the whole app. Fixed, in order of severity:

- **CVE-2025-58068**: `eventlet` (the actual WSGI server this app runs on) was pinned to 0.35.2, vulnerable to HTTP request smuggling. This app's entire identity model depends on Home Assistant's ingress proxy correctly sanitizing the `X-Remote-User-*` headers before forwarding requests — request smuggling is exactly the class of bug that can defeat that kind of front-end sanitization. Bumped to `>=0.40.3` and verified with a live server boot plus a full regression pass.
- **Unvalidated input reaching a privileged server-side API call**: the device name for push notifications went straight from client-supplied JSON into the URL path of a request made with this app's own Home Assistant API token — a crafted value could have targeted a completely different part of Home Assistant's API than intended. Fixed with strict allowlist validation, both where the value is saved and immediately before it's ever used to build a request.
- **`max_file_size` wasn't actually enforced.** It was computed from the app's configuration but never used — every upload was capped by a hardcoded 100MB regardless of what was configured. Now genuinely enforced via Flask's request-size limit, with a clean error message instead of a raw server error page when exceeded.
- **File upload routes had no identity check**, unlike every other state-changing route in the app. Not currently reachable by anyone outside Home Assistant (this app exposes no direct port), but inconsistent with the rest of the app's defense-in-depth and now fixed to match.
- **No brute-force protection on the admin login form.** Password comparison was already constant-time, but attempts were completely unlimited. Now locks out after 10 failed attempts for 5 minutes.
- **Custom emoji upload built its filename from unsanitized user input**, unlike the main upload route's correct use of `secure_filename()`. Confirmed this wasn't currently exploitable (the OS requires each intermediate directory in a traversal attempt to actually exist, which it never would here) — fixed anyway rather than relying on that.
- **Message length had no server-side limit.** A malicious or misbehaving client could post an arbitrarily large message, stored and re-sent to everyone on every future page load. Capped at 4000 characters.
- Session cookie hardening made explicit (`HttpOnly`, `SameSite=Lax`) rather than relying on Flask's version-dependent defaults.
- A single-character avatar initial was inserted into the page without escaping — confirmed not practically exploitable (it's mathematically impossible to form a complete HTML tag from one character), but fixed for consistency with the rest of the codebase's escaping discipline.

## 2.18.1

### Fixed
- **The real remaining cause of "images/messages load inconsistently on refresh, but a hard refresh always works."** The main page itself (`index.html`, served from `/`) had *no* cache-control header at all — the previous fix only covered `/static/` and `/api/`. A stale cached copy of the page references a stale cache-busted script.js URL, which can itself be served from an old cached copy — so a normal refresh could load an inconsistent mix of old and new files depending on exactly what the browser (or Home Assistant's ingress iframe) happened to have cached at that moment, while a hard refresh always bypasses all of that and gets the current version, which matches exactly what was reported. Every response from this app — the page, the scripts, the API, uploaded files — is now explicitly `no-store`, not just `no-cache`: given this is now the second stale-caching report through the ingress iframe specifically, `no-cache`'s revalidation doesn't seem to be reliably honored there, so this goes with the strictly stronger directive rather than continuing to rely on that.

## 2.18.0

### Fixed
- **Images loading inconsistently on refresh (root cause).** The server was started with `async_mode='eventlet'` but never actually called `eventlet.monkey_patch()` — meaning it never had the cooperative concurrency that setting is supposed to provide. In practice, any blocking call anywhere (a GIPHY search, a Home Assistant notification, even just serving a file from `/uploads/`) stalled the *entire* single-threaded process, not just that one request — including everyone else's in-flight image loads. A full page refresh fires off many concurrent image requests at once; if the process happened to be mid-stall from something else at that exact moment, a whole batch of them could time out together. This is now fixed at the source.
- **A missing `Content-Type` from the browser on some uploads silently downgraded a real image into a plain file-name attachment**, with no preview. Some browser/OS/file-type combinations just don't supply one. The image-vs-file decision now falls back to the file extension when there's no MIME type to go on, instead of assuming "not an image."
- **API responses (`/api/messages` etc.) had no cache-control headers at all**, leaving them cacheable by the browser or any proxy in the request path (Home Assistant's ingress always is one) — same category of bug already fixed for static assets a while back, just not applied to the API. Now explicitly `no-store`.
- **A failed fetch of message history used to fail completely silently**, looking exactly like an empty channel. Now shows a visible error instead.

## 2.17.0

### Changed
- **The admin panel is now tabbed** (Chat Name, Channels, Server Owner, Display Names), matching the vertical-tab layout the user Settings panel already uses, instead of one long scrolling page. Saving something in a tab now redirects back to that same tab rather than jumping to the top of the page.

## 2.16.0

### Added
- **Admin-configurable chat name.** The "🏠 Family Home" header at the top of the channel sidebar was hardcoded — it's now editable from the admin panel (new "Chat Name" section at the top), with a separate icon field. Leaving it blank falls back to the original default rather than saving empty.

## 2.15.0

### Added
- **Jump-to-bottom button.** Scroll up to read earlier messages and a small ↓ button appears above the message box to take you back to the latest ones — with a badge showing how many new messages arrived while you were away, once there are any.
- Incoming messages no longer force-scroll you to the bottom if you'd scrolled up to read history — they still arrive right away, but the view no longer gets yanked out from under you. You only auto-follow new messages if you were already at the bottom when they came in.

## 2.14.0

### Added
- **Links in messages are now clickable.** Any `http://` or `https://` URL in a message (in the main chat and in search results) turns into a real link that opens in a new tab. Trailing punctuation like a sentence-ending period or a wrapping parenthesis is correctly excluded from the link itself. Message content is still fully escaped either way — this doesn't loosen anything about what's safe to post.

## 2.13.1

### Fixed
- **Pasting a screenshot only worked once per message.** The paste listener was only attached to the plain message box, but the first pasted image opens the caption/preview modal — which moves keyboard focus into the caption field. A second paste while focus was there never reached the handler at all. It's now a single document-level listener, so pasting works no matter what's currently focused.

## 2.13.0

### Added
- **Paste screenshots directly into the message box.** Copy a screenshot (or any image) and paste with Ctrl+V / Cmd+V while the message box is focused — it uploads and opens the same preview-and-caption flow as picking a file with 📎, no need to save it to disk first.

## 2.12.0

### Added
- **Server Owner.** An admin can designate one Home Assistant account as the "owner" from the admin panel (Settings section: Server Owner). The owner gets the same delete-any-message and delete-any-channel powers an admin has, but tied to their own Home Assistant login — no admin password needed, no visiting the admin panel. Channel deletion is now available right from the chat's own Settings (✏️ → Channels tab) for the owner and for anyone with an active admin session, alongside the add-channel form that already lived there. Leaving the owner unset (the default) changes nothing — those powers stay admin-only, exactly as before.

## 2.11.0

### Added
- **Delete your own messages.** A 🗑️ button appears alongside the reaction button (hover over a message) on anything you sent — deleting removes it instantly for everyone in that channel, including any reactions on it and, for uploaded files/images, the underlying file on disk. GIFs are never touched on disk since they're just a link to GIPHY, not a local file.
- **Admins can delete anyone's message.** Requires having signed into the admin panel (with the admin password) in that same browser first — the delete button then appears on every message, not just your own.

## 2.10.0

### Changed
- **Settings is now a vertical-tab panel** (Profile, Notifications, Channels, Emojis) instead of one long scrolling column — each category gets its own space, no more scrolling past notification settings to reach custom emojis.
- **Adding a channel moved from the admin panel into everyone's own Settings** (✏️ → Channels tab). Any family member can now add a channel without needing the admin password. Deleting a channel stays admin-only, since that's the more disruptive action.
- The old separate "Manage Custom Emojis" popup is gone — it's just the Emojis tab now.

## 2.9.3

### Fixed
- **A message being sent and nobody getting notified looked identical in the log to notifications working correctly and just not firing** — both were silent. Now logs an explicit line either way: "No notification subscribers for #channel" if nobody's subscribed, or "Notified X via Y" for each person actually notified, so a missing notification can be diagnosed straight from the app log instead of guessing.

## 2.9.2

### Added
- **Per-channel notification subscriptions.** Settings now shows a checkbox for each channel instead of one global on/off switch — you can be notified for #general and #plans but not #memories, for example. Anyone who already had the old all-channels toggle on gets automatically subscribed to every existing channel during the upgrade, so nobody's notifications silently turn off — narrow it down from there.

## 2.9.1

### Fixed
- **Selecting a device and saving in Settings closed the whole panel, making it look like the device picker had disappeared.** Saving your notification preference no longer closes Settings — it now shows a small "Saved" confirmation next to the buttons instead, so the dropdown stays right there to pick a different device and save again.

## 2.9.0

### Added
- **Push notifications for new messages, via Home Assistant.** Each person can opt in from Settings (✏️), choosing which of their devices to notify — the list is pulled live from Home Assistant's own `notify.*` services (created automatically by the HA Companion App on each phone), so there's nothing to type by hand. A "Send Test" button lets you confirm you picked the right device before relying on it.
  - You're never notified about your own messages.
  - Notifications are scoped to the channel a message was posted in.
  - No separate push service or API key is needed — this app now requests `homeassistant_api` access and calls Home Assistant's own REST API through the supervisor to trigger the notification. **Existing installs need to rebuild the app (not just restart it) for this new permission to take effect** — Settings → Apps → Family Chat → Rebuild.
  - Requires the Home Assistant Companion App to be installed and connected on each phone you want to notify; until then that person's device simply won't appear in the list.

## 2.8.4

### Fixed
- **Messages and reactions were broadcast to every connected browser regardless of which channel they were posted in**, not just people actually viewing that channel — invisible with one person on one device, since you only ever post into the channel you're looking at, but with multiple family members online at once, someone in #general could have messages meant for #memories or #plans appear directly in their view. Both are now scoped server-side to the channel they belong to.
- **Switching channels joined the new channel's live-update group without ever leaving the old one.** A single browser session that visited several channels over time would end up subscribed to all of them, which would have undermined the fix above the longer a tab stayed open. Switching channels now properly leaves the previous one first.

## 2.8.3

### Fixed
- **Reacting to a message with a custom emoji showed a bare count with no emoji (e.g. just "1").** Reactions were packed into a single string as `emoji:user` and unpacked by splitting on `:` — but a custom emoji reaction is stored as `:name:`, which already contains colons, so the split landed in the wrong place and corrupted both the emoji and the username. Reactions are now assembled from a separate query instead of a delimited string, so this can't happen regardless of what characters end up in an emoji name or username.
- **Reactions didn't appear until you reloaded the page.** The client's handler for incoming reaction updates was an empty stub, so reacting (or having someone else react) never updated what was on screen in real time.
- **Clicking a reaction you'd already placed didn't remove it.** It just added a duplicate row, inflating the count — even though the pill was already visually styled as "active" to suggest it was a toggle. Reacting a second time now actually un-reacts.

## 2.8.2

### Added
- **The emoji picker's search box now actually works.** Typing filters live across every category at once (so "cat" finds 🐱 even while the Food tab is showing) and matches your custom emojis by name too. Previously the search field was just a dead input. Emoji are matched against ~830 generated keyword names (e.g. 😍 → "smiling face with heart-eyes"), so search understands plain-English terms rather than the raw characters.

## 2.8.1

### Fixed
- **The 😊 "add reaction" button on messages popped up a plain browser prompt ("Enter emoji:") instead of a real picker.** It now opens the same full emoji picker used by the composer — tabs, search box, and custom emojis — positioned right next to the button you clicked. Picking an emoji reacts with it immediately; clicking the button again (or elsewhere) closes it.

## 2.8.0

### Added
- **Collapsible sidebars.** New ☰ and 👥 buttons in the chat header collapse/expand the channel list and member list independently. Each sidebar remembers its collapsed state across reloads.

## 2.7.0

### Added
- **GIF picker.** Click the new GIF button next to the emoji picker to search GIPHY (or browse what's trending) and post a GIF straight to the chat, no file upload needed. Requires a GIPHY API key set in the app's configuration — the button is hidden until one is configured. The key is only ever used server-side; the browser talks to `/api/giphy/search` and `/api/giphy/trending` on this app, which proxies the request to GIPHY.

## 2.6.1

### Fixed
- **Reloading a channel with images/files didn't always land on the most recent message.** The scroll-to-bottom happened right after messages were inserted into the page, but attached images finish loading (and growing the page) afterward — landing you above the true bottom on channels with a lot of attachments. Loading a channel's history now re-corrects the scroll position as each image finishes loading, so it settles on the actual most recent message.

## 2.6.0

### Fixed
- **The 🔍 search and 📎 files buttons in the header never did anything.** They were calling functions that were never actually implemented in the original template — clicking them just silently failed. Both are now fully built.

### Added
- **Search.** Click 🔍 to search message text across *all* channels (not just the one you're viewing), most recent matches first. Click a result to jump to that channel; if the message is recent enough to already be loaded, it scrolls to and briefly highlights it. (Very old messages beyond a channel's most recent 100 will switch you to the right channel but won't auto-scroll yet — there's no "load older history" feature to support that until a future update.)
- **Shared files.** Click 📎 to see every file shared in the *current* channel — name, who sent it, size, and when — each one a direct link to open it.

## 2.5.3

### Fixed
- The custom emoji upload form (text field, file picker, Upload button) could overflow and get clipped on narrower screens — it had no wrap behavior, so all three controls were forced onto one row regardless of available width. It now wraps properly, with the Upload button taking its own row.

### Changed
- "Manage Custom Emojis" moved out of the sidebar and into the Settings menu (✏️), alongside display name — one place for personal preferences instead of two separate entry points.

## 2.5.2

### Fixed
- **"My messages disappeared" after changing a display name.** Nothing was actually deleted — saving a display name reloads the page so the new name applies everywhere at once, but the page had no memory of which channel you'd been viewing, so a reload always landed you back on the first channel. If your messages were in a different channel, they were still there, just out of view. On top of that, the very first message load on any page open was hardcoded to always fetch the `general` channel specifically, regardless of which channel was actually selected. Both are fixed: the channel you're viewing is now remembered across reloads, and the initial message load always requests the channel that's actually showing.

## 2.5.1

### Fixed
- **Errors were invisible.** `run.sh` ran Python without unbuffered output, so anything printed to the log (including error tracebacks) could sit in a buffer and never actually appear in the app's log viewer. Fixed by setting `PYTHONUNBUFFERED=1`.
- Socket.IO event handlers (message sending, reactions, joining a channel) don't go through Flask's normal error handling — an exception in one could fail completely silently, with nothing in the log and nothing shown to the user. All of them now log full tracebacks and tell the person in the chat that something went wrong instead of just doing nothing.
- Found and fixed a real bug this surfaced immediately: the `connect` handler's function signature didn't accept the `auth` argument the installed Socket.IO version actually passes to it, so it was silently throwing an exception on *every single connection* — harmless in practice (connections still worked), but pure log noise once errors became visible, so worth fixing outright.
- Any uncaught exception in a regular page/API request is now also guaranteed to be logged with a full traceback.

## 2.5.0

### Added
- **Display name (alias) support.** Anyone can now set how their name appears in the chat, separate from their real Home Assistant name — via the new ✏️ settings button next to your name in the sidebar. Changing your alias updates every message you've ever sent, not just future ones (messages are attributed by your stable Home Assistant account internally, and the displayed name is resolved live, so a rename applies everywhere retroactively).
- **Admins can set anyone's display name.** A new "Display Names" section in the admin panel (`/admin`) lists every known Home Assistant account and lets an admin change any of their aliases, or clear one back to that person's real HA name. Note: "admin" here means whoever has the admin panel password, same as the rest of `/admin` — Home Assistant doesn't expose per-user admin status through ingress, so there's no way for the app to check HA's own admin role directly.

## 2.4.1

### Fixed
- Logging out of the admin panel now returns you to the chat instead of back to the admin login screen.

## 2.4.0

### Changed
- **Identity is now fully automatic — no admin mapping step at all.** Anyone who opens the chat from the Home Assistant sidebar is signed in as themselves, using their own Home Assistant display name (or login username if no display name is set). The admin panel's "Family Members" roster and "Auto sign-in" mapping section are gone entirely — there's nothing to configure. Sign-in works the moment someone with a Home Assistant account opens the chat for the first time.
- The member sidebar now shows everyone who's actually opened the chat, most recent first, instead of a manually maintained list.
- **The app is no longer reachable via its port directly** — only through the Home Assistant sidebar/ingress. The direct port mapping (`8099/tcp`) has been removed from the app's configuration entirely; ingress doesn't need a published port to work, so removing it means the app simply isn't reachable from your LAN at all outside of Home Assistant. (If you're upgrading, the app needs to fully restart/recreate for this to take effect — check that the old port is no longer reachable after updating.)

### Removed
- The `username1`/`username2` app's configuration options, the Family Members roster, and the HA-user mapping feature (superseded by fully automatic identity above).

## 2.3.0

### Added
- **Support for more than two people.** The app used to hardcode exactly two named identities ("Family Member 1/2"). It's now an open-ended roster, managed from the admin panel — add or remove people, rename anyone, no fixed limit. Existing installs are migrated automatically: your current two names carry over as the first two roster entries the first time this version starts, nothing is lost.
- Every roster member can be individually mapped to their Home Assistant account from the same "Auto sign-in from Home Assistant" section as before — this now lists all current members, not just two.

### Changed
- The old "rename the two family members" admin form is replaced by the new Family Members section (add/rename/remove, same place in `/admin`).
- The member sidebar in the chat now lists everyone in the roster instead of a fixed pair, with avatar colors cycling through a small palette so each person still gets a distinct look.

## 2.2.0

### Added
- **Channel management in the admin panel.** The four channels (general, family-plans, memories, shared-files) used to be hardcoded in the page template. They're now stored in the database and editable from `/admin` — add a channel with a name and icon, or delete one. At least one channel always has to exist. Deleting a channel just hides it from the sidebar; its messages stay in the database and come back if you re-add a channel with the same name.

## 2.1.1

### Fixed
- **Styling occasionally still didn't apply on reload**, even after the 2.1.0 cache-busting fix. The remaining cause looks like a timing race in Home Assistant's ingress "soft" panel reload: sub-resource requests (like the CSS file) can occasionally fire before the ingress session is fully established and fail silently, while a manual refresh happens later and succeeds. The stylesheet is now inlined directly into the page's HTML instead of loaded as a separate request, so it can no longer race against anything — if the page loaded, the styling is already in it.

## 2.1.0

### Fixed
- **Chat wasn't sending messages.** The Socket.IO client connected to the wrong path under Home Assistant's ingress proxy (it ignored the ingress URL prefix), so the connection silently failed. It now derives the correct path from the current page URL. The Socket.IO client library is also now bundled locally instead of loaded from a CDN, so it no longer depends on outbound internet access.
- **Renaming users gave a 404.** Admin panel redirects used plain root-relative paths, which don't account for the ingress prefix either. Redirects now read the `X-Ingress-Path` header Home Assistant provides and rebuild the correct URL (with a check to prevent that header being spoofed into an open redirect).
- **Message history didn't reload.** Every API call (`/api/messages`, `/api/emojis`, uploads) and every uploaded file/emoji URL used the same kind of root-relative path, so they 404'd under ingress the same way. All of these now resolve relative to the current ingress-aware URL. Messages were never actually being lost — they just weren't loading back in.
- **Styling didn't apply until a manual refresh.** Home Assistant's "soft" sidebar reload could reuse a stale cached copy of the CSS. Static assets are now cache-busted with a version query string and served with `Cache-Control: no-cache` so they always revalidate.
- Custom emoji upload no longer guesses its own file URL client-side (wrong timestamp/extension); the server now returns the real URL.

### Added
- **Admin panel** (`/admin`), password-protected, for renaming the two family members without restarting the app. Set the password via the new `admin_password` option in the app's configuration.
- **Auto sign-in from Home Assistant.** The app now reads the Home Assistant ingress identity headers and can automatically sign someone in as a specific family member based on their HA login — configured per-account from the admin panel.
- **The manual "who's using the chat" picker has been removed.** Identity is now resolved entirely server-side from the logged-in Home Assistant account. If an HA account hasn't been mapped to a family member yet, the chat shows setup instructions instead of a picker. This also closes a gap where a client could previously claim to be any sender by editing the socket payload — the server no longer trusts client-supplied identity for messages, reactions, or emoji uploads.
- App options actually apply now: previously `run.sh` hardcoded its own defaults and ignored `config.yaml`/the Configuration tab entirely. The server now reads Home Assistant's `/data/options.json` directly.

### Security
- Replaced the hardcoded Flask `SECRET_KEY` with a randomly generated one, persisted across restarts.
- Fixed a stored XSS: reaction emoji, uploaded file names/types, and custom emoji names were rendered into message HTML (including inline `onclick` attributes) without escaping. A crafted value in any of these could inject and run arbitrary JavaScript in every other connected family member's browser. All of these are now HTML-escaped, and file/emoji URLs are restricted to relative paths or `http(s)://` (blocking `javascript:`-scheme injection) before being used in `src`/`href` attributes.
