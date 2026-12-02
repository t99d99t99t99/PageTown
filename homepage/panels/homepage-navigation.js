export function createHomepageNavigation({ $, googleLauncher, getSettingsPanel, hideTooltip }) {
    const categoryPanel = document.querySelector(".category-panel");

    function showPanel(name) {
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

    const mapOverlays = $("canvas").querySelectorAll("[data-map-overlay]");
    $("map-view-toggle").addEventListener("click", () => {
        const mapOnly = $("canvas").classList.toggle("map-only");
        for (const overlay of mapOverlays) overlay.inert = mapOnly;
        $("map-view-toggle").setAttribute("aria-pressed", String(mapOnly));
        $("map-view-toggle").setAttribute("aria-label", mapOnly ? "패널 다시 보기" : "지도만 보기");
        $("map-view-toggle").querySelector("img").src = mapOnly
            ? "../assets/ui/navigation/map-window.svg"
            : "../assets/ui/navigation/map-folded.svg";
        hideTooltip();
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

    return { showPanel };
}
