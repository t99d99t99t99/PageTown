import { isGeneralCategory } from "../db/category.js";
import {
    backfillMissingBookmarkIcons,
    bookmarks,
    categories,
    importChromeBookmarks,
    searchHistory,
    settings,
    subscribe,
    updateCity,
} from "../db/db.js";
import { openHomepageSession } from "../db/homepage-session.js";
import { DEFAULT_SETTINGS } from "../db/settings.js";
import { applyActionColor } from "../shared/colors/ui-theme.js";
import { attachCityDataSync } from "./city-data-sync.js";
import { element } from "./dom.js";
import { trackHomepageSession } from "./homepage-session.js";
import { createCityDragController } from "./interactions/city-drag-controller.js";
import { createCityMutations } from "./interactions/city-mutations.js";
import { highlightedBuildingBounds } from "./map/building-appearance.js";
import { assignCategoryColors, colors } from "./map/category-colors.js";
import { createCityRenderCycle } from "./map/city-render-cycle.js";
import { createCityRenderer } from "./map/city-renderer.js";
import { createCityViewport } from "./map/city-viewport.js";
import { planCity, project, setLandSpacing, TILE_WIDTH } from "./map/layout.js";
import { createMapCamera } from "./map/map-camera.js";
import { createTraffic } from "./map/traffic.js";
import { visibleMapOverlays } from "./overlay-placement.js";
import { attachBookmarkActions } from "./panels/bookmark-actions.js";
import { createBookmarkEditor } from "./panels/bookmark-editor.js";
import { createBookmarkSearch } from "./panels/bookmark-search.js";
import { showBookmarkSyncPrompt } from "./panels/bookmark-sync-prompt.js";
import { createBookmarkTooltip } from "./panels/bookmark-tooltip.js";
import { createCategoryColorEditor } from "./panels/category-color-editor.js";
import { createCategoryFocus } from "./panels/category-focus.js";
import { categoryManager } from "./panels/category-manager.js";
import { setGoogleAccount } from "./panels/google-account.js";
import { createGoogleLauncher } from "./panels/google-launcher.js";
import { createHomepageNavigation } from "./panels/homepage-navigation.js";
import { createSettingsPanel } from "./panels/settings-panel.js";
import { createToast } from "./panels/toast.js";
import { setupWebSearch } from "./panels/web-search.js";
import { createWidgetGallery } from "./widgets/widget-gallery.js";
import { createWidgetLayer } from "./widgets/widget-layer.js";

const $ = (id) => document.getElementById(id);
const cityMutations = createCityMutations($);
const tooltip = $("bookmark-tooltip");
let bookmarkTooltip;
let categoryFocus;
const highlightCategory = (...args) => categoryFocus.highlightCategory(...args);
const syncMapEmphasis = (...args) => categoryFocus.syncMapEmphasis(...args);
const syncPanelRows = (...args) => categoryFocus.syncPanelRows(...args);
const applyFilter = (...args) => categoryFocus.applyFilter(...args);
let cityRenderer;
let cityViewport;
let camera;
let buildingDrag;
let picketDrag;
let areaDrag;
let bookmarkEditor;
const fitCanvas = (...args) => cityViewport.fitCanvas(...args);
const fitCity = (...args) => cityViewport.fitCity(...args);
const showArea = (...args) => cityViewport.showArea(...args);
const drawBackground = (...args) => cityViewport.drawBackground(...args);
const drawCity = (...args) => cityRenderer.drawCity(...args);
const showTooltip = (...args) => bookmarkTooltip.showTooltip(...args);
const showTooltipIcon = (...args) => bookmarkTooltip.showTooltipIcon(...args);
const hideTooltip = (...args) => bookmarkTooltip.hideTooltip(...args);
const scheduleHide = (...args) => bookmarkTooltip.scheduleHide(...args);
const inHoverCorridor = (...args) => bookmarkTooltip.inHoverCorridor(...args);
const toast = createToast($);
const bookmarkSearch = createBookmarkSearch();
const webSearch = setupWebSearch({
    $,
    showMessage: toast,
    bookmarkSearch,
    searchHistory,
    getOpenInNewTab: () => openInNewTab,
});
const hoverBridge = $("bookmark-hover-bridge");
const traffic = createTraffic($("traffic"));
let scheduleSessionSave = () => {};
const sessionChanged = () => scheduleSessionSave();
let generalCategoryId = null;
function paintCategoryAndAction(categoryId, color) {
    cityRenderer.paintCategory(categoryId, color);
    if (categoryId === generalCategoryId) applyActionColor(color);
}

// A building row in the category panel that opened the detail card, and the bookmark whose card
// a click on such a row pinned (stays open until unpinned; see selectBuilding).
let obstructedBuildings = new Set();
let drawnSignature = null;
// "지도 장식 밀도" from the saved settings, read on every render.
let decorationDensity = DEFAULT_SETTINGS.decorationDensity;
// "칸 여백" the last plan used; null until the first render.
let landSpacing = null;
let openInNewTab = DEFAULT_SETTINGS.openInNewTab;
let emptySpaceFill = { ...DEFAULT_SETTINGS.emptySpaceFill };

function setObstructedBuildings(next = new Set()) {
    for (const node of obstructedBuildings) if (!next.has(node)) node.classList.remove("popup-obstructed");
    for (const node of next) if (!obstructedBuildings.has(node)) node.classList.add("popup-obstructed");
    obstructedBuildings = next;
}

const categoryColorEditor = createCategoryColorEditor({
    $,
    categories,
    paintCategory: paintCategoryAndAction,
    toast,
    onSessionChange: sessionChanged,
});
const { openColorPicker } = categoryColorEditor;

// Plan positions and save what changed. The lock keeps several new tabs from planning at once.
async function arrangeCity(refit = false) {
    return updateCity((savedCategories, savedBookmarks) => {
        const assigned = assignCategoryColors(savedCategories);
        return {
            plan: planCity(assigned.categories, savedBookmarks, { refit }),
            colors: assigned.changes,
        };
    });
}
// Layout the map last drew, used to preview and check a building move.
let mapState = null;
// Where each land is drawn right now (category id → area), so a redraw can slide lands from there.
let displayedAreas = null;
let lastGroups = [];
let renderWaiting = false;

cityViewport = createCityViewport({
    $,
    getCamera: () => camera,
    getFill: () => emptySpaceFill,
    hideTooltip,
    toast,
});

let cameraBackgroundTimer;
camera = createMapCamera({
    surface: $("city"),
    canvas: $("canvas"),
    world: $("world"),
    canStart: () =>
        !buildingDrag.isDragging() &&
        !picketDrag.isDragging() &&
        !areaDrag.isDragging() &&
        !document.querySelector(".drag-arming, dialog[open]"),
    // Left-drag moves the view from the empty ground and the roads; a land is picked up instead.
    canPan: (event) =>
        !event.target.closest(".building, .category-picket, a, button, input, dialog") &&
        !areaDrag.landAt(event.clientX, event.clientY),
    onChange(view) {
        sessionChanged();
        cityViewport.backgroundView = view;
        if (!$("bookmark-editor").open && (bookmarkTooltip.activeLink || !tooltip.hidden)) hideTooltip();
        // Reuse the cached background while it still covers the viewport. A zoom-in always fits,
        // and a zoom-out only needs a repaint when the cached canvas reaches a screen edge.
        const repaint = () => {
            const background = document.querySelector("#ground > .background-tiles");
            if (background) drawBackground(background);
        };
        clearTimeout(cameraBackgroundTimer);
        const cached = document.querySelector("#ground > .background-tiles > canvas");
        const left = view.x + Number.parseFloat(cached?.style.left) * view.zoom;
        const top = view.y + Number.parseFloat(cached?.style.top) * view.zoom;
        const right = left + Number.parseFloat(cached?.style.width) * view.zoom;
        const bottom = top + Number.parseFloat(cached?.style.height) * view.zoom;
        if (!cached || left > 0 || top > 0 || right < $("canvas").offsetWidth || bottom < $("canvas").offsetHeight)
            repaint();
        else cameraBackgroundTimer = setTimeout(repaint, 120);
    },
});

const categoryPanel = categoryManager({
    search: bookmarkSearch,
    openColorPicker,
    closeColorPicker: () => categoryColorEditor.picker.close(),
    paintCategory: paintCategoryAndAction,
    highlightCategory: (id) => highlightCategory(id ?? categoryFocus.selectedCategory),
    toast,
    toggleCategory(id) {
        categoryPanel.cancelCategoryEdit();
        if (bookmarkTooltip.pinnedBookmark !== null) hideTooltip();
        categoryFocus.selectedCategory = categoryFocus.selectedCategory === id ? null : id;
        applyFilter(true);
        // Bring the picked category's land to the middle of the screen, at the zoom the map has.
        const area = lastGroups.find(
            (group) => String(group.category.id) === String(categoryFocus.selectedCategory),
        )?.area;
        if (area && cityViewport.backgroundView) showArea(area, cityViewport.backgroundView.zoom, 0.45);
    },
    onSearchChange: hideTooltip,
    onSessionChange: sessionChanged,
    // Hovering a building row previews it like hovering the building; nothing changes while a card is pinned.
    hoverBuilding(id, row) {
        if (bookmarkTooltip.pinnedBookmark !== null) return;
        if (id !== null) bookmarkTooltip.showFromPanel(id, row, lastGroups);
        else if (bookmarkTooltip.panelAnchor === row) {
            highlightCategory(categoryFocus.selectedCategory);
            hideTooltip();
        }
    },
    // Clicking a row (in a category's list or the search results) opens its site, like clicking the building.
    selectBuilding(id) {
        // The building's own link does the visit: the count, the new-tab setting and a bad address.
        $("buildings")
            .querySelector(`.building[data-bookmark="${CSS.escape(String(id))}"] .building-link`)
            ?.click();
    },
});

bookmarkTooltip = createBookmarkTooltip({
    $,
    tooltip,
    hoverBridge,
    toast,
    bookmarks,
    getBuildingIndex: () => cityRenderer.buildingIndex,
    setObstructedBuildings,
    syncMapEmphasis,
    syncPanelRows,
    highlightCategory,
    canShowTooltip: () =>
        !$("bookmark-editor").open &&
        !buildingDrag.isDragging() &&
        !picketDrag.isDragging() &&
        !areaDrag.isDragging() &&
        !camera.isInteracting(),
});

categoryFocus = createCategoryFocus({
    $,
    getActiveLink: () => bookmarkTooltip.activeLink,
    getPinnedBookmark: () => bookmarkTooltip.pinnedBookmark,
});

attachBookmarkActions({ $, bookmarks, bookmarkTooltip, hideTooltip, toast });

cityRenderer = createCityRenderer({
    $,
    element,
    project,
    tileWidth: TILE_WIDTH,
    colors,
    getOpenInNewTab: () => openInNewTab,
    toast,
    bookmarks,
    getDecorationDensity: () => decorationDensity,
    getPinnedBookmark: () => bookmarkTooltip.pinnedBookmark,
    getActiveLink: () => bookmarkTooltip.activeLink,
    getSelectedCategory: () => categoryFocus.selectedCategory,
    highlightCategory,
    showTooltip,
    scheduleHide,
    inHoverCorridor,
    attachBuildingDrag: (...args) => buildingDrag.attach(...args),
    attachPicketDrag: (...args) => picketDrag.attach(...args),
    setObstructedBuildings,
    fitCity,
    showArea,
    drawBackground,
    setBackgroundView: (view) => {
        cityViewport.backgroundView = view;
    },
    setBackgroundLand: (land) => {
        cityViewport.backgroundLand = land;
    },
    traffic,
    setDisplayedAreas: (areas) => {
        displayedAreas = areas;
    },
    invalidateDrawnSignature: () => {
        drawnSignature = null;
    },
});

const renderCycle = createCityRenderCycle({
    $,
    settings,
    arrangeCity,
    getLandSpacing: () => landSpacing,
    setLandSpacing: (value) => {
        landSpacing = value;
    },
    setLandSpacingInLayout: setLandSpacing,
    setDecorationDensity: (value) => {
        decorationDensity = value;
    },
    setUiScale: (value) => {
        document.documentElement.style.setProperty("--ui-scale", String(value));
        widgetLayer.setScale(value);
    },
    setSiteIconScale: (value) => document.documentElement.style.setProperty("--site-icon-scale", String(value)),
    setOpenInNewTab: (value) => {
        openInNewTab = value;
    },
    setWebSearchEnabled: (enabled) => {
        webSearch.setEnabled(enabled);
        widgetLayer.refreshBounds();
    },
    setPicketSize: (value) => {
        $("world").style.setProperty("--picket-scale", value / 100);
    },
    setEmptySpaceFill: (value) => {
        emptySpaceFill = value;
    },
    traffic,
    isBusy: () => buildingDrag.isDragging() || picketDrag.isDragging() || areaDrag.isDragging(),
    setRenderWaiting: (value) => {
        renderWaiting = value;
    },
    getBookmarkEditor: () => bookmarkEditor,
    hideTooltip,
    setLastGroups: (value) => {
        lastGroups = value;
        const general = value.find((group) => isGeneralCategory(group.category))?.category;
        generalCategoryId = general?.id ?? null;
        applyActionColor(general?.color);
    },
    setMapState: (value) => {
        mapState = value;
    },
    getEmptySpaceFill: () => emptySpaceFill,
    getDecorationDensity: () => decorationDensity,
    getDrawnSignature: () => drawnSignature,
    setDrawnSignature: (value) => {
        drawnSignature = value;
    },
    drawCity,
    categoryFocus,
    renderCategories: categoryPanel.render,
    bookmarkTooltip,
    applyFilter,
    getOpenInNewTab: () => openInNewTab,
});
const render = renderCycle.render;

({ buildingDrag, picketDrag, areaDrag } = createCityDragController({
    world: $("world"),
    overlay: $("zones"),
    surface: $("city"),
    toast,
    cityMutations,
    getMapState: () => mapState,
    getLastGroups: () => lastGroups,
    getDisplayedAreas: () => displayedAreas,
    getRenderWaiting: () => renderWaiting,
    setRenderWaiting: (value) => {
        renderWaiting = value;
    },
    render,
    drawCity,
    applyFilter,
    hideTooltip,
}));

tooltip.addEventListener("mouseleave", scheduleHide);
document.addEventListener("click", (event) => {
    const clickPath = event.composedPath();
    const inCategoryPanel = clickPath.some((node) => node instanceof Element && node.matches(".category-panel"));
    const inColorPicker = clickPath.some((node) => node instanceof Element && node.matches("#category-color-picker"));
    const outsideCategoryEditor = !inCategoryPanel && !inColorPicker;
    if (outsideCategoryEditor) categoryPanel.cancelNewCategory();
    if (
        bookmarkTooltip.pinnedBookmark !== null &&
        !event.target.closest("#bookmark-tooltip, #bookmark-editor, .building-row, .category-filter")
    )
        hideTooltip();
    if (event.defaultPrevented) return;
    if (categoryFocus.selectedCategory === null) {
        if (outsideCategoryEditor) categoryPanel.cancelCategoryEdit();
        return;
    }
    const target = event.target;
    if (inColorPicker) return;
    if (clickPath.some((node) => node instanceof Element && node.matches(".category-row"))) return;
    const building = target.closest(".building");
    if (building?.dataset.category === categoryFocus.selectedCategory) return;
    if (
        String(bookmarkTooltip.activeBookmark?.category) === categoryFocus.selectedCategory &&
        target.closest("#bookmark-tooltip, #bookmark-editor")
    )
        return;
    categoryFocus.selectedCategory = null;
    categoryPanel.cancelCategoryEdit();
    applyFilter(true);
});
document.addEventListener("mousemove", (event) => {
    if (!bookmarkTooltip.activeLink || tooltip.hidden || $("bookmark-editor").open) return;
    if (bookmarkTooltip.pinnedBookmark !== null || bookmarkTooltip.panelAnchor?.contains(event.target)) return;
    if (bookmarkTooltip.activeLink.contains(event.target) || tooltip.contains(event.target)) return;
    if (inHoverCorridor(event.clientX, event.clientY)) return;
    hideTooltip();
});
tooltip.addEventListener("focusout", (event) => {
    if (!tooltip.contains(event.relatedTarget)) scheduleHide(event);
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        if (!$("bookmark-editor").open) hideTooltip();
        categoryColorEditor.picker.close();
    }
});
let backgroundFrame = 0;
window.addEventListener("resize", () => {
    fitCanvas();
    widgetLayer.refreshBounds();
    cityViewport.backgroundView = camera.resize() ?? cityViewport.backgroundView;
    bookmarkEditor.keepBuildingVisible();
    cancelAnimationFrame(backgroundFrame);
    backgroundFrame = requestAnimationFrame(() => {
        const background = document.querySelector("#ground > .background-tiles");
        if (background && !buildingDrag.isDragging() && !areaDrag.isDragging()) drawBackground(background);
    });
});

const googleLauncher = createGoogleLauncher({
    load: async () => (await settings.get()).googleLauncher,
    save: (ids) => settings.edit({ googleLauncher: ids }),
    onError: (message) => toast(message),
    onChange: sessionChanged,
});
let widgetBookmarks = [];
const widgetContext = { getBookmarks: () => widgetBookmarks, getOpenInNewTab: () => openInNewTab };
const widgetLayer = createWidgetLayer({
    area: $("widget-area"),
    search: $("web-search"),
    load: async () => (await settings.get()).widgets,
    save: (widgets) => settings.edit({ widgets }),
    context: widgetContext,
    onError: toast,
    // Same as pressing the widget button again: closes the gallery and ends editing.
    onDone: () => $("widget-button").click(),
});
const widgetGallery = createWidgetGallery({
    list: $("widget-gallery"),
    context: widgetContext,
    layer: widgetLayer,
});
async function refreshWidgets() {
    widgetBookmarks = await bookmarks.get();
    widgetLayer.refreshBookmarks();
    widgetGallery.refreshBookmarks();
    await widgetLayer.reload();
}
subscribe(() => refreshWidgets().catch(console.error));
let settingsPanel;
let homepageNavigation;
bookmarkEditor = createBookmarkEditor({
    $,
    bookmarks,
    categories,
    toast,
    render,
    hideTooltip,
    getActiveBookmark: () => bookmarkTooltip.activeBookmark,
    revealBuilding(id, dialog) {
        const link = $("buildings").querySelector(
            `.building[data-bookmark="${CSS.escape(String(id))}"] .building-link`,
        );
        if (!link) return;
        if (bookmarkTooltip.activeLink !== link) {
            bookmarkTooltip.activeLink = link;
            link.closest(".building").classList.add("focused-building");
            syncMapEmphasis();
        }
        const image = link.querySelector(".building-image");
        if (!image.complete) image.addEventListener("load", () => bookmarkEditor.keepBuildingVisible(), { once: true });
        camera.reveal(highlightedBuildingBounds(link), [dialog, ...visibleMapOverlays()]);
    },
    tooltip,
    onSessionChange: sessionChanged,
});

attachCityDataSync({
    render,
    bookmarkTooltip,
    tooltip,
    showTooltipIcon,
});

// Imports Chrome's bookmarks ("지금 동기화" and "크롬 북마크 자동 동기화") and redraws the map.
async function syncChromeBookmarks() {
    const result = await importChromeBookmarks();
    await backfillMissingBookmarkIcons();
    await render();
    return result;
}

settingsPanel = createSettingsPanel({
    // The settings panel takes the category panel's place while it is open (Figma USER-MAIN-OPTIONS).
    onOpen() {
        hideTooltip();
        homepageNavigation.showPanel("settings");
        categoryColorEditor.picker.close();
    },
    onClose() {
        homepageNavigation.showPanel("layers");
    },
    onToggleClose() {
        homepageNavigation.showPanel("none");
    },
    onUiScaleChange(value) {
        document.documentElement.style.setProperty("--ui-scale", String(value));
        widgetLayer.setScale(value);
    },
    onSiteIconScaleChange(value) {
        document.documentElement.style.setProperty("--site-icon-scale", String(value));
    },
    onSaved: render,
    onError: toast,
    onSessionChange: sessionChanged,
    async onReset() {
        categoryColorEditor.resetPending();
        categoryFocus.selectedCategory = null;
        bookmarkTooltip.activeBookmark = null;
        cityRenderer.clearCache();
        drawnSignature = null;
        hideTooltip();
        camera.restore(null);
        categoryPanel.restore({ query: "", shown: 0, edit: null });
        webSearch.restoreQuery("");
        await googleLauncher.refresh();
        await render();
        toast("모든 데이터를 초기화했습니다.");
    },
    async onSync() {
        if (!globalThis.chrome?.bookmarks?.getTree)
            throw new Error("확장 프로그램을 새로고침한 뒤 크롬 새 탭에서 동기화해 주세요.");
        try {
            const result = await syncChromeBookmarks();
            return `북마크 ${result.bookmarks}개, 카테고리 ${result.categories}개를 가져왔습니다. 중복 ${result.duplicates}개, 지원하지 않는 주소 ${result.skipped}개는 건너뛰었습니다.${result.removed ? ` 크롬에서 지운 북마크 ${result.removed}개는 삭제했습니다.` : ""}`;
        } catch (error) {
            throw new Error("크롬 북마크를 가져오지 못했습니다. 확장 프로그램 권한을 확인한 뒤 다시 시도해 주세요.", {
                cause: error,
            });
        }
    },
});

homepageNavigation = createHomepageNavigation({
    $,
    googleLauncher,
    getSettingsPanel: () => settingsPanel,
    hideTooltip,
    onPanelChange: (name) => widgetLayer.setEditing(name === "widget"),
});

async function syncChromeBookmarksOnStartup() {
    const choice = await settings.getChromeBookmarkSyncChoice();
    if (choice === null) {
        await showBookmarkSyncPrompt($("bookmark-sync-prompt"), (enabled) =>
            enabled ? importChromeBookmarks({ onboarding: true }) : settings.edit({ autoSyncBookmarks: false }),
        );
    } else if (choice) await syncChromeBookmarks();
}

async function initializeChromeBookmarkSync() {
    if (!globalThis.chrome?.bookmarks?.getTree) return;
    // Only one new tab asks at a time. Other tabs are still free to draw the map.
    return navigator.locks
        ? await navigator.locks.request(
              "webprg-bookmarkmap-sync-choice",
              { ifAvailable: true },
              (lock) => lock && syncChromeBookmarksOnStartup(),
          )
        : await syncChromeBookmarksOnStartup();
}

setGoogleAccount();

const scrollPanels = [
    "#category-list",
    "#building-results",
    ".building-list:not([hidden]) .building-items",
    ".settings-body",
    "#google-app-scroll",
    ".editor-content",
];

async function initializeHomepage() {
    const session = await openHomepageSession().catch(sessionError);
    const state = session?.state;
    homepageNavigation.restoreMapOnly(state?.navigation.mapOnly ?? false);
    if (state) {
        camera.restore(state.camera);
        categoryFocus.selectedCategory = state.selectedCategory;
        categoryPanel.restore(state.categories);
        webSearch.restoreQuery(state.webSearch);
        if (["launcher", "widget", "none"].includes(state.navigation.panel))
            homepageNavigation.showPanel(state.navigation.panel);
        if (state.navigation.panel === "settings") await settingsPanel.open(state.settings);
    }
    homepageNavigation.finishRestore();
    if (state?.bookmark) await bookmarkEditor.open(state.bookmark.id, state.bookmark);
    fitCanvas();
    await Promise.all([
        render(),
        googleLauncher.refresh(state?.launcher).catch(console.error),
        refreshWidgets().catch(console.error),
    ]);
    if (state) {
        for (const selector of scrollPanels) {
            const element = document.querySelector(selector);
            if (element) element.scrollTop = state.scroll[selector] ?? 0;
        }
        if (state.categoryColor && !state.bookmark) categoryPanel.restoreColorPicker(state.categoryColor);
    }
    scheduleSessionSave = trackHomepageSession(
        session,
        () => ({
            navigation: homepageNavigation.state,
            camera: camera.sessionView,
            selectedCategory: categoryFocus.selectedCategory,
            categories: categoryPanel.state,
            categoryColor: categoryColorEditor.state,
            webSearch: webSearch.query,
            settings: settingsPanel.state,
            bookmark: bookmarkEditor.state,
            launcher: googleLauncher.state,
            scroll: Object.fromEntries(
                scrollPanels.map((selector) => [selector, document.querySelector(selector)?.scrollTop ?? 0]),
            ),
        }),
        sessionError,
    );

    await initializeChromeBookmarkSync();
}

function sessionError(error) {
    console.error(error);
    toast("새 탭의 작업 상태를 저장하거나 불러오지 못했습니다.");
}

initializeHomepage().catch((error) => {
    console.error(error);
    toast("홈페이지를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.");
});
