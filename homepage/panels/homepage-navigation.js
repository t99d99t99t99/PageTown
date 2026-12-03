export function createHomepageNavigation({ $, googleLauncher, getSettingsPanel, hideTooltip }) {
    const categoryPanel = document.querySelector(".category-panel");
    let currentPanel = "layers";

    function showPanel(name) {
        currentPanel = name;
        const launcherShown = name === "launcher";
        if (!launcherShown && !$("google-services").hidden) googleLauncher.cancel();
        categoryPanel.hidden = name !== "layers";
        $("widget-panel").hidden = name !== "widget";
        $("google-services").hidden = !launcherShown;
        $("layers-button").setAttribute("aria-pressed", String(name === "layers"));
        $("widget-button").setAttribute("aria-pressed", String(name === "widget"));
        $("apps-button").setAttribute("aria-expanded", String(launcherShown));
    }

    function switchPanel(name) {
        getSettingsPanel().close({ afterClose: () => showPanel(name) });
    }

    $("apps-button").addEventListener("click", () => {
        if ($("google-services").hidden) switchPanel("launcher");
    });
    $("layers-button").addEventListener("click", () => switchPanel("layers"));
    $("widget-button").addEventListener("click", () => switchPanel("widget"));

    const canvas = $("canvas");
    const mapToggle = $("map-view-toggle");
    const mapOverlays = canvas.querySelectorAll("[data-map-overlay]");
    const isMapOnly = () => canvas.classList.contains("map-only");
    function setMapOnly(mapOnly) {
        canvas.classList.toggle("map-only", mapOnly);
        for (const overlay of mapOverlays) overlay.inert = mapOnly;
        mapToggle.setAttribute("aria-pressed", String(mapOnly));
        mapToggle.setAttribute("aria-label", mapOnly ? "패널 다시 보기" : "지도만 보기");
        mapToggle.querySelector("img").src = mapOnly
            ? "../assets/ui/navigation/map-window.svg"
            : "../assets/ui/navigation/map-folded.svg";
        hideTooltip();
    }
    mapToggle.addEventListener("click", () => {
        canvas.classList.add("map-overlay-motion");
        setMapOnly(!isMapOnly());
    });
    document.addEventListener("click", (event) => {
        if (
            !$("canvas").classList.contains("map-only") &&
            !$("google-services").hidden &&
            !event.target.closest("#google-services, #account-nav, #map-view-toggle")
        )
            showPanel("layers");
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !$("canvas").classList.contains("map-only") && !$("google-services").hidden) {
            showPanel("layers");
            $("apps-button").focus();
        }
    });

    return {
        showPanel,
        restoreMapOnly(mapOnly) {
            setMapOnly(mapOnly);
            canvas.removeAttribute("data-map-overlays-pending");
            mapToggle.disabled = false;
        },
        get state() {
            return { panel: currentPanel, mapOnly: isMapOnly() };
        },
    };
}
