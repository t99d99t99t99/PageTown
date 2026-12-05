// Widget gallery in the right panel: each kind with a preview. The + button places it in the first free
// spot; the preview itself can be dragged onto the map and dropped where it should go.
import { element } from "../dom.js";
import { WIDGET_CELL, WIDGET_GAP } from "./widget-layout.js";
import { widgetDefinition, widgetTypes } from "./widget-registry.js";

const DRAG_THRESHOLD = 4;

export function createWidgetGallery({ list, context, layer }) {
    const previews = [];

    // A body drawn fresh (a cloned frame would be blank: embeds get their settings when they load).
    function drawPreview(card, definition) {
        const body = element("div", "widget-body");
        body.inert = true;
        card.append(body);
        return definition.mount(body, { ...context, preview: true });
    }

    // The ghost is drawn at the area's widget scale, so it shows the size the widget lands at.
    function attachDrag(preview, type, definition) {
        let start = null;
        let ghost = null;
        let ghostWidget = null;
        const position = (event) => ({
            left: event.clientX - start.offsetX * layer.scale,
            top: event.clientY - start.offsetY * layer.scale,
        });
        const finish = () => {
            ghostWidget?.destroy();
            ghost?.remove();
            ghost = null;
            ghostWidget = null;
            start = null;
            preview.classList.remove("lifted");
            document.removeEventListener("keydown", onKey);
        };
        const onKey = (event) => {
            if (event.key !== "Escape" || !start) return;
            layer.cancelNew();
            finish();
        };
        preview.addEventListener("pointerdown", (event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            preview.setPointerCapture(event.pointerId);
            const rect = preview.getBoundingClientRect();
            start = {
                x: event.clientX,
                y: event.clientY,
                offsetX: event.clientX - rect.left,
                offsetY: event.clientY - rect.top,
            };
            document.addEventListener("keydown", onKey);
        });
        preview.addEventListener("pointermove", (event) => {
            if (!start) return;
            if (!ghost) {
                if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD) return;
                ghost = preview.cloneNode(false);
                ghost.classList.add("widget-ghost");
                ghost.removeAttribute("title");
                ghost.style.zoom = String(layer.scale);
                document.body.append(ghost);
                ghostWidget = drawPreview(ghost, definition);
                preview.classList.add("lifted");
            }
            const { left, top } = position(event);
            ghost.style.left = `${left / layer.scale}px`;
            ghost.style.top = `${top / layer.scale}px`;
            layer.previewNew(type, left, top);
        });
        preview.addEventListener("pointerup", () => {
            if (!start) return;
            if (ghost) layer.placeNew(type);
            finish();
        });
        preview.addEventListener("pointercancel", () => {
            if (!start) return;
            layer.cancelNew();
            finish();
        });
    }

    for (const type of widgetTypes) {
        const definition = widgetDefinition(type);
        const item = element("li", "widget-gallery-item");
        const header = element("div", "widget-gallery-header");
        const add = element("button", "icon-button widget-gallery-add");
        add.type = "button";
        add.setAttribute("aria-label", `${definition.name} 위젯 추가`);
        const icon = element("img");
        icon.src = "../assets/ui/categories/add.svg";
        icon.alt = "";
        add.append(icon);
        add.addEventListener("click", () => layer.add(type));
        header.append(element("h3", "widget-gallery-name", definition.name), add);
        const preview = element("div", `widget-card widget-preview widget-${type}`);
        preview.setAttribute("aria-hidden", "true");
        preview.title = "끌어서 지도에 놓기";
        preview.style.width = `${definition.w * WIDGET_CELL - WIDGET_GAP}px`;
        preview.style.height = `${definition.h * WIDGET_CELL - WIDGET_GAP}px`;
        previews.push(drawPreview(preview, definition));
        attachDrag(preview, type, definition);
        item.append(header, preview);
        list.append(item);
    }
    return {
        refreshBookmarks() {
            for (const preview of previews) preview.update?.();
        },
    };
}
