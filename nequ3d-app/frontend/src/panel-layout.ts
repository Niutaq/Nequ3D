// frontend/src/panel-layout.ts
// Panel reorder (DnD stacks) + floating viewport overlays (drag + persist).

const DND_STORAGE_PREFIX = "nequ3d.dnd.";
const FLOAT_STORAGE_PREFIX = "nequ3d.float.v2.";

export type PanelLayoutI18n = {
  dndHandle: string;
};

/** Reorder blocks inside each `[data-dnd-stack]` via the ⋮⋮ handle. */
export function initStackDragDrop(i18n: PanelLayoutI18n): void {
  document.querySelectorAll<HTMLElement>("[data-dnd-stack]").forEach((stack) => {
    const stackId = stack.dataset.dndStack || "panel";
    restoreDndOrder(stack, stackId);

    stack.querySelectorAll<HTMLElement>("[data-dnd-id]").forEach((block) => {
      const handle = block.querySelector<HTMLElement>("[data-dnd-handle]");
      if (!handle) return;
      handle.title = i18n.dndHandle;
      handle.setAttribute("aria-label", i18n.dndHandle);

      handle.addEventListener("pointerdown", () => {
        block.setAttribute("draggable", "true");
      });
      handle.addEventListener("pointerup", () => {
        block.setAttribute("draggable", "false");
      });

      block.addEventListener("dragstart", (e) => {
        block.classList.add("dragging");
        e.dataTransfer?.setData("text/plain", block.dataset.dndId || "");
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });
      block.addEventListener("dragend", () => {
        block.classList.remove("dragging");
        block.setAttribute("draggable", "false");
        stack
          .querySelectorAll(".drag-over")
          .forEach((el) => el.classList.remove("drag-over"));
        persistDndOrder(stack, stackId);
      });
      block.addEventListener("dragover", (e) => {
        e.preventDefault();
        const dragging = stack.querySelector<HTMLElement>(".dnd-block.dragging");
        if (!dragging || dragging === block) return;
        block.classList.add("drag-over");
        const rect = block.getBoundingClientRect();
        const before = e.clientY < rect.top + rect.height / 2;
        if (before) stack.insertBefore(dragging, block);
        else stack.insertBefore(dragging, block.nextSibling);
      });
      block.addEventListener("dragleave", () => {
        block.classList.remove("drag-over");
      });
      block.addEventListener("drop", (e) => {
        e.preventDefault();
        block.classList.remove("drag-over");
      });
    });
  });
}

function persistDndOrder(stack: HTMLElement, stackId: string): void {
  const ids = Array.from(stack.querySelectorAll<HTMLElement>("[data-dnd-id]")).map(
    (el) => el.dataset.dndId || "",
  );
  try {
    localStorage.setItem(`${DND_STORAGE_PREFIX}${stackId}`, JSON.stringify(ids));
  } catch {
    /* ignore quota / private mode */
  }
}

function restoreDndOrder(stack: HTMLElement, stackId: string): void {
  try {
    const raw = localStorage.getItem(`${DND_STORAGE_PREFIX}${stackId}`);
    if (!raw) return;
    const ids = JSON.parse(raw) as string[];
    if (!Array.isArray(ids)) return;
    for (const id of ids) {
      const el = stack.querySelector<HTMLElement>(`[data-dnd-id="${id}"]`);
      if (el) stack.appendChild(el);
    }
  } catch {
    /* ignore */
  }
}

type FloatPos = { left: number; top: number };

function getContainingRect(panel: HTMLElement): {
  left: number;
  top: number;
  width: number;
  height: number;
} {
  const parent = panel.offsetParent as HTMLElement | null;
  if (parent) {
    const r = parent.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    }
  }
  return {
    left: 0,
    top: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

/**
 * Make an overlay panel movable by dragging `[data-float-handle]`.
 * Coordinates are relative to `panel.offsetParent` so grabbing never shifts by side-panel width.
 */
export function initFloatingPanel(
  panel: HTMLElement,
  storageKey: string,
): void {
  const handle =
    panel.querySelector<HTMLElement>("[data-float-handle]") || panel;
  restoreFloatPos(panel, storageKey);

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originLeft = 0;
  let originTop = 0;

  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    applyFloatPos(panel, originLeft + dx, originTop + dy);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove("float-dragging");
    try {
      handle.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    persistFloatPos(panel, storageKey);
  };

  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    // Don't start a drag from interactive controls inside the handle row.
    if (
      target &&
      target !== handle &&
      target.closest("button, input, select, textarea, a")
    ) {
      return;
    }
    e.preventDefault();
    dragging = true;
    handle.classList.add("float-dragging");
    const rect = panel.getBoundingClientRect();
    const container = getContainingRect(panel);
    const localLeft = rect.left - container.left;
    const localTop = rect.top - container.top;
    // Switch from CSS right/bottom defaults to explicit offsetParent-relative left/top.
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    panel.style.left = `${localLeft}px`;
    panel.style.top = `${localTop}px`;
    startX = e.clientX;
    startY = e.clientY;
    originLeft = localLeft;
    originTop = localTop;
    handle.setPointerCapture(e.pointerId);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  });
}

function applyFloatPos(panel: HTMLElement, left: number, top: number): void {
  const margin = 8;
  const rect = panel.getBoundingClientRect();
  const container = getContainingRect(panel);
  const maxLeft = Math.max(margin, container.width - rect.width - margin);
  const maxTop = Math.max(margin, container.height - rect.height - margin);
  const clampedLeft = Math.min(Math.max(margin, left), maxLeft);
  const clampedTop = Math.min(Math.max(margin, top), maxTop);
  panel.style.left = `${clampedLeft}px`;
  panel.style.top = `${clampedTop}px`;
  panel.style.right = "auto";
  panel.style.bottom = "auto";
}

function persistFloatPos(panel: HTMLElement, storageKey: string): void {
  const left = Number.parseFloat(panel.style.left);
  const top = Number.parseFloat(panel.style.top);
  if (!Number.isFinite(left) || !Number.isFinite(top)) return;
  const pos: FloatPos = { left, top };
  try {
    localStorage.setItem(
      `${FLOAT_STORAGE_PREFIX}${storageKey}`,
      JSON.stringify(pos),
    );
  } catch {
    /* ignore */
  }
}

function restoreFloatPos(panel: HTMLElement, storageKey: string): void {
  try {
    const raw = localStorage.getItem(`${FLOAT_STORAGE_PREFIX}${storageKey}`);
    if (!raw) return;
    const pos = JSON.parse(raw) as FloatPos;
    if (
      typeof pos?.left !== "number" ||
      typeof pos?.top !== "number" ||
      !Number.isFinite(pos.left) ||
      !Number.isFinite(pos.top)
    ) {
      return;
    }
    // Apply after layout so clamp uses real size.
    requestAnimationFrame(() => applyFloatPos(panel, pos.left, pos.top));
  } catch {
    /* ignore */
  }
}
