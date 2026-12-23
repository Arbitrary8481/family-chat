"""Tests for jumping to an older message from search or the pinned list:
GET /api/messages?through_id= loads everything from that message through
the newest one, so the client can scroll to it.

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
        conn.executemany(
            "INSERT INTO messages (sender, content, timestamp, channel, message_type, sender_id) "
            "VALUES (?, ?, ?, ?, 'text', 'u1')",
            [("Mom", f"message {i}", (base + timedelta(minutes=i)).isoformat(), CHANNEL)
             for i in range(400)],
        )
        conn.commit()
        cls.ids = [row[0] for row in conn.execute(
            "SELECT id FROM messages WHERE channel = ? ORDER BY timestamp, id", (CHANNEL,))]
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

    def test_default_load_is_the_newest_page_only(self):
        ids = self.fetch()
        self.assertEqual(ids, self.ids[-100:])
        self.assertNotIn(self.ids[50], ids)

    def test_through_id_loads_from_the_target_to_the_newest_with_context(self):
        target = self.ids[50]
        ids = self.fetch(through_id=target)
        self.assertIn(target, ids)
        self.assertEqual(ids[-1], self.ids[-1])
        # Unbroken from the start of what was loaded to the newest message.
        self.assertEqual(ids, self.ids[self.ids.index(ids[0]):])
        self.assertEqual(ids.index(target), server.JUMP_CONTEXT_MESSAGES)

    def test_a_recent_target_still_gets_a_full_page(self):
        ids = self.fetch(through_id=self.ids[-5])
        self.assertEqual(ids, self.ids[-100:])

    def test_unknown_or_other_channel_id_falls_back_to_the_newest_page(self):
        self.assertEqual(self.fetch(through_id=999999999), self.ids[-100:])

    def test_message_channel_lookup(self):
        client = server.app.test_client()
        response = client.get(f"/api/message-channel/{self.ids[10]}")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json(), {"channel": CHANNEL})
        self.assertEqual(client.get("/api/message-channel/999999999").status_code, 404)

    def test_the_load_is_capped(self):
        self.assertLessEqual(server.limit_through_message(CHANNEL, self.ids[0]),
                             server.JUMP_MAX_MESSAGES)


if __name__ == "__main__":
    unittest.main()
