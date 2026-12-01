// Moving a whole category land (pure functions).
//
// The land always goes exactly where it is dragged, on any cells, over other lands too. Only the lands
// in its way move: a land it covers for the most part takes the spot it left (the two swap places),
// the others the nearest free spot on the roads. Every other land stays where it is; the spot the land left stays
// empty unless the roads would fall apart without filling it. Buildings move along with their land
// (bookmark cells are map coordinates, so they shift by the same amount; the picket is an offset from
// the land's corner). The road network always stays in one piece: lands cut off by the move are
// joined back one at a time, and a spot too far out to join is replaced by the nearest one that can.

import { findSpot, isFree, overlaps, planCity, sharesRoad } from "../map/layout.js";

const sameId = (a, b) => String(a) === String(b);
const centerOf = (area) => ({ x: area.x + area.w / 2, y: area.y + area.h / 2 });
const sameArea = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/**
 * Where land `categoryId` goes when the pointer is on grid cell `cell`, having grabbed it at `grab`
 * (the grabbed cell's offset from the land's corner): `{categoryId, x, y}`, the corner it is dragged
 * to, or null when that is where it already is.
 */
export function resolveAreaDrop(snapshot, categoryId, cell, grab) {
    const own = snapshot.categories.find((item) => sameId(item.id, categoryId));
    if (!own?.area) return null;
    const x = cell.x - grab.x;
    const y = cell.y - grab.y;
    if (x === own.area.x && y === own.area.y) return null;
    return { categoryId: own.id, x, y };
}

// The lands other than `id`, and whether `aim` is out on its own: on no land and sharing a road with
// none (a land two cells away, which would only draw a second road beside its own, does not count).
// Such a spot can only be joined to the roads by moving lands that have nothing to do with it, so the
// land takes the nearest spot that is joined instead (usually one cell over, sharing that road).
function surroundings(categories, id, aim) {
    const others = categories.filter((item) => item.area && !sameId(item.id, id)).map((item) => item.area);
    const alone = !others.some((other) => sharesRoad(aim, other));
    return { others, alone };
}

// A spot on empty cells that touches a neighbour (no cell left between them for the road): the land
// goes one cell over, where there is a road between them, instead of pushing the neighbour away. Its
// own place does not count (it would not move at all), and with no such cell the spot stays as
// dragged, so the neighbour makes room. Two cells from a neighbour is fine (two streets side by side).
function besideRoad(aim, own, others) {
    const clear = (area) => !others.some((other) => overlaps(area, other));
    if (clear(aim) || others.some((other) => overlap(aim, other))) return aim;
    let best = null;
    for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
            const spot = { ...aim, x: aim.x + dx, y: aim.y + dy };
            if (sameArea(spot, own) || !clear(spot) || !others.some((other) => sharesRoad(spot, other))) continue;
            if (!best || Math.hypot(dx, dy) < best.step) best = { spot, step: Math.hypot(dx, dy) };
        }
    }
    return best?.spot ?? aim;
}

/**
 * The cells the moved land is aimed at, for the drag's copy and footprint: the dragged cells, or for
 * a spot out on its own, the nearest spot joined to the roads (where the land will really go).
 */
export function aimOf(snapshot, move) {
    const own = snapshot.categories.find((item) => sameId(item.id, move.categoryId))?.area;
    if (!own) return null;
    const dragged = { x: move.x, y: move.y, w: own.w, h: own.h };
    const { others, alone } = surroundings(snapshot.categories, String(move.categoryId), dragged);
    const aim = besideRoad(dragged, own, others);
    return (alone && joinedSpotNear(own.w, own.h, others, others, centerOf(aim))) || aim;
}

// Cells of `area` that `other` covers.
function overlap(area, other) {
    const w = Math.min(area.x + area.w, other.x + other.w) - Math.max(area.x, other.x);
    const h = Math.min(area.y + area.h, other.y + other.h) - Math.max(area.y, other.y);
    return w > 0 && h > 0 ? w * h : 0;
}

// True when every land can be reached from every other along the roads.
function connected(areas) {
    if (areas.length < 2) return true;
    const reached = new Set([areas[0]]);
    const queue = [areas[0]];
    while (queue.length) {
        const area = queue.pop();
        for (const other of areas) {
            if (reached.has(other) || !sharesRoad(area, other)) continue;
            reached.add(other);
            queue.push(other);
        }
    }
    return reached.size === areas.length;
}

// The spot nearest `near` (a centre) that is free of `obstacles` and shares a road with one of `anchors`
// (and, given `also`, passes that test too).
function joinedSpotNear(w, h, obstacles, anchors, near, also = () => true) {
    let best = null;
    let bestDistance = Infinity;
    for (const other of anchors) {
        for (let y = other.y - h - 1; y <= other.y + other.h + 1; y++) {
            for (let x = other.x - w - 1; x <= other.x + other.w + 1; x++) {
                const area = { x, y, w, h };
                const distance = Math.hypot(x + w / 2 - near.x, y + h / 2 - near.y);
                if (distance < bestDistance && sharesRoad(area, other) && isFree(area, obstacles) && also(area)) {
                    best = area;
                    bestDistance = distance;
                }
            }
        }
    }
    return best;
}

// Puts land `id` on `target` and moves only the lands in its way (on its cells or touching it, with no
// cell left for the road). With `swap`, the land it covers most (half of it or more)
// heads for where the moved land was. Returns id → area for every land.
const ROOM_SEARCH = 6; // How far (in cells) around its place a land making room looks for a spot.
const ROOM_CANDIDATES = 12; // How many of the nearest spots are weighed.
function makeRoom(categories, id, target, swap) {
    const areas = new Map(categories.filter((item) => item.area).map((item) => [String(item.id), item.area]));
    const left = areas.get(id);
    areas.set(id, target);
    const distance = (a, b) => Math.hypot(centerOf(a).x - centerOf(b).x, centerOf(a).y - centerOf(b).y);
    const pending = new Set(
        [...areas.keys()]
            .filter((other) => other !== id && overlaps(areas.get(other), target))
            // The nearest first, so lands farther out get the spots left after them.
            .sort((a, b) => distance(areas.get(a), target) - distance(areas.get(b), target)),
    );
    const covered = (other) => overlap(areas.get(other), target) / (areas.get(other).w * areas.get(other).h);
    const swapper = swap
        ? [...pending].filter((other) => covered(other) >= 0.5).sort((a, b) => covered(b) - covered(a))[0]
        : undefined;
    const order = swapper ? [swapper, ...[...pending].filter((other) => other !== swapper)] : [...pending];
    // Lands still waiting to move are left out; the rest must stay one road network with the moved land.
    const settled = () => new Map([...areas].filter(([key]) => !pending.has(key)));
    const stranded = (map) => map.size - reachable(map, id).size;
    for (const other of order) {
        pending.delete(other);
        const area = areas.get(other);
        const near = other === swapper ? left : area;
        const rest = [...settled()].filter(([key]) => key !== other).map(([, item]) => item);
        // The nearest free spots on the roads; of those, the one that leaves the fewest lands cut off
        // (so no unrelated land has to move to join them back), then the nearest.
        const spots = [];
        const x0 = Math.round(centerOf(near).x - area.w / 2);
        const y0 = Math.round(centerOf(near).y - area.h / 2);
        for (let y = y0 - ROOM_SEARCH; y <= y0 + ROOM_SEARCH; y++) {
            for (let x = x0 - ROOM_SEARCH; x <= x0 + ROOM_SEARCH; x++) {
                const spot = { x, y, w: area.w, h: area.h };
                if (isFree(spot, rest) && rest.some((item) => sharesRoad(spot, item))) spots.push(spot);
            }
        }
        spots.sort((a, b) => distance(a, near) - distance(b, near));
        let best = null;
        for (const spot of spots.slice(0, ROOM_CANDIDATES)) {
            const map = settled();
            map.set(other, spot);
            const cut = stranded(map);
            if (!best || cut < best.cut) best = { spot, cut };
        }
        areas.set(
            other,
            best?.spot ??
                joinedSpotNear(area.w, area.h, rest, rest, centerOf(near)) ??
                findSpot(area.w, area.h, rest, centerOf(near).x, centerOf(near).y),
        );
    }
    joinUp(areas, id);
    return areas;
}

// Lands reachable along the roads from `start` (ids).
function reachable(areas, start) {
    const reached = new Set([start]);
    const queue = [start];
    while (queue.length) {
        const id = queue.pop();
        for (const [other, area] of areas) {
            if (reached.has(other) || !sharesRoad(areas.get(id), area)) continue;
            reached.add(other);
            queue.push(other);
        }
    }
    return reached;
}

// Making room can cut the moved land off from the rest (or cut the rest in pieces). planCity only
// rejoins pieces to the middle of the map and never moves pinned lands, so join them here instead,
// to the moved land's piece, moving as few lands as possible: of the cut-off lands nearest the piece,
// the one whose move (to the nearest spot sharing a road with the piece) joins the most lands goes,
// usually a single land stepping into the gap the moved land left. Each step adds at least that land
// to the piece, so this always ends.
const JOIN_CANDIDATES = 6;
function joinUp(areas, start) {
    for (let rounds = 0; rounds < areas.size; rounds++) {
        const piece = reachable(areas, start);
        if (piece.size === areas.size) return;
        const anchors = [...piece].map((id) => areas.get(id));
        const distanceTo = (area) =>
            Math.min(
                ...anchors.map((anchor) =>
                    Math.hypot(centerOf(anchor).x - centerOf(area).x, centerOf(anchor).y - centerOf(area).y),
                ),
            );
        const outside = [...areas.keys()].filter((id) => !piece.has(id));
        outside.sort((a, b) => distanceTo(areas.get(a)) - distanceTo(areas.get(b)));
        let best = null;
        for (const id of outside.slice(0, JOIN_CANDIDATES)) {
            const area = areas.get(id);
            const obstacles = [...areas].filter(([other]) => other !== id).map(([, item]) => item);
            const spot = joinedSpotNear(area.w, area.h, obstacles, anchors, centerOf(area));
            if (!spot) continue;
            areas.set(id, spot);
            const joined = reachable(areas, start).size;
            areas.set(id, area);
            const step = Math.hypot(centerOf(spot).x - centerOf(area).x, centerOf(spot).y - centerOf(area).y);
            if (!best || joined > best.joined || (joined === best.joined && step < best.step))
                best = { id, spot, joined, step };
        }
        if (!best) return;
        areas.set(best.id, best.spot);
    }
}

// The edited arrays with every land at its area in `areas`, buildings shifted along.
function withAreas(categories, bookmarks, areas) {
    const shift = new Map();
    return {
        categories: categories.map((item) => {
            const area = areas.get(String(item.id));
            if (!item.area || !area || sameArea(item.area, area)) return item;
            shift.set(String(item.id), { x: area.x - item.area.x, y: area.y - item.area.y });
            return { ...item, area };
        }),
        bookmarks: bookmarks.map((item) => {
            const by = shift.get(String(item.category));
            return by && item.cell ? { ...item, cell: { x: item.cell.x + by.x, y: item.cell.y + by.y } } : item;
        }),
    };
}

// The city planned with land `id` pinned on `target`, or null when its roads would fall apart.
// `unrelated` counts the lands that were not in its way but end up somewhere else anyway.
function tryPlan(categories, bookmarks, id, target, swap) {
    const edited = withAreas(categories, bookmarks, makeRoom(categories, id, target, swap));
    // Lands that need not move stay put: the city is never pulled toward the middle here (joinUp has
    // already kept the roads in one piece), so a plan that would need that is not used.
    const plan = planCity(edited.categories, edited.bookmarks, { pinned: [id] });
    const area = plan.groups.find((group) => sameId(group.category.id, id)).area;
    if (!sameArea(area, target) || !connected(plan.groups.map((group) => group.area))) return null;
    const before = new Map(categories.map((item) => [String(item.id), item.area]));
    const unrelated = plan.groups.filter((group) => {
        const old = before.get(String(group.category.id));
        return !sameId(group.category.id, id) && old && !overlaps(old, target) && !sameArea(old, group.area);
    }).length;
    return { edited, plan, unrelated };
}

/**
 * Plans the city after a land move. Returns the edited arrays, the plan and `area`, where the moved
 * land ends up: on the dragged cells (one cell over when they are empty but touch a neighbour, leaving
 * no cell for the road), either with the land it covers most swapping places
 * with it or with every land in the way making room, whichever moves fewer unrelated lands (lands not
 * in its way). A spot out on its own, or one at the edge that could only be joined to the roads by
 * moving unrelated lands, is replaced by the nearest spot joined to them (within NEARBY_CELLS).
 */
const NEARBY_CELLS = 2;
export function planAreaMove(categories, bookmarks, move) {
    const own = categories.find((item) => sameId(item.id, move.categoryId))?.area;
    if (!own) return null;
    const id = String(move.categoryId);
    const dragged = { x: move.x, y: move.y, w: own.w, h: own.h };
    const { others, alone } = surroundings(categories, id, dragged);
    const aim = besideRoad(dragged, own, others);
    const options = [];
    if (!alone)
        options.push(tryPlan(categories, bookmarks, id, aim, true), tryPlan(categories, bookmarks, id, aim, false));
    const exact = options.filter(Boolean);
    const best = exact.reduce((a, b) => (b.unrelated < a.unrelated ? b : a), exact[0] ?? null);
    if (best?.unrelated === 0) return finish(best);
    // Out on its own, or at the edge where holding the exact spot would pull in unrelated lands to
    // join it: the nearest spot joined to the roads, if it is close and moves fewer unrelated lands.
    const joined = joinedSpotNear(own.w, own.h, others, others, centerOf(aim));
    const close = joined && (!best || Math.hypot(joined.x - aim.x, joined.y - aim.y) <= NEARBY_CELLS);
    const nearby = close && tryPlan(categories, bookmarks, id, joined, false);
    if (nearby && (!best || nearby.unrelated < best.unrelated)) return finish(nearby);
    return best ? finish(best) : null;

    function finish(planned) {
        const area = planned.plan.groups.find((group) => sameId(group.category.id, id)).area;
        if (sameArea(area, own)) return null;
        return { move, edited: planned.edited, plan: planned.plan, area };
    }
}
