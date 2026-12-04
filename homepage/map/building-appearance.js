// Cache the solid building silhouette; translucent shadows are not hover targets.
const appearances = new Map();
const visualBounds = new WeakMap();
let shapeSheet;
let shapeSequence = 0;

function shareHitShape(hitShape) {
    if (!shapeSheet) {
        const style = document.createElement("style");
        style.dataset.buildingHitShapes = "true";
        document.head.append(style);
        shapeSheet = style.sheet;
    }
    const className = `building-hit-shape-${++shapeSequence}`;
    shapeSheet.insertRule(
        `.${className} { clip-path: ${hitShape}; pointer-events: auto; }`,
        shapeSheet.cssRules.length,
    );
    return className;
}

export function buildingVisualBounds(image) {
    return visualBounds.get(image) ?? { left: 0, right: 1, top: 0, bottom: 1 };
}

export function highlightedBuildingBounds(link, anchor = link.getBoundingClientRect()) {
    const image = link.querySelector(".building-image");
    const bounds = buildingVisualBounds(image);
    const style = getComputedStyle(link);
    const grow = Number.parseFloat(style.getPropertyValue("--hover-grow"));
    const rise = Number.parseFloat(style.getPropertyValue("--hover-rise"));
    const scale = anchor.height / (image.naturalHeight || anchor.height || 1);
    const width = anchor.width * grow;
    const height = anchor.height * grow;
    const left = anchor.left + (anchor.width - width) / 2;
    const top = anchor.bottom - height - rise * scale;
    return {
        left: Math.min(anchor.left + bounds.left * anchor.width, left + bounds.left * width),
        right: Math.max(anchor.left + bounds.right * anchor.width, left + bounds.right * width),
        top: Math.min(anchor.top + bounds.top * anchor.height, top + bounds.top * height),
        bottom: Math.max(anchor.top + bounds.bottom * anchor.height, top + bounds.bottom * height),
    };
}

async function readAppearance(image) {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const left = [];
    const right = [];
    let minX = canvas.width,
        maxX = 0,
        minY = canvas.height,
        maxY = 0;
    const point = (x, y) => `${(x / canvas.width) * 100}% ${(y / canvas.height) * 100}%`;
    for (let y = 0; y < canvas.height; y++) {
        let first = -1;
        let last = -1;
        for (let x = 0; x < canvas.width; x++) {
            const i = (y * canvas.width + x) * 4;
            if (data[i + 3] < 128) continue;
            // Use the same solid silhouette for popup spacing and hit testing.
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x + 1);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y + 1);
            if (first === -1) first = x;
            last = x;
        }
        if (first === -1) continue;
        left.push(point(first, y), point(first, y + 1));
        right.push(point(last + 1, y), point(last + 1, y + 1));
    }
    if (!left.length) throw new Error("건물 윤곽을 찾을 수 없습니다.");
    return {
        className: shareHitShape(`polygon(${[...left, ...right.reverse()].join(",")})`),
        bounds: {
            left: minX / canvas.width,
            right: maxX / canvas.width,
            top: minY / canvas.height,
            bottom: maxY / canvas.height,
        },
    };
}

export async function prepareBuildingAppearance(image, hitArea) {
    let appearance = appearances.get(image.src);
    if (!appearance) {
        appearance = readAppearance(image);
        appearances.set(image.src, appearance);
    }
    try {
        const { className, bounds } = await appearance;
        visualBounds.set(image, bounds);
        hitArea.classList.add(className);
    } catch (error) {
        appearances.delete(image.src);
        throw error;
    }
}

// Load the prepared wall mask paired with this exact asset.
export function applyPreparedWallMask(image, tint, light) {
    const maskPath = `../assets/wall-mask-buildings/wall-mask-${image.src.split("/").pop()}`;
    const maskUrl = `url("${maskPath}")`;
    for (const layer of [tint, light]) {
        layer.style.setProperty("--wall-mask", maskUrl);
        layer.style.setProperty("-webkit-mask-image", maskUrl);
    }
}
