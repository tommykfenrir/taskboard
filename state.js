// Shared app state and utility helpers.

export const BOARD_BACKGROUNDS = [
  { name: "Trello Blue", value: "linear-gradient(135deg, #0079bf 0%, #5067c5 100%)" },
  { name: "Ocean Teal", value: "linear-gradient(135deg, #0c8599 0%, #2b8a3e 100%)" },
  { name: "Sunset Coral", value: "linear-gradient(135deg, #d9480f 0%, #e8590c 45%, #c2255c 100%)" },
  { name: "Royal Violet", value: "linear-gradient(135deg, #5f3dc4 0%, #862e9c 100%)" },
  { name: "Emerald", value: "linear-gradient(135deg, #087f5b 0%, #2f9e44 100%)" },
  { name: "Slate Night", value: "linear-gradient(135deg, #1d2b44 0%, #34495e 100%)" },
  { name: "Sky Indigo", value: "linear-gradient(135deg, #1c7ed6 0%, #7048e8 100%)" },
  { name: "Berry Rose", value: "linear-gradient(135deg, #a61e4d 0%, #e64980 100%)" },
];

export const state = {
  user: null,
  boards: [],
  boardSearch: "",
  activeBoard: null,
  filtersOpen: false,
  filters: {
    query: "",
    labelIds: [],
    assigneeIds: [],
    priority: "",
    due: "", // "", "overdue", "due_soon", "no_date", "completed"
  },
};

export function resetFilters() {
  state.filters = {
    query: "",
    labelIds: [],
    assigneeIds: [],
    priority: "",
    due: "",
  };
}

export function activeFilterCount() {
  let count = 0;
  if (state.filters.labelIds.length) count += state.filters.labelIds.length;
  if (state.filters.assigneeIds.length) count += state.filters.assigneeIds.length;
  if (state.filters.priority) count += 1;
  if (state.filters.due) count += 1;
  return count;
}

export function hasAnyFilter() {
  return Boolean(state.filters.query.trim()) || activeFilterCount() > 0;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export function dueStatus(card) {
  if (card.completed) return "done";
  if (!card.due_date) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(`${card.due_date}T00:00:00`);
  const diffDays = Math.round((due - today) / 86400000);
  if (diffDays < 0) return "overdue";
  if (diffDays <= 2) return "due-soon";
  return "";
}

export function formatShortDate(isoDate) {
  if (!isoDate) return "";
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function cardMatchesFilters(card) {
  const f = state.filters;
  const q = f.query.trim().toLowerCase();
  if (q) {
    const inTitle = (card.title || "").toLowerCase().includes(q);
    const inDesc = (card.description || "").toLowerCase().includes(q);
    const inLabels = (card.labels || []).some((l) => l.name.toLowerCase().includes(q));
    const inChecklist = (card.checklist || []).some((i) => i.title.toLowerCase().includes(q));
    if (!inTitle && !inDesc && !inLabels && !inChecklist) return false;
  }

  if (f.labelIds.length > 0) {
    const cardLabelSet = new Set((card.labels || []).map((l) => l.id));
    if (!f.labelIds.some((id) => cardLabelSet.has(id))) return false;
  }

  if (f.assigneeIds.length > 0) {
    const assignedSet = new Set((card.assignees || []).map((a) => a.id));
    if (!f.assigneeIds.some((id) => assignedSet.has(id))) return false;
  }

  if (f.priority && card.priority !== f.priority) return false;

  if (f.due) {
    const status = dueStatus(card);
    if (f.due === "overdue" && status !== "overdue") return false;
    if (f.due === "due_soon" && status !== "due-soon") return false;
    if (f.due === "no_date" && Boolean(card.due_date)) return false;
    if (f.due === "completed" && !card.completed) return false;
  }

  return true;
}

export function formatRelativeTime(iso) {
  if (!iso) return "";
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - then.getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function showToast(message, type = "info") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 3000);
}

export function openModal(html, { large = false, onClose = null } = {}) {
  closeModal();
  const root = document.getElementById("modal-root");
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `<div class="modal ${large ? "modal-lg" : ""}" role="dialog" aria-modal="true">${html}</div>`;
  root.appendChild(backdrop);
  document.body.classList.add("modal-open");

  const handleKey = (e) => {
    if (e.key === "Escape") {
      closeModal();
      if (onClose) onClose();
    }
  };
  backdrop._keyHandler = handleKey;
  document.addEventListener("keydown", handleKey);

  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) {
      closeModal();
      if (onClose) onClose();
    }
  });

  backdrop.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      closeModal();
      if (onClose) onClose();
    });
  });

  return backdrop.querySelector(".modal");
}

export function closeModal() {
  const root = document.getElementById("modal-root");
  if (!root) return;
  const existing = root.querySelector(".modal-backdrop");
  if (existing && existing._keyHandler) {
    document.removeEventListener("keydown", existing._keyHandler);
  }
  root.innerHTML = "";
  document.body.classList.remove("modal-open");
}

export function confirmDialog({ title, message, confirmText = "Delete", danger = true }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      closeModal();
      resolve(val);
    };
    const modal = openModal(
      `
      <div class="modal-header">
        <h3 class="modal-title">${escapeHtml(title)}</h3>
        <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <p style="margin:0;color:var(--text-secondary)">${escapeHtml(message)}</p>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" data-cancel>Cancel</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" data-confirm>${escapeHtml(confirmText)}</button>
      </div>
      `,
      { onClose: () => finish(false) }
    );
    modal.querySelector("[data-cancel]").addEventListener("click", () => finish(false));
    modal.querySelector("[data-confirm]").addEventListener("click", () => finish(true));
  });
}
