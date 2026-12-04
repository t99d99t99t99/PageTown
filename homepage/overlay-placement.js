export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Left, right, above, and below. Corner space can belong to two strips.
export function spaceAround(room, obstacle) {
    return [
        { ...room, right: Math.min(room.right, obstacle.left) },
        { ...room, left: Math.max(room.left, obstacle.right) },
        { ...room, bottom: Math.min(room.bottom, obstacle.top) },
        { ...room, top: Math.max(room.top, obstacle.bottom) },
    ];
}

export function visibleMapOverlays() {
    return [...document.querySelectorAll("[data-map-overlay]:not([hidden])")]
        .filter((element) => getComputedStyle(element).visibility === "visible")
        .map((element) => element.getBoundingClientRect())
        .filter(({ width, height }) => width && height);
}
