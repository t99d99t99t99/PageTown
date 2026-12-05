import { clamp, spaceAround } from "../overlay-placement.js";

// WheelEvent has no device type, so the first event of a gesture is read for signs of one:
// "wheel" (a mouse wheel notch: zoom), "pad" (trackpad fingers: scroll, or pinch with ctrlKey) or
// null when it could be either. Browser zoom can change a mouse notch from 120 to another value;
// then a large difference from the trackpad's wheelDeltaY ≈ -3 * deltaY still identifies the mouse.
// A small Mac mouse notch can remain ambiguous, so the caller checks what follows (see NOTCH_MS).
export function wheelKind(event) {
    if (event.deltaMode !== 0) return "wheel";
    if (event.deltaX) return "pad";
    const notches = event.wheelDeltaY;
    // Ctrl + two-finger scrolling produces small, continuous wheel deltas; a pinch has large
    // wheelDeltaY notches even when deltaY is small.
    if (event.ctrlKey && Math.abs(notches) < 40 && Math.abs(event.deltaY) < 40) return "pad";
    // Chrome also reports a fixed wheelDeltaY for a trackpad pinch. Its ctrl+wheel deltaY is
    // much smaller than a mouse notch, so do not let the mouse heuristic consume every pinch event.
    if (event.ctrlKey && notches && Math.abs(event.deltaY) < Math.abs(notches) / 2) return "pad";
    const differentFromPad = Math.abs(notches + event.deltaY * 3);
    const wholeNotch = notches && notches % 120 === 0 && differentFromPad >= 1;
    // Require a large difference for non-120 values so rounding in a trackpad event stays a pan.
    const scaledNotch = notches && differentFromPad >= Math.max(12, Math.abs(notches) / 2);
    if (wholeNotch || scaledNotch) return "wheel";
    if (Math.abs(event.deltaY) < 4) return "pad";
    return null;
}

// Pixel-art assets are sharpest when one source pixel covers a whole number of device pixels.
// Reference zoom levels (device px per source px) are indexed: 0 → 1, 1 → 1.5, 2 → 2, 3 → 2.5 …;
// -1 → 1/2, -2 → 1/3 …. Half steps repeat an even 2-to-3 pixel pattern, unlike arbitrary scales.
// `ratio` is device pixels per CSS pixel (homepage canvas × devicePixelRatio).
export function levelIndex(zoom, ratio) {
    const k = zoom * ratio;
    return k >= 1 ? Math.round((k - 1) * 2) : 1 - Math.round(1 / k);
}
export function levelZoom(index, ratio) {
    return (index >= 0 ? 1 + index / 2 : 1 / (1 - index)) / ratio;
}
// Find the first discrete level in the requested direction from any zoom.
function nextZoomLevel(zoom, ratio, direction) {
    const nearest = levelIndex(zoom, ratio);
    const difference = (levelZoom(nearest, ratio) - zoom) * direction;
    return difference > 1e-9 ? nearest : nearest + direction;
}

export function zoomAt(view, point, factor, min, max) {
    const zoom = clamp(view.zoom * factor, min, max);
    const ratio = zoom / view.zoom;
    return { x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio, zoom };
}

// View coordinates are in homepage CSS pixels.
// Camera state is intentionally local to this tab; it never changes saved building positions.
// `canPan(event)`: whether a left-button press there may drag the view (empty ground and roads).
export function createMapCamera({ surface, canvas, world, canStart, canPan = () => false, onChange }) {
    let view = null;
    let viewportSize = { width: canvas.offsetWidth, height: canvas.offsetHeight };
    // The zoom that fits the whole city and the city's bounds in world coordinates (see fit()).
    let fitZoom = 1;
    let city = null;
    let manual = false;
    let restored = null;
    let drag = null;
    let frame = 0;
    let settleTimer;
    let interacting = false;
    let suppressAux = false;
    let suppressClick = false;
    let wheelTime = -Infinity;
    // The wheel gesture under way (events less than GESTURE_MS apart): its `kind` (see wheelKind),
    // whether ctrlKey is held, and the first event while it is `held` back to see what follows.
    let gesture = null;
    let notchTimer;
    const GESTURE_MS = 180;
    // An event of unclear kind followed by nothing for this long was one notch of a mouse wheel;
    // trackpad fingers send the next one within a frame or two.
    const NOTCH_MS = 40;
    let wheelStepTime = -Infinity;
    const WHEEL_STEP_MS = 200;
    const WHEEL_ZOOM_FACTOR = 1.25;
    // Animation frame of a focus() glide; a wheel or drag gesture stops it.
    let glide = 0;
    const GLIDE_SECONDS = 1.2;

    const ratio = () => geometry().scale * devicePixelRatio;
    // Keep the origin on the device pixel grid without changing the zoom.
    function snap(next) {
        const r = ratio();
        return { ...next, x: Math.round(next.x * r) / r, y: Math.round(next.y * r) / r };
    }
    // The lowest zoom level: one below the level that fits the whole city.
    const minimumLevel = () => nextZoomLevel(fitZoom, ratio(), -1);
    // Keep part of the city on screen (a quarter of the canvas, or all of a smaller city), so the camera
    // cannot wander off into empty background.
    function contain(next) {
        if (!city) return next;
        const { zoom } = next;
        const keepX = Math.min((city.right - city.left) * zoom, canvas.offsetWidth / 4);
        const keepY = Math.min((city.bottom - city.top) * zoom, canvas.offsetHeight / 4);
        return {
            x: clamp(next.x, keepX - city.right * zoom, canvas.offsetWidth - keepX - city.left * zoom),
            y: clamp(next.y, keepY - city.bottom * zoom, canvas.offsetHeight - keepY - city.top * zoom),
            zoom,
        };
    }
    function apply() {
        world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    }
    function paint() {
        frame = 0;
        apply();
        onChange({ ...view });
    }
    // Mouse wheel zoom glides between targets; smooth Ctrl + trackpad zoom gets a shorter transition.
    // Panning follows the pointer directly.
    function change(next, zooming = false) {
        cancelAnimationFrame(glide);
        glide = 0;
        world.classList.toggle("camera-zooming", zooming === true);
        world.classList.toggle("camera-smooth-zooming", zooming === "smooth");
        view = snap(contain(next));
        manual = true;
        interacting = true;
        world.classList.add("camera-controlled");
        if (!frame) frame = requestAnimationFrame(paint);
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
            if (!drag) interacting = false;
            world.classList.remove("camera-smooth-zooming");
        }, 160);
    }
    function geometry() {
        const rect = canvas.getBoundingClientRect();
        return { rect, scale: rect.width / canvas.offsetWidth };
    }
    // One wheel event of the gesture under way: a trackpad scroll moves the view, a mouse wheel notch
    // zooms by a fixed ratio, and a pinch or Ctrl + trackpad scroll zooms continuously.
    function applyWheel({ deltaX, deltaY, ctrl, clientX, clientY, notch }) {
        if (!view) return;
        const { rect, scale } = geometry();
        if (gesture.smooth || (gesture.kind === "pad" && ctrl)) {
            const point = { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
            const next = zoomAt(
                view,
                point,
                Math.exp(-clamp(deltaY, -40, 40) * (gesture.smooth ? 0.006 : 0.0055)),
                levelZoom(minimumLevel(), ratio()),
                4,
            );
            if (next.zoom !== view.zoom) change(next, gesture.smooth ? "smooth" : false);
            return;
        }
        if (gesture.kind === "pad" && !ctrl) {
            change({ ...view, x: view.x - deltaX / scale, y: view.y - deltaY / scale });
            return;
        }
        if (gesture.kind !== "wheel") return;
        // A clear mouse notch is one step even during a fast spin. Throttle only ambiguous
        // fragments, which some mice emit more than once for a single notch.
        const now = performance.now();
        if (!notch && now - wheelStepTime < WHEEL_STEP_MS) return;
        wheelStepTime = now;
        const direction = -Math.sign(deltaY);
        if (!direction) return;
        const point = { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
        const factor = direction > 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR;
        const next = zoomAt(view, point, factor, levelZoom(minimumLevel(), ratio()), 4);
        if (next.zoom !== view.zoom) change(next, true);
    }
    surface.addEventListener(
        "wheel",
        (event) => {
            if (!view || !canStart() || drag || !event.cancelable) return;
            event.preventDefault();
            const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? geometry().rect.height : 1;
            const { ctrlKey: ctrl, clientX, clientY } = event;
            const kind = wheelKind(event);
            const smooth =
                ctrl && event.deltaMode === 0 && Math.abs(event.wheelDeltaY) < 40 && Math.abs(event.deltaY) < 40;
            const sample = {
                deltaX: event.deltaX * unit,
                deltaY: event.deltaY * unit,
                ctrl,
                clientX,
                clientY,
                notch: kind === "wheel",
            };
            const now = performance.now();
            if (!gesture || now - wheelTime > GESTURE_MS || gesture.ctrl !== ctrl) {
                clearTimeout(notchTimer);
                gesture = { kind, ctrl, held: null, smooth };
            }
            wheelTime = now;
            if (gesture.kind === null) {
                if (!gesture.held) {
                    gesture.held = sample;
                    const waiting = gesture;
                    notchTimer = setTimeout(() => {
                        if (gesture !== waiting || drag || !canStart()) return;
                        gesture.kind = "wheel";
                        gesture.held = null;
                        applyWheel(sample);
                    }, NOTCH_MS);
                    return;
                }
                // A second event this soon: fingers on a trackpad, not a wheel notch.
                clearTimeout(notchTimer);
                gesture.kind = "pad";
                applyWheel(gesture.held);
                gesture.held = null;
            }
            applyWheel(sample);
        },
        { passive: false },
    );
    surface.addEventListener("pointerdown", (event) => {
        suppressClick = false;
        if (!view || drag || !canStart()) return;
        const left = event.button === 0 && canPan(event);
        if (event.button !== 1 && !left) return;
        suppressAux = false;
        const { scale } = geometry();
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, view: { ...view }, scale, left };
        // A left press is still a plain click (it clears the selection) until the pointer moves.
        if (left) return;
        event.preventDefault(); // Disable middle-button browser autoscroll.
        grab();
        onChange({ ...view });
    });
    function grab() {
        drag.moved = true;
        interacting = true;
        surface.classList.add("camera-panning");
        surface.setPointerCapture(drag.id);
    }
    surface.addEventListener("pointermove", (event) => {
        if (!drag) {
            // Hand cursor where a left drag would move the view.
            if (event.pointerType === "mouse")
                surface.classList.toggle("camera-pannable", Boolean(view) && canStart() && canPan(event));
            return;
        }
        if (event.pointerId !== drag.id) return;
        if (!(event.buttons & (drag.left ? 1 : 4))) {
            finish();
            return;
        }
        const dx = event.clientX - drag.x,
            dy = event.clientY - drag.y;
        if (drag.left) {
            if (!drag.moved) {
                if (Math.hypot(dx, dy) < 4) return;
                grab();
                suppressClick = true;
            }
        } else {
            if (!suppressAux && Math.hypot(dx, dy) < 3) return;
            suppressAux = true;
        }
        change({ ...view, x: drag.view.x + dx / drag.scale, y: drag.view.y + dy / drag.scale });
    });
    // The click that ends a left drag must not clear the category selection.
    surface.addEventListener(
        "click",
        (event) => {
            if (!suppressClick) return;
            suppressClick = false;
            event.preventDefault();
            event.stopPropagation();
        },
        true,
    );
    function finish() {
        if (!drag) return;
        const id = drag.id;
        drag = null;
        interacting = false;
        surface.classList.remove("camera-panning");
        if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
    }
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
        surface.addEventListener(name, (event) => {
            if (event.pointerId === drag?.id) finish();
        });
    window.addEventListener("blur", finish);
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) finish();
    });
    surface.addEventListener(
        "auxclick",
        (event) => {
            if (event.button !== 1 || !suppressAux) return;
            event.preventDefault();
            event.stopPropagation();
            suppressAux = false;
        },
        true,
    );
    return {
        get sessionView() {
            if (!manual || !view) return null;
            return {
                centerX: (canvas.offsetWidth / 2 - view.x) / view.zoom,
                centerY: (canvas.offsetHeight / 2 - view.y) / view.zoom,
                zoom: view.zoom,
            };
        },
        restore(saved) {
            restored = saved;
            manual = false;
            cancelAnimationFrame(glide);
            glide = 0;
            world.classList.remove("camera-controlled", "camera-zooming", "camera-smooth-zooming");
        },
        // `next` shows the whole city; `bounds` is the city's box in world coordinates.
        fit(next, bounds) {
            if (!manual) fitZoom = next.zoom;
            city = bounds;
            viewportSize = { width: canvas.offsetWidth, height: canvas.offsetHeight };
            // Keep a manual view inside the city bounds, which may have changed since the last draw.
            const lowest = levelZoom(minimumLevel(), ratio());
            if (restored) {
                const zoom = clamp(restored.zoom, lowest, 4);
                view = {
                    x: canvas.offsetWidth / 2 - restored.centerX * zoom,
                    y: canvas.offsetHeight / 2 - restored.centerY * zoom,
                    zoom,
                };
                manual = true;
                world.classList.add("camera-controlled");
                restored = null;
            }
            view = snap(manual ? contain({ ...view, zoom: Math.max(view.zoom, lowest) }) : next);
            apply();
            return { ...view };
        },
        resize() {
            if (!view) {
                viewportSize = { width: canvas.offsetWidth, height: canvas.offsetHeight };
                return;
            }
            const centerX = (viewportSize.width / 2 - view.x) / view.zoom;
            const centerY = (viewportSize.height / 2 - view.y) / view.zoom;
            viewportSize = { width: canvas.offsetWidth, height: canvas.offsetHeight };
            view = snap(
                contain({
                    x: viewportSize.width / 2 - centerX * view.zoom,
                    y: viewportSize.height / 2 - centerY * view.zoom,
                    zoom: view.zoom,
                }),
            );
            // A later city redraw calls fit(); keep its newly computed fit zoom from changing
            // the scale the user already saw when the window was resized.
            manual = true;
            world.classList.add("camera-controlled");
            apply();
            return { ...view };
        },
        // Editor placement may temporarily show more empty ground than a manual pan would.
        reveal(bounds, obstacles) {
            if (!view) return;
            const width = bounds.right - bounds.left;
            const height = bounds.bottom - bounds.top;
            if (!(width > 0 && height > 0)) return;
            const { rect, scale } = geometry();
            const gap = 12;
            const viewport = {
                left: rect.left + gap,
                right: rect.right - gap,
                top: rect.top + gap,
                bottom: rect.bottom - gap,
            };
            const rooms = obstacles.reduce(
                (available, obstacle) =>
                    available.flatMap((room) =>
                        spaceAround(room, {
                            left: obstacle.left - gap,
                            right: obstacle.right + gap,
                            top: obstacle.top - gap,
                            bottom: obstacle.bottom + gap,
                        }).filter((space) => space.right > space.left && space.bottom > space.top),
                    ),
                [viewport],
            );
            const x = (bounds.left + bounds.right) / 2;
            const y = (bounds.top + bounds.bottom) / 2;
            let best;
            for (const room of rooms) {
                const shrink = Math.min(1, (room.right - room.left) / width, (room.bottom - room.top) / height);
                const halfWidth = (width * shrink) / 2;
                const halfHeight = (height * shrink) / 2;
                const left = clamp(x, room.left + halfWidth, room.right - halfWidth);
                const top = clamp(y, room.top + halfHeight, room.bottom - halfHeight);
                const distance = Math.hypot(left - x, top - y);
                if (!best || shrink > best.shrink || (shrink === best.shrink && distance < best.distance))
                    best = { left, top, shrink, distance };
            }
            if (!best) return;
            const moving =
                frame ||
                glide ||
                world.classList.contains("camera-zooming") ||
                world.classList.contains("camera-smooth-zooming");
            if (!moving && best.shrink === 1 && best.distance < 1) return;

            const drawn = new DOMMatrixReadOnly(getComputedStyle(world).transform);
            cancelAnimationFrame(frame);
            cancelAnimationFrame(glide);
            frame = 0;
            glide = 0;
            manual = true;
            world.classList.add("camera-controlled");
            world.classList.remove("camera-zooming", "camera-smooth-zooming");
            view = snap({
                x: (best.left - rect.left - (x - rect.left) * best.shrink) / scale + drawn.e * best.shrink,
                y: (best.top - rect.top - (y - rect.top) * best.shrink) / scale + drawn.f * best.shrink,
                zoom: drawn.a * best.shrink,
            });
            paint();
        },
        // Glides to `zoom` (rounded to a crisp level) with the world point `center` at `screen` (canvas
        // coordinates), easing in and out frame by frame. In between, the zoom is not snapped, and the
        // background is repainted a few times a second rather than every frame (it scales along meanwhile).
        // `seconds` is how long the glide takes.
        focus(center, screen, zoom, seconds = GLIDE_SECONDS) {
            if (!view) return;
            cancelAnimationFrame(glide);
            const from = { ...view };
            const r = ratio();
            const endZoom = levelZoom(levelIndex(zoom, r), r);
            const to = snap(
                contain({ x: screen.x - center.x * endZoom, y: screen.y - center.y * endZoom, zoom: endZoom }),
            );
            // The world points at `screen` at the start and the end; the glide moves between them.
            const fromCenter = { x: (screen.x - from.x) / from.zoom, y: (screen.y - from.y) / from.zoom };
            const toCenter = { x: (screen.x - to.x) / to.zoom, y: (screen.y - to.y) / to.zoom };
            manual = true;
            world.classList.add("camera-controlled");
            world.classList.remove("camera-zooming", "camera-smooth-zooming");
            const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            const start = performance.now();
            let notified = start;
            const step = (now) => {
                const t = reduced ? 1 : Math.min(1, (now - start) / (seconds * 1000));
                const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
                if (t < 1) {
                    const z = from.zoom * (to.zoom / from.zoom) ** eased; // even steps when zooming in or out
                    const cx = fromCenter.x + (toCenter.x - fromCenter.x) * eased;
                    const cy = fromCenter.y + (toCenter.y - fromCenter.y) * eased;
                    view = { x: screen.x - cx * z, y: screen.y - cy * z, zoom: z };
                } else view = to;
                apply();
                if (t === 1 || now - notified > 150) {
                    notified = now;
                    onChange({ ...view });
                }
                glide = t < 1 ? requestAnimationFrame(step) : 0;
            };
            glide = requestAnimationFrame(step);
        },
        pixelRatio: ratio,
        isInteracting: () => interacting,
    };
}
