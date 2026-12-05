// Grid placement for widgets (pure functions). Positions and sizes are counted in grid cells.

export const WIDGET_CELL = 16;
export const WIDGET_GAP = 6;

export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function fits(box, others, columns, rows) {
    return (
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.w <= columns &&
        box.y + box.h <= rows &&
        !others.some((other) => overlaps(box, other))
    );
}

// The free spot closest to `near` (its own top left first). Returns null when nothing fits.
function nearestFreeSlot(size, near, others, columns, rows) {
    let best = null;
    let bestDistance = Infinity;
    for (let y = 0; y + size.h <= rows; y += 1)
        for (let x = 0; x + size.w <= columns; x += 1) {
            const distance = (x - near.x) ** 2 + (y - near.y) ** 2;
            if (distance >= bestDistance) continue;
            const box = { w: size.w, h: size.h, x, y };
            if (fits(box, others, columns, rows)) {
                best = box;
                bestDistance = distance;
            }
        }
    return best;
}

// The first free spot from the left edge, top to bottom in each column, so new widgets stack on the left.
export function findFreeSlot(size, others, columns, rows) {
    for (let x = 0; x + size.w <= columns; x += 1)
        for (let y = 0; y + size.h <= rows; y += 1) {
            const box = { w: size.w, h: size.h, x, y };
            if (fits(box, others, columns, rows)) return box;
        }
    return null;
}

// The cell under a pixel offset from the area's top left, kept inside the area.
export function snapToCell(left, top, size, columns, rows) {
    const clamp = (value, max) => Math.max(0, Math.min(max, value));
    return {
        x: clamp(Math.round(left / WIDGET_CELL), Math.max(0, columns - size.w)),
        y: clamp(Math.round(top / WIDGET_CELL), Math.max(0, rows - size.h)),
    };
}

// Moves box `id` to `target`. Widgets it lands on step aside: into the spot it left if they fit there
// (a swap), otherwise to the nearest free spot. Returns `Map(id → { x, y })` of every box that moves,
// or null when the move is impossible.
export function resolveMove(boxes, id, target, columns, rows) {
    const moving = boxes.find((box) => box.id === id);
    const placed = { ...moving, ...target };
    if (!fits(placed, [], columns, rows)) return null;
    const moves = new Map([[id, target]]);
    const others = boxes.filter((box) => box.id !== id);
    const occupied = [placed, ...others.filter((box) => !overlaps(box, placed))];
    const displaced = others
        .filter((box) => overlaps(box, placed))
        .sort(
            (a, b) => (a.x - moving.x) ** 2 + (a.y - moving.y) ** 2 - ((b.x - moving.x) ** 2 + (b.y - moving.y) ** 2),
        );
    for (const box of displaced) {
        const vacated = { ...box, x: moving.x, y: moving.y };
        const spot = fits(vacated, occupied, columns, rows)
            ? vacated
            : nearestFreeSlot(box, box, occupied, columns, rows);
        if (!spot) return null;
        occupied.push({ ...box, x: spot.x, y: spot.y });
        moves.set(box.id, { x: spot.x, y: spot.y });
    }
    return moves;
}
