import { applyBookmarkIconMode, bookmarkEmoji, bookmarkIconUrl } from "../../shared/site-icons.js";
import { element, safeUrl } from "../dom.js";
import { applyPreparedWallMask, prepareBuildingAppearance } from "./building-appearance.js";
import { buildingTexture, isDamaged } from "./building-rules.js";
import { grassAppearanceForCategory, wallColorAdjustments } from "./category-colors.js";
import { decorationsFor, yardFor } from "./decorations.js";
import { planRoads } from "./layout.js";
import { SpatialIndex } from "./spatial-index.js";

export function createCityRenderer({
    $,
    project,
    tileWidth,
    colors,
    getOpenInNewTab,
    toast,
    bookmarks,
    getDecorationDensity,
    getPinnedBookmark,
    getActiveLink,
    getSelectedCategory,
    highlightCategory,
    showTooltip,
    scheduleHide,
    inHoverCorridor,
    attachBuildingDrag,
    attachPicketDrag,
    setObstructedBuildings,
    fitCity,
    showArea,
    drawBackground,
    setBackgroundView,
    setBackgroundLand,
    traffic,
    setDisplayedAreas,
    invalidateDrawnSignature,
}) {
    let buildingIndex = new SpatialIndex();
    let renderedGroups = new Map();
    const buildingWorldRects = new WeakMap();

    function applyWallColor(tint, light, color, size) {
        tint.style.setProperty("--wall-color", color);
        const adjustments = wallColorAdjustments(color, size);
        light.style.setProperty("--light-color", adjustments.lightColor);
        light.style.setProperty("--light-opacity", String(adjustments.lightOpacity));
        light.style.setProperty("--light-mode", adjustments.lightMode);
    }

    function styleGrassTile(tile, categoryColor) {
        const appearance = grassAppearanceForCategory(categoryColor);
        tile.style.setProperty("--grass-color", appearance.color);
        tile.style.setProperty("--grass-light-color", appearance.lightColor);
        tile.style.setProperty("--grass-light-opacity", String(appearance.lightOpacity));
        tile.style.setProperty("--grass-light-mode", appearance.lightMode);
    }

    function paintCategory(categoryId, color) {
        for (const zone of $("zones").children) {
            if (zone.dataset.category === String(categoryId)) zone.querySelector("polygon").setAttribute("fill", color);
        }
        for (const row of $("category-list").children) {
            if (row.dataset.category === String(categoryId)) row.style.setProperty("--zone-color", color);
        }
        for (const node of document.querySelectorAll("#buildings .building, #ground .category-grass-tile")) {
            if (node.dataset.category !== String(categoryId)) continue;
            if (node.matches(".category-grass-tile")) styleGrassTile(node, color);
            else
                applyWallColor(
                    node.querySelector(".building-wall-tint"),
                    node.querySelector(".building-wall-light"),
                    color,
                    node.dataset.houseSize,
                );
        }
    }

    // `interactive` false draws a still copy for the drag preview: no links, no handlers.
    function createBuilding(bookmark, category, cell, labels, interactive = true) {
        // Anchor the building's base at the bottom corner of its cell.
        const position = project(cell.x + 1, cell.y + 1);
        const damaged = isDamaged(bookmark);
        const texture = buildingTexture(bookmark.clickCount, bookmark.id, damaged, bookmark.buildingDesign);
        const wrapper = element("div", "building");
        wrapper.dataset.bookmark = bookmark.id;
        wrapper.dataset.category = category.id;
        wrapper.dataset.houseSize = texture.size;
        wrapper.style.left = `${position.left}px`;
        wrapper.style.top = `${position.top}px`;
        wrapper.style.zIndex = String(1000 + cell.x + cell.y);
        // Same depth as a CSS variable, so an emphasized building can rise above the focus veil in order.
        wrapper.style.setProperty("--depth", String(1000 + cell.x + cell.y));
        const link = element("a", "building-link");
        const url = safeUrl(bookmark.url);
        if (url) link.href = url.href;
        else link.tabIndex = 0;
        link.target = getOpenInNewTab() ? "_blank" : "_self";
        link.rel = "noopener noreferrer";
        link.setAttribute(
            "aria-label",
            `${bookmark.name} · ${category.name}${damaged ? " · 7일 넘게 방문하지 않음" : ""} · 사이트 방문`,
        );
        const image = element("img", "building-image");
        image.src = texture.src;
        image.alt = "";
        image.draggable = false;
        const hitArea = element("span", "building-hit-area");
        hitArea.setAttribute("aria-hidden", "true");
        const tint = element("span", "building-wall-tint");
        const light = element("span", "building-wall-light");
        applyWallColor(tint, light, category.color, texture.size);
        const siteIcon = element("span", "building-icon");
        applyBookmarkIconMode(siteIcon, bookmark);
        siteIcon.setAttribute("aria-hidden", "true");
        siteIcon.dataset.bookmark = bookmark.id;
        siteIcon.dataset.category = category.id;
        siteIcon.style.left = `${position.left}px`;
        siteIcon.style.top = `${position.top - 6}px`;
        const fallbackIcon = element("span", "building-icon-fallback", bookmarkEmoji(bookmark) || "🌐");
        siteIcon.append(fallbackIcon);
        const iconUrl = bookmarkIconUrl(bookmark);
        if (iconUrl) {
            const iconImage = element("img", "building-site-icon");
            iconImage.alt = "";
            iconImage.hidden = true;
            iconImage.addEventListener(
                "load",
                () => {
                    iconImage.hidden = false;
                    fallbackIcon.hidden = true;
                },
                { once: true },
            );
            iconImage.addEventListener("error", () => iconImage.remove(), { once: true });
            iconImage.src = iconUrl;
            siteIcon.append(iconImage);
        }
        labels.append(siteIcon);
        prepareBuildingAppearance(image, hitArea)
            .then(() => {
                if (interactive) {
                    const rect = {
                        left: position.left - tileWidth / 2,
                        right: position.left - tileWidth / 2 + image.naturalWidth,
                        top: position.top - image.naturalHeight,
                        bottom: position.top,
                    };
                    buildingWorldRects.set(wrapper, rect);
                    if (wrapper.isConnected) buildingIndex.insert(rect, wrapper);
                }
            })
            .catch((error) => {
                console.error(error);
                toast("건물 표시를 불러오지 못했습니다. 새로고침해 주세요.");
            });
        applyPreparedWallMask(image, tint, light);
        link.append(image, tint, light, hitArea);
        if (bookmark.isNew) {
            wrapper.classList.add("is-new");
            link.append(element("span", "new-badge", "NEW"));
        }
        wrapper.append(link);
        if (!interactive) {
            wrapper.classList.add("map-preview-building");
            link.removeAttribute("href");
            link.tabIndex = -1;
            return wrapper;
        }
        attachBuildingDrag(link, wrapper, bookmark);
        link.addEventListener("mouseenter", (event) => {
            if (getPinnedBookmark() !== null) return;
            if (getActiveLink() && getActiveLink() !== link && inHoverCorridor(event.clientX, event.clientY)) return;
            highlightCategory(category.id);
            showTooltip(bookmark, category, link, event);
        });
        link.addEventListener("mouseleave", (event) => {
            if (getActiveLink() !== link) return;
            highlightCategory(getSelectedCategory());
            scheduleHide(event);
        });
        link.addEventListener("focus", () => {
            if (getPinnedBookmark() === null) showTooltip(bookmark, category, link);
        });
        link.addEventListener("blur", scheduleHide);
        link.addEventListener("click", (event) => {
            if (!url) {
                event.preventDefault();
                toast("올바른 웹페이지 주소가 아닙니다.");
                return;
            }

            const keepDefaultNavigation =
                getOpenInNewTab() ||
                event.button !== 0 ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey;
            if (keepDefaultNavigation) {
                bookmarks.incrementClickCount(bookmark.id).catch((error) => console.error(error));
                return;
            }

            event.preventDefault();
            bookmarks
                .incrementClickCount(bookmark.id)
                .catch((error) => console.error(error))
                .finally(() => window.location.assign(url.href));
        });
        // Chrome sends a middle-button click as auxclick, not click.
        link.addEventListener("auxclick", (event) => {
            if (event.button === 1 && url)
                bookmarks.incrementClickCount(bookmark.id).catch((error) => console.error(error));
        });
        return wrapper;
    }

    function groundTile(x, y, src) {
        const { left, top } = project(x, y);
        const tile = element("img", "tile");
        tile.src = src;
        tile.alt = "";
        tile.style.left = `${left - tileWidth / 2}px`;
        tile.style.top = `${top}px`;
        return tile;
    }

    function categoryGrassTile(x, y, category) {
        const { left, top } = project(x, y);
        const tile = element("div", "category-grass-tile");
        tile.setAttribute("aria-hidden", "true");
        tile.dataset.category = String(category.id);
        styleGrassTile(tile, category.color);
        tile.style.left = `${left - tileWidth / 2}px`;
        tile.style.top = `${top}px`;

        const image = element("img");
        image.src = "../assets/Isometric City/Roads and Grounds/tile_ground_grass.png";
        image.alt = "";
        const tint = element("span", "category-grass-tint");
        const light = element("span", "category-grass-light");
        tile.append(image, tint, light);
        return tile;
    }

    // Coloured outline of a category area, shown when the category is highlighted.
    function createZone(category, area, color) {
        const corners = [
            project(area.x, area.y),
            project(area.x + area.w, area.y),
            project(area.x + area.w, area.y + area.h),
            project(area.x, area.y + area.h),
        ];
        const left = corners[3].left;
        const top = corners[0].top;
        const zone = element("div", "zone");
        zone.dataset.category = String(category.id);
        zone.style.left = `${left}px`;
        zone.style.top = `${top}px`;
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("width", String(corners[1].left - left));
        svg.setAttribute("height", String(corners[2].top - top));
        svg.setAttribute("aria-hidden", "true");
        const polygon = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
        polygon.setAttribute("points", corners.map((point) => `${point.left - left},${point.top - top}`).join(" "));
        polygon.setAttribute("fill", color);
        svg.append(polygon);
        zone.append(svg);
        return zone;
    }

    // A tree, flower or rock standing on an empty land cell. Sorted in depth with the buildings.
    function createDecoration({ x, y, src, flip = false, anchor = 0.92 }, categoryId) {
        const position = project(x, y);
        const image = element("img", "decoration");
        image.src = src;
        image.alt = "";
        image.draggable = false;
        image.dataset.category = String(categoryId);
        image.style.left = `${position.left}px`;
        image.style.top = `${position.top}px`;
        image.style.zIndex = String(1000 + Math.floor(x) + Math.floor(y));
        if (flip) image.style.setProperty("--decoration-flip", "-1");
        image.style.setProperty("--decoration-anchor", `${anchor * 100}%`);
        return image;
    }

    // The category's name on a wooden sign in its picket cell (layout.js keeps that cell empty).
    // Decorative: the category list already names every category for screen readers.
    // The sign can be dragged to another empty cell of its land (picket-drag.js).
    function createPicket(cell, category) {
        const position = project(cell.x + 0.5, cell.y + 0.5);
        const picket = element("div", "category-picket");
        picket.setAttribute("aria-hidden", "true");
        picket.dataset.category = String(category.id);
        picket.style.left = `${position.left}px`;
        picket.style.top = `${position.top}px`;
        picket.style.zIndex = String(1000 + cell.x + cell.y);
        picket.style.setProperty("--zone-color", category.color);
        picket.append(element("span", "category-picket-board", category.name), element("span", "category-picket-post"));
        return picket;
    }

    function groupRenderKey(group) {
        return JSON.stringify([
            getDecorationDensity(),
            group.category,
            group.area,
            group.picket,
            group.items.map((bookmark) => [bookmark, group.cells.get(bookmark.id), isDamaged(bookmark)]),
        ]);
    }

    // Draws the city from planned groups. `preview` ({movingId, showMoving, fillAll}) draws a still
    // copy for a building or land drag: the zoom, the category zones and the saved background stay.
    // `fillAll` paints the empty ground under the lands and roads too (lands slide over it).
    function drawCity(groups, preview = null) {
        if (preview) invalidateDrawnSignature();
        buildingIndex = new SpatialIndex();
        setObstructedBuildings();
        const layers = Object.fromEntries(
            ["ground", "zones", "map", "labels"].map((key) => [key, document.createDocumentFragment()]),
        );
        const nextGroups = new Map();

        const tiles = [];
        groups.forEach((group, index) => {
            const key = groupRenderKey(group);
            const cached = !preview && renderedGroups.get(group.category.id);
            if (cached && cached.key === key) {
                for (const name of Object.keys(layers)) layers[name].append(...cached[name]);
                for (const node of cached.map) {
                    const rect = buildingWorldRects.get(node);
                    if (rect) buildingIndex.insert(rect, node);
                }
                nextGroups.set(group.category.id, cached);
                return;
            }
            const { ground, zones, map, labels } = Object.fromEntries(
                Object.keys(layers).map((name) => [name, document.createDocumentFragment()]),
            );
            const { category: savedCategory, items, area, cells } = group;
            const category = { ...savedCategory, color: savedCategory.color ?? colors[index % colors.length] };
            const color = category.color;
            for (let y = area.y; y < area.y + area.h; y++) {
                for (let x = area.x; x < area.x + area.w; x++) {
                    ground.append(categoryGrassTile(x, y, category));
                }
            }
            if (!preview) zones.append(createZone(category, area, color));
            for (const bookmark of items) {
                const moving = preview && bookmark.id === preview.movingId;
                if (moving && !preview.showMoving) continue;
                const building = createBuilding(bookmark, category, cells.get(bookmark.id), labels, !preview);
                if (moving) building.classList.add("drag-source");
                map.append(building);
                const { src } = buildingTexture(bookmark.clickCount, bookmark.id, false, bookmark.buildingDesign);
                if (src.includes("/bld_house_"))
                    for (const prop of yardFor(bookmark.id, cells.get(bookmark.id), getDecorationDensity()))
                        map.append(createDecoration(prop, category.id));
            }
            for (const prop of decorationsFor(group, getDecorationDensity()))
                map.append(createDecoration(prop, category.id));
            if (group.picket) {
                const picket = createPicket(group.picket, category);
                // Only saved categories keep a picket position; the preview map is pictures only.
                if (!preview && group.category.id !== "uncategorized") attachPicketDrag(picket, group);
                map.append(picket);
            }
            const entry = { key };
            for (const [name, fragment] of Object.entries({ ground, zones, map, labels })) {
                entry[name] = [...fragment.childNodes];
                layers[name].append(fragment);
            }
            nextGroups.set(group.category.id, entry);
        });
        // A category that was not on the map before (created, or brought in by the Chrome sync).
        const newArea =
            !preview && renderedGroups.size > 0
                ? groups.find((group) => !renderedGroups.has(group.category.id))?.area
                : undefined;
        if (!preview) renderedGroups = nextGroups;
        const { ground, zones, map, labels } = layers;
        const roads = planRoads(groups.map((group) => group.area));
        for (const road of roads) {
            const tile = groundTile(road.x, road.y, road.tile);
            // Its cell, so a land drag can carry the road tiles around a land (area-drag.js, slideLands).
            tile.dataset.x = String(road.x);
            tile.dataset.y = String(road.y);
            ground.append(tile);
            tiles.push(road);
        }
        const land = new Set(tiles.map((road) => `${road.x},${road.y}`));
        for (const { area } of groups) {
            for (let y = area.y; y < area.y + area.h; y++) {
                for (let x = area.x; x < area.x + area.w; x++) land.add(`${x},${y}`);
            }
        }
        if (!preview) {
            setBackgroundView(fitCity(tiles) ?? null);
            if (newArea) showArea(newArea);
            setBackgroundLand(land);
            traffic.update(tiles);
        }
        const background = element("div", "background-tiles");
        drawBackground(background, preview?.fillAll ? new Set() : land);
        ground.prepend(background);
        $("ground").replaceChildren(ground);
        if (!preview) $("zones").replaceChildren(zones);
        $("buildings").replaceChildren(map);
        $("building-labels").replaceChildren(labels);
        setDisplayedAreas(new Map(groups.map((group) => [String(group.category.id), group.area])));
    }

    return {
        drawCity,
        paintCategory,
        clearCache() {
            renderedGroups.clear();
        },
        get buildingIndex() {
            return buildingIndex;
        },
    };
}
