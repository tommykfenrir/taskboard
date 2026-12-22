// HTML5 Drag & Drop controller for cards (cross-column & reorder) and lists (horizontal reorder).

let dragState = {
  type: null, // "card" | "list"
  id: null,
  sourceListId: null,
};

function clearDropIndicators(container) {
  container.querySelectorAll(".drop-before, .drop-after, .drag-over-list, .list-drag-over").forEach((el) => {
    el.classList.remove("drop-before", "drop-after", "drag-over-list", "list-drag-over");
  });
}

export function bindDragAndDrop(canvas, { onMoveCard, onReorderLists }) {
  // ---- Card Drag ----
  canvas.querySelectorAll(".task-card[draggable='true']").forEach((cardEl) => {
    cardEl.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      dragState = {
        type: "card",
        id: cardEl.dataset.cardId,
        sourceListId: cardEl.dataset.listId,
      };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", `card:${cardEl.dataset.cardId}`);
      requestAnimationFrame(() => cardEl.classList.add("dragging"));
    });

    cardEl.addEventListener("dragend", () => {
      cardEl.classList.remove("dragging");
      clearDropIndicators(canvas);
      dragState = { type: null, id: null, sourceListId: null };
    });

    cardEl.addEventListener("dragover", (e) => {
      if (dragState.type !== "card" || dragState.id === cardEl.dataset.cardId) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";

      clearDropIndicators(canvas);
      const rect = cardEl.getBoundingClientRect();
      const isAfter = e.clientY > rect.top + rect.height / 2;
      cardEl.classList.add(isAfter ? "drop-after" : "drop-before");
      cardEl.closest(".list-cards")?.classList.add("drag-over-list");
    });

    cardEl.addEventListener("drop", (e) => {
      if (dragState.type !== "card") return;
      e.preventDefault();
      e.stopPropagation();
      const targetListEl = cardEl.closest(".list-cards");
      const targetListId = targetListEl?.dataset.listId;
      if (!targetListId || !dragState.id) return;

      const rect = cardEl.getBoundingClientRect();
      const isAfter = e.clientY > rect.top + rect.height / 2;
      const siblings = [...targetListEl.querySelectorAll(".task-card")].filter(
        (el) => el.dataset.cardId !== dragState.id
      );
      let targetIndex = siblings.findIndex((el) => el.dataset.cardId === cardEl.dataset.cardId);
      if (targetIndex === -1) targetIndex = siblings.length;
      if (isAfter) targetIndex += 1;

      const movedCardId = dragState.id;
      clearDropIndicators(canvas);
      dragState = { type: null, id: null, sourceListId: null };
      onMoveCard(movedCardId, targetListId, targetIndex);
    });
  });

  // ---- List Cards Drop Zone (empty space / bottom of list) ----
  canvas.querySelectorAll(".list-cards").forEach((listCardsEl) => {
    listCardsEl.addEventListener("dragover", (e) => {
      if (dragState.type !== "card") return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      if (!e.target.closest(".task-card")) {
        clearDropIndicators(canvas);
        listCardsEl.classList.add("drag-over-list");
      }
    });

    listCardsEl.addEventListener("dragleave", (e) => {
      if (!listCardsEl.contains(e.relatedTarget)) {
        listCardsEl.classList.remove("drag-over-list");
      }
    });

    listCardsEl.addEventListener("drop", (e) => {
      if (dragState.type !== "card") return;
      e.preventDefault();
      if (e.target.closest(".task-card")) return;

      const targetListId = listCardsEl.dataset.listId;
      const siblings = [...listCardsEl.querySelectorAll(".task-card")].filter(
        (el) => el.dataset.cardId !== dragState.id
      );
      const movedCardId = dragState.id;
      clearDropIndicators(canvas);
      dragState = { type: null, id: null, sourceListId: null };
      onMoveCard(movedCardId, targetListId, siblings.length);
    });
  });

  // ---- List Horizontal Reordering ----
  canvas.querySelectorAll(".list-column[data-list-id]").forEach((listCol) => {
    const header = listCol.querySelector(".list-header");
    if (!header) return;

    header.setAttribute("draggable", "true");

    header.addEventListener("dragstart", (e) => {
      // Avoid dragging list while editing its title input or clicking buttons
      if (e.target.closest("input, button")) {
        e.preventDefault();
        return;
      }
      dragState = {
        type: "list",
        id: listCol.dataset.listId,
        sourceListId: null,
      };
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", `list:${listCol.dataset.listId}`);
      requestAnimationFrame(() => listCol.classList.add("list-dragging"));
    });

    header.addEventListener("dragend", () => {
      listCol.classList.remove("list-dragging");
      clearDropIndicators(canvas);
      dragState = { type: null, id: null, sourceListId: null };
    });

    listCol.addEventListener("dragover", (e) => {
      if (dragState.type !== "list" || dragState.id === listCol.dataset.listId) return;
      e.preventDefault();
      clearDropIndicators(canvas);
      listCol.classList.add("list-drag-over");
    });

    listCol.addEventListener("drop", (e) => {
      if (dragState.type !== "list" || dragState.id === listCol.dataset.listId) return;
      e.preventDefault();
      const draggedId = dragState.id;
      const targetId = listCol.dataset.listId;
      clearDropIndicators(canvas);

      const allIds = [...canvas.querySelectorAll(".list-column[data-list-id]")].map(
        (el) => el.dataset.listId
      );
      const fromIdx = allIds.indexOf(draggedId);
      const toIdx = allIds.indexOf(targetId);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
      allIds.splice(fromIdx, 1);
      allIds.splice(toIdx, 0, draggedId);
      dragState = { type: null, id: null, sourceListId: null };
      onReorderLists(allIds);
    });
  });
}
