"""
Persistent database layer.

Defaults to local SQLite (zero-config, stored at backend/trello.db) so the app
runs immediately out of the box. When DATABASE_URL starts with postgres:// or
postgresql:// (for PostgreSQL or Supabase), it transparently uses psycopg2/psycopg.
"""

from contextlib import contextmanager
import os
import sqlite3
from pathlib import Path
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
DEFAULT_SQLITE_PATH = Path(__file__).resolve().parent / "trello.db"


def is_postgres() -> bool:
    return DATABASE_URL.startswith("postgres://") or DATABASE_URL.startswith("postgresql://")


def get_sqlite_path() -> Path:
    if DATABASE_URL.startswith("sqlite:///"):
        return Path(DATABASE_URL.removeprefix("sqlite:///"))
    if DATABASE_URL.startswith("sqlite://"):
        return Path(DATABASE_URL.removeprefix("sqlite://"))
    return DEFAULT_SQLITE_PATH


class DBWrapper:
    """Thin cross-driver wrapper normalizing SQLite and PostgreSQL APIs."""

    def __init__(self, conn, driver: str):
        self._conn = conn
        self.driver = driver  # "sqlite" or "postgres"

    def _sql(self, query: str) -> str:
        if self.driver == "postgres":
            return query.replace("?", "%s")
        return query

    def execute(self, query: str, params=()):
        cur = self._conn.cursor()
        cur.execute(self._sql(query), tuple(params))
        return cur

    def fetchone(self, query: str, params=()):
        cur = self.execute(query, params)
        row = cur.fetchone()
        return dict(row) if row is not None else None

    def fetchall(self, query: str, params=()):
        cur = self.execute(query, params)
        return [dict(r) for r in cur.fetchall()]

    def commit(self):
        self._conn.commit()

    def rollback(self):
        self._conn.rollback()


@contextmanager
def get_db():
    if is_postgres():
        try:
            import psycopg2
            import psycopg2.extras

            conn = psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)
            conn.autocommit = False
        except ImportError as exc:
            raise RuntimeError(
                "DATABASE_URL is PostgreSQL, please install psycopg2-binary: pip install psycopg2-binary"
            ) from exc
        db = DBWrapper(conn, "postgres")
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            conn.close()
    else:
        db_path = get_sqlite_path()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path), timeout=15.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        db = DBWrapper(conn, "sqlite")
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            conn.close()


SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    avatar_color TEXT NOT NULL DEFAULT '#0c66e4',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS boards (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    background TEXT NOT NULL DEFAULT 'linear-gradient(135deg, #0079bf 0%, #5067c5 100%)',
    starred INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    invite_code TEXT UNIQUE,
    invite_role TEXT NOT NULL DEFAULT 'editor',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_boards_user ON boards(user_id);

CREATE TABLE IF NOT EXISTS board_members (
    board_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'editor',
    joined_at TEXT NOT NULL,
    PRIMARY KEY (board_id, user_id),
    FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_board_members_user ON board_members(user_id);

CREATE TABLE IF NOT EXISTS lists (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    title TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_lists_board ON lists(board_id, position);

CREATE TABLE IF NOT EXISTS labels (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_labels_board ON labels(board_id);

CREATE TABLE IF NOT EXISTS cards (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    list_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    due_date TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
    FOREIGN KEY (list_id) REFERENCES lists(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cards_list ON cards(list_id, position);
CREATE INDEX IF NOT EXISTS idx_cards_board ON cards(board_id);

CREATE TABLE IF NOT EXISTS card_labels (
    card_id TEXT NOT NULL,
    label_id TEXT NOT NULL,
    PRIMARY KEY (card_id, label_id),
    FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
    FOREIGN KEY (label_id) REFERENCES labels(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS checklist_items (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL,
    title TEXT NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_checklist_card ON checklist_items(card_id, position);

CREATE TABLE IF NOT EXISTS card_assignees (
    card_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    assigned_at TEXT NOT NULL,
    PRIMARY KEY (card_id, user_id),
    FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_card_assignees_user ON card_assignees(user_id);

CREATE TABLE IF NOT EXISTS board_activity (
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    user_id TEXT,
    action TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_board_activity_board ON board_activity(board_id, created_at DESC);
"""


def _migrate_sqlite(conn):
    """Apply safe, additive schema migrations for existing SQLite databases."""
    cols = {row[1] for row in conn.execute("PRAGMA table_info(boards)").fetchall()}
    if "invite_code" not in cols:
        conn.execute("ALTER TABLE boards ADD COLUMN invite_code TEXT")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_boards_invite_code ON boards(invite_code)")
    if "invite_role" not in cols:
        conn.execute("ALTER TABLE boards ADD COLUMN invite_role TEXT NOT NULL DEFAULT 'editor'")

    # Backfill board_members with owner rows for any pre-existing boards
    conn.execute(
        """
        INSERT OR IGNORE INTO board_members (board_id, user_id, role, joined_at)
        SELECT id, user_id, 'owner', created_at FROM boards
        """
    )
    conn.commit()


def init_db():
    """Initialize schema for the active database backend."""
    if is_postgres():
        schema_file = Path(__file__).resolve().parent / "schema_pg.sql"
        sql = schema_file.read_text(encoding="utf-8")
        with get_db() as db:
            cur = db._conn.cursor()
            cur.execute(sql)
            cur.execute("ALTER TABLE boards ADD COLUMN IF NOT EXISTS invite_code TEXT UNIQUE")
            cur.execute("ALTER TABLE boards ADD COLUMN IF NOT EXISTS invite_role TEXT NOT NULL DEFAULT 'editor'")
            cur.execute(
                """
                INSERT INTO board_members (board_id, user_id, role, joined_at)
                SELECT id, user_id, 'owner', created_at FROM boards
                ON CONFLICT (board_id, user_id) DO NOTHING
                """
            )
    else:
        db_path = get_sqlite_path()
        db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(db_path), timeout=15.0)
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(SQLITE_SCHEMA)
            _migrate_sqlite(conn)
            conn.commit()
        finally:
            conn.close()
