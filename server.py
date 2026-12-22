"""
Multi-threaded HTTP server exposing the Trello Clone REST API and serving the SPA frontend.
Supports multi-user boards, roles (owner/editor/viewer), invite links, card assignees,
activity log, and lightweight live-sync polling.
"""

import datetime
import json
import mimetypes
import os
import re
import secrets
import uuid
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

from backend.auth import (
    COOKIE_NAME,
    clear_session_cookie,
    create_token,
    decode_token,
    hash_password,
    make_session_cookie,
    verify_password,
)
from backend.db import get_db, init_db, is_postgres
from backend.seed import DEFAULT_LABELS, create_starter_board, seed_demo_data

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
VALID_PRIORITIES = {"low", "medium", "high", "urgent"}
VALID_MEMBER_ROLES = {"editor", "viewer"}
ROLE_RANK = {"viewer": 1, "editor": 2, "owner": 3}
AVATAR_COLORS = ["#0c66e4", "#1f845a", "#8270db", "#c9372c", "#0c8599", "#a54800"]

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def _uid() -> str:
    return str(uuid.uuid4())


def _safe_user(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "avatar_color": row["avatar_color"],
        "created_at": row["created_at"],
    }


def _touch_board(db, board_id: str):
    db.execute("UPDATE boards SET updated_at = ? WHERE id = ?", (_now(), board_id))


def _log_activity(db, board_id: str, user_id: Optional[str], action: str, detail: str):
    db.execute(
        """
        INSERT INTO board_activity (id, board_id, user_id, action, detail, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (_uid(), board_id, user_id, action, detail[:300], _now()),
    )


def _get_board_role(db, board_id: str, user_id: str) -> Optional[str]:
    row = db.fetchone(
        "SELECT role FROM board_members WHERE board_id = ? AND user_id = ?",
        (board_id, user_id),
    )
    if row:
        return row["role"]
    owner = db.fetchone(
        "SELECT id FROM boards WHERE id = ? AND user_id = ?",
        (board_id, user_id),
    )
    if owner:
        return "owner"
    return None


def _load_board_members(db, board_id: str) -> list[dict]:
    rows = db.fetchall(
        """
        SELECT u.id, u.name, u.email, u.avatar_color, bm.role, bm.joined_at
        FROM board_members bm
        JOIN users u ON u.id = bm.user_id
        WHERE bm.board_id = ?
        ORDER BY
            CASE bm.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END,
            bm.joined_at ASC
        """,
        (board_id,),
    )
    return rows


def _load_board_activity(db, board_id: str, limit: int = 40) -> list[dict]:
    rows = db.fetchall(
        """
        SELECT a.id, a.board_id, a.user_id, a.action, a.detail, a.created_at,
               u.name AS user_name, u.avatar_color AS user_color
        FROM board_activity a
        LEFT JOIN users u ON u.id = a.user_id
        WHERE a.board_id = ?
        ORDER BY a.created_at DESC
        LIMIT ?
        """,
        (board_id, limit),
    )
    return rows


def _serialize_board_summary(row: dict, members: Optional[list] = None) -> dict:
    role = row.get("my_role") or "owner"
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"],
        "background": row["background"],
        "starred": bool(row["starred"]),
        "position": row["position"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "owner_id": row["user_id"],
        "my_role": role,
        "is_owner": role == "owner",
        "list_count": int(row.get("list_count") or 0),
        "card_count": int(row.get("card_count") or 0),
        "completed_count": int(row.get("completed_count") or 0),
        "member_count": int(row.get("member_count") or (len(members) if members else 1)),
        "members": (members or [])[:5],
    }


def _load_full_board(db, board_id: str, user_id: str) -> Optional[dict]:
    role = _get_board_role(db, board_id, user_id)
    if not role:
        return None
    board = db.fetchone("SELECT * FROM boards WHERE id = ?", (board_id,))
    if not board:
        return None

    members = _load_board_members(db, board_id)
    member_map = {m["id"]: m for m in members}

    labels = db.fetchall(
        "SELECT id, board_id, name, color FROM labels WHERE board_id = ? ORDER BY name ASC",
        (board_id,),
    )
    label_map = {l["id"]: l for l in labels}

    lists = db.fetchall(
        "SELECT id, board_id, title, position, created_at, updated_at FROM lists WHERE board_id = ? ORDER BY position ASC, created_at ASC",
        (board_id,),
    )
    cards = db.fetchall(
        """
        SELECT id, board_id, list_id, title, description, position, due_date, priority, completed, created_at, updated_at
        FROM cards WHERE board_id = ? ORDER BY position ASC, created_at ASC
        """,
        (board_id,),
    )

    card_ids = [c["id"] for c in cards]
    labels_by_card: dict[str, list] = {cid: [] for cid in card_ids}
    checklist_by_card: dict[str, list] = {cid: [] for cid in card_ids}
    assignees_by_card: dict[str, list] = {cid: [] for cid in card_ids}

    if card_ids:
        placeholders = ",".join("?" for _ in card_ids)
        cl_rows = db.fetchall(
            f"SELECT card_id, label_id FROM card_labels WHERE card_id IN ({placeholders})",
            card_ids,
        )
        for r in cl_rows:
            lbl = label_map.get(r["label_id"])
            if lbl:
                labels_by_card[r["card_id"]].append(lbl)

        ci_rows = db.fetchall(
            f"""
            SELECT id, card_id, title, completed, position
            FROM checklist_items
            WHERE card_id IN ({placeholders})
            ORDER BY position ASC
            """,
            card_ids,
        )
        for r in ci_rows:
            checklist_by_card[r["card_id"]].append(
                {
                    "id": r["id"],
                    "card_id": r["card_id"],
                    "title": r["title"],
                    "completed": bool(r["completed"]),
                    "position": r["position"],
                }
            )

        ca_rows = db.fetchall(
            f"""
            SELECT card_id, user_id
            FROM card_assignees
            WHERE card_id IN ({placeholders})
            ORDER BY assigned_at ASC
            """,
            card_ids,
        )
        for r in ca_rows:
            member = member_map.get(r["user_id"])
            if member:
                assignees_by_card[r["card_id"]].append(
                    {
                        "id": member["id"],
                        "name": member["name"],
                        "email": member["email"],
                        "avatar_color": member["avatar_color"],
                    }
                )

    cards_by_list: dict[str, list] = {l["id"]: [] for l in lists}
    for c in cards:
        cards_by_list.setdefault(c["list_id"], []).append(
            {
                "id": c["id"],
                "board_id": c["board_id"],
                "list_id": c["list_id"],
                "title": c["title"],
                "description": c["description"],
                "position": c["position"],
                "due_date": c["due_date"],
                "priority": c["priority"],
                "completed": bool(c["completed"]),
                "created_at": c["created_at"],
                "updated_at": c["updated_at"],
                "labels": labels_by_card.get(c["id"], []),
                "checklist": checklist_by_card.get(c["id"], []),
                "assignees": assignees_by_card.get(c["id"], []),
            }
        )

    activity = _load_board_activity(db, board_id, limit=40)

    return {
        "id": board["id"],
        "title": board["title"],
        "description": board["description"],
        "background": board["background"],
        "starred": bool(board["starred"]),
        "position": board["position"],
        "owner_id": board["user_id"],
        "my_role": role,
        "is_owner": role == "owner",
        "invite_code": board["invite_code"] if role == "owner" else None,
        "invite_role": board["invite_role"] or "editor",
        "created_at": board["created_at"],
        "updated_at": board["updated_at"],
        "members": members,
        "labels": labels,
        "activity": activity,
        "lists": [
            {
                "id": l["id"],
                "board_id": l["board_id"],
                "title": l["title"],
                "position": l["position"],
                "created_at": l["created_at"],
                "updated_at": l["updated_at"],
                "cards": cards_by_list.get(l["id"], []),
            }
            for l in lists
        ],
    }


def _load_card_detail(db, card_id: str) -> Optional[dict]:
    c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
    if not c:
        return None
    labels = db.fetchall(
        """
        SELECT l.id, l.board_id, l.name, l.color
        FROM labels l
        JOIN card_labels cl ON cl.label_id = l.id
        WHERE cl.card_id = ?
        ORDER BY l.name ASC
        """,
        (card_id,),
    )
    checklist = db.fetchall(
        "SELECT id, card_id, title, completed, position FROM checklist_items WHERE card_id = ? ORDER BY position ASC",
        (card_id,),
    )
    assignees = db.fetchall(
        """
        SELECT u.id, u.name, u.email, u.avatar_color
        FROM card_assignees ca
        JOIN users u ON u.id = ca.user_id
        WHERE ca.card_id = ?
        ORDER BY ca.assigned_at ASC
        """,
        (card_id,),
    )
    return {
        "id": c["id"],
        "board_id": c["board_id"],
        "list_id": c["list_id"],
        "title": c["title"],
        "description": c["description"],
        "position": c["position"],
        "due_date": c["due_date"],
        "priority": c["priority"],
        "completed": bool(c["completed"]),
        "created_at": c["created_at"],
        "updated_at": c["updated_at"],
        "labels": labels,
        "assignees": assignees,
        "checklist": [
            {
                "id": i["id"],
                "card_id": i["card_id"],
                "title": i["title"],
                "completed": bool(i["completed"]),
                "position": i["position"],
            }
            for i in checklist
        ],
    }


def _reindex_list(db, list_id: str):
    rows = db.fetchall(
        "SELECT id FROM cards WHERE list_id = ? ORDER BY position ASC, updated_at ASC",
        (list_id,),
    )
    for idx, r in enumerate(rows):
        db.execute("UPDATE cards SET position = ? WHERE id = ?", (idx, r["id"]))


class TrelloHandler(BaseHTTPRequestHandler):
    server_version = "TrelloClone/2.0"

    def log_message(self, format: str, *args: Any):
        if os.environ.get("QUIET_LOGS") == "1":
            return
        super().log_message(format, *args)

    # ---- HTTP helpers ----
    def _send_json(self, data: Any, status: int = 200, extra_headers: Optional[list] = None):
        payload = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(payload)

    def _error(self, message: str, status: int = 400):
        self._send_json({"error": message}, status=status)

    def _read_json(self) -> Optional[dict]:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._error("Invalid Content-Length header", 400)
            return None
        if length == 0:
            return {}
        if length > 2 * 1024 * 1024:
            self._error("Payload too large", 413)
            return None
        try:
            raw = self.rfile.read(length).decode("utf-8")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                self._error("Expected JSON object", 400)
                return None
            return parsed
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._error("Invalid JSON body", 400)
            return None

    def _extract_token(self) -> Optional[str]:
        auth_header = self.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            return auth_header[7:].strip()
        cookie_header = self.headers.get("Cookie", "")
        if cookie_header:
            cookie = SimpleCookie()
            try:
                cookie.load(cookie_header)
                if COOKIE_NAME in cookie:
                    return cookie[COOKIE_NAME].value
            except Exception:
                pass
        return None

    def _current_user(self, db) -> Optional[dict]:
        token = self._extract_token()
        payload = decode_token(token) if token else None
        if not payload or not payload.get("sub"):
            return None
        return db.fetchone("SELECT * FROM users WHERE id = ?", (payload["sub"],))

    def _require_user(self, db) -> Optional[dict]:
        user = self._current_user(db)
        if not user:
            self._error("Authentication required", 401)
            return None
        return user

    def _require_board_access(self, db, board_id: str, user_id: str, min_role: str = "viewer"):
        """Check board exists and user meets min_role. Returns (board, role) or (None, None)."""
        role = _get_board_role(db, board_id, user_id)
        if not role:
            self._error("Board not found", 404)
            return None, None
        board = db.fetchone("SELECT * FROM boards WHERE id = ?", (board_id,))
        if not board:
            self._error("Board not found", 404)
            return None, None
        if ROLE_RANK.get(role, 0) < ROLE_RANK.get(min_role, 1):
            msg = "Only the board owner can do that" if min_role == "owner" else "View-only access cannot modify this board"
            self._error(msg, 403)
            return None, None
        return board, role

    # ---- Dispatch ----
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        if path.startswith("/api/"):
            self._route_api("GET", path)
        else:
            self._serve_static(path)

    def do_HEAD(self):
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/"):
            self.send_response(405)
            self.end_headers()
        else:
            self._serve_static(parsed.path, head_only=True)

    def do_POST(self):
        self._route_api("POST", urlparse(self.path).path)

    def do_PATCH(self):
        self._route_api("PATCH", urlparse(self.path).path)

    def do_PUT(self):
        self._route_api("PATCH", urlparse(self.path).path)

    def do_DELETE(self):
        self._route_api("DELETE", urlparse(self.path).path)

    # ---- Static SPA serving ----
    def _serve_static(self, path: str, head_only: bool = False):
        if path == "/" or path == "":
            target = FRONTEND_DIR / "index.html"
        else:
            rel = path.lstrip("/")
            candidate = (FRONTEND_DIR / rel).resolve()
            if not str(candidate).startswith(str(FRONTEND_DIR.resolve())):
                self.send_response(403)
                self.end_headers()
                return
            if candidate.is_file():
                target = candidate
            else:
                target = FRONTEND_DIR / "index.html"

        if not target.is_file():
            self.send_response(404)
            self.end_headers()
            return

        mime, _ = mimetypes.guess_type(str(target))
        if not mime:
            mime = "application/octet-stream"
        if mime.startswith("text/") or mime in ("application/javascript", "application/json"):
            mime += "; charset=utf-8"

        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        if target.name == "index.html":
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=300")
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    # ---- API router ----
    def _route_api(self, method: str, path: str):
        try:
            # Health
            if method == "GET" and path == "/api/health":
                return self._send_json(
                    {
                        "status": "ok",
                        "database": "postgresql" if is_postgres() else "sqlite",
                    }
                )

            # Auth endpoints
            if method == "POST" and path == "/api/auth/register":
                return self._handle_register()
            if method == "POST" and path == "/api/auth/login":
                return self._handle_login()
            if method == "POST" and path == "/api/auth/logout":
                return self._send_json(
                    {"ok": True},
                    extra_headers=[("Set-Cookie", clear_session_cookie())],
                )
            if method == "GET" and path == "/api/auth/me":
                with get_db() as db:
                    user = self._require_user(db)
                    if not user:
                        return
                    return self._send_json({"user": _safe_user(user)})

            # Join via invite link
            m = re.fullmatch(r"/api/boards/join/([^/]+)", path)
            if m and method == "POST":
                return self._handle_join_by_invite(m.group(1))

            # Boards
            if path == "/api/boards":
                if method == "GET":
                    return self._handle_list_boards()
                if method == "POST":
                    return self._handle_create_board()

            m = re.fullmatch(r"/api/boards/([^/]+)", path)
            if m:
                board_id = m.group(1)
                if method == "GET":
                    return self._handle_get_board(board_id)
                if method == "PATCH":
                    return self._handle_update_board(board_id)
                if method == "DELETE":
                    return self._handle_delete_board(board_id)

            m = re.fullmatch(r"/api/boards/([^/]+)/version", path)
            if m and method == "GET":
                return self._handle_board_version(m.group(1))

            m = re.fullmatch(r"/api/boards/([^/]+)/activity", path)
            if m and method == "GET":
                return self._handle_board_activity(m.group(1))

            m = re.fullmatch(r"/api/boards/([^/]+)/invite-link", path)
            if m and method == "POST":
                return self._handle_invite_link(m.group(1))

            m = re.fullmatch(r"/api/boards/([^/]+)/members", path)
            if m:
                board_id = m.group(1)
                if method == "GET":
                    return self._handle_list_members(board_id)
                if method == "POST":
                    return self._handle_add_member(board_id)

            m = re.fullmatch(r"/api/boards/([^/]+)/members/([^/]+)", path)
            if m:
                board_id, member_uid = m.group(1), m.group(2)
                if method == "PATCH":
                    return self._handle_update_member_role(board_id, member_uid)
                if method == "DELETE":
                    return self._handle_remove_member(board_id, member_uid)

            m = re.fullmatch(r"/api/boards/([^/]+)/lists", path)
            if m and method == "POST":
                return self._handle_create_list(m.group(1))

            m = re.fullmatch(r"/api/boards/([^/]+)/lists/reorder", path)
            if m and method == "POST":
                return self._handle_reorder_lists(m.group(1))

            m = re.fullmatch(r"/api/boards/([^/]+)/labels", path)
            if m and method == "POST":
                return self._handle_create_label(m.group(1))

            # Lists
            m = re.fullmatch(r"/api/lists/([^/]+)", path)
            if m:
                list_id = m.group(1)
                if method == "PATCH":
                    return self._handle_update_list(list_id)
                if method == "DELETE":
                    return self._handle_delete_list(list_id)

            m = re.fullmatch(r"/api/lists/([^/]+)/cards", path)
            if m and method == "POST":
                return self._handle_create_card(m.group(1))

            # Labels
            m = re.fullmatch(r"/api/labels/([^/]+)", path)
            if m:
                label_id = m.group(1)
                if method == "PATCH":
                    return self._handle_update_label(label_id)
                if method == "DELETE":
                    return self._handle_delete_label(label_id)

            # Card move (drag and drop)
            if method == "POST" and path == "/api/cards/move":
                return self._handle_move_card()

            # Cards
            m = re.fullmatch(r"/api/cards/([^/]+)", path)
            if m:
                card_id = m.group(1)
                if method == "PATCH":
                    return self._handle_update_card(card_id)
                if method == "DELETE":
                    return self._handle_delete_card(card_id)

            m = re.fullmatch(r"/api/cards/([^/]+)/labels", path)
            if m and method == "POST":
                return self._handle_toggle_card_label(m.group(1))

            m = re.fullmatch(r"/api/cards/([^/]+)/assignees", path)
            if m and method == "POST":
                return self._handle_toggle_card_assignee(m.group(1))

            m = re.fullmatch(r"/api/cards/([^/]+)/checklist", path)
            if m and method == "POST":
                return self._handle_add_checklist_item(m.group(1))

            # Checklist items
            m = re.fullmatch(r"/api/checklist/([^/]+)", path)
            if m:
                item_id = m.group(1)
                if method == "PATCH":
                    return self._handle_update_checklist_item(item_id)
                if method == "DELETE":
                    return self._handle_delete_checklist_item(item_id)

            return self._error(f"Endpoint not found: {method} {path}", 404)
        except Exception as exc:
            print(f"[API ERROR] {method} {path}: {exc}")
            return self._error("Internal server error", 500)

    # ---- Auth handlers ----
    def _handle_register(self):
        body = self._read_json()
        if body is None:
            return
        name = str(body.get("name", "")).strip()
        email = str(body.get("email", "")).strip().lower()
        password = str(body.get("password", ""))

        if len(name) < 2 or len(name) > 80:
            return self._error("Name must be between 2 and 80 characters", 400)
        if not EMAIL_RE.match(email):
            return self._error("Please enter a valid email address", 400)
        if len(password) < 6:
            return self._error("Password must be at least 6 characters", 400)

        with get_db() as db:
            existing = db.fetchone("SELECT id FROM users WHERE email = ?", (email,))
            if existing:
                return self._error("An account with this email already exists", 409)

            user_id = _uid()
            now = _now()
            color = AVATAR_COLORS[abs(hash(email)) % len(AVATAR_COLORS)]
            db.execute(
                """
                INSERT INTO users (id, name, email, password_hash, avatar_color, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (user_id, name, email, hash_password(password), color, now),
            )
            create_starter_board(db, user_id, f"{name.split()[0]}'s Workspace Board")
            user = db.fetchone("SELECT * FROM users WHERE id = ?", (user_id,))

        token = create_token(user_id, email)
        self._send_json(
            {"user": _safe_user(user), "token": token},
            status=201,
            extra_headers=[("Set-Cookie", make_session_cookie(token))],
        )

    def _handle_login(self):
        body = self._read_json()
        if body is None:
            return
        email = str(body.get("email", "")).strip().lower()
        password = str(body.get("password", ""))

        if not email or not password:
            return self._error("Email and password are required", 400)

        with get_db() as db:
            user = db.fetchone("SELECT * FROM users WHERE email = ?", (email,))
            if not user or not verify_password(password, user["password_hash"]):
                return self._error("Invalid email or password", 401)

        token = create_token(user["id"], user["email"])
        self._send_json(
            {"user": _safe_user(user), "token": token},
            extra_headers=[("Set-Cookie", make_session_cookie(token))],
        )

    # ---- Board handlers ----
    def _handle_list_boards(self):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            rows = db.fetchall(
                """
                SELECT b.*,
                    bm.role AS my_role,
                    (SELECT COUNT(*) FROM lists l WHERE l.board_id = b.id) AS list_count,
                    (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id) AS card_count,
                    (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id AND c.completed = 1) AS completed_count,
                    (SELECT COUNT(*) FROM board_members m WHERE m.board_id = b.id) AS member_count
                FROM boards b
                JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ?
                ORDER BY b.starred DESC, b.updated_at DESC
                """,
                (user["id"],),
            )
            board_ids = [r["id"] for r in rows]
            members_by_board: dict[str, list] = {bid: [] for bid in board_ids}
            if board_ids:
                placeholders = ",".join("?" for _ in board_ids)
                mrows = db.fetchall(
                    f"""
                    SELECT bm.board_id, u.id, u.name, u.avatar_color, bm.role
                    FROM board_members bm
                    JOIN users u ON u.id = bm.user_id
                    WHERE bm.board_id IN ({placeholders})
                    ORDER BY CASE bm.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, bm.joined_at ASC
                    """,
                    board_ids,
                )
                for mr in mrows:
                    members_by_board[mr["board_id"]].append(
                        {
                            "id": mr["id"],
                            "name": mr["name"],
                            "avatar_color": mr["avatar_color"],
                            "role": mr["role"],
                        }
                    )
            self._send_json(
                {
                    "boards": [
                        _serialize_board_summary(r, members_by_board.get(r["id"], []))
                        for r in rows
                    ]
                }
            )

    def _handle_create_board(self):
        body = self._read_json()
        if body is None:
            return
        title = str(body.get("title", "")).strip()
        description = str(body.get("description", "")).strip()[:500]
        background = str(
            body.get("background", "linear-gradient(135deg, #0079bf 0%, #5067c5 100%)")
        ).strip()
        starred = 1 if body.get("starred") else 0
        with_defaults = body.get("with_default_lists", True)

        if not title or len(title) > 100:
            return self._error("Board title must be between 1 and 100 characters", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            cnt_row = db.fetchone("SELECT COUNT(*) AS cnt FROM boards WHERE user_id = ?", (user["id"],))
            pos = int(cnt_row["cnt"]) if cnt_row else 0
            now = _now()
            board_id = _uid()
            db.execute(
                """
                INSERT INTO boards (id, user_id, title, description, background, starred, position, invite_code, invite_role, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'editor', ?, ?)
                """,
                (board_id, user["id"], title, description, background, starred, pos, now, now),
            )
            db.execute(
                "INSERT INTO board_members (board_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)",
                (board_id, user["id"], now),
            )
            for name, color in DEFAULT_LABELS:
                db.execute(
                    "INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)",
                    (_uid(), board_id, name, color),
                )
            if with_defaults:
                for idx, ltitle in enumerate(["To Do", "In Progress", "Done"]):
                    db.execute(
                        "INSERT INTO lists (id, board_id, title, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (_uid(), board_id, ltitle, idx, now, now),
                    )
            _log_activity(db, board_id, user["id"], "board_created", f'created board "{title}"')
            full = _load_full_board(db, board_id, user["id"])
        self._send_json({"board": full}, status=201)

    def _handle_get_board(self, board_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board = _load_full_board(db, board_id, user["id"])
            if not board:
                return self._error("Board not found", 404)
            self._send_json({"board": board})

    def _handle_board_version(self, board_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, role = self._require_board_access(db, board_id, user["id"], min_role="viewer")
            if not board:
                return
            a_row = db.fetchone("SELECT COUNT(*) AS cnt FROM board_activity WHERE board_id = ?", (board_id,))
            m_row = db.fetchone("SELECT COUNT(*) AS cnt FROM board_members WHERE board_id = ?", (board_id,))
            self._send_json(
                {
                    "updated_at": board["updated_at"],
                    "activity_count": int(a_row["cnt"]) if a_row else 0,
                    "member_count": int(m_row["cnt"]) if m_row else 1,
                    "my_role": role,
                }
            )

    def _handle_board_activity(self, board_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="viewer")
            if not board:
                return
            self._send_json({"activity": _load_board_activity(db, board_id, limit=50)})

    def _handle_update_board(self, board_id: str):
        body = self._read_json()
        if body is None:
            return
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            # Allow any member to star? Only owner edits title/desc/bg
            only_star = set(body.keys()) == {"starred"}
            min_role = "viewer" if only_star else "owner"
            board, role = self._require_board_access(db, board_id, user["id"], min_role=min_role)
            if not board:
                return

            title = str(body["title"]).strip() if "title" in body else board["title"]
            description = str(body["description"]).strip()[:500] if "description" in body else board["description"]
            background = str(body["background"]).strip() if "background" in body else board["background"]
            starred = (1 if body["starred"] else 0) if "starred" in body else board["starred"]

            if not title or len(title) > 100:
                return self._error("Board title must be between 1 and 100 characters", 400)

            now = _now()
            db.execute(
                """
                UPDATE boards SET title = ?, description = ?, background = ?, starred = ?, updated_at = ?
                WHERE id = ?
                """,
                (title, description, background, starred, now, board_id),
            )
            if "title" in body and title != board["title"]:
                _log_activity(db, board_id, user["id"], "board_updated", f'renamed board to "{title}"')
            updated = db.fetchone(
                """
                SELECT b.*,
                    ? AS my_role,
                    (SELECT COUNT(*) FROM lists l WHERE l.board_id = b.id) AS list_count,
                    (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id) AS card_count,
                    (SELECT COUNT(*) FROM cards c WHERE c.board_id = b.id AND c.completed = 1) AS completed_count,
                    (SELECT COUNT(*) FROM board_members m WHERE m.board_id = b.id) AS member_count
                FROM boards b WHERE b.id = ?
                """,
                (role, board_id),
            )
            members = _load_board_members(db, board_id)
            self._send_json({"board": _serialize_board_summary(updated, members)})

    def _handle_delete_board(self, board_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="owner")
            if not board:
                return
            db.execute("DELETE FROM boards WHERE id = ?", (board_id,))
        self._send_json({"ok": True})

    # ---- Membership & invite link handlers ----
    def _handle_list_members(self, board_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, role = self._require_board_access(db, board_id, user["id"], min_role="viewer")
            if not board:
                return
            self._send_json(
                {
                    "members": _load_board_members(db, board_id),
                    "invite_code": board["invite_code"] if role == "owner" else None,
                    "invite_role": board["invite_role"] or "editor",
                }
            )

    def _handle_add_member(self, board_id: str):
        body = self._read_json()
        if body is None:
            return
        email = str(body.get("email", "")).strip().lower()
        role = str(body.get("role", "editor")).strip().lower()
        if not EMAIL_RE.match(email):
            return self._error("Please enter a valid email address", 400)
        if role not in VALID_MEMBER_ROLES:
            return self._error("Role must be 'editor' or 'viewer'", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="owner")
            if not board:
                return
            target = db.fetchone("SELECT * FROM users WHERE email = ?", (email,))
            if not target:
                return self._error(
                    f'No account found for "{email}". Have them register first or share the invite link!',
                    404,
                )
            existing = db.fetchone(
                "SELECT role FROM board_members WHERE board_id = ? AND user_id = ?",
                (board_id, target["id"]),
            )
            if existing:
                return self._error(f'{target["name"]} is already a member of this board', 409)
            now = _now()
            db.execute(
                "INSERT INTO board_members (board_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)",
                (board_id, target["id"], role, now),
            )
            _log_activity(
                db,
                board_id,
                user["id"],
                "member_added",
                f'added {target["name"]} as {role}',
            )
            _touch_board(db, board_id)
            members = _load_board_members(db, board_id)
        self._send_json({"members": members}, status=201)

    def _handle_update_member_role(self, board_id: str, member_uid: str):
        body = self._read_json()
        if body is None:
            return
        role = str(body.get("role", "")).strip().lower()
        if role not in VALID_MEMBER_ROLES:
            return self._error("Role must be 'editor' or 'viewer'", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="owner")
            if not board:
                return
            existing = db.fetchone(
                """
                SELECT bm.role, u.name FROM board_members bm
                JOIN users u ON u.id = bm.user_id
                WHERE bm.board_id = ? AND bm.user_id = ?
                """,
                (board_id, member_uid),
            )
            if not existing:
                return self._error("Member not found", 404)
            if existing["role"] == "owner":
                return self._error("Cannot change the board owner's role", 400)
            db.execute(
                "UPDATE board_members SET role = ? WHERE board_id = ? AND user_id = ?",
                (role, board_id, member_uid),
            )
            _log_activity(
                db,
                board_id,
                user["id"],
                "member_role",
                f'changed {existing["name"]}\'s role to {role}',
            )
            _touch_board(db, board_id)
            members = _load_board_members(db, board_id)
        self._send_json({"members": members})

    def _handle_remove_member(self, board_id: str, member_uid: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            is_self = member_uid == user["id"]
            board, my_role = self._require_board_access(
                db, board_id, user["id"], min_role="viewer" if is_self else "owner"
            )
            if not board:
                return
            existing = db.fetchone(
                """
                SELECT bm.role, u.name FROM board_members bm
                JOIN users u ON u.id = bm.user_id
                WHERE bm.board_id = ? AND bm.user_id = ?
                """,
                (board_id, member_uid),
            )
            if not existing:
                return self._error("Member not found", 404)
            if existing["role"] == "owner":
                return self._error("The board owner cannot be removed", 400)
            db.execute(
                "DELETE FROM board_members WHERE board_id = ? AND user_id = ?",
                (board_id, member_uid),
            )
            # Also unassign from any cards on this board
            db.execute(
                """
                DELETE FROM card_assignees
                WHERE user_id = ? AND card_id IN (SELECT id FROM cards WHERE board_id = ?)
                """,
                (member_uid, board_id),
            )
            detail = "left the board" if is_self else f'removed {existing["name"]} from the board'
            _log_activity(db, board_id, user["id"], "member_removed", detail)
            _touch_board(db, board_id)
            members = _load_board_members(db, board_id) if my_role == "owner" else []
        self._send_json({"ok": True, "members": members})

    def _handle_invite_link(self, board_id: str):
        body = self._read_json()
        if body is None:
            return
        action = str(body.get("action", "enable")).strip().lower()
        role = str(body.get("role", "editor")).strip().lower()
        if role not in VALID_MEMBER_ROLES:
            role = "editor"

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="owner")
            if not board:
                return

            if action == "disable":
                new_code = None
            elif action == "reset" or not board["invite_code"]:
                new_code = secrets.token_urlsafe(12)
            else:
                new_code = board["invite_code"]

            db.execute(
                "UPDATE boards SET invite_code = ?, invite_role = ?, updated_at = ? WHERE id = ?",
                (new_code, role, _now(), board_id),
            )
            self._send_json({"invite_code": new_code, "invite_role": role})

    def _handle_join_by_invite(self, invite_code: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board = db.fetchone(
                "SELECT * FROM boards WHERE invite_code = ?",
                (invite_code,),
            )
            if not board:
                return self._error("This invite link is invalid or has been disabled", 404)

            existing = db.fetchone(
                "SELECT role FROM board_members WHERE board_id = ? AND user_id = ?",
                (board["id"], user["id"]),
            )
            if existing:
                return self._send_json(
                    {
                        "board_id": board["id"],
                        "title": board["title"],
                        "already_member": True,
                        "role": existing["role"],
                    }
                )

            role = board["invite_role"] if board["invite_role"] in VALID_MEMBER_ROLES else "editor"
            db.execute(
                "INSERT INTO board_members (board_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)",
                (board["id"], user["id"], role, _now()),
            )
            _log_activity(
                db,
                board["id"],
                user["id"],
                "member_joined",
                f'joined the board via invite link as {role}',
            )
            _touch_board(db, board["id"])
            self._send_json(
                {
                    "board_id": board["id"],
                    "title": board["title"],
                    "already_member": False,
                    "role": role,
                },
                status=201,
            )

    # ---- List handlers ----
    def _handle_create_list(self, board_id: str):
        body = self._read_json()
        if body is None:
            return
        title = str(body.get("title", "")).strip()
        if not title or len(title) > 80:
            return self._error("List title must be between 1 and 80 characters", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="editor")
            if not board:
                return
            row = db.fetchone("SELECT COALESCE(MAX(position), -1) AS mx FROM lists WHERE board_id = ?", (board_id,))
            pos = int(row["mx"]) + 1 if row else 0
            now = _now()
            list_id = _uid()
            db.execute(
                "INSERT INTO lists (id, board_id, title, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (list_id, board_id, title, pos, now, now),
            )
            _log_activity(db, board_id, user["id"], "list_created", f'added list "{title}"')
            _touch_board(db, board_id)
            created = db.fetchone("SELECT * FROM lists WHERE id = ?", (list_id,))
        self._send_json({"list": {**created, "cards": []}}, status=201)

    def _handle_update_list(self, list_id: str):
        body = self._read_json()
        if body is None:
            return
        title = str(body.get("title", "")).strip()
        if not title or len(title) > 80:
            return self._error("List title must be between 1 and 80 characters", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            lst = db.fetchone("SELECT * FROM lists WHERE id = ?", (list_id,))
            if not lst:
                return self._error("List not found", 404)
            board, _ = self._require_board_access(db, lst["board_id"], user["id"], min_role="editor")
            if not board:
                return
            now = _now()
            db.execute("UPDATE lists SET title = ?, updated_at = ? WHERE id = ?", (title, now, list_id))
            _touch_board(db, lst["board_id"])
            updated = db.fetchone("SELECT * FROM lists WHERE id = ?", (list_id,))
        self._send_json({"list": updated})

    def _handle_delete_list(self, list_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            lst = db.fetchone("SELECT * FROM lists WHERE id = ?", (list_id,))
            if not lst:
                return self._error("List not found", 404)
            board, _ = self._require_board_access(db, lst["board_id"], user["id"], min_role="editor")
            if not board:
                return
            db.execute("DELETE FROM lists WHERE id = ?", (list_id,))
            _log_activity(db, lst["board_id"], user["id"], "list_deleted", f'deleted list "{lst["title"]}"')
            _touch_board(db, lst["board_id"])
        self._send_json({"ok": True})

    def _handle_reorder_lists(self, board_id: str):
        body = self._read_json()
        if body is None:
            return
        list_ids = body.get("list_ids")
        if not isinstance(list_ids, list):
            return self._error("list_ids must be an array", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="editor")
            if not board:
                return
            existing_rows = db.fetchall("SELECT id FROM lists WHERE board_id = ?", (board_id,))
            valid_ids = {r["id"] for r in existing_rows}
            pos = 0
            seen = set()
            for lid in list_ids:
                if lid in valid_ids and lid not in seen:
                    db.execute("UPDATE lists SET position = ? WHERE id = ?", (pos, lid))
                    seen.add(lid)
                    pos += 1
            for lid in valid_ids - seen:
                db.execute("UPDATE lists SET position = ? WHERE id = ?", (pos, lid))
                pos += 1
            _touch_board(db, board_id)
        self._send_json({"ok": True})

    # ---- Label handlers ----
    def _handle_create_label(self, board_id: str):
        body = self._read_json()
        if body is None:
            return
        name = str(body.get("name", "")).strip()[:40]
        color = str(body.get("color", "#0c66e4")).strip()
        if not name:
            return self._error("Label name is required", 400)
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            return self._error("Color must be a hex value like #0c66e4", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            board, _ = self._require_board_access(db, board_id, user["id"], min_role="editor")
            if not board:
                return
            lid = _uid()
            db.execute(
                "INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)",
                (lid, board_id, name, color),
            )
            _touch_board(db, board_id)
            label = db.fetchone("SELECT * FROM labels WHERE id = ?", (lid,))
        self._send_json({"label": label}, status=201)

    def _handle_update_label(self, label_id: str):
        body = self._read_json()
        if body is None:
            return
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            lbl = db.fetchone("SELECT * FROM labels WHERE id = ?", (label_id,))
            if not lbl:
                return self._error("Label not found", 404)
            board, _ = self._require_board_access(db, lbl["board_id"], user["id"], min_role="editor")
            if not board:
                return
            name = str(body["name"]).strip()[:40] if "name" in body else lbl["name"]
            color = str(body["color"]).strip() if "color" in body else lbl["color"]
            if not name:
                return self._error("Label name is required", 400)
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
                return self._error("Color must be a hex value", 400)
            db.execute("UPDATE labels SET name = ?, color = ? WHERE id = ?", (name, color, label_id))
            _touch_board(db, lbl["board_id"])
            updated = db.fetchone("SELECT * FROM labels WHERE id = ?", (label_id,))
        self._send_json({"label": updated})

    def _handle_delete_label(self, label_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            lbl = db.fetchone("SELECT * FROM labels WHERE id = ?", (label_id,))
            if not lbl:
                return self._error("Label not found", 404)
            board, _ = self._require_board_access(db, lbl["board_id"], user["id"], min_role="editor")
            if not board:
                return
            db.execute("DELETE FROM labels WHERE id = ?", (label_id,))
            _touch_board(db, lbl["board_id"])
        self._send_json({"ok": True})

    # ---- Card handlers ----
    def _handle_create_card(self, list_id: str):
        body = self._read_json()
        if body is None:
            return
        title = str(body.get("title", "")).strip()
        description = str(body.get("description", "")).strip()[:5000]
        due_date = body.get("due_date") or None
        priority = str(body.get("priority", "medium")).strip().lower()
        if not title or len(title) > 200:
            return self._error("Card title must be between 1 and 200 characters", 400)
        if priority not in VALID_PRIORITIES:
            priority = "medium"

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            lst = db.fetchone("SELECT * FROM lists WHERE id = ?", (list_id,))
            if not lst:
                return self._error("List not found", 404)
            board, _ = self._require_board_access(db, lst["board_id"], user["id"], min_role="editor")
            if not board:
                return

            row = db.fetchone("SELECT COALESCE(MAX(position), -1) AS mx FROM cards WHERE list_id = ?", (list_id,))
            pos = int(row["mx"]) + 1 if row else 0
            now = _now()
            card_id = _uid()
            db.execute(
                """
                INSERT INTO cards (id, board_id, list_id, title, description, position, due_date, priority, completed, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
                """,
                (card_id, lst["board_id"], list_id, title, description, pos, due_date, priority, now, now),
            )
            _log_activity(db, lst["board_id"], user["id"], "card_created", f'added "{title}" to {lst["title"]}')
            _touch_board(db, lst["board_id"])
            card = _load_card_detail(db, card_id)
        self._send_json({"card": card}, status=201)

    def _handle_update_card(self, card_id: str):
        body = self._read_json()
        if body is None:
            return
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
            if not c:
                return self._error("Card not found", 404)
            board, _ = self._require_board_access(db, c["board_id"], user["id"], min_role="editor")
            if not board:
                return

            title = str(body["title"]).strip() if "title" in body else c["title"]
            if not title or len(title) > 200:
                return self._error("Card title must be between 1 and 200 characters", 400)

            description = str(body["description"]).strip()[:5000] if "description" in body else c["description"]
            due_date = (body["due_date"] or None) if "due_date" in body else c["due_date"]
            priority = str(body["priority"]).strip().lower() if "priority" in body else c["priority"]
            if priority not in VALID_PRIORITIES:
                return self._error("Invalid priority", 400)
            completed = (1 if body["completed"] else 0) if "completed" in body else c["completed"]

            new_list_id = c["list_id"]
            moved_list_name = None
            if "list_id" in body and body["list_id"] != c["list_id"]:
                target_lst = db.fetchone(
                    "SELECT id, title FROM lists WHERE id = ? AND board_id = ?",
                    (body["list_id"], c["board_id"]),
                )
                if not target_lst:
                    return self._error("Target list not found", 404)
                new_list_id = target_lst["id"]
                moved_list_name = target_lst["title"]

            now = _now()
            if new_list_id != c["list_id"]:
                mx = db.fetchone("SELECT COALESCE(MAX(position), -1) AS mx FROM cards WHERE list_id = ?", (new_list_id,))
                new_pos = int(mx["mx"]) + 1 if mx else 0
                db.execute(
                    """
                    UPDATE cards
                    SET title = ?, description = ?, due_date = ?, priority = ?, completed = ?, list_id = ?, position = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (title, description, due_date, priority, completed, new_list_id, new_pos, now, card_id),
                )
                _reindex_list(db, c["list_id"])
                _log_activity(db, c["board_id"], user["id"], "card_moved", f'moved "{title}" to {moved_list_name}')
            else:
                db.execute(
                    """
                    UPDATE cards
                    SET title = ?, description = ?, due_date = ?, priority = ?, completed = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (title, description, due_date, priority, completed, now, card_id),
                )
                if "completed" in body and bool(completed) != bool(c["completed"]):
                    verb = "completed" if completed else "reopened"
                    _log_activity(db, c["board_id"], user["id"], "card_completed", f'{verb} "{title}"')

            if "label_ids" in body and isinstance(body["label_ids"], list):
                valid_labels = {
                    r["id"]
                    for r in db.fetchall("SELECT id FROM labels WHERE board_id = ?", (c["board_id"],))
                }
                db.execute("DELETE FROM card_labels WHERE card_id = ?", (card_id,))
                for lid in set(body["label_ids"]):
                    if lid in valid_labels:
                        db.execute(
                            "INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)",
                            (card_id, lid),
                        )

            _touch_board(db, c["board_id"])
            updated = _load_card_detail(db, card_id)
        self._send_json({"card": updated})

    def _handle_delete_card(self, card_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
            if not c:
                return self._error("Card not found", 404)
            board, _ = self._require_board_access(db, c["board_id"], user["id"], min_role="editor")
            if not board:
                return
            db.execute("DELETE FROM cards WHERE id = ?", (card_id,))
            _reindex_list(db, c["list_id"])
            _log_activity(db, c["board_id"], user["id"], "card_deleted", f'deleted "{c["title"]}"')
            _touch_board(db, c["board_id"])
        self._send_json({"ok": True})

    def _handle_move_card(self):
        body = self._read_json()
        if body is None:
            return
        card_id = body.get("card_id")
        target_list_id = body.get("target_list_id")
        try:
            target_position = int(body.get("target_position", 0))
        except (TypeError, ValueError):
            target_position = 0

        if not card_id or not target_list_id:
            return self._error("card_id and target_list_id are required", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
            if not c:
                return self._error("Card not found", 404)
            board, _ = self._require_board_access(db, c["board_id"], user["id"], min_role="editor")
            if not board:
                return
            target_list = db.fetchone(
                "SELECT id, board_id, title FROM lists WHERE id = ? AND board_id = ?",
                (target_list_id, c["board_id"]),
            )
            if not target_list:
                return self._error("Target list not found", 404)

            source_list_id = c["list_id"]
            now = _now()

            rows = db.fetchall(
                "SELECT id FROM cards WHERE list_id = ? AND id != ? ORDER BY position ASC, updated_at ASC",
                (target_list_id, card_id),
            )
            ordered = [r["id"] for r in rows]
            clamped_pos = max(0, min(target_position, len(ordered)))
            ordered.insert(clamped_pos, card_id)

            db.execute(
                "UPDATE cards SET list_id = ?, updated_at = ? WHERE id = ?",
                (target_list_id, now, card_id),
            )
            for idx, cid in enumerate(ordered):
                db.execute("UPDATE cards SET position = ? WHERE id = ?", (idx, cid))

            if source_list_id != target_list_id:
                _reindex_list(db, source_list_id)
                _log_activity(db, c["board_id"], user["id"], "card_moved", f'moved "{c["title"]}" to {target_list["title"]}')

            _touch_board(db, c["board_id"])
            updated = _load_card_detail(db, card_id)
        self._send_json({"card": updated})

    def _handle_toggle_card_label(self, card_id: str):
        body = self._read_json()
        if body is None:
            return
        label_id = body.get("label_id")
        if not label_id:
            return self._error("label_id is required", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
            if not c:
                return self._error("Card not found", 404)
            board, _ = self._require_board_access(db, c["board_id"], user["id"], min_role="editor")
            if not board:
                return
            lbl = db.fetchone("SELECT id FROM labels WHERE id = ? AND board_id = ?", (label_id, c["board_id"]))
            if not lbl:
                return self._error("Label not found", 404)
            existing = db.fetchone(
                "SELECT card_id FROM card_labels WHERE card_id = ? AND label_id = ?",
                (card_id, label_id),
            )
            if existing:
                db.execute("DELETE FROM card_labels WHERE card_id = ? AND label_id = ?", (card_id, label_id))
            else:
                db.execute("INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)", (card_id, label_id))
            _touch_board(db, c["board_id"])
            updated = _load_card_detail(db, card_id)
        self._send_json({"card": updated})

    def _handle_toggle_card_assignee(self, card_id: str):
        body = self._read_json()
        if body is None:
            return
        target_uid = body.get("user_id")
        if not target_uid:
            return self._error("user_id is required", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
            if not c:
                return self._error("Card not found", 404)
            board, _ = self._require_board_access(db, c["board_id"], user["id"], min_role="editor")
            if not board:
                return
            target_member = db.fetchone(
                """
                SELECT u.id, u.name FROM board_members bm
                JOIN users u ON u.id = bm.user_id
                WHERE bm.board_id = ? AND bm.user_id = ?
                """,
                (c["board_id"], target_uid),
            )
            if not target_member:
                return self._error("User is not a member of this board", 404)

            existing = db.fetchone(
                "SELECT card_id FROM card_assignees WHERE card_id = ? AND user_id = ?",
                (card_id, target_uid),
            )
            if existing:
                db.execute("DELETE FROM card_assignees WHERE card_id = ? AND user_id = ?", (card_id, target_uid))
                _log_activity(db, c["board_id"], user["id"], "card_unassigned", f'unassigned {target_member["name"]} from "{c["title"]}"')
            else:
                db.execute(
                    "INSERT INTO card_assignees (card_id, user_id, assigned_at) VALUES (?, ?, ?)",
                    (card_id, target_uid, _now()),
                )
                _log_activity(db, c["board_id"], user["id"], "card_assigned", f'assigned {target_member["name"]} to "{c["title"]}"')
            _touch_board(db, c["board_id"])
            updated = _load_card_detail(db, card_id)
        self._send_json({"card": updated})

    # ---- Checklist handlers ----
    def _handle_add_checklist_item(self, card_id: str):
        body = self._read_json()
        if body is None:
            return
        title = str(body.get("title", "")).strip()[:200]
        if not title:
            return self._error("Checklist item title is required", 400)

        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            c = db.fetchone("SELECT * FROM cards WHERE id = ?", (card_id,))
            if not c:
                return self._error("Card not found", 404)
            board, _ = self._require_board_access(db, c["board_id"], user["id"], min_role="editor")
            if not board:
                return
            mx = db.fetchone("SELECT COALESCE(MAX(position), -1) AS mx FROM checklist_items WHERE card_id = ?", (card_id,))
            pos = int(mx["mx"]) + 1 if mx else 0
            item_id = _uid()
            db.execute(
                "INSERT INTO checklist_items (id, card_id, title, completed, position) VALUES (?, ?, ?, 0, ?)",
                (item_id, card_id, title, pos),
            )
            _touch_board(db, c["board_id"])
            item = db.fetchone("SELECT * FROM checklist_items WHERE id = ?", (item_id,))
        self._send_json(
            {"item": {**item, "completed": bool(item["completed"])}},
            status=201,
        )

    def _handle_update_checklist_item(self, item_id: str):
        body = self._read_json()
        if body is None:
            return
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            item = db.fetchone(
                """
                SELECT ci.*, c.board_id FROM checklist_items ci
                JOIN cards c ON c.id = ci.card_id
                WHERE ci.id = ?
                """,
                (item_id,),
            )
            if not item:
                return self._error("Checklist item not found", 404)
            board, _ = self._require_board_access(db, item["board_id"], user["id"], min_role="editor")
            if not board:
                return
            title = str(body["title"]).strip()[:200] if "title" in body else item["title"]
            if not title:
                return self._error("Checklist item title cannot be empty", 400)
            completed = (1 if body["completed"] else 0) if "completed" in body else item["completed"]
            db.execute(
                "UPDATE checklist_items SET title = ?, completed = ? WHERE id = ?",
                (title, completed, item_id),
            )
            _touch_board(db, item["board_id"])
            updated = db.fetchone("SELECT * FROM checklist_items WHERE id = ?", (item_id,))
        self._send_json({"item": {**updated, "completed": bool(updated["completed"])}})

    def _handle_delete_checklist_item(self, item_id: str):
        with get_db() as db:
            user = self._require_user(db)
            if not user:
                return
            item = db.fetchone(
                """
                SELECT ci.id, c.board_id FROM checklist_items ci
                JOIN cards c ON c.id = ci.card_id
                WHERE ci.id = ?
                """,
                (item_id,),
            )
            if not item:
                return self._error("Checklist item not found", 404)
            board, _ = self._require_board_access(db, item["board_id"], user["id"], min_role="editor")
            if not board:
                return
            db.execute("DELETE FROM checklist_items WHERE id = ?", (item_id,))
            _touch_board(db, item["board_id"])
        self._send_json({"ok": True})


def run_server(host: str = "0.0.0.0", port: int = 8000):
    init_db()
    seed_demo_data()
    server = ThreadingHTTPServer((host, port), TrelloHandler)
    db_type = "PostgreSQL" if is_postgres() else "SQLite (backend/trello.db)"
    print(f"Trello Clone running at http://localhost:{port}  [DB: {db_type}]")
    print("Demo account: demo@trello.local / demo1234")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.server_close()
