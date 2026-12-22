import { api } from "../api.js";
import { icons } from "../icons.js";
import {
  BOARD_BACKGROUNDS,
  closeModal,
  confirmDialog,
  escapeHtml,
  initials,
  openModal,
  showToast,
  state,
} from "../state.js";
import { renderNavbar } from "./auth.js";

export function openBoardFormModal({ board = null, onSaved }) {
  const isEdit = Boolean(board);
  let selectedBg = board?.background || BOARD_BACKGROUNDS[0].value;

  const modal = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${isEdit ? "Edit board" : "Create board"}</h3>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Close">${icons.close(16)}</button>
    </div>
    <form id="board-form">
      <div class="modal-body">
        <div id="board-preview" style="height:82px;border-radius:8px;margin-bottom:16px;padding:12px 14px;color:#fff;font-weight:700;font-size:17px;display:flex;align-items:flex-start;background:${selectedBg};box-shadow:inset 0 -30px 40px rgba(0,0,0,0.2)">
          <span id="board-preview-title">${escapeHtml(board?.title || "Board title")}</span>
        </div>

        <div class="field">
          <label for="board-title-input">Board Title</label>
          <input class="input" id="board-title-input" name="title" type="text" maxlength="100" required placeholder="e.g., Product Roadmap" value="${escapeHtml(board?.title || "")}" />
        </div>

        <div class="field">
          <label for="board-desc-input">Description (optional)</label>
          <textarea class="textarea" id="board-desc-input" name="description" maxlength="500" style="min-height:64px" placeholder="What is this board about?">${escapeHtml(board?.description || "")}</textarea>
        </div>

        <div class="field" style="margin-bottom:4px">
          <label>Background</label>
          <div class="bg-picker-grid">
            ${BOARD_BACKGROUNDS.map(
              (bg) => `
              <button type="button" class="bg-swatch ${bg.value === selectedBg ? "selected" : ""}" data-bg="${bg.value}" style="background:${bg.value}" title="${escapeHtml(bg.name)}" aria-label="${escapeHtml(bg.name)}"></button>`
            ).join("")}
          </div>
        </div>

        ${
          !isEdit
            ? `
          <label style="display:flex;align-items:center;gap:8px;margin-top:12px;font-size:13px;color:var(--text-secondary);cursor:pointer">
            <input type="checkbox" id="board-defaults" checked />
            Add starter lists (To Do, In Progress, Done)
          </label>`
            : ""
        }
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
        <button type="submit" class="btn btn-primary" id="board-save-btn">${isEdit ? "Save changes" : "Create board"}</button>
      </div>
    </form>
  `);

  const titleInput = modal.querySelector("#board-title-input");
  const descInput = modal.querySelector("#board-desc-input");
  const preview = modal.querySelector("#board-preview");
  const previewTitle = modal.querySelector("#board-preview-title");
  const saveBtn = modal.querySelector("#board-save-btn");

  setTimeout(() => titleInput.focus(), 40);

  titleInput.addEventListener("input", () => {
    previewTitle.textContent = titleInput.value.trim() || "Board title";
  });

  modal.querySelectorAll(".bg-swatch").forEach((sw) => {
    sw.addEventListener("click", () => {
      selectedBg = sw.dataset.bg;
      preview.style.background = selectedBg;
      modal.querySelectorAll(".bg-swatch").forEach((el) => el.classList.remove("selected"));
      sw.classList.add("selected");
    });
  });

  modal.querySelector("#board-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const title = titleInput.value.trim();
    if (!title) {
      showToast("Board title is required", "error");
      titleInput.focus();
      return;
    }
    saveBtn.disabled = true;
    try {
      if (isEdit) {
        const res = await api.updateBoard(board.id, {
          title,
          description: descInput.value.trim(),
          background: selectedBg,
        });
        showToast("Board updated", "success");
        closeModal();
        onSaved(res.board);
      } else {
        const withDefaults = modal.querySelector("#board-defaults")?.checked ?? true;
        const res = await api.createBoard({
          title,
          description: descInput.value.trim(),
          background: selectedBg,
          with_default_lists: withDefaults,
        });
        showToast("Board created", "success");
        closeModal();
        onSaved(res.board);
      }
    } catch (err) {
      showToast(err.message || "Could not save board", "error");
      saveBtn.disabled = false;
    }
  });
}

function renderBoardTile(board) {
  const pct = board.card_count > 0 ? Math.round((board.completed_count / board.card_count) * 100) : 0;
  const members = board.members || [];
  const visibleMembers = members.slice(0, 4);
  const extraCount = Math.max(0, (board.member_count || members.length) - visibleMembers.length);
  const isOwner = board.my_role === "owner" || board.is_owner;

  return `
    <div class="board-tile" data-board-id="${escapeHtml(board.id)}" style="background:${escapeHtml(board.background)}">
      <div class="board-tile-top">
        <div style="min-width:0">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <h3 class="board-tile-title">${escapeHtml(board.title)}</h3>
            ${
              !isOwner
                ? `<span class="role-pill tile ${board.my_role === "viewer" ? "viewer" : ""}">${board.my_role === "viewer" ? "View only" : "Shared"}</span>`
                : ""
            }
          </div>
          ${board.description ? `<p class="board-tile-desc">${escapeHtml(board.description)}</p>` : ""}
        </div>
        <div class="board-tile-actions">
          <button type="button" class="tile-icon-btn ${board.starred ? "starred" : ""}" data-star-board="${escapeHtml(board.id)}" title="${board.starred ? "Unstar" : "Star"} board">
            ${icons.star(15, board.starred)}
          </button>
          ${
            isOwner
              ? `
            <button type="button" class="tile-icon-btn" data-edit-board="${escapeHtml(board.id)}" title="Edit board">
              ${icons.edit(14)}
            </button>
            <button type="button" class="tile-icon-btn" data-delete-board="${escapeHtml(board.id)}" title="Delete board">
              ${icons.trash(14)}
            </button>`
              : ""
          }
        </div>
      </div>

      <div>
        <div class="board-tile-meta">
          <span>${board.list_count} lists • ${board.card_count} cards</span>
          ${
            members.length > 1
              ? `
            <span class="avatar-stack" title="${members.length} members">
              ${visibleMembers
                .map(
                  (m) =>
                    `<span class="avatar" style="background:${escapeHtml(m.avatar_color || "#0c66e4")}" title="${escapeHtml(m.name)} (${escapeHtml(m.role)})">${escapeHtml(initials(m.name))}</span>`
                )
                .join("")}
              ${extraCount > 0 ? `<span class="avatar avatar-more">+${extraCount}</span>` : ""}
            </span>`
              : `<span>${pct}% done</span>`
          }
        </div>
        <div class="board-progress-bar">
          <div class="board-progress-fill" style="width:${pct}%"></div>
        </div>
      </div>
    </div>
  `;
}

export async function renderBoardsView(root, { onLogout, navigate }) {
  root.innerHTML = `
    ${renderNavbar({ onLogout, navigate })}
    <div class="loading-screen"><div class="spinner"></div><span>Loading your boards...</span></div>
  `;
  root.querySelector("#logout-btn")?.addEventListener("click", onLogout);

  try {
    const res = await api.listBoards();
    state.boards = res.boards || [];
  } catch (err) {
    if (err.status === 401) {
      navigate("#/login");
      return;
    }
    showToast(err.message || "Failed to load boards", "error");
    state.boards = [];
  }

  const paint = () => {
    const q = state.boardSearch.trim().toLowerCase();
    const filtered = state.boards.filter(
      (b) =>
        !q ||
        b.title.toLowerCase().includes(q) ||
        (b.description || "").toLowerCase().includes(q)
    );
    const starred = filtered.filter((b) => b.starred);
    const shared = filtered.filter((b) => b.my_role && b.my_role !== "owner");
    const owned = filtered.filter((b) => !b.my_role || b.my_role === "owner");

    root.innerHTML = `
      ${renderNavbar({ onLogout, navigate })}
      <main class="dashboard-container">
        <div class="dashboard-header">
          <div>
            <h1 class="dashboard-title">Your Boards</h1>
            <p class="dashboard-subtitle">${owned.length} owned${shared.length ? ` • ${shared.length} shared with you` : ""} • Click any board to open</p>
          </div>
          <div class="dashboard-controls">
            <div class="search-box">
              <span class="search-icon">${icons.search(15)}</span>
              <input class="input" id="board-search-input" type="search" placeholder="Search boards..." value="${escapeHtml(state.boardSearch)}" />
            </div>
            <button class="btn btn-primary" id="new-board-btn">
              ${icons.plus(16)}
              <span>Create board</span>
            </button>
          </div>
        </div>

        ${
          starred.length > 0
            ? `
          <h2 class="section-heading">${icons.star(14, true)} Starred Boards</h2>
          <section class="boards-grid">
            ${starred.map(renderBoardTile).join("")}
          </section>`
            : ""
        }

        ${
          shared.length > 0
            ? `
          <h2 class="section-heading">${icons.users(14)} Shared With You</h2>
          <section class="boards-grid">
            ${shared.map(renderBoardTile).join("")}
          </section>`
            : ""
        }

        <h2 class="section-heading">${icons.boards(14)} Your Workspace Boards</h2>
        <section class="boards-grid">
          ${owned.map(renderBoardTile).join("")}
          <button type="button" class="board-tile board-tile-create" id="tile-create-board">
            ${icons.plus(22)}
            <span>Create new board</span>
          </button>
        </section>

        ${
          filtered.length === 0 && q
            ? `
          <div class="empty-state">
            <h3>No boards match "${escapeHtml(state.boardSearch)}"</h3>
            <p>Try a different keyword or clear your search.</p>
          </div>`
            : ""
        }
      </main>
    `;

    root.querySelector("#logout-btn")?.addEventListener("click", onLogout);

    const searchInput = root.querySelector("#board-search-input");
    searchInput.addEventListener("input", (e) => {
      state.boardSearch = e.target.value;
      const pos = e.target.selectionStart;
      paint();
      const next = root.querySelector("#board-search-input");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    const handleCreate = () => {
      openBoardFormModal({
        onSaved: (created) => {
          navigate(`#/board/${created.id}`);
        },
      });
    };
    root.querySelector("#new-board-btn").addEventListener("click", handleCreate);
    root.querySelector("#tile-create-board").addEventListener("click", handleCreate);

    root.querySelectorAll(".board-tile[data-board-id]").forEach((tile) => {
      tile.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        navigate(`#/board/${tile.dataset.boardId}`);
      });
    });

    root.querySelectorAll("[data-star-board]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.starBoard;
        const board = state.boards.find((b) => b.id === id);
        if (!board) return;
        const nextStar = !board.starred;
        board.starred = nextStar;
        paint();
        try {
          await api.updateBoard(id, { starred: nextStar });
        } catch (err) {
          board.starred = !nextStar;
          paint();
          showToast(err.message || "Could not update board", "error");
        }
      });
    });

    root.querySelectorAll("[data-edit-board]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const board = state.boards.find((b) => b.id === btn.dataset.editBoard);
        if (!board) return;
        openBoardFormModal({
          board,
          onSaved: (updated) => {
            const idx = state.boards.findIndex((b) => b.id === updated.id);
            if (idx !== -1) state.boards[idx] = { ...state.boards[idx], ...updated };
            paint();
          },
        });
      });
    });

    root.querySelectorAll("[data-delete-board]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const id = btn.dataset.deleteBoard;
        const board = state.boards.find((b) => b.id === id);
        if (!board) return;
        const confirmed = await confirmDialog({
          title: `Delete "${board.title}"?`,
          message: "This will permanently delete the board along with all of its lists, cards, labels, and checklists.",
          confirmText: "Delete board",
        });
        if (!confirmed) return;
        try {
          await api.deleteBoard(id);
          state.boards = state.boards.filter((b) => b.id !== id);
          showToast("Board deleted", "success");
          paint();
        } catch (err) {
          showToast(err.message || "Could not delete board", "error");
        }
      });
    });
  };

  paint();
}
