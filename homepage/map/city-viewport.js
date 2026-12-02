import { BACKGROUND_OVERSCAN, paintBackground } from "./background-renderer.js";
import { project, TILE_HEIGHT, TILE_WIDTH } from "./layout.js";

const MAX_ZOOM = 1.7;
const NEW_CATEGORY_ZOOM = 1.5;

export function createCityViewport({ $, getCamera, getFill, hideTooltip, toast }) {
    const mapArea = { left: 24, top: 200, width: 1400, height: 800 };
    let lastCityTiles = [];
    let backgroundLand = null;
    let backgroundView = null;
    let paintedView = null;

    function fitCanvas() {
        // Fill the window width; adapt the map and panel to the available height.
        const designCanvasWidth = Number.parseFloat(
            getComputedStyle(document.documentElement).getPropertyValue("--design-canvas-width"),
        );
        const scale = innerWidth / designCanvasWidth;
        const canvasHeight = Math.max(1, innerHeight / scale);
        document.documentElement.style.setProperty("--homepage-scale", String(scale));
        $("canvas").style.transform = `scale(${scale})`;
        $("canvas").style.height = `${canvasHeight}px`;
        $("viewport").style.width = `${innerWidth}px`;
        $("viewport").style.height = `${canvasHeight * scale}px`;
        mapArea.top = Math.min(200, canvasHeight * 0.18);
        mapArea.height = Math.max(250, canvasHeight - mapArea.top - 70);
        backgroundView = fitCity(lastCityTiles) ?? backgroundView;
        hideTooltip();
    }

    function fitCity(tiles) {
        lastCityTiles = tiles;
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
        const zoom = camera.crispZoomAtMost(Math.min(MAX_ZOOM, mapArea.width / width, mapArea.height / height));
        const x = mapArea.left + (mapArea.width - width * zoom) / 2 - minLeft * zoom;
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
