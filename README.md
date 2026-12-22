# TaskBoard — Fullstack Trello Clone

A simplified, responsive fullstack clone of Trello built with zero-framework overhead so it runs instantly out of the box, while also supporting PostgreSQL / Supabase for production deployment.

## Features

- **User Authentication** — Register, log in, log out, bcrypt password hashing, JWT sessions via `HttpOnly` cookie (with Bearer header fallback), and protected board routes.
- **Boards CRUD** — Create, edit (title, description, custom gradient background), star/unstar, search, and delete boards.
- **Lists & Cards CRUD** — Create, rename, reorder, and delete lists; add task cards inline; rich card detail modal with description, due dates, priority (`low` / `medium` / `high` / `urgent`), color labels (plus custom label creation), checklists with progress bar, completion toggle, and delete.
- **Drag & Drop** — Drag cards smoothly between columns or reorder within a list, drag list headers to reorder columns horizontally, plus a mobile-friendly **Move to List** selector inside the card modal.
- **Search & Filter** — Instant search across card titles, descriptions, labels, and checklist items (`/` shortcut focuses search), plus multi-filter chips for label, priority, and due status (`Overdue`, `Due soon`, `No date`, `Completed`).
- **Responsive UI** — Horizontal snap-scrolling lists on mobile, compact header, bottom-friendly modals, and full desktop layout.
- **Multi-User Collaboration** — Share boards with registered users by email or via a one-click **Shareable Invite Link** (`#/join/<code>`) with **Owner**, **Editor**, and **Viewer** (read-only) roles; remove members or leave shared boards.
- **Card Assignees & Activity Feed** — Assign board members to cards, filter by assigned member (`Assigned to me` or teammate), view member avatar stacks, and inspect the board activity log.
- **Live Auto-Sync** — Automatically syncs changes from teammates every ~4 seconds while the board is open (paused during drags, inline edits, or open modals).
- **Persistent Storage** — Zero-config **SQLite** (WAL mode + foreign keys) locally by default, and seamless **PostgreSQL / Supabase** support via `DATABASE_URL` + `backend/schema_pg.sql`.

## Quick Start

```bash
cd /home/tommy/trello-clone
python3 run.py
```

Open **http://localhost:8000** in your browser.

### Demo Account

- **Email:** `demo@trello.local`
- **Password:** `demo1234`

You can also click **Use Demo Account** on the login page, or register your own account (new users automatically receive a starter board).

## Using PostgreSQL / Supabase

1. Start PostgreSQL locally with Docker (or create a Supabase project and run [`backend/schema_pg.sql`](backend/schema_pg.sql) in the SQL Editor):
   ```bash
   docker compose up -d
   ```
2. Install the PostgreSQL driver:
   ```bash
   pip install psycopg2-binary
   ```
3. Copy `.env.example` to `.env` and set `DATABASE_URL`:
   ```env
   DATABASE_URL=postgresql://postgres:postgrespassword@localhost:5432/taskboard
   ```
4. Run `python3 run.py`.

## Project Structure

```
trello-clone/
├── run.py                  # Server entry point
├── docker-compose.yml      # Optional PostgreSQL 16 service
├── .env.example            # Environment configuration template
├── backend/
│   ├── db.py               # SQLite & PostgreSQL database layer
│   ├── auth.py             # bcrypt + JWT auth helpers
│   ├── schema_pg.sql       # PostgreSQL / Supabase schema
│   ├── seed.py             # Demo & starter board seeding
│   └── server.py           # Threaded REST API + SPA static server
└── frontend/
    ├── index.html          # SPA shell
    ├── styles.css          # Responsive Trello-inspired design system
    └── js/
        ├── app.js          # Hash router & auth guard
        ├── api.js          # Fetch client
        ├── dnd.js          # Drag-and-drop controller
        ├── icons.js        # Inline SVG icons
        ├── state.js        # State store, filters, modals, toasts
        └── views/
            ├── auth.js     # Login / Register views & navbar
            ├── boards.js   # Boards dashboard & create/edit modal
            └── board.js    # Active board, lists, filters & card modal
```

## REST API Overview

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Health & DB driver check |
| `POST` | `/api/auth/register` | Create user + starter board |
| `POST` | `/api/auth/login` | Authenticate user |
| `POST` | `/api/auth/logout` | Clear session cookie |
| `GET` | `/api/auth/me` | Current user profile |
| `GET` / `POST` | `/api/boards` | List / create boards |
| `GET` / `PATCH` / `DELETE` | `/api/boards/:id` | Read full board / edit (owner) / delete (owner) |
| `GET` | `/api/boards/:id/version` | Lightweight live-sync version check |
| `GET` | `/api/boards/:id/activity` | Board activity feed |
| `GET` / `POST` | `/api/boards/:id/members` | List members / invite user by email (owner) |
| `PATCH` / `DELETE` | `/api/boards/:id/members/:uid` | Change role (owner) / remove member or leave |
| `POST` | `/api/boards/:id/invite-link` | Enable, reset, or disable shareable invite link |
| `POST` | `/api/boards/join/:code` | Join a board using its invite link |
| `POST` | `/api/boards/:id/lists` | Create list |
| `POST` | `/api/boards/:id/lists/reorder` | Reorder lists |
| `PATCH` / `DELETE` | `/api/lists/:id` | Rename / delete list |
| `POST` | `/api/boards/:id/labels` | Create board label |
| `POST` | `/api/lists/:id/cards` | Create card in list |
| `PATCH` / `DELETE` | `/api/cards/:id` | Edit / delete card |
| `POST` | `/api/cards/move` | Drag-and-drop move/reorder card |
| `POST` | `/api/cards/:id/labels` | Toggle label on card |
| `POST` | `/api/cards/:id/assignees` | Assign or unassign a board member |
| `POST` | `/api/cards/:id/checklist` | Add checklist item |
| `PATCH` / `DELETE` | `/api/checklist/:id` | Toggle/edit or delete item |
