"""Tests for jumping to a message from search, the pinned list or a
reply's quote: GET /api/messages?around_id= loads a window of messages
either side of it, and before_id / after_id page older and newer from
there. Also GET /api/message-channel/<id>, used to follow a message that
was moved to another channel.

Needs the app's own dependencies (Flask etc.); skipped if they are missing.
Run from the repository root:

    python -m unittest discover -s tests -v
"""
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

os.environ.setdefault("FAMILY_CHAT_DATA_DIR", tempfile.mkdtemp(prefix="family-chat-tests-"))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "family-chat" / "app"))

try:
    import server  # noqa: E402
except ImportError:  # pragma: no cover - depends on the environment
    server = None

CHANNEL = "jump-test"


@unittest.skipIf(server is None, "the app's dependencies (Flask etc.) are not installed")
class MessageJumpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.init_db()
        conn = sqlite3.connect(server.DB_PATH)
        conn.execute("DELETE FROM messages WHERE channel = ?", (CHANNEL,))
        base = datetime(2026, 1, 1, 9, 0)
        rows = [(f"message {i}", (base + timedelta(minutes=i)).isoformat()) for i in range(400)]
        # Two messages saved in the same instant, in the middle.
        rows[200] = ("same instant a", rows[200][1])
        rows[201] = ("same instant b", rows[200][1])
        # Inserted last, so it has the highest id, but with an early
        # timestamp: how a message moved in from another channel looks.
        rows.append(("moved in", (base + timedelta(minutes=99, seconds=30)).isoformat()))
        conn.executemany(
            "INSERT INTO messages (sender, content, timestamp, channel, message_type, sender_id) "
            "VALUES ('Mom', ?, ?, ?, 'text', 'u1')",
            [(content, ts, CHANNEL) for content, ts in rows],
        )
        conn.commit()
        # The order the chat shows them in.
        cls.ids = [row[0] for row in conn.execute(
            "SELECT id FROM messages WHERE channel = ? ORDER BY timestamp, id", (CHANNEL,))]
        cls.moved_id = conn.execute(
            "SELECT id FROM messages WHERE channel = ? AND content = 'moved in'", (CHANNEL,)).fetchone()[0]
        conn.close()

    @classmethod
    def tearDownClass(cls):
        conn = sqlite3.connect(server.DB_PATH)
        conn.execute("DELETE FROM messages WHERE channel = ?", (CHANNEL,))
        conn.commit()
        conn.close()

    def fetch(self, **params):
        query = "&".join(f"{k}={v}" for k, v in {"channel": CHANNEL, **params}.items())
        response = server.app.test_client().get(f"/api/messages?{query}")
        self.assertEqual(response.status_code, 200)
        return [m["id"] for m in response.get_json()]

    def window_of(self, index):
        w = server.JUMP_WINDOW_MESSAGES
        return self.ids[max(0, index - w):index + w + 1]

    def test_default_load_is_the_newest_page(self):
        self.assertEqual(self.fetch(), self.ids[-100:])

    def test_around_id_in_the_middle(self):
        self.assertEqual(self.fetch(around_id=self.ids[150]), self.window_of(150))

    def test_around_id_near_the_start_and_end(self):
        self.assertEqual(self.fetch(around_id=self.ids[3]), self.window_of(3))
        self.assertEqual(self.fetch(around_id=self.ids[-2]), self.window_of(len(self.ids) - 2))

    def test_around_id_of_the_moved_message(self):
        index = self.ids.index(self.moved_id)
        self.assertEqual(self.fetch(around_id=self.moved_id), self.window_of(index))

    def test_around_id_not_in_this_channel_falls_back_to_the_newest_page(self):
        self.assertEqual(self.fetch(around_id=999999999), self.ids[-100:])

    def test_paging_newer_then_older_covers_every_message_once(self):
        start = self.ids.index(self.ids[150])
        loaded = self.fetch(around_id=self.ids[start])
        while True:
            page = self.fetch(after_id=loaded[-1])
            if not page:
                break
            loaded += page
        while True:
            page = self.fetch(before_id=loaded[0])
            if not page:
                break
            loaded = page + loaded
        self.assertEqual(loaded, self.ids)

    def test_older_paging_from_the_newest_page_includes_the_moved_message_once(self):
        loaded = self.fetch()
        while True:
            page = self.fetch(before_id=loaded[0])
            if not page:
                break
            loaded = page + loaded
        self.assertEqual(loaded, self.ids)
        self.assertEqual(loaded.count(self.moved_id), 1)

    def test_same_instant_messages_are_split_correctly_across_a_page_boundary(self):
        a = self.ids[200]
        self.assertEqual(self.fetch(after_id=a)[0], self.ids[201])
        self.assertEqual(self.fetch(before_id=self.ids[201])[-1], a)

    def test_message_channel_lookup(self):
        client = server.app.test_client()
        response = client.get(f"/api/message-channel/{self.ids[10]}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"channel": CHANNEL})
        self.assertEqual(client.get("/api/message-channel/999999999").status_code, 404)


if __name__ == "__main__":
    unittest.main()
