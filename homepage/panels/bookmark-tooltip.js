import { applyBookmarkIconMode, bookmarkEmoji, isSiteIconUrl, siteIconUrlForPage } from "../../shared/site-icons.js";
import { element, safeUrl } from "../dom.js";
import { highlightedBuildingBounds } from "../map/building-appearance.js";
import { colors } from "../map/category-colors.js";
import { clamp, spaceAround, visibleMapOverlays } from "../overlay-placement.js";

const categoryNameSegments = new Intl.Segmenter("ko", { granularity: "grapheme" });

export function createBookmarkTooltip({
    $,
    tooltip,
    hoverBridge,
    toast,
    bookmarks,
    getBuildingIndex,
    setObstructedBuildings,
    syncMapEmphasis,
    syncPanelRows,
    highlightCategory,
    canShowTooltip,
}) {
    let activeBookmark;
    let activeLink;
    let hoverCorridor = [];
    let panelAnchor = null;
    let pinnedBookmark = null;
    // Prefer the page's image icon in the detail card, then fall back to the user's emoji.
    const DEFAULT_SITE_ICON = "../assets/icons/icon32.png";
    let tooltipIconLoad = null;
    function showTooltipIcon(bookmark) {
        const icon = $("tooltip-icon");
        const emoji = bookmarkEmoji(bookmark);
        const pageIcon = siteIconUrlForPage(bookmark.url);
        const candidates = [isSiteIconUrl(bookmark.iconUrl) && bookmark.iconUrl, pageIcon].filter(
            (src, index, icons) => src && icons.indexOf(src) === index,
        );
        const load = {};
        tooltipIconLoad = load; // an earlier, slower load must not replace this one

        if (candidates.length === 0 && emoji) {
            applyBookmarkIconMode(icon, bookmark);
            icon.textContent = emoji;
            return;
        }

        applyBookmarkIconMode(icon, { ...bookmark, useEmoji: false });
        const image = element("img", "tooltip-site-image");
        image.alt = "";
        image.src = DEFAULT_SITE_ICON;
        icon.replaceChildren(image);

        function tryIcon(index) {
            if (tooltipIconLoad !== load) return;
            const src = candidates[index];
            if (!src) {
                if (emoji) {
                    applyBookmarkIconMode(icon, bookmark);
                    icon.textContent = emoji;
                }
                return;
            }
            const loader = new Image();
            loader.onload = () => {
                if (tooltipIconLoad === load) image.src = src;
            };
            loader.onerror = () => tryIcon(index + 1);
            loader.src = src;
        }
        tryIcon(0);
    }

    function hideTooltip() {
        tooltip.hidden = true;
        hoverBridge.hidden = true;
        hoverCorridor = [];
        if (activeLink) activeLink.removeAttribute("aria-describedby");
        activeLink = null;
        setObstructedBuildings();
        for (const item of $("buildings").querySelectorAll(".focused-building"))
            item.classList.remove("focused-building");
        panelAnchor = null;
        pinnedBookmark = null;
        syncPanelRows();
        syncMapEmphasis();
    }

    function scheduleHide(event) {
        if ($("bookmark-editor").open) return;
        // A pinned card closes only when the pointer leaves the card itself (other rules: selectBuilding).
        if (pinnedBookmark !== null) {
            if (
                event.type === "mouseleave" &&
                event.currentTarget === tooltip &&
                !tooltip.contains(event.relatedTarget)
            )
                hideTooltip();
            return;
        }
        const next = event.relatedTarget;
        if (next && (tooltip.contains(next) || hoverBridge.contains(next) || activeLink?.contains(next))) return;
        if (event.type === "mouseleave" && inHoverCorridor(event.clientX, event.clientY)) return;
        hideTooltip();
    }

    function inHoverCorridor(x, y) {
        if (hoverCorridor.length !== 4) return false;
        let direction = 0;
        for (let i = 0; i < hoverCorridor.length; i++) {
            const a = hoverCorridor[i];
            const b = hoverCorridor[(i + 1) % hoverCorridor.length];
            const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
            if (Math.abs(cross) < 0.01) continue;
            if (direction && Math.sign(cross) !== direction) return false;
            direction = Math.sign(cross);
        }
        return true;
    }

    function positionHoverBridge(anchor, side) {
        const card = tooltip.getBoundingClientRect();
        const horizontal = side < 2;
        const before = side === 0 || side === 2;
        const center = horizontal ? (anchor.left + anchor.right) / 2 : (anchor.top + anchor.bottom) / 2;
        const edge = horizontal ? (before ? card.right + 1 : card.left - 1) : before ? card.bottom + 1 : card.top - 1;
        const point = (along, across) => (horizontal ? { x: along, y: across } : { x: across, y: along });
        hoverCorridor = [
            point(center, (horizontal ? anchor.top : anchor.left) - 12),
            point(edge, (horizontal ? card.top : card.left) - 6),
            point(edge, (horizontal ? card.bottom : card.right) + 6),
            point(center, (horizontal ? anchor.bottom : anchor.right) + 12),
        ];
        const left = Math.min(...hoverCorridor.map(({ x }) => x));
        const right = Math.max(...hoverCorridor.map(({ x }) => x));
        const top = Math.min(...hoverCorridor.map(({ y }) => y));
        const bottom = Math.max(...hoverCorridor.map(({ y }) => y));
        const width = right - left;
        const height = bottom - top;
        hoverBridge.hidden = width <= 0 || height <= 0;
        if (hoverBridge.hidden) {
            hoverCorridor = [];
            setObstructedBuildings();
            return;
        }
        hoverBridge.style.left = `${left}px`;
        hoverBridge.style.top = `${top}px`;
        hoverBridge.style.width = `${width}px`;
        hoverBridge.style.height = `${height}px`;
        hoverBridge.style.clipPath = `polygon(${hoverCorridor.map((point) => `${((point.x - left) / width) * 100}% ${((point.y - top) / height) * 100}%`).join(",")})`;
        const origin = $("world").getBoundingClientRect();
        const canvas = $("canvas");
        const scale =
            (new DOMMatrixReadOnly(getComputedStyle($("world")).transform).a * canvas.getBoundingClientRect().width) /
            canvas.offsetWidth;
        const candidates = getBuildingIndex().search({
            left: (left - origin.left) / scale,
            right: (right - origin.left) / scale,
            top: (top - origin.top) / scale,
            bottom: (bottom - origin.top) / scale,
        });
        setObstructedBuildings(
            new Set(
                candidates
                    .filter(
                        ({ rect, value }) =>
                            !value.contains(activeLink) &&
                            intersectsHoverCorridor({
                                left: origin.left + rect.left * scale,
                                right: origin.left + rect.right * scale,
                                top: origin.top + rect.top * scale,
                                bottom: origin.top + rect.bottom * scale,
                            }),
                    )
                    .map(({ value }) => value),
            ),
        );
    }

    function intersectsHoverCorridor(rect) {
        if (hoverCorridor.length !== 4) return false;
        const corners = [
            { x: rect.left, y: rect.top },
            { x: rect.right, y: rect.top },
            { x: rect.right, y: rect.bottom },
            { x: rect.left, y: rect.bottom },
        ];
        const axes = [
            { x: 1, y: 0 },
            { x: 0, y: 1 },
        ];
        hoverCorridor.forEach((point, index) => {
            const next = hoverCorridor[(index + 1) % hoverCorridor.length];
            axes.push({ x: -(next.y - point.y), y: next.x - point.x });
        });
        return axes.every((axis) => {
            const a = corners.map((point) => point.x * axis.x + point.y * axis.y);
            const b = hoverCorridor.map((point) => point.x * axis.x + point.y * axis.y);
            return Math.max(...a) >= Math.min(...b) && Math.max(...b) >= Math.min(...a);
        });
    }

    function showTooltipCategory(category) {
        const badge = $("tooltip-category");
        const background = category.color || colors[0];
        const characters = Array.from(categoryNameSegments.segment(category.name), ({ segment }) => segment);
        badge.textContent = characters.length >= 11 ? `${characters.slice(0, 9).join("")}...` : category.name;
        badge.title = category.name;
        badge.style.setProperty("--zone-color", background);

        // Compare the actual theme colors in linear sRGB, including saturated category colors.
        function luminance(hex) {
            const [r, g, b] = hex.match(/[\da-f]{2}/gi).map((part) => {
                const channel = Number.parseInt(part, 16) / 255;
                return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const style = getComputedStyle(badge);
        const backgroundLight = luminance(background);
        const candidates = ["--color-base-content", "--color-surface-raised"];
        const contrast = candidates.map((token) => {
            const textLight = luminance(style.getPropertyValue(token).trim());
            return (Math.max(backgroundLight, textLight) + 0.05) / (Math.min(backgroundLight, textLight) + 0.05);
        });
        badge.style.color = `var(${candidates[contrast[0] >= contrast[1] ? 0 : 1]})`;
    }

    function showTooltip(bookmark, category, link, pointer) {
        // No detail card while a building is being dragged (focus can return mid-drag).
        if (!canShowTooltip()) return;
        if (activeLink && activeLink !== link) activeLink.removeAttribute("aria-describedby");
        activeLink = link;
        activeBookmark = bookmark;
        syncMapEmphasis();
        const focused = link.closest(".building");
        for (const item of $("buildings").querySelectorAll(".focused-building"))
            if (item !== focused) item.classList.remove("focused-building");
        focused.classList.add("focused-building");
        const url = safeUrl(bookmark.url);
        showTooltipIcon(bookmark);
        $("tooltip-name").textContent = bookmark.name;
        $("tooltip-name").title = bookmark.name;
        showTooltipCategory(category);

        $("preview-domain").textContent = url?.href ?? "주소를 확인해 주세요";
        $("preview-domain").title = url?.href ?? "";

        if (bookmark.isNew) {
            bookmark.isNew = false;
            link.closest(".building").classList.remove("is-new");
            link.querySelector(".new-badge")?.remove();
            bookmarks.edit(bookmark.id, { isNew: false }).catch((error) => {
                console.error(error);
                toast("새 북마크 표시를 저장하지 못했습니다.");
            });
        }
        $("copy-link").textContent = "링크 복사";
        tooltip.hidden = false;
        link.setAttribute("aria-describedby", "bookmark-tooltip");
        const anchor = link.getBoundingClientRect();
        const visible = highlightedBuildingBounds(link, anchor);
        const zone = [...$("zones").children].find((item) => item.dataset.category === String(category.id));
        const area = zone?.querySelector("svg").getBoundingClientRect();
        const centerX = (anchor.left + anchor.right) / 2;
        const preferRight = area && centerX > area.left + area.width / 2 + 0.5;
        const gap = Number.parseFloat(getComputedStyle(tooltip).getPropertyValue("--building-popup-gap"));
        const obstacle = {
            left: Math.min(visible.left, pointer?.clientX ?? Infinity) - gap,
            right: Math.max(visible.right, pointer?.clientX ?? -Infinity) + gap,
            top: Math.min(visible.top, pointer?.clientY ?? Infinity) - gap,
            bottom: Math.max(visible.bottom, pointer?.clientY ?? -Infinity) + gap,
        };
        const viewport = { left: 12, right: innerWidth - 12, top: 12, bottom: innerHeight - 12 };
        const sides = spaceAround(viewport, obstacle);
        const overlays = visibleMapOverlays();

        const { width, height } = tooltip.getBoundingClientRect();
        const fits = (room) => room.right - room.left >= width && room.bottom - room.top >= height;
        const positions = [
            [obstacle.left - width, visible.top],
            [obstacle.right, visible.top],
            [centerX - width / 2, obstacle.top - height],
            [centerX - width / 2, obstacle.bottom],
        ];
        for (const side of preferRight ? [1, 0, 2, 3] : [0, 1, 2, 3]) {
            if (!fits(sides[side])) continue;
            const rooms = overlays.reduce(
                (available, overlay) => available.flatMap((room) => spaceAround(room, overlay).filter(fits)),
                [sides[side]],
            );
            const [x, y] = positions[side];
            const horizontal = side < 2;
            let placement;
            for (const room of rooms) {
                // Keep the facing edge at the building gap and slide only along that edge.
                const left = horizontal ? x : clamp(x, room.left, room.right - width);
                const top = horizontal ? clamp(y, room.top, room.bottom - height) : y;
                if (horizontal) {
                    if (left < room.left || left + width > room.right) continue;
                    if (top >= visible.bottom || top + height <= visible.top) continue;
                } else {
                    if (top < room.top || top + height > room.bottom) continue;
                    if (left >= visible.right || left + width <= visible.left) continue;
                }
                const distance = Math.abs(horizontal ? top - y : left - x);
                if (!placement || distance < placement.distance) placement = { left, top, distance };
            }
            if (!placement) continue;
            tooltip.style.left = `${placement.left}px`;
            tooltip.style.top = `${placement.top}px`;
            positionHoverBridge(anchor, side);
            return;
        }
        hideTooltip();
    }

    function showFromPanel(id, row, groups) {
        const link = $("buildings").querySelector(
            `.building[data-bookmark="${CSS.escape(String(id))}"] .building-link`,
        );
        for (const group of groups) {
            const bookmark = group.items.find((item) => String(item.id) === String(id));
            if (!bookmark || !link) continue;
            panelAnchor = row;
            highlightCategory(group.category.id);
            showTooltip(bookmark, group.category, link);
            return true;
        }
        return false;
    }

    return {
        showTooltip,
        showFromPanel,
        showTooltipIcon,
        hideTooltip,
        scheduleHide,
        inHoverCorridor,
        get activeBookmark() {
            return activeBookmark;
        },
        set activeBookmark(value) {
            activeBookmark = value;
        },
        get activeLink() {
            return activeLink;
        },
        set activeLink(value) {
            activeLink = value;
        },
        get panelAnchor() {
            return panelAnchor;
        },
        set panelAnchor(value) {
            panelAnchor = value;
        },
        get pinnedBookmark() {
            return pinnedBookmark;
        },
    };
}
