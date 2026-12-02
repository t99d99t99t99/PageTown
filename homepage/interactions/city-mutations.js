import { moveBookmark, saveCategoryPicket } from "../../db/db.js";
import { project } from "../map/layout.js";
import { layoutFingerprint, planMove } from "./building-move.js";

export function createCityMutations($) {
    function commitMove(result, fingerprint) {
        return moveBookmark((savedCategories, savedBookmarks) => {
            if (layoutFingerprint(savedCategories, savedBookmarks) !== fingerprint) return null;
            const check = planMove(savedCategories, savedBookmarks, result.move);
            if (check.cell?.x !== result.cell.x || check.cell?.y !== result.cell.y) return null;
            const { areas, cells } = check.plan.changed;
            return {
                categories: check.edited.categories.map((item) =>
                    areas.has(item.id) ? { ...item, area: areas.get(item.id) } : item,
                ),
                bookmarks: check.edited.bookmarks.map((item) =>
                    cells.has(item.id) ? { ...item, cell: cells.get(item.id) } : item,
                ),
            };
        });
    }

    function commitPicket(categoryId, offset, swap) {
        if (!swap) return saveCategoryPicket(categoryId, offset);
        return moveBookmark((savedCategories, savedBookmarks) => {
            const bookmark = savedBookmarks.find((item) => item.id === swap.bookmarkId);
            const inPlace =
                bookmark &&
                String(bookmark.category) === String(categoryId) &&
                bookmark.cell?.x === swap.from.x &&
                bookmark.cell?.y === swap.from.y;
            if (!inPlace) return null;
            return {
                categories: savedCategories.map((category) =>
                    category.id === categoryId ? { ...category, picket: { ...offset } } : category,
                ),
                bookmarks: savedBookmarks.map((item) =>
                    item.id === swap.bookmarkId ? { ...item, cell: { ...swap.to } } : item,
                ),
            };
        });
    }

    function saveAreasAndCells(areas, cells, fingerprint) {
        return moveBookmark((savedCategories, savedBookmarks) => {
            if (layoutFingerprint(savedCategories, savedBookmarks) !== fingerprint) return null;
            return {
                categories: savedCategories.map((item) => {
                    const area = areas.get(String(item.id));
                    return area ? { ...item, area: { x: area.x, y: area.y, w: area.w, h: area.h } } : item;
                }),
                bookmarks: savedBookmarks.map((item) => {
                    const cell = cells.get(String(item.id));
                    return cell ? { ...item, cell: { x: cell.x, y: cell.y } } : item;
                }),
            };
        });
    }

    function commitAreaMove(result, fingerprint) {
        const areas = new Map(result.plan.groups.map((group) => [String(group.category.id), group.area]));
        const cells = new Map();
        for (const group of result.plan.groups) for (const [id, cell] of group.cells) cells.set(String(id), cell);
        return saveAreasAndCells(areas, cells, fingerprint);
    }

    function restoreLayout(before, fingerprint) {
        const placed = (list, key) =>
            new Map(list.filter((item) => item[key]).map((item) => [String(item.id), item[key]]));
        return saveAreasAndCells(placed(before.categories, "area"), placed(before.bookmarks, "cell"), fingerprint);
    }

    function slideLands(before, groups, skipId) {
        if (!before || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const offsets = groups.map((group) => {
            const id = String(group.category.id);
            const old = before.get(id);
            if (!old || id === skipId) return { group, x: 0, y: 0 };
            const from = project(old.x, old.y);
            const to = project(group.area.x, group.area.y);
            return { group, x: from.left - to.left, y: from.top - to.top };
        });
        const timing = { duration: 450, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
        const slide = (node, { x, y }) => node.animate([{ translate: `${x}px ${y}px` }, { translate: "0 0" }], timing);
        for (const offset of offsets) {
            if (!offset.x && !offset.y) continue;
            const id = CSS.escape(String(offset.group.category.id));
            for (const node of $("world").querySelectorAll(`[data-category="${id}"]`))
                if (!node.closest("#zones")) slide(node, offset);
        }
        for (const tile of $("ground").querySelectorAll(":scope > .tile[data-x]")) {
            const x = Number(tile.dataset.x);
            const y = Number(tile.dataset.y);
            const bordering = offsets.filter(
                ({ group: { area } }) =>
                    x >= area.x - 1 && x <= area.x + area.w && y >= area.y - 1 && y <= area.y + area.h,
            );
            if (!bordering.length || bordering.some((offset) => !offset.x && !offset.y)) continue;
            slide(tile, bordering[0]);
        }
    }

    return { commitMove, commitPicket, commitAreaMove, restoreLayout, slideLands };
}
