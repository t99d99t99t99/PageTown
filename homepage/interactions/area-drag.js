// Long-press an empty cell of a category's land to pick the whole land up and drag it, the way city
// builders move a building and drag-and-drop lists move an item:
// - The land (with the sidewalk around it) lifts off as a see-through copy that follows the pointer
//   from cell to cell; the original stays faded. The spot it is aimed at is outlined underneath in
//   the category colour, showing through the copy.
// - Resting on a spot for DWELL_MS shows the city as it will be: the copy settles into the spot and
//   the lands that make room slide over, roads and all (`city-drag-controller.js`). Moving on slides
//   them back. Planning happens only then and on release, never per pointer move.
// - Released anywhere, the land goes there (area-move.js); Esc glides it home.
// All copy movement is eased frame by frame, so each step to the next cell is a short glide.

import { project } from "../map/layout.js";
import { aimOf, planAreaMove, resolveAreaDrop } from "./area-move.js";
import { gridAt } from "./building-move.js";

const HOLD_MS = 250; // Shorter than a building's hold: bare land has no click of its own to protect.
const MOVE_TOLERANCE = 6; // Moving the pressed pointer farther than this before the hold cancels it.
const DWELL_MS = 450; // Resting on a spot this long shows the rearranged city.
const FOLLOW_MS = 45; // Easing time constant for each step to the next cell while following the pointer.
const GLIDE_MS = 90; // Easing time constant for settling into a spot and gliding back home.
const SVG = "http://www.w3.org/2000/svg";
// The sidewalk along a road's edge, in cells (traffic.js walks its middle at 0.425 from the cell centre).
const SIDEWALK_WIDTH = 0.16;

/**
 * @param {object} options
 * @param {HTMLElement} options.surface map area that receives the press (#city)
 * @param {HTMLElement} options.world   transformed map layer (#world)
 * @param {HTMLElement} options.canvas  scaled page canvas (#canvas)
 * @param {() => {snapshot: object, fingerprint: string} | null} options.getState
 * @param {() => boolean} options.canStart  false while another drag or dialog is active
 * @param {() => void} options.onStart  called when a land is picked up
 * @param {(result: object | null, movingId: string) => void} options.preview
 *        draws the city after `result` (null: as it is), sliding the lands from where they are shown
 * @param {(info: {saved: boolean, previewed: boolean, movingId: string, before: object}) => Promise<void> | void} options.onEnd
 *        called after the drag ends; the copy stays on screen until it settles (the map redraw).
 *        `before` is the map snapshot from when the land was picked up
 * @param {(result: object, fingerprint: string) => Promise<boolean>} options.commit
 * @param {(message: string) => void} options.toast
 */
export function createAreaDrag({ surface, world, canvas, getState, canStart, onStart, preview, onEnd, commit, toast }) {
    let press = null;
    let drag = null;
    let frame = 0;
    let lastFrame = 0;
    let blockClickUntil = 0;
    const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Map position under a pointer, in world pixels (both the page scale and the map zoom undone).
    function toWorld(clientX, clientY) {
        const origin = world.getBoundingClientRect();
        const pageScale = new DOMMatrixReadOnly(getComputedStyle(canvas).transform).a || 1;
        const zoom = new DOMMatrixReadOnly(getComputedStyle(world).transform).a || 1;
        const scale = pageScale * zoom;
        return { left: (clientX - origin.left) / scale, top: (clientY - origin.top) / scale };
    }

    const cellOf = (pointer) => {
        const point = gridAt(pointer.left, pointer.top);
        return { x: Math.floor(point.x), y: Math.floor(point.y) };
    };

    const landAt = (snapshot, cell) =>
        snapshot.categories.find(
            ({ area }) =>
                area && cell.x >= area.x && cell.x < area.x + area.w && cell.y >= area.y && cell.y < area.y + area.h,
        );

    // World-pixel offset that carries a land from corner `from` to corner `to`.
    const offsetBetween = (from, to) => {
        const a = project(from.x, from.y);
        const b = project(to.x, to.y);
        return { x: b.left - a.left, y: b.top - a.top };
    };
    const translate = ({ x, y }) => `translate(${x}px, ${y}px)`;

    // Everything drawn for a category (grass, buildings, decorations, picket, site icons), copies excluded.
    const partsOf = (id) =>
        [...world.querySelectorAll(`[data-category="${CSS.escape(String(id))}"]`)].filter(
            (node) => !node.closest(".land-copy, #zones"),
        );

    // Road tiles on the one-cell ring around an area (road tiles carry their cell in data-x/data-y).
    function ringRoads(area) {
        return [...world.querySelectorAll("#ground > .tile[data-x]")].filter((tile) => {
            const x = Number(tile.dataset.x);
            const y = Number(tile.dataset.y);
            return x >= area.x - 1 && x <= area.x + area.w && y >= area.y - 1 && y <= area.y + area.h;
        });
    }

    const cloneOf = (node) => {
        const clone = node.cloneNode(true);
        clone.classList.remove("focused-building", "is-new", "drag-arming", "land-source", "land-hidden");
        for (const item of [clone, ...clone.querySelectorAll("[href], [tabindex], [id]")]) {
            item.removeAttribute("href");
            item.removeAttribute("tabindex");
            item.removeAttribute("id");
        }
        return clone;
    };

    // A see-through copy of the land and the sidewalk around it, moved as one piece. The sidewalk is
    // the road ring's tiles cut down to the strip along the land's edge.
    function createCopy(land) {
        const copy = document.createElement("div");
        copy.className = "land-copy lifted";
        copy.setAttribute("aria-hidden", "true");
        const { x, y, w, h } = land.area;
        const f = SIDEWALK_WIDTH;
        const edge = [
            project(x - f, y - f),
            project(x + w + f, y - f),
            project(x + w + f, y + h + f),
            project(x - f, y + h + f),
        ];
        const sidewalk = document.createElement("div");
        sidewalk.className = "land-copy-sidewalk";
        sidewalk.style.clipPath = `polygon(${edge.map((point) => `${point.left}px ${point.top}px`).join(", ")})`;
        sidewalk.append(...ringRoads(land.area).map(cloneOf));
        copy.append(sidewalk);
        // Then the ground, what stands on it, and the icons above the buildings.
        const order = (node) => (node.closest("#ground") ? 0 : node.closest("#building-labels") ? 2 : 1);
        copy.append(
            ...partsOf(land.id)
                .sort((a, b) => order(a) - order(b))
                .map(cloneOf),
        );
        world.append(copy);
        return { node: copy, at: { x: 0, y: 0 }, target: { x: 0, y: 0 } };
    }

    // The original land, as currently drawn: faded while carried, hidden while the preview shows it
    // in its new spot under the copy.
    function markOriginal(state) {
        for (const node of partsOf(drag.land.id)) {
            node.classList.toggle("land-source", state === "faded");
            node.classList.toggle("land-hidden", state === "hidden");
        }
    }

    // Outline of the spot the land is aimed at, in its category colour. It slides between spots.
    function createFootprint(area, color) {
        const corners = [
            project(area.x, area.y),
            project(area.x + area.w, area.y),
            project(area.x + area.w, area.y + area.h),
            project(area.x, area.y + area.h),
        ];
        const svg = document.createElementNS(SVG, "svg");
        svg.setAttribute("class", "land-footprint");
        svg.setAttribute("aria-hidden", "true");
        const polygon = document.createElementNS(SVG, "polygon");
        polygon.setAttribute("points", corners.map((point) => `${point.left},${point.top}`).join(" "));
        svg.append(polygon);
        svg.style.setProperty("--footprint-color", color ?? "#485b78");
        world.append(svg);
        return svg;
    }

    // Eases the copy toward its target each frame: quick while following the pointer, a softer glide
    // when settling into a spot or going home.
    function animate(now) {
        frame = 0;
        if (!drag) return;
        const dt = Math.min(64, now - (lastFrame || now));
        lastFrame = now;
        const { copy } = drag;
        const tau = drag.following ? FOLLOW_MS : GLIDE_MS;
        const k = reducedMotion() ? 1 : 1 - Math.exp(-dt / tau);
        copy.at.x += (copy.target.x - copy.at.x) * k;
        copy.at.y += (copy.target.y - copy.at.y) * k;
        const settled = Math.abs(copy.target.x - copy.at.x) < 0.3 && Math.abs(copy.target.y - copy.at.y) < 0.3;
        if (settled) copy.at = { ...copy.target };
        copy.node.style.transform = translate(copy.at);
        if (settled) {
            lastFrame = 0;
            for (const resolve of drag.waiters.splice(0)) resolve();
        } else frame = requestAnimationFrame(animate);
    }
    function kick() {
        if (!frame) frame = requestAnimationFrame(animate);
    }
    // Resolves once the copy has reached its target.
    const settle = () =>
        new Promise((resolve) => {
            drag.waiters.push(resolve);
            kick();
        });

    // Buildings, pickets and controls have their own press behaviour; only bare land starts here.
    surface.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || drag || !canStart()) return;
        if (event.target.closest(".building, .category-picket, a, button, input, dialog")) return;
        const state = getState();
        if (!state) return;
        const land = landAt(state.snapshot, cellOf(toWorld(event.clientX, event.clientY)));
        if (!land) return;
        cancelPress();
        press = {
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            state,
            land,
            timer: setTimeout(pickUp, HOLD_MS),
        };
        // The land starts to rise at once, so the hold reads as "picking this up".
        for (const node of partsOf(land.id)) node.classList.add("land-arming");
    });
    // Over bare land a hand cursor and the land's outline say it can be picked up.
    let hover = null; // { key, node }: the outline of the land under the pointer
    function setHover(land) {
        const key = land ? JSON.stringify([land.id, land.area]) : null;
        surface.classList.toggle("land-movable", Boolean(land));
        if (key === (hover?.key ?? null)) return;
        hover?.node.remove();
        hover = null;
        if (!land) return;
        const node = createFootprint(land.area, land.color);
        node.classList.add("land-hover", "visible");
        hover = { key, node };
    }
    surface.addEventListener("pointermove", (event) => {
        if (press || drag || event.pointerType !== "mouse") return;
        const state = getState();
        const bare =
            state && canStart() && !event.target.closest(".building, .category-picket, a, button, input, dialog");
        setHover(bare ? landAt(state.snapshot, cellOf(toWorld(event.clientX, event.clientY))) : null);
    });
    surface.addEventListener("pointerleave", () => setHover(null));

    function cancelPress() {
        if (!press) return;
        clearTimeout(press.timer);
        for (const node of partsOf(press.land.id)) node.classList.remove("land-arming");
        press = null;
    }

    function pickUp() {
        if (!press) return;
        const { pointerId, state, land, x, y } = press;
        cancelPress();
        if (!canStart()) return;
        try {
            surface.setPointerCapture(pointerId);
        } catch {
            // Capture is only a convenience: moves and the release are also heard on window.
        }
        onStart();
        setHover(null);
        document.body.classList.add("land-dragging");
        const grabCell = cellOf(toWorld(x, y));
        drag = {
            pointerId,
            state,
            land,
            grab: { x: grabCell.x - land.area.x, y: grabCell.y - land.area.y },
            copy: createCopy(land),
            footprint: createFootprint(land.area, land.color),
            key: null,
            move: null,
            following: true,
            dwellTimer: 0,
            shown: null, // the planned result the screen shows, if any
            previewed: false, // the screen showed a planned city at least once
            dropping: false,
            ending: false, // waiting for the map to be redrawn under the copy
            waiters: [],
        };
        markOriginal("faded");
        follow(x, y);
    }

    // Shows the city after `result` (or as it is, with null), sliding the lands over.
    function show(result) {
        if (result === drag.shown) return;
        drag.shown = result;
        preview(result, String(drag.land.id));
        if (result) drag.previewed = true;
        markOriginal(result ? "hidden" : "faded");
    }

    function dwell() {
        drag.dwellTimer = 0;
        if (!drag.move || drag.dropping) return;
        const { categories, bookmarks } = drag.state.snapshot;
        const result = planAreaMove(categories, bookmarks, drag.move);
        if (!result) return;
        show(result);
        drag.following = false;
        drag.copy.target = offsetBetween(drag.land.area, result.area);
        drag.footprint.style.transform = translate(drag.copy.target);
        kick();
    }

    function follow(clientX, clientY) {
        const pointer = toWorld(clientX, clientY);
        const move = resolveAreaDrop(drag.state.snapshot, drag.land.id, cellOf(pointer), drag.grab);
        const key = move ? JSON.stringify(move) : "none";
        if (key !== drag.key) {
            drag.key = key;
            drag.move = move;
            clearTimeout(drag.dwellTimer);
            drag.dwellTimer = move ? setTimeout(dwell, DWELL_MS) : 0;
            if (drag.shown) show(null);
            const aim = move && aimOf(drag.state.snapshot, move);
            drag.footprint.classList.toggle("visible", Boolean(aim));
            if (aim) drag.footprint.style.transform = translate(offsetBetween(drag.land.area, aim));
        }
        if (drag.shown) return; // settled in the previewed spot until the pointer moves to another
        // On the aimed cells, stepping along with the pointer; back over its own place, home.
        const aim = move && aimOf(drag.state.snapshot, move);
        drag.following = Boolean(aim);
        drag.copy.target = aim ? offsetBetween(drag.land.area, aim) : { x: 0, y: 0 };
        kick();
    }

    // `saved`: the move was stored. The copy stays until the map is redrawn underneath it.
    async function finish(saved = false) {
        if (!drag) return;
        const ending = drag;
        ending.ending = true; // isDragging() is false from here, so the map can be redrawn
        clearTimeout(ending.dwellTimer);
        document.body.classList.remove("land-dragging");
        try {
            surface.releasePointerCapture(ending.pointerId);
        } catch {
            // Already released.
        }
        blockClickUntil = performance.now() + 400;
        ending.footprint.remove();
        try {
            await onEnd({
                saved,
                previewed: ending.previewed,
                movingId: String(ending.land.id),
                before: ending.state.snapshot,
            });
        } finally {
            ending.copy.node.remove();
            for (const node of partsOf(ending.land.id)) node.classList.remove("land-source", "land-hidden");
            if (drag === ending) drag = null;
        }
    }

    // Slides everything back and glides the copy home, then ends the drag without saving.
    async function cancel() {
        if (!drag || drag.dropping) return;
        drag.dropping = true;
        clearTimeout(drag.dwellTimer);
        if (drag.shown) show(null);
        drag.following = false;
        drag.copy.target = { x: 0, y: 0 };
        drag.copy.node.classList.remove("lifted");
        drag.footprint.classList.remove("visible");
        await settle();
        await finish();
    }

    async function drop() {
        if (drag.dropping) return;
        blockClickUntil = performance.now() + 400;
        clearTimeout(drag.dwellTimer);
        const { categories, bookmarks } = drag.state.snapshot;
        const result = drag.shown ?? (drag.move ? planAreaMove(categories, bookmarks, drag.move) : null);
        if (!result) return cancel();
        // The copy settles into the spot while the move is saved.
        drag.dropping = true;
        drag.following = false;
        drag.copy.target = offsetBetween(drag.land.area, result.area);
        drag.copy.node.classList.remove("lifted");
        drag.footprint.classList.remove("visible");
        let saved = false;
        try {
            [saved] = await Promise.all([commit(result, drag.state.fingerprint), settle()]);
            if (!saved) toast("다른 곳에서 지도가 바뀌어 이동을 취소했습니다. 다시 시도해 주세요.");
        } catch (error) {
            console.error(error);
            toast("카테고리 땅을 옮기지 못했습니다.");
        }
        await finish(saved);
    }

    window.addEventListener("pointermove", (event) => {
        // The button was released somewhere we did not hear (another window or tab): cancel.
        if ((event.buttons & 1) === 0 && event.pointerType === "mouse") {
            cancelPress();
            cancel();
            return;
        }
        if (press && event.pointerId === press.pointerId) {
            // Moving before the hold is not a long press.
            if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > MOVE_TOLERANCE) cancelPress();
            return;
        }
        if (drag && !drag.dropping && event.pointerId === drag.pointerId) follow(event.clientX, event.clientY);
    });
    window.addEventListener("pointerup", (event) => {
        if (press && event.pointerId === press.pointerId) cancelPress();
        if (drag && event.pointerId === drag.pointerId) drop();
    });
    window.addEventListener("pointercancel", () => {
        cancelPress();
        cancel();
    });
    window.addEventListener(
        "keydown",
        (event) => {
            if (event.key === "Escape" && drag && !drag.dropping) {
                event.stopPropagation();
                cancel();
            }
        },
        true,
    );
    // The click that follows the release must not clear the category selection or open anything.
    window.addEventListener(
        "click",
        (event) => {
            if (drag || performance.now() < blockClickUntil) {
                event.preventDefault();
                event.stopPropagation();
            }
        },
        true,
    );

    return {
        isDragging: () => Boolean(drag) && !drag.ending,
        // The category whose land is under a pointer, if any.
        landAt(clientX, clientY) {
            const state = getState();
            return state ? landAt(state.snapshot, cellOf(toWorld(clientX, clientY))) : undefined;
        },
    };
}
