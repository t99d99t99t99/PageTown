import { BACKGROUND_OVERSCAN, paintBackground } from "./background-renderer.js";
import { project, TILE_HEIGHT, TILE_WIDTH } from "./layout.js";

const MAX_ZOOM = 4;
const NEW_CATEGORY_ZOOM = 1.5;

export function createCityViewport({ $, getCamera, getFill, hideTooltip, toast }) {
    const mapArea = { left: 24, top: 200, width: 1400, height: 800 };
    let backgroundLand = null;
    let backgroundView = null;
    let paintedView = null;

    function fitCanvas() {
        // Keep controls at their CSS-pixel size and let the map use the available window area.
        const canvasWidth = Math.max(1, innerWidth);
        const canvasHeight = Math.max(1, innerHeight);
        $("canvas").style.width = `${canvasWidth}px`;
        $("canvas").style.height = `${canvasHeight}px`;
        $("viewport").style.width = `${innerWidth}px`;
        $("viewport").style.height = `${canvasHeight}px`;
        mapArea.left = 24;
        mapArea.top = Math.min(200, canvasHeight * 0.18);
        const canvas = $("canvas");
        const panel = document.querySelector(".category-panel");
        const canvasRect = canvas.getBoundingClientRect();
        const panelRect = panel?.getBoundingClientRect();
        const scaleX = canvasRect.width / canvas.offsetWidth || 1;
        const panelLeft = panelRect?.width ? (panelRect.left - canvasRect.left) / scaleX : canvasWidth;
        mapArea.width = Math.max(250, panelLeft - mapArea.left - 24);
        mapArea.height = Math.max(250, canvasHeight - mapArea.top - 70);
        hideTooltip();
    }

    // Centres the city under the web search bar, keeping it clear of the category panel on the right.
    // Without the search bar the city fills the whole map area.
    function searchCenteredArea() {
        const search = $("web-search");
        const canvas = $("canvas");
        if (search.hidden) return mapArea;
        const canvasRect = canvas.getBoundingClientRect();
        const searchRect = search.getBoundingClientRect();
        const scaleX = canvasRect.width / canvas.offsetWidth || 1;
        const center = (searchRect.left + searchRect.width / 2 - canvasRect.left) / scaleX;
        const half = Math.min(center - mapArea.left, mapArea.left + mapArea.width - center);
        if (half < 125) return mapArea;
        return { left: center - half, width: half * 2 };
    }

    function fitCity(tiles) {
        if (!tiles.length) return;
        let minLeft = Infinity;
        let maxRight = -Infinity;
        let minTop = Infinity;
        let maxBottom = -Infinity;
        for (const { x, y } of tiles) {
            const { left, top } = project(x, y);
            minLeft = Math.min(minLeft, left - TILE_WIDTH / 2);
            maxRight = Math.max(maxRight, left + TILE_WIDTH / 2);
            minTop = Math.min(minTop, top);
            maxBottom = Math.max(maxBottom, top + TILE_HEIGHT);
        }
        minTop -= TILE_HEIGHT; // room for buildings and labels above the top row
        const width = maxRight - minLeft;
        const height = maxBottom - minTop;
        const camera = getCamera();
        const { left: areaLeft, width: areaWidth } = searchCenteredArea();
        const zoom = Math.min(MAX_ZOOM, areaWidth / width, mapArea.height / height);
        const x = areaLeft + (areaWidth - width * zoom) / 2 - minLeft * zoom;
        const y = mapArea.top + (mapArea.height - height * zoom) / 2 - minTop * zoom;
        const world = $("world");
        const first = !world.style.transform;
        const view = camera.fit({ x, y, zoom }, { left: minLeft, top: minTop, right: maxRight, bottom: maxBottom });
        if (first) {
            void world.offsetWidth;
            world.classList.add("animated");
        }
        return view;
    }

    function showArea(area, zoom = NEW_CATEGORY_ZOOM, seconds) {
        const middle = project(area.x + area.w / 2, area.y + area.h / 2);
        const canvas = $("canvas");
        getCamera().focus(
            { x: middle.left, y: middle.top },
            { x: canvas.offsetWidth / 2, y: canvas.offsetHeight / 2 },
            zoom,
            seconds,
        );
    }

    function drawBackground(layer, land = backgroundLand) {
        if (!land || !backgroundView) return;
        paintedView = backgroundView;
        const canvas = $("canvas");
        paintBackground(layer, {
            land,
            view: backgroundView,
            width: canvas.offsetWidth,
            height: canvas.offsetHeight,
            pixelRatio: getCamera().pixelRatio(),
            fill: getFill(),
        }).catch((error) => {
            console.error(error);
            toast("배경을 불러오지 못했습니다. 새로고침해 주세요.");
        });
    }

    return {
        fitCanvas,
        fitCity,
        showArea,
        drawBackground,
        get backgroundLand() {
            return backgroundLand;
        },
        set backgroundLand(value) {
            backgroundLand = value;
        },
        get backgroundView() {
            return backgroundView;
        },
        set backgroundView(value) {
            backgroundView = value;
        },
        get paintedView() {
            return paintedView;
        },
        get backgroundOverscan() {
            return BACKGROUND_OVERSCAN;
        },
    };
}
