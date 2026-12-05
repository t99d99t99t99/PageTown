// Widgets placed over the map (Figma USER-MAIN-WIDGET). In edit mode they can be dragged on the grid or
// removed; a widget dropped on others makes them step aside. Saving goes through `save`.
// `setScale` enlarges the grid cell and everything on it by the same factor (CSS `zoom`), so widgets keep their
// layout. Cards and the drop indicator are positioned in unscaled pixels; pointer offsets are divided by `scale`.
import { WIDGET_LIMIT } from "../../db/settings.js";
import { element } from "../dom.js";
import { findFreeSlot, overlaps, resolveMove, snapToCell, WIDGET_CELL, WIDGET_GAP } from "./widget-layout.js";
import { widgetDefinition } from "./widget-registry.js";

export function createWidgetLayer({ area, search, load, save, context, onError, onDone }) {
    let items = [];
    let editing = false;
    let scale = 1;
    let loaded = false;
    // Widgets with no room in the area at the current scale. They keep their saved spot and take no space.
    let hidden = new Set();
    const mounted = new Map();
    const drop = element("div", "widget-drop");
    drop.hidden = true;
    // Finishes editing (shown only while editing, under the area's bottom right corner).
    const done = element("button", "widget-done", "수정 완료");
    done.type = "button";
    done.addEventListener("click", () => onDone());
    area.append(drop, done);

    const columns = () => Math.floor(area.clientWidth / (WIDGET_CELL * scale));
    const rows = () => Math.floor(area.clientHeight / (WIDGET_CELL * scale));
    const boxOf = (item) => {
        const { w, h } = widgetDefinition(item.type);
        return { id: item.id, x: item.x, y: item.y, w, h };
    };
    const shownBoxes = () => items.filter((item) => !hidden.has(item.id)).map(boxOf);
    function updateSearchOverlap() {
        if (search.hidden) {
            area.removeAttribute("data-search-overlap");
            return;
        }
        // Map-only mode translates both overlays off screen. Offset positions keep the collision test tied
        // to their normal layout, including while those slide transitions are running.
        const canvasRect = area.parentElement.getBoundingClientRect();
        const searchZoom = Number.parseFloat(getComputedStyle(search).zoom) || 1;
        const searchRect = search.getBoundingClientRect();
        const searchLeft = canvasRect.left + search.offsetLeft * searchZoom;
        const searchTop = canvasRect.top + search.offsetTop * searchZoom;
        const areaLeft = canvasRect.left + area.offsetLeft;
        const areaTop = canvasRect.top + area.offsetTop;
        const overlapsSearch = [...mounted.values()].some(({ card }) => {
            if (card.hidden) return false;
            const rect = card.getBoundingClientRect();
            const left = areaLeft + card.offsetLeft * scale;
            const top = areaTop + card.offsetTop * scale;
            return (
                left < searchLeft + searchRect.width &&
                left + rect.width > searchLeft &&
                top < searchTop + searchRect.height &&
                top + rect.height > searchTop
            );
        });
        area.toggleAttribute("data-search-overlap", overlapsSearch);
    }
    // Cards sit inside their cells with a gap, so neighbours do not touch.
    const place = (node, box) => {
        node.style.left = `${box.x * WIDGET_CELL + WIDGET_GAP / 2}px`;
        node.style.top = `${box.y * WIDGET_CELL + WIDGET_GAP / 2}px`;
        node.style.width = `${box.w * WIDGET_CELL - WIDGET_GAP}px`;
        node.style.height = `${box.h * WIDGET_CELL - WIDGET_GAP}px`;
    };

    async function commit(next) {
        const previous = items;
        items = next;
        draw();
        try {
            await save(next);
        } catch (error) {
            console.error(error);
            onError("위젯을 저장하지 못했습니다. 다시 시도해 주세요.");
            items = previous;
            draw();
        }
    }

    function mount(item) {
        const definition = widgetDefinition(item.type);
        const card = element("section", `widget-card widget-${item.type}`);
        card.dataset.mapOverlay = "";
        card.setAttribute("aria-label", definition.name);
        const body = element("div", "widget-body");
        const cover = element("div", "widget-cover");
        cover.tabIndex = editing ? 0 : -1;
        cover.setAttribute("role", "button");
        cover.setAttribute("aria-label", `${definition.name} 위젯 옮기기. 방향키로 한 칸씩 움직입니다.`);
        const remove = element("button", "widget-remove");
        remove.type = "button";
        remove.setAttribute("aria-label", `${definition.name} 위젯 삭제`);
        remove.addEventListener("click", () => commit(items.filter((other) => other.id !== item.id)));
        cover.append(remove);
        card.append(body, cover);
        attachDrag(cover, card, item.id);
        area.append(card);
        const instance = definition.mount(body, {
            ...context,
            options: item.options,
            setOptions: (options) =>
                commit(items.map((other) => (other.id === item.id ? { ...other, options } : other))),
        });
        return { card, cover, instance, item };
    }

    function draw() {
        const ids = new Set(items.map((item) => item.id));
        for (const [id, entry] of mounted)
            if (!ids.has(id)) {
                entry.instance.destroy();
                entry.card.remove();
                mounted.delete(id);
            }
        for (const item of items) {
            let entry = mounted.get(item.id);
            if (entry && JSON.stringify(entry.item.options) !== JSON.stringify(item.options)) {
                // Widgets that take new options in place keep running (e.g. the fortune card mid-flip).
                if (entry.instance.setOptions) entry.instance.setOptions(item.options);
                else {
                    entry.instance.destroy();
                    entry.card.remove();
                    entry = null;
                }
            }
            if (!entry) {
                entry = mount(item);
                mounted.set(item.id, entry);
            }
            entry.item = item;
            entry.card.hidden = hidden.has(item.id);
            place(entry.card, boxOf(item));
        }
        updateSearchOverlap();
    }

    const planMove = (id, target) => resolveMove(shownBoxes(), id, target, columns(), rows());
    const moved = (moves) => items.map((item) => (moves.has(item.id) ? { ...item, ...moves.get(item.id) } : item));

    const NEW_WIDGET = "new-widget";
    const isFull = () => {
        if (items.length < WIDGET_LIMIT) return false;
        onError(`위젯은 ${WIDGET_LIMIT}개까지 놓을 수 있습니다.`);
        return true;
    };
    // Where a gallery widget dragged with its top left at (clientLeft, clientTop) would land, and which
    // widgets would step aside. Null while its middle is outside the area.
    function newWidgetPlan(type, clientLeft, clientTop) {
        const origin = area.getBoundingClientRect();
        const { w, h } = widgetDefinition(type);
        const left = (clientLeft - origin.left) / scale;
        const top = (clientTop - origin.top) / scale;
        const middleX = left + (w * WIDGET_CELL) / 2;
        const middleY = top + (h * WIDGET_CELL) / 2;
        if (middleX < 0 || middleY < 0 || middleX > origin.width / scale || middleY > origin.height / scale)
            return null;
        const target = snapToCell(left, top, { w, h }, columns(), rows());
        const box = { id: NEW_WIDGET, ...target, w, h };
        return {
            box,
            moves: resolveMove([...shownBoxes(), box], NEW_WIDGET, target, columns(), rows()),
        };
    }
    let newDrop = null;
    function clearNewWidget() {
        newDrop = null;
        hideDrop(NEW_WIDGET);
        area.classList.remove("dragging");
    }

    // Shows where the other widgets would go, without saving.
    function preview(id, moves) {
        for (const [otherId, entry] of mounted) {
            if (otherId === id) continue;
            const spot = moves?.get(otherId);
            place(entry.card, spot ? { ...boxOf(entry.item), ...spot } : boxOf(entry.item));
        }
    }

    // Dropping into free space counts at once. A drop that pushes other widgets aside counts, and shows them
    // moving, only after the pointer has rested on that spot for SWAP_DELAY. `arm(moves)` gets what counts.
    const SWAP_DELAY = 450;
    let swapTimer = null;
    function showDrop(id, box, moves, arm) {
        clearTimeout(swapTimer);
        place(drop, box);
        drop.hidden = false;
        drop.classList.toggle("invalid", !moves);
        const pushes = moves?.size > 1;
        arm(pushes ? null : moves);
        preview(id, pushes ? null : moves);
        if (pushes)
            swapTimer = setTimeout(() => {
                arm(moves);
                preview(id, moves);
            }, SWAP_DELAY);
    }
    function hideDrop(id) {
        clearTimeout(swapTimer);
        drop.hidden = true;
        preview(id, null);
    }

    function attachDrag(cover, card, id) {
        let start = null;
        let plan = null;
        const reset = () => {
            start = null;
            plan = null;
            card.classList.remove("dragging");
            area.classList.remove("dragging");
            card.style.translate = "";
            hideDrop(id);
        };
        cover.addEventListener("pointerdown", (event) => {
            if (!editing || event.button !== 0 || event.target.closest(".widget-remove")) return;
            event.preventDefault();
            cover.setPointerCapture(event.pointerId);
            start = { x: event.clientX, y: event.clientY, target: null };
            card.classList.add("dragging");
            area.classList.add("dragging");
        });
        cover.addEventListener("pointermove", (event) => {
            if (!start) return;
            const dx = (event.clientX - start.x) / scale;
            const dy = (event.clientY - start.y) / scale;
            card.style.translate = `${dx}px ${dy}px`;
            const box = boxOf(items.find((item) => item.id === id));
            const target = snapToCell(box.x * WIDGET_CELL + dx, box.y * WIDGET_CELL + dy, box, columns(), rows());
            if (start.target?.x === target.x && start.target?.y === target.y) return;
            start.target = target;
            if (target.x === box.x && target.y === box.y) {
                plan = null;
                hideDrop(id);
                return;
            }
            showDrop(id, { ...box, ...target }, planMove(id, target), (moves) => {
                plan = moves;
            });
        });
        cover.addEventListener("pointerup", () => {
            if (!start) return;
            const moves = plan;
            reset();
            if (moves) commit(moved(moves));
        });
        cover.addEventListener("pointercancel", reset);
        cover.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && start) {
                reset();
                return;
            }
            const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            if (!step || !editing) return;
            event.preventDefault();
            const item = items.find((other) => other.id === id);
            const moves = planMove(id, { x: item.x + step[0], y: item.y + step[1] });
            if (moves) commit(moved(moves));
        });
    }

    // Places `order` one by one. With `keep`, a widget that lies inside the area clear of those placed before stays;
    // otherwise, when `move` is set, it takes the first free spot. Returns the moves and the widgets left without room.
    function pack(order, keep, move) {
        const placed = [];
        const moves = new Map();
        const left = new Set();
        for (const item of order) {
            const box = boxOf(item);
            // The search overlap rule hides the whole layer while the tab is closed. Keep saved horizontal
            // positions so opening the tab or widening the window can show those widgets again.
            const inside = box.y + box.h <= rows() && (box.x + box.w <= columns() || (!move && !search.hidden));
            if (keep && inside && !placed.some((other) => overlaps(other, box))) {
                placed.push(box);
                continue;
            }
            const slot = move ? findFreeSlot(box, placed, columns(), rows()) : null;
            if (!slot) {
                left.add(item.id);
                continue;
            }
            placed.push({ ...box, ...slot });
            if (slot.x !== box.x || slot.y !== box.y) moves.set(item.id, { x: slot.x, y: slot.y });
        }
        return { moves, left };
    }
    // Widgets keep their spots where they can. If some would then have no room, the whole layout is packed again,
    // largest first, when that leaves fewer widgets out. Widgets still without room are hidden.
    function arrange(move) {
        let plan = pack(items, true, move);
        if (move && plan.left.size) {
            const size = (item) => widgetDefinition(item.type).w * widgetDefinition(item.type).h;
            const repacked = pack(
                [...items].sort((a, b) => size(b) - size(a)),
                false,
                true,
            );
            if (repacked.left.size < plan.left.size) plan = repacked;
        }
        hidden = plan.left;
        return plan.moves.size ? moved(plan.moves) : items;
    }
    function rearrange() {
        const next = arrange(true);
        if (next === items) draw();
        else commit(next);
        if (hidden.size) onError(`자리가 없어 위젯 ${hidden.size}개를 숨겼습니다. 배율을 줄이면 다시 보입니다.`);
    }

    return {
        refreshBounds() {
            if (!loaded) return;
            arrange(false);
            draw();
        },
        get scale() {
            return scale;
        },
        // Widget size factor (UI scale: 0.5, 0.8, 1, 1.2 or 1.5). Cells become WIDGET_CELL × value pixels.
        setScale(value) {
            if (scale === value) {
                updateSearchOverlap();
                return;
            }
            scale = value;
            area.style.setProperty("--widget-scale", String(value));
            if (loaded) rearrange();
        },
        async reload() {
            try {
                items = (await load()).filter((item) => widgetDefinition(item.type));
            } catch (error) {
                console.error(error);
                onError("위젯을 불러오지 못했습니다.");
            }
            const first = !loaded;
            loaded = true;
            // A scale set before the first load arranges the widgets once they are known.
            if (first && scale !== 1) rearrange();
            else {
                arrange(false);
                draw();
            }
        },
        add(type) {
            if (isFull()) return;
            const { w, h } = widgetDefinition(type);
            const slot = findFreeSlot({ w, h }, shownBoxes(), columns(), rows());
            if (!slot) {
                onError("위젯을 놓을 빈자리가 없습니다. 다른 위젯을 옮기거나 지운 뒤 다시 추가해 주세요.");
                return;
            }
            commit([...items, { id: crypto.randomUUID(), type, x: slot.x, y: slot.y }]);
        },
        // Dragging a widget out of the gallery: show where it would land.
        previewNew(type, clientLeft, clientTop) {
            const plan = newWidgetPlan(type, clientLeft, clientTop);
            if (!plan) {
                clearNewWidget();
                return;
            }
            if (newDrop?.box.x === plan.box.x && newDrop?.box.y === plan.box.y) return;
            const current = { box: plan.box, moves: null };
            newDrop = current;
            area.classList.add("dragging");
            showDrop(NEW_WIDGET, plan.box, plan.moves, (moves) => {
                current.moves = moves;
            });
        },
        // Drops the gallery widget where the last preview showed it, if that drop counts yet.
        placeNew(type) {
            const plan = newDrop;
            clearNewWidget();
            if (!plan?.moves || isFull()) return;
            const { x, y } = plan.box;
            commit([...moved(plan.moves), { id: crypto.randomUUID(), type, x, y }]);
        },
        cancelNew: clearNewWidget,
        setEditing(value) {
            editing = value;
            area.classList.toggle("editing", value);
            for (const entry of mounted.values()) entry.cover.tabIndex = value ? 0 : -1;
            updateSearchOverlap();
        },
        // Redraws widgets that show saved bookmarks.
        refreshBookmarks() {
            for (const entry of mounted.values()) entry.instance.update?.();
        },
    };
}
