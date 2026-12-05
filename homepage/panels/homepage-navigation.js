export function createHomepageNavigation({ $, googleLauncher, getSettingsPanel, hideTooltip, onPanelChange }) {
    const categoryPanel = document.querySelector(".category-panel");
    const accountNav = $("account-nav");
    const canvas = $("canvas");
    const mapToggle = $("map-view-toggle");
    const mapOverlays = canvas.querySelectorAll("[data-map-overlay]");
    const panels = canvas.querySelectorAll("[data-map-panel]");
    const isMapOnly = () => canvas.classList.contains("map-only");
    const restoring = () => canvas.hasAttribute("data-map-overlays-pending");
    const tabs = [
        ["layers", categoryPanel],
        ["widget", $("widget-panel")],
        ["settings", $("settings-panel")],
        ["launcher", $("google-services")],
    ];
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let currentPanel = "layers";
    let panelResize;

    function showPanel(name) {
        const previous = tabs.find(([tab]) => tab === currentPanel)?.[1];
        const nextIndex = tabs.findIndex(([tab]) => tab === name);
        const next = tabs[nextIndex]?.[1];
        const switchingTabs = Boolean(previous && next && previous !== next);
        const from =
            switchingTabs && !restoring() && !isMapOnly() && !reducedMotion.matches ? previous.offsetHeight : 0;
        if (from) {
            // Commit the panel swap without running the open/close transitions for either panel.
            canvas.setAttribute("data-panel-switch", "");
        }
        panelResize?.cancel();
        accountNav.toggleAttribute("data-slide-indicator", switchingTabs);
        currentPanel = name;
        const launcherShown = name === "launcher";
        if (!launcherShown && !$("google-services").hidden) googleLauncher.cancel();
        categoryPanel.hidden = name !== "layers";
        $("widget-panel").hidden = name !== "widget";
        $("google-services").hidden = !launcherShown;
        $("layers-button").setAttribute("aria-pressed", String(name === "layers"));
        $("widget-button").setAttribute("aria-pressed", String(name === "widget"));
        $("apps-button").setAttribute("aria-expanded", String(launcherShown));
        if (next) accountNav.style.setProperty("--active-panel-offset", nextIndex - 1);
        onPanelChange?.(name);
        for (const panel of panels)
            panel.inert = isMapOnly() || (panel.id === "settings-panel" ? name !== "settings" : panel.hidden);
        if (from) {
            const to = next.offsetHeight;
            canvas.removeAttribute("data-panel-switch");
            if (to && from !== to) {
                const maxHeight = `${Math.max(from, to)}px`;
                panelResize = next.animate(
                    { height: [`${from}px`, `${to}px`], minHeight: "0px", maxHeight },
                    { duration: 200, easing: "ease-out" },
                );
            }
        }
    }

    function switchPanel(name) {
        const next = currentPanel === name ? "none" : name;
        getSettingsPanel().close({ afterClose: () => showPanel(next) });
    }

    $("apps-button").addEventListener("click", () => switchPanel("launcher"));
    $("layers-button").addEventListener("click", () => switchPanel("layers"));
    $("widget-button").addEventListener("click", () => switchPanel("widget"));

    function setMapOnly(mapOnly) {
        panelResize?.cancel();
        canvas.classList.toggle("map-only", mapOnly);
        for (const overlay of mapOverlays)
            overlay.inert = mapOnly || (overlay.hasAttribute("data-map-panel") && overlay.hidden);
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
    // Escape also closes the Google launcher and returns to the category list.
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !$("canvas").classList.contains("map-only") && !$("google-services").hidden) {
            showPanel("layers");
            $("apps-button").focus();
        }
    });

    return {
        showPanel,
        restoreMapOnly: setMapOnly,
        finishRestore() {
            // Resolve the restored tab's styles while the overlays are still hidden and transitions are off.
            void canvas.offsetWidth;
            canvas.removeAttribute("data-map-overlays-pending");
            mapToggle.disabled = false;
        },
        get state() {
            return { panel: currentPanel, mapOnly: isMapOnly() };
        },
    };
}
