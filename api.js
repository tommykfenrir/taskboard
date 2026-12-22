// Thin REST API client with credentials and Bearer token fallback.

const TOKEN_KEY = "taskboard_token";

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

async function request(path, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  const token = getToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers,
  });

  let data = null;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    data = await res.json();
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  // Auth
  me: () => request("/api/auth/me"),
  login: (email, password) =>
    request("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  register: (name, email, password) =>
    request("/api/auth/register", { method: "POST", body: JSON.stringify({ name, email, password }) }),
  logout: () => request("/api/auth/logout", { method: "POST" }),

  // Boards
  listBoards: () => request("/api/boards"),
  createBoard: (payload) =>
    request("/api/boards", { method: "POST", body: JSON.stringify(payload) }),
  getBoard: (id) => request(`/api/boards/${encodeURIComponent(id)}`),
  updateBoard: (id, payload) =>
    request(`/api/boards/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteBoard: (id) =>
    request(`/api/boards/${encodeURIComponent(id)}`, { method: "DELETE" }),
  boardVersion: (id) =>
    request(`/api/boards/${encodeURIComponent(id)}/version`),
  boardActivity: (id) =>
    request(`/api/boards/${encodeURIComponent(id)}/activity`),

  // Members & Sharing
  listMembers: (boardId) =>
    request(`/api/boards/${encodeURIComponent(boardId)}/members`),
  addMember: (boardId, email, role = "editor") =>
    request(`/api/boards/${encodeURIComponent(boardId)}/members`, {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),
  updateMemberRole: (boardId, userId, role) =>
    request(`/api/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  removeMember: (boardId, userId) =>
    request(`/api/boards/${encodeURIComponent(boardId)}/members/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    }),
  setInviteLink: (boardId, action, role = "editor") =>
    request(`/api/boards/${encodeURIComponent(boardId)}/invite-link`, {
      method: "POST",
      body: JSON.stringify({ action, role }),
    }),
  joinByInvite: (inviteCode) =>
    request(`/api/boards/join/${encodeURIComponent(inviteCode)}`, { method: "POST" }),

  // Lists
  createList: (boardId, title) =>
    request(`/api/boards/${encodeURIComponent(boardId)}/lists`, {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  updateList: (listId, title) =>
    request(`/api/lists/${encodeURIComponent(listId)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),
  deleteList: (listId) =>
    request(`/api/lists/${encodeURIComponent(listId)}`, { method: "DELETE" }),
  reorderLists: (boardId, listIds) =>
    request(`/api/boards/${encodeURIComponent(boardId)}/lists/reorder`, {
      method: "POST",
      body: JSON.stringify({ list_ids: listIds }),
    }),

  // Labels
  createLabel: (boardId, name, color) =>
    request(`/api/boards/${encodeURIComponent(boardId)}/labels`, {
      method: "POST",
      body: JSON.stringify({ name, color }),
    }),
  deleteLabel: (labelId) =>
    request(`/api/labels/${encodeURIComponent(labelId)}`, { method: "DELETE" }),

  // Cards
  createCard: (listId, payload) =>
    request(`/api/lists/${encodeURIComponent(listId)}/cards`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCard: (cardId, payload) =>
    request(`/api/cards/${encodeURIComponent(cardId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteCard: (cardId) =>
    request(`/api/cards/${encodeURIComponent(cardId)}`, { method: "DELETE" }),
  moveCard: (cardId, targetListId, targetPosition) =>
    request("/api/cards/move", {
      method: "POST",
      body: JSON.stringify({
        card_id: cardId,
        target_list_id: targetListId,
        target_position: targetPosition,
      }),
    }),
  toggleCardLabel: (cardId, labelId) =>
    request(`/api/cards/${encodeURIComponent(cardId)}/labels`, {
      method: "POST",
      body: JSON.stringify({ label_id: labelId }),
    }),
  toggleCardAssignee: (cardId, userId) =>
    request(`/api/cards/${encodeURIComponent(cardId)}/assignees`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    }),

  // Checklists
  addChecklistItem: (cardId, title) =>
    request(`/api/cards/${encodeURIComponent(cardId)}/checklist`, {
      method: "POST",
      body: JSON.stringify({ title }),
    }),
  updateChecklistItem: (itemId, payload) =>
    request(`/api/checklist/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteChecklistItem: (itemId) =>
    request(`/api/checklist/${encodeURIComponent(itemId)}`, { method: "DELETE" }),
};
