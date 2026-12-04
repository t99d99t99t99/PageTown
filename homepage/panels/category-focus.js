export function createCategoryFocus({ $, getActiveLink, getPinnedBookmark }) {
    let selectedCategory = null;
    let emphasizedBuildings = new Set();
    let emphasizedIcons = new Set();
    let emphasizedGrass = new Set();

    function highlightCategory(id) {
        for (const zone of $("zones").querySelectorAll(":scope > .zone"))
            zone.classList.toggle("active", zone.dataset.category === id);
    }

    function syncMapEmphasis() {
        const activeLink = getActiveLink();
        const activeBuilding = activeLink?.closest(".building") ?? null;
        const categoryFocus = !activeLink && selectedCategory !== null;
        $("world").classList.toggle("detail-focus", Boolean(activeLink) || selectedCategory !== null);
        $("world").classList.toggle("category-focus", categoryFocus);
        const grass = new Set(
            categoryFocus
                ? [...$("ground").querySelectorAll(".category-grass-tile")].filter(
                      (tile) => tile.dataset.category === selectedCategory,
                  )
                : [],
        );
        for (const tile of emphasizedGrass) if (!grass.has(tile)) tile.classList.remove("emphasized-grass");
        for (const tile of grass) if (!emphasizedGrass.has(tile)) tile.classList.add("emphasized-grass");
        emphasizedGrass = grass;
        const icons = new Set(
            activeBuilding
                ? [...$("building-labels").querySelectorAll(".building-icon")].filter(
                      (icon) => icon.dataset.bookmark === activeBuilding.dataset.bookmark,
                  )
                : categoryFocus
                  ? [...$("building-labels").querySelectorAll(".building-icon")].filter(
                        (icon) => icon.dataset.category === selectedCategory,
                    )
                  : [],
        );
        for (const icon of emphasizedIcons) if (!icons.has(icon)) icon.classList.remove("emphasized-icon");
        for (const icon of icons) if (!emphasizedIcons.has(icon)) icon.classList.add("emphasized-icon");
        emphasizedIcons = icons;
        const hoveredCategory = activeBuilding?.dataset.category;
        for (const row of $("category-list").children)
            row.querySelector(".category-filter")?.classList.toggle(
                "building-hovered",
                row.dataset.category === hoveredCategory,
            );
        const next = activeBuilding
            ? new Set([activeBuilding])
            : new Set(
                  selectedCategory === null
                      ? []
                      : [...$("buildings").querySelectorAll(":scope > .building")].filter(
                            (item) => item.dataset.category === selectedCategory,
                        ),
              );
        for (const item of emphasizedBuildings) if (!next.has(item)) item.classList.remove("emphasized-building");
        for (const item of next) if (!emphasizedBuildings.has(item)) item.classList.add("emphasized-building");
        emphasizedBuildings = next;
    }

    function syncPanelRows() {
        const pinnedBookmark = getPinnedBookmark();
        for (const button of document.querySelectorAll(".category-panel .building-row-select"))
            button.setAttribute("aria-pressed", String(button.dataset.bookmark === String(pinnedBookmark)));
    }

    function applyFilter(animate = false) {
        syncMapEmphasis();
        for (const row of $("category-list").children) {
            const filter = row.querySelector(".category-filter");
            const expanded = row.dataset.category === selectedCategory;
            filter?.setAttribute("aria-pressed", String(expanded));
            const buildings = row.querySelector(".building-list");
            if (!buildings) continue;
            filter?.setAttribute("aria-expanded", String(expanded));
            if (!expanded && buildings.contains(document.activeElement)) filter?.focus();
            buildings.inert = !expanded;
            if (buildings.hidden === expanded) {
                buildings.toggleAttribute("data-motion", animate);
                buildings.hidden = !expanded;
            }
        }
        syncPanelRows();
        highlightCategory(selectedCategory);
    }

    return {
        highlightCategory,
        syncMapEmphasis,
        syncPanelRows,
        applyFilter,
        get selectedCategory() {
            return selectedCategory;
        },
        set selectedCategory(value) {
            selectedCategory = value;
        },
    };
}
