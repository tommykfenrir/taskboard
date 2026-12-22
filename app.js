import { api, setToken } from "./api.js";
import { closeModal, showToast, state } from "./state.js";
import { renderAuthView } from "./views/auth.js";
import { renderBoardView } from "./views/board.js";
import { renderBoardsView } from "./views/boards.js";

const root = document.getElementById("app");
const PENDING_INVITE_KEY = "taskboard_pending_invite";
let activeCleanup = null;

function navigate(hash) {
  if (window.location.hash === hash) {
    route();
  } else {
    window.location.hash = hash;
  }
}

async function handleLogout() {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  try {
    await api.logout();
  } catch {
    // ignore network error on logout
  }
  setToken(null);
  state.user = null;
  state.boards = [];
  state.activeBoard = null;
  closeModal();
  showToast("Logged out", "info");
  navigate("#/login");
}

async function handleJoinInvite(inviteCode) {
  root.innerHTML = `<div class="loading-screen"><div class="spinner"></div><span>Joining shared board...</span></div>`;
  try {
    const res = await api.joinByInvite(inviteCode);
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    if (res.already_member) {
      showToast(`Opened "${res.title}"`, "info");
    } else {
      showToast(`Joined "${res.title}" as ${res.role}!`, "success");
    }
    navigate(`#/board/${res.board_id}`);
  } catch (err) {
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    showToast(err.message || "Invalid or expired invite link", "error");
    navigate("#/boards");
  }
}

function afterAuthSuccess() {
  const pending = sessionStorage.getItem(PENDING_INVITE_KEY);
  if (pending) {
    navigate(`#/join/${encodeURIComponent(pending)}`);
  } else {
    navigate("#/boards");
  }
}

function route() {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  closeModal();
  const hash = window.location.hash || "#/boards";

  const joinMatch = hash.match(/^#\/join\/([^/]+)$/);
  if (joinMatch) {
    const code = decodeURIComponent(joinMatch[1]);
    if (!state.user) {
      sessionStorage.setItem(PENDING_INVITE_KEY, code);
      showToast("Log in or create an account to join this board", "info");
      navigate("#/login");
      return;
    }
    handleJoinInvite(code);
    return;
  }

  if (!state.user) {
    if (hash === "#/register") {
      renderAuthView(root, "register", {
        navigate,
        onSuccess: afterAuthSuccess,
      });
    } else {
      renderAuthView(root, "login", {
        navigate,
        onSuccess: afterAuthSuccess,
      });
    }
    return;
  }

  if (hash === "#/login" || hash === "#/register" || hash === "#" || hash === "") {
    navigate("#/boards");
    return;
  }

  const boardMatch = hash.match(/^#\/board\/([^/]+)$/);
  if (boardMatch) {
    const maybeCleanup = renderBoardView(root, decodeURIComponent(boardMatch[1]), {
      onLogout: handleLogout,
      navigate,
    });
    if (maybeCleanup && typeof maybeCleanup.then === "function") {
      maybeCleanup.then((fn) => {
        if (typeof fn === "function") activeCleanup = fn;
      });
    }
    return;
  }

  renderBoardsView(root, {
    onLogout: handleLogout,
    navigate,
  });
}

// Keyboard shortcut: "/" focuses search input when not typing in an input
document.addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  const searchEl =
    document.querySelector("#card-search-input") ||
    document.querySelector("#board-search-input");
  if (searchEl) {
    e.preventDefault();
    searchEl.focus();
  }
});

async function boot() {
  root.innerHTML = `<div class="loading-screen"><div class="spinner"></div><span>Starting TaskBoard...</span></div>`;
  try {
    const res = await api.me();
    state.user = res.user;
  } catch {
    state.user = null;
    setToken(null);
  }
  window.addEventListener("hashchange", route);
  route();
}

boot();
