import { api } from "../api.js";
import { bindDragAndDrop } from "../dnd.js";
import { icons } from "../icons.js";
import {
  activeFilterCount,
  cardMatchesFilters,
  closeModal,
  confirmDialog,
  dueStatus,
  escapeHtml,
  formatRelativeTime,
  formatShortDate,
  hasAnyFilter,
  initials,
  openModal,
  resetFilters,
  showToast,
  state,
} from "../state.js";
import { renderNavbar } from "./auth.js";
import { openBoardFormModal } from "./boards.js";

function findCardAndList(board, cardId) {
  for (const lst of board.lists) {
    const idx = lst.cards.findIndex((c) => c.id === cardId);
    if (idx !== -1) return { list: lst, card: lst.cards[idx], index: idx };
  }
  return null;
}

function replaceCard(board, updatedCard) {
  for (const lst of board.lists) {
    const idx = lst.cards.findIndex((c) => c.id === updatedCard.id);
    if (idx !== -1) {
      if (lst.id === updatedCard.list_id) {
        lst.cards[idx] = updatedCard;
      } else {
        lst.cards.splice(idx, 1);
        const dest = board.lists.find((l) => l.id === updatedCard.list_id);
        if (dest) dest.cards.push(updatedCard);
      }
      return;
    }
  }
  const dest = board.lists.find((l) => l.id === updatedCard.list_id);
  if (dest) dest.cards.push(updatedCard);
}

function renderCardHtml(card, listId, canEdit) {
  const status = dueStatus(card);
  const totalCheck = card.checklist?.length || 0;
  const doneCheck = card.checklist?.filter((i) => i.completed).length || 0;
  const prioLabel = card.priority ? card.priority.charAt(0).toUpperCase() + card.priority.slice(1) : "";
  const assignees = card.assignees || [];

  return `
    <article
      class="task-card ${card.completed ? "completed" : ""} ${canEdit ? "" : "readonly"}"
      draggable="${canEdit ? "true" : "false"}"
      data-card-id="${escapeHtml(card.id)}"
      data-list-id="${escapeHtml(listId)}"
    >
      ${
        card.labels?.length
          ? `
        <div class="card-labels">
          ${card.labels
            .map(
              (l) =>
                `<span class="card-label-pill" style="background:${escapeHtml(l.color)}">${escapeHtml(l.name)}</span>`
            )
            .join("")}
        </div>`
          : ""
      }

      <div class="card-title-row">
        <button
          type="button"
          class="card-check-btn ${card.completed ? "done" : ""}"
          data-toggle-complete="${escapeHtml(card.id)}"
          title="${card.completed ? "Mark incomplete" : "Mark complete"}"
          aria-label="${card.completed ? "Mark incomplete" : "Mark complete"}"
        >
          ${icons.check(10)}
        </button>
        <p class="card-title">${escapeHtml(card.title)}</p>
      </div>

      <div class="card-footer-row">
        <div class="card-badges">
          ${
            card.due_date
              ? `
            <span class="card-badge ${status}" title="Due ${escapeHtml(card.due_date)}">
              ${icons.clock(11)}
              ${escapeHtml(formatShortDate(card.due_date))}
            </span>`
              : ""
          }
          ${
            card.priority && card.priority !== "medium"
              ? `<span class="card-badge prio-${escapeHtml(card.priority)}">${icons.flag(10)} ${escapeHtml(prioLabel)}</span>`
              : ""
          }
          ${
            totalCheck > 0
              ? `
            <span class="card-badge ${doneCheck === totalCheck ? "done" : ""}" title="Checklist progress">
              ${icons.checklist(11)}
              ${doneCheck}/${totalCheck}
            </span>`
              : ""
          }
          ${
            card.description
              ? `<span class="card-badge" title="Has description">${icons.alignLeft(11)}</span>`
              : ""
          }
        </div>

        ${
          assignees.length
            ? `
          <div class="card-assignees-row">
            <span class="avatar-stack dark-border">
              ${assignees
                .slice(0, 3)
                .map(
                  (u) =>
                    `<span class="avatar avatar-sm" style="background:${escapeHtml(u.avatar_color || "#0c66e4")}" title="${escapeHtml(u.name)}">${escapeHtml(initials(u.name))}</span>`
                )
                .join("")}
              ${assignees.length > 3 ? `<span class="avatar avatar-sm avatar-more">+${assignees.length - 3}</span>` : ""}
            </span>
          </div>`
            : ""
        }
      </div>
    </article>
  `;
}

function openShareModal(board, { onBoardChanged, onLeftBoard }) {
  const isOwner = board.my_role === "owner";

  const render = () => {
    const inviteUrl = board.invite_code
      ? `${window.location.origin}/#/join/${board.invite_code}`
      : "";

    const modal = openModal(`
      <div class="modal-header">
        <div>
          <h3 class="modal-title">Share "${escapeHtml(board.title)}"</h3>
          <p class="detail-subtitle">${board.members.length} member${board.members.length === 1 ? "" : "s"} on this board</p>
        </div>
        <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Close">${icons.close(16)}</button>
      </div>

      <div class="modal-body">
        ${
          isOwner
            ? `
          <form class="invite-form" id="invite-member-form">
            <input type="email" class="input" id="invite-email" placeholder="Invite user by email..." required />
            <select class="select" id="invite-role" aria-label="Member role">
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
            <button type="submit" class="btn btn-primary btn-sm">Invite</button>
          </form>`
            : ""
        }

        <div class="sidebar-label" style="margin-top:0">Board Members</div>
        <div class="member-list">
          ${board.members
            .map((m) => {
              const isSelf = state.user && m.id === state.user.id;
              return `
                <div class="member-row">
                  <span class="avatar" style="background:${escapeHtml(m.avatar_color || "#0c66e4")}">${escapeHtml(initials(m.name))}</span>
                  <div class="member-info">
                    <div class="member-name">${escapeHtml(m.name)}${isSelf ? " (you)" : ""}</div>
                    <div class="member-email">${escapeHtml(m.email)}</div>
                  </div>
                  <div class="member-controls">
                    ${
                      m.role === "owner"
                        ? `<span class="role-pill light">Owner</span>`
                        : isOwner
                          ? `
                            <select class="select" data-change-role="${escapeHtml(m.id)}" aria-label="Change role">
                              <option value="editor" ${m.role === "editor" ? "selected" : ""}>Editor</option>
                              <option value="viewer" ${m.role === "viewer" ? "selected" : ""}>Viewer</option>
                            </select>
                            <button type="button" class="btn btn-ghost btn-icon btn-sm" data-remove-member="${escapeHtml(m.id)}" title="Remove member">${icons.close(14)}</button>`
                          : `<span class="role-pill light">${escapeHtml(m.role)}</span>`
                    }
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>

        ${
          isOwner
            ? `
          <div class="invite-link-box">
            <div class="invite-link-head">
              <div class="invite-link-title">${icons.link(14)} Shareable Invite Link</div>
              <div style="display:flex;align-items:center;gap:6px">
                <select class="select" id="invite-link-role" style="width:94px;padding:3px 6px;font-size:12px" aria-label="Default invite role">
                  <option value="editor" ${board.invite_role === "editor" ? "selected" : ""}>Editor</option>
                  <option value="viewer" ${board.invite_role === "viewer" ? "selected" : ""}>Viewer</option>
                </select>
                ${
                  board.invite_code
                    ? `<button type="button" class="btn btn-danger-soft btn-sm" id="disable-invite-btn">Disable</button>`
                    : `<button type="button" class="btn btn-primary btn-sm" id="enable-invite-btn">Create link</button>`
                }
              </div>
            </div>
            ${
              board.invite_code
                ? `
              <div class="invite-link-row">
                <input type="text" class="input" id="invite-link-input" readonly value="${escapeHtml(inviteUrl)}" />
                <button type="button" class="btn btn-secondary btn-sm" id="copy-invite-btn" title="Copy link">${icons.copy(14)} Copy</button>
                <button type="button" class="btn btn-ghost btn-icon btn-sm" id="reset-invite-btn" title="Reset link">${icons.refresh(14)}</button>
              </div>
              <p style="margin:6px 0 0;font-size:11px;color:var(--text-muted)">Anyone on your Tailscale network with this link can join as <strong>${escapeHtml(board.invite_role)}</strong>.</p>`
                : `<p style="margin:0;font-size:12px;color:var(--text-muted)">Generate a link so teammates can join this board in one click.</p>`
            }
          </div>`
            : `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:4px">
            <span style="font-size:12px;color:var(--text-muted)">Your role: <strong>${escapeHtml(board.my_role)}</strong></span>
            <button type="button" class="btn btn-danger-soft btn-sm" id="leave-board-btn">Leave board</button>
          </div>`
        }
      </div>
    `);

    // Invite by email
    modal.querySelector("#invite-member-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const emailInput = modal.querySelector("#invite-email");
      const roleSelect = modal.querySelector("#invite-role");
      const email = emailInput.value.trim();
      if (!email) return;
      try {
        const res = await api.addMember(board.id, email, roleSelect.value);
        board.members = res.members;
        onBoardChanged();
        showToast("Member added to board", "success");
        render();
      } catch (err) {
        showToast(err.message || "Could not add member", "error");
      }
    });

    // Change member role
    modal.querySelectorAll("[data-change-role]").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const uid = sel.dataset.changeRole;
        try {
          const res = await api.updateMemberRole(board.id, uid, sel.value);
          board.members = res.members;
          onBoardChanged();
          showToast("Role updated", "success");
        } catch (err) {
          showToast(err.message || "Could not update role", "error");
          render();
        }
      });
    });

    // Remove member
    modal.querySelectorAll("[data-remove-member]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.removeMember;
        const member = board.members.find((m) => m.id === uid);
        if (!member) return;
        const ok = await confirmDialog({
          title: `Remove ${member.name}?`,
          message: "They will lose access to this board and be unassigned from its cards.",
          confirmText: "Remove",
        });
        if (!ok) {
          render();
          return;
        }
        try {
          const res = await api.removeMember(board.id, uid);
          board.members = res.members;
          for (const lst of board.lists) {
            for (const c of lst.cards) {
              c.assignees = (c.assignees || []).filter((a) => a.id !== uid);
            }
          }
          onBoardChanged();
          showToast(`Removed ${member.name}`, "success");
          render();
        } catch (err) {
          showToast(err.message || "Could not remove member", "error");
        }
      });
    });

    // Leave board (non-owner)
    modal.querySelector("#leave-board-btn")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: `Leave "${board.title}"?`,
        message: "You will need to be re-invited to access this board again.",
        confirmText: "Leave board",
      });
      if (!ok) return;
      try {
        await api.removeMember(board.id, state.user.id);
        showToast("You left the board", "info");
        closeModal();
        onLeftBoard();
      } catch (err) {
        showToast(err.message || "Could not leave board", "error");
      }
    });

    // Shareable invite link controls
    const updateInvite = async (action, roleOverride) => {
      const role = roleOverride || modal.querySelector("#invite-link-role")?.value || board.invite_role;
      try {
        const res = await api.setInviteLink(board.id, action, role);
        board.invite_code = res.invite_code;
        board.invite_role = res.invite_role;
        render();
      } catch (err) {
        showToast(err.message || "Could not update invite link", "error");
      }
    };
    modal.querySelector("#enable-invite-btn")?.addEventListener("click", () => updateInvite("enable"));
    modal.querySelector("#disable-invite-btn")?.addEventListener("click", () => updateInvite("disable"));
    modal.querySelector("#reset-invite-btn")?.addEventListener("click", () => {
      updateInvite("reset");
      showToast("Invite link reset", "success");
    });
    modal.querySelector("#invite-link-role")?.addEventListener("change", (e) => {
      if (board.invite_code) updateInvite("enable", e.target.value);
      else board.invite_role = e.target.value;
    });
    modal.querySelector("#copy-invite-btn")?.addEventListener("click", async () => {
      const input = modal.querySelector("#invite-link-input");
      try {
        await navigator.clipboard.writeText(input.value);
        showToast("Invite link copied!", "success");
      } catch {
        input.select();
        document.execCommand("copy");
        showToast("Invite link copied!", "success");
      }
    });
  };

  render();
}

async function openActivityModal(board) {
  let activity = board.activity || [];
  const modal = openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${icons.activity(16)} Activity</h3>
      <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Close">${icons.close(16)}</button>
    </div>
    <div class="modal-body" id="activity-modal-body">
      <div class="loading-screen" style="min-height:100px"><div class="spinner"></div></div>
    </div>
  `);

  try {
    const res = await api.boardActivity(board.id);
    activity = res.activity || [];
    board.activity = activity;
  } catch {
    // fallback to cached
  }

  const body = modal.querySelector("#activity-modal-body");
  if (!body) return;
  if (!activity.length) {
    body.innerHTML = `<div class="empty-state" style="padding:20px"><p>No activity recorded yet.</p></div>`;
    return;
  }

  body.innerHTML = `
    <div class="activity-list">
      ${activity
        .map(
          (item) => `
        <div class="activity-item">
          <span class="avatar" style="width:28px;height:28px;font-size:10px;background:${escapeHtml(item.user_color || "#626f86")}">
            ${escapeHtml(initials(item.user_name || "?"))}
          </span>
          <div style="flex:1;min-width:0">
            <div class="activity-text">
              <strong>${escapeHtml(item.user_name || "Former member")}</strong> ${escapeHtml(item.detail)}
            </div>
            <div class="activity-time">${escapeHtml(formatRelativeTime(item.created_at))}</div>
          </div>
        </div>`
        )
        .join("")}
    </div>
  `;
}

function openCardDetailModal(board, cardId, canEdit, onBoardChanged) {
  const render = () => {
    const found = findCardAndList(board, cardId);
    if (!found) {
      closeModal();
      return;
    }
    const { card, list } = found;
    const totalCheck = card.checklist.length;
    const doneCheck = card.checklist.filter((i) => i.completed).length;
    const pct = totalCheck > 0 ? Math.round((doneCheck / totalCheck) * 100) : 0;
    const cardLabelIds = new Set(card.labels.map((l) => l.id));
    const cardAssigneeIds = new Set((card.assignees || []).map((a) => a.id));
    const disabledAttr = canEdit ? "" : "disabled";

    const modal = openModal(
      `
      <div class="modal-header" style="align-items:flex-start">
        <div style="flex:1;min-width:0">
          <input
            type="text"
            class="card-detail-title-input"
            id="cd-title"
            value="${escapeHtml(card.title)}"
            maxlength="200"
            aria-label="Card title"
            ${disabledAttr}
          />
          <p class="detail-subtitle">
            in list <strong>${escapeHtml(list.title)}</strong>
            ${canEdit ? "" : ` • <span class="role-pill light viewer" style="padding:1px 6px;font-size:10px">View only</span>`}
          </p>
        </div>
        <button class="btn btn-ghost btn-icon" data-close-modal aria-label="Close">${icons.close(18)}</button>
      </div>

      <div class="modal-body">
        <div class="card-detail-grid">
          <!-- Main column -->
          <div>
            ${
              card.labels.length || (card.assignees || []).length
                ? `
              <div style="display:flex;flex-wrap:wrap;gap:18px;margin-bottom:16px">
                ${
                  card.labels.length
                    ? `
                  <div>
                    <div class="detail-section-header" style="margin-bottom:5px">
                      <span class="detail-section-header-left">${icons.tag(14)} Labels</span>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:5px">
                      ${card.labels
                        .map(
                          (l) =>
                            `<span class="card-label-pill" style="background:${escapeHtml(l.color)};padding:4px 9px;font-size:12px">${escapeHtml(l.name)}</span>`
                        )
                        .join("")}
                    </div>
                  </div>`
                    : ""
                }
                ${
                  (card.assignees || []).length
                    ? `
                  <div>
                    <div class="detail-section-header" style="margin-bottom:5px">
                      <span class="detail-section-header-left">${icons.users(14)} Members</span>
                    </div>
                    <div style="display:flex;flex-wrap:wrap;gap:5px">
                      ${card.assignees
                        .map(
                          (u) =>
                            `<span class="avatar" style="width:28px;height:28px;font-size:11px;background:${escapeHtml(u.avatar_color || "#0c66e4")}" title="${escapeHtml(u.name)}">${escapeHtml(initials(u.name))}</span>`
                        )
                        .join("")}
                    </div>
                  </div>`
                    : ""
                }
              </div>`
                : ""
            }

            <div class="detail-section">
              <div class="detail-section-header">
                <span class="detail-section-header-left">${icons.alignLeft(15)} Description</span>
              </div>
              <textarea
                class="textarea"
                id="cd-desc"
                placeholder="${canEdit ? "Add a more detailed description..." : "No description"}"
                style="min-height:96px"
                ${disabledAttr}
              >${escapeHtml(card.description || "")}</textarea>
              ${
                canEdit
                  ? `<div style="display:flex;justify-content:flex-end;margin-top:6px">
                       <button type="button" class="btn btn-primary btn-sm" id="cd-save-desc">Save description</button>
                     </div>`
                  : ""
              }
            </div>

            <div class="detail-section" style="margin-bottom:4px">
              <div class="detail-section-header">
                <span class="detail-section-header-left">${icons.checklist(15)} Checklist</span>
                <span style="font-size:12px;color:var(--text-muted)">${doneCheck}/${totalCheck} completed</span>
              </div>

              ${
                totalCheck > 0
                  ? `
                <div class="checklist-progress">
                  <span class="checklist-pct">${pct}%</span>
                  <div class="checklist-track">
                    <div class="checklist-fill ${pct === 100 ? "complete" : ""}" style="width:${pct}%"></div>
                  </div>
                </div>`
                  : ""
              }

              <div id="cd-checklist-items">
                ${card.checklist
                  .map(
                    (item) => `
                  <div class="checklist-item ${item.completed ? "done" : ""}" data-item-id="${escapeHtml(item.id)}">
                    <input type="checkbox" ${item.completed ? "checked" : ""} data-toggle-item="${escapeHtml(item.id)}" ${disabledAttr} />
                    <span>${escapeHtml(item.title)}</span>
                    ${
                      canEdit
                        ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-delete-item="${escapeHtml(item.id)}" title="Remove item">${icons.close(13)}</button>`
                        : ""
                    }
                  </div>`
                  )
                  .join("")}
              </div>

              ${
                canEdit
                  ? `
                <form class="add-checklist-form" id="cd-add-check-form">
                  <input type="text" class="input" id="cd-new-check" placeholder="Add a checklist item..." maxlength="200" />
                  <button type="submit" class="btn btn-secondary btn-sm">Add</button>
                </form>`
                  : ""
              }
            </div>
          </div>

          <!-- Sidebar actions -->
          <aside>
            <div class="sidebar-label">Status</div>
            <button type="button" class="btn ${card.completed ? "btn-secondary" : "btn-primary"} btn-sm btn-block" id="cd-complete-btn" style="margin-bottom:6px" ${disabledAttr}>
              ${icons.check(14)}
              <span>${card.completed ? "Completed (reopen)" : "Mark complete"}</span>
            </button>

            <div class="sidebar-label">Move to List</div>
            <select class="select" id="cd-move-list" ${disabledAttr}>
              ${board.lists
                .map(
                  (l) =>
                    `<option value="${escapeHtml(l.id)}" ${l.id === card.list_id ? "selected" : ""}>${escapeHtml(l.title)}</option>`
                )
                .join("")}
            </select>

            <div class="sidebar-label">Priority</div>
            <select class="select" id="cd-priority" ${disabledAttr}>
              <option value="low" ${card.priority === "low" ? "selected" : ""}>Low</option>
              <option value="medium" ${card.priority === "medium" ? "selected" : ""}>Medium</option>
              <option value="high" ${card.priority === "high" ? "selected" : ""}>High</option>
              <option value="urgent" ${card.priority === "urgent" ? "selected" : ""}>Urgent</option>
            </select>

            <div class="sidebar-label">Due Date</div>
            <div style="display:flex;gap:4px;align-items:center">
              <input type="date" class="input" id="cd-due-date" value="${escapeHtml(card.due_date || "")}" ${disabledAttr} />
              ${
                canEdit && card.due_date
                  ? `<button type="button" class="btn btn-ghost btn-icon btn-sm" id="cd-clear-date" title="Clear due date">${icons.close(14)}</button>`
                  : ""
              }
            </div>

            <div class="sidebar-label">Members</div>
            <div class="assignee-toggle-list">
              ${board.members
                .map(
                  (m) => `
                <button type="button" class="assignee-toggle-btn ${cardAssigneeIds.has(m.id) ? "active" : ""}" data-toggle-assignee="${escapeHtml(m.id)}" ${disabledAttr}>
                  <span class="avatar avatar-sm" style="background:${escapeHtml(m.avatar_color || "#0c66e4")}">${escapeHtml(initials(m.name))}</span>
                  <span class="assignee-label">${escapeHtml(m.name)}</span>
                  <span>${cardAssigneeIds.has(m.id) ? icons.check(13) : ""}</span>
                </button>`
                )
                .join("")}
            </div>

            <div class="sidebar-label">Labels</div>
            <div class="label-toggle-list">
              ${board.labels
                .map(
                  (l) => `
                <button type="button" class="label-toggle-btn" data-toggle-label="${escapeHtml(l.id)}" style="background:${escapeHtml(l.color)}" ${disabledAttr}>
                  <span>${escapeHtml(l.name)}</span>
                  <span>${cardLabelIds.has(l.id) ? icons.check(13) : ""}</span>
                </button>`
                )
                .join("")}
            </div>

            ${
              canEdit
                ? `
              <form class="new-label-row" id="cd-new-label-form">
                <input type="color" id="cd-new-label-color" value="#0c8599" title="Label color" />
                <input type="text" class="input" id="cd-new-label-name" placeholder="New label..." maxlength="40" style="padding:5px 8px;font-size:12px" />
                <button type="submit" class="btn btn-secondary btn-sm" title="Create label">+</button>
              </form>

              <div class="sidebar-label" style="margin-top:18px">Actions</div>
              <button type="button" class="btn btn-danger-soft btn-sm btn-block" id="cd-delete-card">
                ${icons.trash(14)}
                <span>Delete card</span>
              </button>`
                : ""
            }
          </aside>
        </div>
      </div>
      `,
      { large: true }
    );

    if (!canEdit) return;

    // Title save on blur or Enter
    const titleInput = modal.querySelector("#cd-title");
    const saveTitle = async () => {
      const next = titleInput.value.trim();
      if (!next) {
        titleInput.value = card.title;
        return;
      }
      if (next === card.title) return;
      try {
        const res = await api.updateCard(card.id, { title: next });
        replaceCard(board, res.card);
        onBoardChanged();
      } catch (err) {
        showToast(err.message || "Could not update title", "error");
        titleInput.value = card.title;
      }
    };
    titleInput.addEventListener("blur", saveTitle);
    titleInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        titleInput.blur();
      }
    });

    // Save description
    modal.querySelector("#cd-save-desc")?.addEventListener("click", async () => {
      const desc = modal.querySelector("#cd-desc").value;
      try {
        const res = await api.updateCard(card.id, { description: desc });
        replaceCard(board, res.card);
        onBoardChanged();
        showToast("Description saved", "success");
      } catch (err) {
        showToast(err.message || "Could not save description", "error");
      }
    });

    // Toggle complete
    modal.querySelector("#cd-complete-btn")?.addEventListener("click", async () => {
      try {
        const res = await api.updateCard(card.id, { completed: !card.completed });
        replaceCard(board, res.card);
        onBoardChanged();
        render();
      } catch (err) {
        showToast(err.message || "Could not update status", "error");
      }
    });

    // Move list
    modal.querySelector("#cd-move-list")?.addEventListener("change", async (e) => {
      try {
        const res = await api.updateCard(card.id, { list_id: e.target.value });
        replaceCard(board, res.card);
        onBoardChanged();
        showToast("Card moved", "success");
        render();
      } catch (err) {
        showToast(err.message || "Could not move card", "error");
      }
    });

    // Priority
    modal.querySelector("#cd-priority")?.addEventListener("change", async (e) => {
      try {
        const res = await api.updateCard(card.id, { priority: e.target.value });
        replaceCard(board, res.card);
        onBoardChanged();
      } catch (err) {
        showToast(err.message || "Could not update priority", "error");
      }
    });

    // Due date
    modal.querySelector("#cd-due-date")?.addEventListener("change", async (e) => {
      try {
        const res = await api.updateCard(card.id, { due_date: e.target.value || null });
        replaceCard(board, res.card);
        onBoardChanged();
        render();
      } catch (err) {
        showToast(err.message || "Could not update due date", "error");
      }
    });
    modal.querySelector("#cd-clear-date")?.addEventListener("click", async () => {
      try {
        const res = await api.updateCard(card.id, { due_date: null });
        replaceCard(board, res.card);
        onBoardChanged();
        render();
      } catch (err) {
        showToast(err.message || "Could not clear due date", "error");
      }
    });

    // Toggle assignees
    modal.querySelectorAll("[data-toggle-assignee]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const res = await api.toggleCardAssignee(card.id, btn.dataset.toggleAssignee);
          replaceCard(board, res.card);
          onBoardChanged();
          render();
        } catch (err) {
          showToast(err.message || "Could not update assignee", "error");
        }
      });
    });

    // Toggle labels
    modal.querySelectorAll("[data-toggle-label]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const res = await api.toggleCardLabel(card.id, btn.dataset.toggleLabel);
          replaceCard(board, res.card);
          onBoardChanged();
          render();
        } catch (err) {
          showToast(err.message || "Could not toggle label", "error");
        }
      });
    });

    // Create new board label
    modal.querySelector("#cd-new-label-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const nameInput = modal.querySelector("#cd-new-label-name");
      const colorInput = modal.querySelector("#cd-new-label-color");
      const name = nameInput.value.trim();
      if (!name) return;
      try {
        const created = await api.createLabel(board.id, name, colorInput.value);
        board.labels.push(created.label);
        const res = await api.toggleCardLabel(card.id, created.label.id);
        replaceCard(board, res.card);
        onBoardChanged();
        render();
      } catch (err) {
        showToast(err.message || "Could not create label", "error");
      }
    });

    // Checklist add
    modal.querySelector("#cd-add-check-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = modal.querySelector("#cd-new-check");
      const title = input.value.trim();
      if (!title) return;
      try {
        const res = await api.addChecklistItem(card.id, title);
        card.checklist.push(res.item);
        onBoardChanged();
        render();
        document.querySelector("#cd-new-check")?.focus();
      } catch (err) {
        showToast(err.message || "Could not add checklist item", "error");
      }
    });

    // Checklist toggle
    modal.querySelectorAll("[data-toggle-item]").forEach((cb) => {
      cb.addEventListener("change", async () => {
        const itemId = cb.dataset.toggleItem;
        const item = card.checklist.find((i) => i.id === itemId);
        if (!item) return;
        try {
          const res = await api.updateChecklistItem(itemId, { completed: cb.checked });
          item.completed = res.item.completed;
          onBoardChanged();
          render();
        } catch (err) {
          showToast(err.message || "Could not update item", "error");
        }
      });
    });

    // Checklist delete
    modal.querySelectorAll("[data-delete-item]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const itemId = btn.dataset.deleteItem;
        try {
          await api.deleteChecklistItem(itemId);
          card.checklist = card.checklist.filter((i) => i.id !== itemId);
          onBoardChanged();
          render();
        } catch (err) {
          showToast(err.message || "Could not delete item", "error");
        }
      });
    });

    // Delete card
    modal.querySelector("#cd-delete-card")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: "Delete this card?",
        message: `"${card.title}" will be permanently removed.`,
        confirmText: "Delete card",
      });
      if (!ok) return;
      try {
        await api.deleteCard(card.id);
        for (const lst of board.lists) {
          lst.cards = lst.cards.filter((c) => c.id !== card.id);
        }
        onBoardChanged();
        showToast("Card deleted", "success");
      } catch (err) {
        showToast(err.message || "Could not delete card", "error");
      }
    });
  };

  render();
}

export async function renderBoardView(root, boardId, { onLogout, navigate }) {
  resetFilters();
  state.filtersOpen = false;
  let addingCardListId = null;
  let addingListOpen = false;
  let openListMenuId = null;
  let editingListId = null;
  let disposed = false;
  let pollTimer = null;
  let lastVersionKey = "";
  let syncStatus = "synced"; // "synced" | "syncing"

  root.innerHTML = `
    <div class="board-page" style="background:linear-gradient(135deg, #0079bf 0%, #5067c5 100%)">
      ${renderNavbar({ onLogout, navigate, boardMode: true })}
      <div class="loading-screen" style="color:#fff"><div class="spinner" style="border-color:rgba(255,255,255,0.35);border-top-color:#fff"></div><span>Loading board...</span></div>
    </div>
  `;
  root.querySelector("#logout-btn")?.addEventListener("click", onLogout);

  try {
    const res = await api.getBoard(boardId);
    state.activeBoard = res.board;
    lastVersionKey = `${res.board.updated_at}|${res.board.activity?.length || 0}|${res.board.members?.length || 1}|${res.board.my_role}`;
  } catch (err) {
    if (err.status === 401) {
      navigate("#/login");
      return () => {};
    }
    showToast(err.message || "Board not found", "error");
    navigate("#/boards");
    return () => {};
  }

  const paint = () => {
    if (disposed) return;
    const board = state.activeBoard;
    if (!board) return;
    const isOwner = board.my_role === "owner";
    const canEdit = board.my_role === "owner" || board.my_role === "editor";
    const members = board.members || [];
    const fCount = activeFilterCount();
    const filtering = hasAnyFilter();
    const totalCards = board.lists.reduce((s, l) => s + l.cards.length, 0);
    const matchingCards = board.lists.reduce(
      (s, l) => s + l.cards.filter(cardMatchesFilters).length,
      0
    );

    const backLink = `
      <a href="#/boards" class="btn btn-glass btn-sm" style="margin-left:4px;text-decoration:none">
        ${icons.back(15)}
        <span class="hide-xs">Boards</span>
      </a>
    `;

    root.innerHTML = `
      <div class="board-page" style="background:${escapeHtml(board.background)}">
        ${renderNavbar({ onLogout, navigate, boardMode: true, extraLeft: backLink })}

        <div class="board-subheader">
          <div class="board-title-group">
            ${
              isOwner
                ? `<button type="button" class="board-title-btn" id="board-edit-title-btn" title="Edit board settings">${escapeHtml(board.title)}</button>`
                : `<span class="board-title-btn" style="cursor:default">${escapeHtml(board.title)}</span>`
            }
            <button type="button" class="tile-icon-btn ${board.starred ? "starred" : ""}" id="board-star-btn" title="${board.starred ? "Unstar" : "Star"} board">
              ${icons.star(16, board.starred)}
            </button>
            ${
              !canEdit
                ? `<span class="role-pill viewer" title="You have read-only access">${icons.eye(12)} View only</span>`
                : ""
            }
          </div>

          <div class="board-tools">
            <span class="sync-dot ${syncStatus === "syncing" ? "syncing" : ""} hide-xs" title="Auto-syncs with teammates every few seconds">
              ${syncStatus === "syncing" ? "Syncing" : "Live"}
            </span>

            <span class="avatar-stack" style="cursor:pointer" id="header-members-btn" title="${members.length} board member${members.length === 1 ? "" : "s"}">
              ${members
                .slice(0, 4)
                .map(
                  (m) =>
                    `<span class="avatar" style="background:${escapeHtml(m.avatar_color || "#0c66e4")}" title="${escapeHtml(m.name)} (${escapeHtml(m.role)})">${escapeHtml(initials(m.name))}</span>`
                )
                .join("")}
              ${members.length > 4 ? `<span class="avatar avatar-more">+${members.length - 4}</span>` : ""}
            </span>

            <button type="button" class="btn btn-share btn-sm" id="share-board-btn">
              ${icons.userPlus(14)}
              <span>Share</span>
            </button>

            <div class="board-search">
              ${icons.search(14)}
              <input
                type="search"
                id="card-search-input"
                placeholder="Search cards..."
                value="${escapeHtml(state.filters.query)}"
                aria-label="Search cards"
              />
              ${
                state.filters.query
                  ? `<button type="button" class="search-clear-btn" id="card-search-clear" aria-label="Clear search">${icons.close(13)}</button>`
                  : ""
              }
            </div>

            <button type="button" class="btn btn-glass btn-sm ${state.filtersOpen || fCount > 0 ? "active" : ""}" id="toggle-filters-btn">
              ${icons.filter(14)}
              <span>Filter</span>
              ${fCount > 0 ? `<span class="filter-count-badge">${fCount}</span>` : ""}
            </button>

            <button type="button" class="btn btn-glass btn-sm" id="board-activity-btn" title="Board activity">
              ${icons.activity(14)}
            </button>

            ${
              isOwner
                ? `
              <button type="button" class="btn btn-glass btn-sm" id="board-settings-btn" title="Edit board">
                ${icons.edit(14)}
                <span class="hide-xs">Edit</span>
              </button>
              <button type="button" class="btn btn-glass btn-sm" id="board-delete-btn" title="Delete board">
                ${icons.trash(14)}
              </button>`
                : ""
            }
          </div>
        </div>

        ${
          state.filtersOpen
            ? `
          <div class="filter-bar">
            <div class="filter-group">
              <span class="filter-group-label">Labels:</span>
              ${board.labels
                .map((l) => {
                  const active = state.filters.labelIds.includes(l.id);
                  return `
                    <button type="button" class="filter-chip ${active ? "active" : ""}" data-filter-label="${escapeHtml(l.id)}">
                      <span class="chip-dot" style="background:${escapeHtml(l.color)}"></span>
                      ${escapeHtml(l.name)}
                    </button>`;
                })
                .join("")}
            </div>

            ${
              members.length > 0
                ? `
              <div class="filter-group">
                <span class="filter-group-label">Members:</span>
                ${members
                  .map((m) => {
                    const active = state.filters.assigneeIds.includes(m.id);
                    return `
                      <button type="button" class="filter-chip ${active ? "active" : ""}" data-filter-assignee="${escapeHtml(m.id)}">
                        <span class="avatar avatar-sm" style="width:16px;height:16px;font-size:8px;background:${escapeHtml(m.avatar_color || "#0c66e4")}">${escapeHtml(initials(m.name))}</span>
                        ${escapeHtml(m.id === state.user?.id ? "Assigned to me" : m.name.split(" ")[0])}
                      </button>`;
                  })
                  .join("")}
              </div>`
                : ""
            }

            <div class="filter-group">
              <span class="filter-group-label">Priority:</span>
              ${["urgent", "high", "medium", "low"]
                .map((p) => {
                  const active = state.filters.priority === p;
                  return `<button type="button" class="filter-chip ${active ? "active" : ""}" data-filter-priority="${p}">${p.charAt(0).toUpperCase() + p.slice(1)}</button>`;
                })
                .join("")}
            </div>

            <div class="filter-group">
              <span class="filter-group-label">Due:</span>
              ${[
                ["overdue", "Overdue"],
                ["due_soon", "Due soon"],
                ["no_date", "No date"],
                ["completed", "Completed"],
              ]
                .map(([key, label]) => {
                  const active = state.filters.due === key;
                  return `<button type="button" class="filter-chip ${active ? "active" : ""}" data-filter-due="${key}">${label}</button>`;
                })
                .join("")}
            </div>

            <div style="margin-left:auto;display:flex;align-items:center;gap:10px">
              ${
                filtering
                  ? `<span style="font-size:12px;color:var(--text-muted)">Showing ${matchingCards} of ${totalCards} cards</span>
                     <button type="button" class="btn btn-secondary btn-sm" id="clear-filters-btn">Clear filters</button>`
                  : ""
              }
              <button type="button" class="btn btn-ghost btn-icon btn-sm" id="close-filters-btn" aria-label="Close filters">${icons.close(15)}</button>
            </div>
          </div>`
            : ""
        }

        <main class="board-canvas" id="board-canvas">
          ${board.lists
            .map((lst) => {
              const visibleCards = lst.cards.filter(cardMatchesFilters);
              const countLabel = filtering
                ? `${visibleCards.length}/${lst.cards.length}`
                : `${lst.cards.length}`;
              return `
                <section class="list-column" data-list-id="${escapeHtml(lst.id)}">
                  <div class="list-header" style="${canEdit ? "" : "cursor:default"}">
                    <div class="list-title-wrap">
                      ${
                        canEdit && editingListId === lst.id
                          ? `<input type="text" class="list-title-input" data-rename-input="${escapeHtml(lst.id)}" value="${escapeHtml(lst.title)}" maxlength="80" />`
                          : `<h2 class="list-title" ${canEdit ? `data-start-rename="${escapeHtml(lst.id)}" title="Click to rename, drag header to reorder"` : ""}>${escapeHtml(lst.title)}</h2>`
                      }
                      <span class="list-count">${countLabel}</span>
                    </div>

                    ${
                      canEdit
                        ? `
                      <div class="dropdown-wrap">
                        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-list-menu-btn="${escapeHtml(lst.id)}" aria-label="List options">
                          ${icons.more(15)}
                        </button>
                        ${
                          openListMenuId === lst.id
                            ? `
                          <div class="dropdown-menu">
                            <button type="button" class="dropdown-item" data-menu-add-card="${escapeHtml(lst.id)}">${icons.plus(14)} Add card</button>
                            <button type="button" class="dropdown-item" data-menu-rename-list="${escapeHtml(lst.id)}">${icons.edit(14)} Rename list</button>
                            <button type="button" class="dropdown-item danger" data-menu-delete-list="${escapeHtml(lst.id)}">${icons.trash(14)} Delete list</button>
                          </div>`
                            : ""
                        }
                      </div>`
                        : ""
                    }
                  </div>

                  <div class="list-cards" data-list-id="${escapeHtml(lst.id)}">
                    ${
                      visibleCards.length > 0
                        ? visibleCards.map((c) => renderCardHtml(c, lst.id, canEdit)).join("")
                        : `<div class="list-empty-state">${filtering ? "No matching cards" : canEdit ? "Drop a card here" : "No cards"}</div>`
                    }
                  </div>

                  ${
                    canEdit
                      ? `
                    <div class="list-footer">
                      ${
                        addingCardListId === lst.id
                          ? `
                        <form class="add-card-form" data-add-card-form="${escapeHtml(lst.id)}">
                          <textarea placeholder="Enter a title for this card..." maxlength="200" rows="2"></textarea>
                          <div class="inline-form-actions">
                            <button type="submit" class="btn btn-primary btn-sm">Add card</button>
                            <button type="button" class="btn btn-ghost btn-icon btn-sm" data-cancel-add-card aria-label="Cancel">${icons.close(16)}</button>
                          </div>
                        </form>`
                          : `
                        <button type="button" class="add-card-trigger" data-open-add-card="${escapeHtml(lst.id)}">
                          ${icons.plus(15)}
                          <span>Add a card</span>
                        </button>`
                      }
                    </div>`
                      : ""
                  }
                </section>
              `;
            })
            .join("")}

          ${
            canEdit
              ? `
            <div class="add-list-column">
              ${
                addingListOpen
                  ? `
                <form class="add-list-form" id="add-list-form">
                  <input type="text" class="input" id="new-list-title" placeholder="Enter list title..." maxlength="80" required />
                  <div class="inline-form-actions">
                    <button type="submit" class="btn btn-primary btn-sm">Add list</button>
                    <button type="button" class="btn btn-ghost btn-icon btn-sm" id="cancel-add-list" aria-label="Cancel">${icons.close(16)}</button>
                  </div>
                </form>`
                  : `
                <button type="button" class="add-list-btn" id="open-add-list-btn">
                  ${icons.plus(16)}
                  <span>Add another list</span>
                </button>`
              }
            </div>`
              : ""
          }
        </main>
      </div>
    `;

    // Wire events
    root.querySelector("#logout-btn")?.addEventListener("click", onLogout);

    // Share & members modal
    const handleOpenShare = () => {
      openShareModal(board, {
        onBoardChanged: paint,
        onLeftBoard: () => navigate("#/boards"),
      });
    };
    root.querySelector("#share-board-btn").addEventListener("click", handleOpenShare);
    root.querySelector("#header-members-btn").addEventListener("click", handleOpenShare);

    // Activity modal
    root.querySelector("#board-activity-btn").addEventListener("click", () => openActivityModal(board));

    // Edit board modal (owner only)
    const openEditBoard = () => {
      openBoardFormModal({
        board,
        onSaved: (updated) => {
          board.title = updated.title;
          board.description = updated.description;
          board.background = updated.background;
          paint();
        },
      });
    };
    root.querySelector("#board-edit-title-btn")?.addEventListener("click", openEditBoard);
    root.querySelector("#board-settings-btn")?.addEventListener("click", openEditBoard);

    // Star board
    root.querySelector("#board-star-btn").addEventListener("click", async () => {
      const next = !board.starred;
      board.starred = next;
      paint();
      try {
        await api.updateBoard(board.id, { starred: next });
      } catch (err) {
        board.starred = !next;
        paint();
        showToast(err.message || "Could not update board", "error");
      }
    });

    // Delete board (owner only)
    root.querySelector("#board-delete-btn")?.addEventListener("click", async () => {
      const ok = await confirmDialog({
        title: `Delete "${board.title}"?`,
        message: "This will permanently delete this board and all its lists and cards for all members.",
        confirmText: "Delete board",
      });
      if (!ok) return;
      try {
        await api.deleteBoard(board.id);
        showToast("Board deleted", "success");
        navigate("#/boards");
      } catch (err) {
        showToast(err.message || "Could not delete board", "error");
      }
    });

    // Search cards (preserve cursor position on re-render)
    const searchInput = root.querySelector("#card-search-input");
    searchInput.addEventListener("input", (e) => {
      state.filters.query = e.target.value;
      const pos = e.target.selectionStart;
      paint();
      const next = root.querySelector("#card-search-input");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });
    root.querySelector("#card-search-clear")?.addEventListener("click", () => {
      state.filters.query = "";
      paint();
      root.querySelector("#card-search-input")?.focus();
    });

    // Filter bar toggles
    root.querySelector("#toggle-filters-btn").addEventListener("click", () => {
      state.filtersOpen = !state.filtersOpen;
      paint();
    });
    root.querySelector("#close-filters-btn")?.addEventListener("click", () => {
      state.filtersOpen = false;
      paint();
    });
    root.querySelector("#clear-filters-btn")?.addEventListener("click", () => {
      resetFilters();
      paint();
    });
    root.querySelectorAll("[data-filter-label]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lid = btn.dataset.filterLabel;
        const idx = state.filters.labelIds.indexOf(lid);
        if (idx === -1) state.filters.labelIds.push(lid);
        else state.filters.labelIds.splice(idx, 1);
        paint();
      });
    });
    root.querySelectorAll("[data-filter-assignee]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.filterAssignee;
        const idx = state.filters.assigneeIds.indexOf(uid);
        if (idx === -1) state.filters.assigneeIds.push(uid);
        else state.filters.assigneeIds.splice(idx, 1);
        paint();
      });
    });
    root.querySelectorAll("[data-filter-priority]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = btn.dataset.filterPriority;
        state.filters.priority = state.filters.priority === p ? "" : p;
        paint();
      });
    });
    root.querySelectorAll("[data-filter-due]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const d = btn.dataset.filterDue;
        state.filters.due = state.filters.due === d ? "" : d;
        paint();
      });
    });

    // Card click -> detail modal (always allowed; read-only for viewers)
    root.querySelectorAll(".task-card").forEach((cardEl) => {
      cardEl.addEventListener("click", (e) => {
        if (canEdit && e.target.closest("[data-toggle-complete]")) return;
        openCardDetailModal(board, cardEl.dataset.cardId, canEdit, paint);
      });
    });

    if (!canEdit) return;

    // List menus
    root.querySelectorAll("[data-list-menu-btn]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const lid = btn.dataset.listMenuBtn;
        openListMenuId = openListMenuId === lid ? null : lid;
        paint();
      });
    });
    if (openListMenuId) {
      setTimeout(() => {
        const closeMenu = (e) => {
          if (!e.target.closest(".dropdown-wrap")) {
            openListMenuId = null;
            document.removeEventListener("click", closeMenu);
            paint();
          }
        };
        document.addEventListener("click", closeMenu);
      }, 0);
    }

    root.querySelectorAll("[data-menu-add-card]").forEach((btn) => {
      btn.addEventListener("click", () => {
        addingCardListId = btn.dataset.menuAddCard;
        openListMenuId = null;
        paint();
      });
    });
    root.querySelectorAll("[data-menu-rename-list]").forEach((btn) => {
      btn.addEventListener("click", () => {
        editingListId = btn.dataset.menuRenameList;
        openListMenuId = null;
        paint();
      });
    });
    root.querySelectorAll("[data-menu-delete-list]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const lid = btn.dataset.menuDeleteList;
        openListMenuId = null;
        const lst = board.lists.find((l) => l.id === lid);
        if (!lst) return;
        const ok = await confirmDialog({
          title: `Delete list "${lst.title}"?`,
          message: `This will remove the list and its ${lst.cards.length} card${lst.cards.length === 1 ? "" : "s"}.`,
          confirmText: "Delete list",
        });
        if (!ok) {
          paint();
          return;
        }
        try {
          await api.deleteList(lid);
          board.lists = board.lists.filter((l) => l.id !== lid);
          showToast("List deleted", "success");
          paint();
        } catch (err) {
          showToast(err.message || "Could not delete list", "error");
        }
      });
    });

    // Inline list rename
    root.querySelectorAll("[data-start-rename]").forEach((h2) => {
      h2.addEventListener("click", () => {
        editingListId = h2.dataset.startRename;
        paint();
      });
    });
    const renameInput = root.querySelector(`[data-rename-input="${editingListId}"]`);
    if (renameInput) {
      renameInput.focus();
      renameInput.select();
      let saved = false;
      const finishRename = async (cancel = false) => {
        if (saved) return;
        saved = true;
        const lst = board.lists.find((l) => l.id === editingListId);
        const nextTitle = renameInput.value.trim();
        editingListId = null;
        if (!cancel && lst && nextTitle && nextTitle !== lst.title) {
          lst.title = nextTitle;
          paint();
          try {
            await api.updateList(lst.id, nextTitle);
          } catch (err) {
            showToast(err.message || "Could not rename list", "error");
          }
        } else {
          paint();
        }
      };
      renameInput.addEventListener("blur", () => finishRename(false));
      renameInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          finishRename(false);
        } else if (e.key === "Escape") {
          finishRename(true);
        }
      });
    }

    // Add card inline form
    root.querySelectorAll("[data-open-add-card]").forEach((btn) => {
      btn.addEventListener("click", () => {
        addingCardListId = btn.dataset.openAddCard;
        paint();
      });
    });
    root.querySelector("[data-cancel-add-card]")?.addEventListener("click", () => {
      addingCardListId = null;
      paint();
    });
    const addCardForm = root.querySelector(`[data-add-card-form="${addingCardListId}"]`);
    if (addCardForm) {
      const textarea = addCardForm.querySelector("textarea");
      textarea.focus();
      const submitCard = async () => {
        const title = textarea.value.trim();
        if (!title) {
          textarea.focus();
          return;
        }
        try {
          const res = await api.createCard(addingCardListId, { title });
          const targetList = board.lists.find((l) => l.id === addingCardListId);
          if (targetList) targetList.cards.push(res.card);
          paint();
          const nextTa = root.querySelector(`[data-add-card-form="${addingCardListId}"] textarea`);
          nextTa?.focus();
        } catch (err) {
          showToast(err.message || "Could not add card", "error");
        }
      };
      addCardForm.addEventListener("submit", (e) => {
        e.preventDefault();
        submitCard();
      });
      textarea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          submitCard();
        } else if (e.key === "Escape") {
          addingCardListId = null;
          paint();
        }
      });
    }

    // Add list inline form
    root.querySelector("#open-add-list-btn")?.addEventListener("click", () => {
      addingListOpen = true;
      paint();
      root.querySelector("#new-list-title")?.focus();
    });
    root.querySelector("#cancel-add-list")?.addEventListener("click", () => {
      addingListOpen = false;
      paint();
    });
    const addListForm = root.querySelector("#add-list-form");
    if (addListForm) {
      const input = addListForm.querySelector("#new-list-title");
      input.focus();
      addListForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        try {
          const res = await api.createList(board.id, title);
          board.lists.push(res.list);
          addingListOpen = false;
          paint();
          const canvas = root.querySelector("#board-canvas");
          if (canvas) canvas.scrollLeft = canvas.scrollWidth;
        } catch (err) {
          showToast(err.message || "Could not create list", "error");
        }
      });
      input.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          addingListOpen = false;
          paint();
        }
      });
    }

    // Card quick-complete toggle
    root.querySelectorAll("[data-toggle-complete]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const cid = btn.dataset.toggleComplete;
        const found = findCardAndList(board, cid);
        if (!found) return;
        const next = !found.card.completed;
        found.card.completed = next;
        paint();
        try {
          await api.updateCard(cid, { completed: next });
        } catch (err) {
          found.card.completed = !next;
          paint();
          showToast(err.message || "Could not update card", "error");
        }
      });
    });

    // Bind drag & drop
    const canvas = root.querySelector("#board-canvas");
    bindDragAndDrop(canvas, {
      onMoveCard: async (cardId, targetListId, targetIndex) => {
        const snapshot = JSON.parse(JSON.stringify(board.lists));
        const found = findCardAndList(board, cardId);
        if (!found) return;
        const targetList = board.lists.find((l) => l.id === targetListId);
        if (!targetList) return;

        const [moved] = found.list.cards.splice(found.index, 1);
        moved.list_id = targetListId;
        const clamped = Math.max(0, Math.min(targetIndex, targetList.cards.length));
        targetList.cards.splice(clamped, 0, moved);
        targetList.cards.forEach((c, i) => (c.position = i));
        paint();

        try {
          await api.moveCard(cardId, targetListId, clamped);
        } catch (err) {
          board.lists = snapshot;
          paint();
          showToast(err.message || "Failed to move card", "error");
        }
      },
      onReorderLists: async (newListIds) => {
        const snapshot = [...board.lists];
        const byId = new Map(board.lists.map((l) => [l.id, l]));
        board.lists = newListIds.map((id, i) => ({ ...byId.get(id), position: i })).filter(Boolean);
        paint();

        try {
          await api.reorderLists(board.id, newListIds);
        } catch (err) {
          board.lists = snapshot;
          paint();
          showToast(err.message || "Failed to reorder lists", "error");
        }
      },
    });
  };

  // Lightweight live sync polling every 4 seconds
  const poll = async () => {
    if (disposed || document.hidden) return;
    // Skip re-render while user is editing a form, modal, or dragging
    if (
      document.querySelector(".modal-backdrop") ||
      addingCardListId ||
      addingListOpen ||
      editingListId ||
      openListMenuId ||
      document.querySelector(".dragging, .list-dragging")
    ) {
      return;
    }
    try {
      const v = await api.boardVersion(boardId);
      const nextKey = `${v.updated_at}|${v.activity_count}|${v.member_count}|${v.my_role}`;
      if (nextKey !== lastVersionKey) {
        syncStatus = "syncing";
        const fresh = await api.getBoard(boardId);
        if (!disposed) {
          state.activeBoard = fresh.board;
          lastVersionKey = `${fresh.board.updated_at}|${fresh.board.activity?.length || 0}|${fresh.board.members?.length || 1}|${fresh.board.my_role}`;
          syncStatus = "synced";
          paint();
        }
      }
    } catch (err) {
      if (err.status === 404 || err.status === 403) {
        showToast("You no longer have access to this board", "error");
        navigate("#/boards");
      }
    }
  };

  pollTimer = setInterval(poll, 4000);
  paint();

  return () => {
    disposed = true;
    if (pollTimer) clearInterval(pollTimer);
  };
}
