// World-space bounds are independent of the current pan and zoom.

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 3.5;

export function fitView(
  bounds,
  stage,
  maxZoom = 1.15,
) {
  const w = bounds.right - bounds.left;
  const h = bounds.bottom - bounds.top;
  if (stage.width <= 0 || stage.height <= 0 || w <= 0 || h <= 0) return null;
  const padX = Math.min(28, stage.width / 4);
  const padY = Math.min(28, stage.height / 4);
  const k = Math.min(maxZoom, (stage.width - 2 * padX) / w, (stage.height - 2 * padY) / h);
  return {
    x: stage.width / 2 - (bounds.left + w / 2) * k,
    y: stage.height / 2 - (bounds.top + h / 2) * k,
    k,
  };
}

export function zoomView(view, cx, cy, factor, minZoom) {
  const k = Math.max(minZoom, Math.min(MAX_ZOOM, view.k * factor));
  return { x: cx - (cx - view.x) * (k / view.k), y: cy - (cy - view.y) * (k / view.k), k };
}

export function zoomToScale(view, cx, cy, targetScale, minZoom) {
  if (view.k <= 0) return { x: view.x, y: view.y, k: Math.max(minZoom, Math.min(MAX_ZOOM, targetScale)) };
  return zoomView(view, cx, cy, targetScale / view.k, minZoom);
}

export function formatZoomPercent(k) {
  return `${Math.max(1, Math.round(k * 100))}%`;
}

export function cycleIndex(currentIndex, length, delta) {
  if (length <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= length) {
    return delta >= 0 ? 0 : length - 1;
  }
  return (currentIndex + (delta % length) + length) % length;
}

export function activeTarget(
  goals,
  placed,
  selected,
  selectedTask,
) {
  let first = null;
  for (const goal of goals) {
    if (!placed.has(goal.id)) continue;
    const task = goal.subnodes.find((s) => s.state === "active");
    if (!task && goal.state !== "active") continue;
    const target = task ? { goal: goal.id, task: task.id } : { goal: goal.id };
    if (selected === null) return target;
    if (goal.id === selected) {
      if (!selectedTask && goal.state === "active") return { goal: goal.id };
      if (selectedTask && goal.subnodes.some((s) => s.id === selectedTask && s.state === "active")) {
        return { goal: goal.id, task: selectedTask };
      }
      return target;
    }
    first ??= target;
  }
  return first;
}
