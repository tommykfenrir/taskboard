"""
Idempotent database seeding helpers.
Creates a demo user with rich sample boards and starter board helper for new users.
"""

import datetime
import uuid

from backend.auth import hash_password
from backend.db import get_db

DEFAULT_LABELS = [
    ("Frontend", "#0c66e4"),
    ("Backend", "#1f845a"),
    ("Design", "#8270db"),
    ("Bug", "#c9372c"),
    ("High Priority", "#e2b203"),
    ("Docs", "#1d7afc"),
]


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _uid() -> str:
    return str(uuid.uuid4())


def _date_offset(days: int) -> str:
    d = datetime.date.today() + datetime.timedelta(days=days)
    return d.isoformat()


def create_starter_board(db, user_id: str, title: str = "My First Board") -> str:
    """Create a clean starter board with default lists, labels, and helpful cards."""
    now = _now()
    board_id = _uid()
    db.execute(
        """
        INSERT INTO boards (id, user_id, title, description, background, starred, position, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            board_id,
            user_id,
            title,
            "Organize tasks, drag cards between columns, and track progress.",
            "linear-gradient(135deg, #0079bf 0%, #5067c5 100%)",
            1,
            0,
            now,
            now,
        ),
    )
    db.execute(
        "INSERT INTO board_members (board_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
        (board_id, user_id, now),
    )
    db.execute(
        "INSERT INTO board_activity (id, board_id, user_id, action, detail, created_at) VALUES (?, ?, ?, 'board_created', ?, ?)",
        (_uid(), board_id, user_id, f'Created board "{title}"', now),
    )

    label_ids = {}
    for name, color in DEFAULT_LABELS:
        lid = _uid()
        label_ids[name] = lid
        db.execute(
            "INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)",
            (lid, board_id, name, color),
        )

    list_defs = ["To Do", "In Progress", "Review", "Done"]
    list_ids = {}
    for idx, ltitle in enumerate(list_defs):
        lid = _uid()
        list_ids[ltitle] = lid
        db.execute(
            """
            INSERT INTO lists (id, board_id, title, position, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (lid, board_id, ltitle, idx, now, now),
        )

    welcome_cards = [
        (
            list_ids["To Do"],
            0,
            "Welcome to your Trello board!",
            "Click this card to edit details, add checklists, set a due date, or attach color labels.",
            _date_offset(2),
            "medium",
            0,
            ["Docs"],
            [("Try dragging this card to In Progress", 0), ("Add a label or due date", 0)],
        ),
        (
            list_ids["To Do"],
            1,
            "Use search & filters to find tasks fast",
            "Filter cards by label, priority, due date status, or keyword using the bar above.",
            _date_offset(5),
            "low",
            0,
            ["Frontend"],
            [],
        ),
        (
            list_ids["In Progress"],
            0,
            "Customize your boards",
            "Create new boards from the dashboard with custom gradients and star your favorites.",
            _date_offset(1),
            "high",
            0,
            ["Design"],
            [("Open board settings", 1), ("Pick a favorite gradient", 0)],
        ),
        (
            list_ids["Done"],
            0,
            "Account created",
            "Your account is secured with bcrypt and persistent storage.",
            _date_offset(0),
            "low",
            1,
            ["Backend"],
            [],
        ),
    ]

    for list_id, pos, ctitle, desc, due, prio, completed, lbls, items in welcome_cards:
        cid = _uid()
        db.execute(
            """
            INSERT INTO cards (id, board_id, list_id, title, description, position, due_date, priority, completed, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (cid, board_id, list_id, ctitle, desc, pos, due, prio, completed, now, now),
        )
        for lname in lbls:
            if lname in label_ids:
                db.execute(
                    "INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)",
                    (cid, label_ids[lname]),
                )
        for idx, (ititle, idone) in enumerate(items):
            db.execute(
                "INSERT INTO checklist_items (id, card_id, title, completed, position) VALUES (?, ?, ?, ?, ?)",
                (_uid(), cid, ititle, idone, idx),
            )

    return board_id


def seed_demo_data():
    """Create the demo account (demo@trello.local / demo1234) if it does not exist."""
    demo_email = "demo@trello.local"
    with get_db() as db:
        existing = db.fetchone("SELECT id FROM users WHERE email = ?", (demo_email,))
        if existing:
            return

        now = _now()
        user_id = _uid()
        db.execute(
            """
            INSERT INTO users (id, name, email, password_hash, avatar_color, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (user_id, "Demo User", demo_email, hash_password("demo1234"), "#0c66e4", now),
        )

        # Board 1: Product Launch Roadmap
        b1 = _uid()
        db.execute(
            """
            INSERT INTO boards (id, user_id, title, description, background, starred, position, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                b1,
                user_id,
                "Product Launch Roadmap",
                "Sprint planning and launch milestones for v1.0 release.",
                "linear-gradient(135deg, #0079bf 0%, #5067c5 100%)",
                1,
                0,
                now,
                now,
            ),
        )
        db.execute(
            "INSERT INTO board_members (board_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
            (b1, user_id, now),
        )
        db.execute(
            "INSERT INTO board_activity (id, board_id, user_id, action, detail, created_at) VALUES (?, ?, ?, 'board_created', ?, ?)",
            (_uid(), b1, user_id, 'Created board "Product Launch Roadmap"', now),
        )

        labels_b1 = {}
        for name, color in DEFAULT_LABELS:
            lid = _uid()
            labels_b1[name] = lid
            db.execute("INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)", (lid, b1, name, color))

        lists_b1 = {}
        for idx, title in enumerate(["Backlog", "To Do", "In Progress", "In Review", "Done"]):
            lid = _uid()
            lists_b1[title] = lid
            db.execute(
                "INSERT INTO lists (id, board_id, title, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (lid, b1, title, idx, now, now),
            )

        cards_b1 = [
            (
                lists_b1["Backlog"],
                0,
                "Add CSV / JSON board export",
                "Allow users to export their board lists and cards for backups.",
                _date_offset(10),
                "low",
                0,
                ["Backend", "Docs"],
                [("Design JSON export schema", 0), ("Add download endpoint", 0)],
            ),
            (
                lists_b1["Backlog"],
                1,
                "Keyboard shortcut cheat sheet",
                "Press '?' to show shortcuts for searching, adding cards, and navigation.",
                _date_offset(14),
                "low",
                0,
                ["Frontend", "Design"],
                [],
            ),
            (
                lists_b1["To Do"],
                0,
                "Fix mobile modal scroll lock",
                "Ensure background board does not scroll when card detail modal is open on iOS Safari.",
                _date_offset(-1),
                "urgent",
                0,
                ["Bug", "Frontend"],
                [("Reproduce on mobile viewport", 1), ("Apply overflow hidden to body", 0)],
            ),
            (
                lists_b1["To Do"],
                1,
                "Configure Supabase PostgreSQL deploy",
                "Verify schema_pg.sql runs cleanly in Supabase SQL editor and test DATABASE_URL connection.",
                _date_offset(2),
                "high",
                0,
                ["Backend", "High Priority"],
                [("Test table creation", 1), ("Add connection pool notes to README", 0)],
            ),
            (
                lists_b1["In Progress"],
                0,
                "Build drag-and-drop column sorting",
                "Support reordering cards within the same column and dragging lists horizontally.",
                _date_offset(1),
                "high",
                0,
                ["Frontend"],
                [("Card drag highlight", 1), ("Persist position atomically", 1), ("List reordering handle", 0)],
            ),
            (
                lists_b1["In Progress"],
                1,
                "Design responsive dashboard grid",
                "Keep board cards balanced across desktop, tablet, and mobile viewports.",
                _date_offset(3),
                "medium",
                0,
                ["Design", "Frontend"],
                [],
            ),
            (
                lists_b1["In Review"],
                0,
                "Audit JWT authentication & cookies",
                "Double check HttpOnly cookies, SameSite=Lax, and bcrypt hashing rounds.",
                _date_offset(0),
                "high",
                0,
                ["Backend", "High Priority"],
                [("Check token expiry", 1), ("Verify unauthorized returns 401", 1)],
            ),
            (
                lists_b1["Done"],
                0,
                "Create database schema & migrations",
                "Tables for users, boards, lists, labels, cards, card_labels, and checklist_items.",
                _date_offset(-3),
                "medium",
                1,
                ["Backend"],
                [("SQLite WAL mode enabled", 1), ("Foreign keys cascade delete", 1)],
            ),
            (
                lists_b1["Done"],
                1,
                "Write REST API documentation",
                "Document all auth, board, list, card, label, and checklist endpoints.",
                _date_offset(-2),
                "low",
                1,
                ["Docs"],
                [],
            ),
        ]

        for list_id, pos, title, desc, due, prio, completed, lbls, items in cards_b1:
            cid = _uid()
            db.execute(
                """
                INSERT INTO cards (id, board_id, list_id, title, description, position, due_date, priority, completed, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (cid, b1, list_id, title, desc, pos, due, prio, completed, now, now),
            )
            for lname in lbls:
                db.execute("INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)", (cid, labels_b1[lname]))
            for idx, (ititle, idone) in enumerate(items):
                db.execute(
                    "INSERT INTO checklist_items (id, card_id, title, completed, position) VALUES (?, ?, ?, ?, ?)",
                    (_uid(), cid, ititle, idone, idx),
                )

        # Board 2: Personal Tasks
        b2 = _uid()
        db.execute(
            """
            INSERT INTO boards (id, user_id, title, description, background, starred, position, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                b2,
                user_id,
                "Personal Tasks",
                "Weekly errands, reading list, and side projects.",
                "linear-gradient(135deg, #0c8599 0%, #2b8a3e 100%)",
                0,
                1,
                now,
                now,
            ),
        )
        db.execute(
            "INSERT INTO board_members (board_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
            (b2, user_id, now),
        )
        db.execute(
            "INSERT INTO board_activity (id, board_id, user_id, action, detail, created_at) VALUES (?, ?, ?, 'board_created', ?, ?)",
            (_uid(), b2, user_id, 'Created board "Personal Tasks"', now),
        )
        labels_b2 = {}
        for name, color in [("Health", "#1f845a"), ("Errand", "#e2b203"), ("Learning", "#8270db")]:
            lid = _uid()
            labels_b2[name] = lid
            db.execute("INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)", (lid, b2, name, color))

        l_todo = _uid()
        l_doing = _uid()
        l_done = _uid()
        for idx, (lid, title) in enumerate([(l_todo, "To Do"), (l_doing, "Doing"), (l_done, "Done")]):
            db.execute(
                "INSERT INTO lists (id, board_id, title, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (lid, b2, title, idx, now, now),
            )
        c1 = _uid()
        db.execute(
            """
            INSERT INTO cards (id, board_id, list_id, title, description, position, due_date, priority, completed, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (c1, b2, l_todo, "Finish reading Designing Data-Intensive Applications", "Chapters 5-7 this week.", 0, _date_offset(4), "medium", 0, now, now),
        )
        db.execute("INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)", (c1, labels_b2["Learning"]))

        c2 = _uid()
        db.execute(
            """
            INSERT INTO cards (id, board_id, list_id, title, description, position, due_date, priority, completed, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (c2, b2, l_doing, "Evening 5K run", "Keep steady pace around the park.", 0, _date_offset(0), "low", 0, now, now),
        )
        db.execute("INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)", (c2, labels_b2["Health"]))
