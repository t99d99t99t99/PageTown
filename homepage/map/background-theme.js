import { planBackground } from "./background.js";
import { paintFill } from "./background-renderer.js";

const FALLBACK_ACCENT = "#405461";
const SAMPLE_WIDTH = 128;
const SAMPLE_HEIGHT = 72;
const HUE_BINS = 24;
const revisions = new WeakMap();
let cachedFill;
let cachedSample;

function rgbFromHex(hex) {
    return hex.match(/[\da-f]{2}/gi).map((part) => Number.parseInt(part, 16));
}

function hexFromRgb(rgb) {
    return `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(hex) {
    const linear = rgbFromHex(hex).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(first, second) {
    const a = luminance(first);
    const b = luminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function hslFromRgb([red, green, blue]) {
    const [r, g, b] = [red, green, blue].map((channel) => channel / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const lightness = (max + min) / 2;
    const saturation = delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0;
    let hue = 0;
    if (delta) {
        if (max === r) hue = ((g - b) / delta) % 6;
        else if (max === g) hue = (b - r) / delta + 2;
        else hue = (r - g) / delta + 4;
    }
    return { hue: (hue * 60 + 360) % 360, saturation, lightness };
}

function hexFromHsl({ hue, saturation, lightness }) {
    const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
    const section = hue / 60;
    const secondary = chroma * (1 - Math.abs((section % 2) - 1));
    const offset = lightness - chroma / 2;
    const channels =
        section < 1
            ? [chroma, secondary, 0]
            : section < 2
              ? [secondary, chroma, 0]
              : section < 3
                ? [0, chroma, secondary]
                : section < 4
                  ? [0, secondary, chroma]
                  : section < 5
                    ? [secondary, 0, chroma]
                    : [chroma, 0, secondary];
    return hexFromRgb(channels.map((channel) => (channel + offset) * 255));
}

export function themeTokensFromHex(hex) {
    if (!/^#[\da-f]{6}$/i.test(hex ?? "")) hex = FALLBACK_ACCENT;
    const sourceHsl = hslFromRgb(rgbFromHex(hex));
    const softHsl = {
        ...sourceHsl,
        saturation: Math.min(sourceHsl.saturation, 0.55),
        lightness: Math.max(sourceHsl.lightness, 0.78),
    };
    let action = hexFromHsl(softHsl);
    // Keep the soft tint visible against a white panel, including near-white input colors.
    while (contrast(action, "#ffffff") < 1.5 && softHsl.lightness > 0.05) {
        softHsl.lightness = Math.max(0, softHsl.lightness - 0.02);
        action = hexFromHsl(softHsl);
    }
    const strongHsl = { ...sourceHsl };
    let strong = hex.toLowerCase();
    // Final actions, toasts, colored widgets, text and focus outlines use a depth readable with white.
    while (contrast(strong, "#ffffff") < 4.6 && strongHsl.lightness > 0.02) {
        strongHsl.lightness = Math.max(0, strongHsl.lightness - 0.02);
        strong = hexFromHsl(strongHsl);
    }
    return {
        action,
        actionContent: contrast(action, "#000000") >= contrast(action, "#ffffff") ? "#000000" : "#ffffff",
        strong,
    };
}

function createCanvas(width = SAMPLE_WIDTH, height = SAMPLE_HEIGHT) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("Could not analyze the background image."));
        image.src = src;
    });
}

function representativeColor(samples) {
    const bins = Array.from({ length: HUE_BINS }, () => ({ count: 0, saturation: 0, red: 0, green: 0, blue: 0 }));
    let total = 0;
    let possible = 0;
    let neutralRed = 0;
    let neutralGreen = 0;
    let neutralBlue = 0;
    for (const { data, weight } of samples) {
        possible += (data.length / 4) * weight;
        for (let i = 0; i < data.length; i += 4) {
            const alpha = data[i + 3] / 255;
            if (alpha < 0.5) continue;
            const pixelWeight = weight * alpha;
            const rgb = [data[i], data[i + 1], data[i + 2]];
            const hsl = hslFromRgb(rgb);
            total += pixelWeight;
            neutralRed += rgb[0] * pixelWeight;
            neutralGreen += rgb[1] * pixelWeight;
            neutralBlue += rgb[2] * pixelWeight;
            if (hsl.saturation < 0.14 || hsl.lightness < 0.08 || hsl.lightness > 0.92) continue;
            const bin = bins[Math.floor((hsl.hue / 360) * HUE_BINS) % HUE_BINS];
            bin.count += pixelWeight;
            bin.saturation += hsl.saturation * pixelWeight;
            bin.red += rgb[0] * pixelWeight;
            bin.green += rgb[1] * pixelWeight;
            bin.blue += rgb[2] * pixelWeight;
        }
    }
    if (total < possible * 0.05) return FALLBACK_ACCENT;
    const eligible = bins.filter((bin) => bin.count >= total * 0.04);
    eligible.sort((a, b) => b.count * (0.3 + b.saturation / b.count) - a.count * (0.3 + a.saturation / a.count));
    const chosen = eligible[0];
    return chosen
        ? hexFromRgb([chosen.red / chosen.count, chosen.green / chosen.count, chosen.blue / chosen.count])
        : hexFromRgb([neutralRed / total, neutralGreen / total, neutralBlue / total]);
}

function canvasSample(canvas, weight = 1) {
    return {
        data: canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height)
            .data,
        weight,
    };
}

async function sampleBackground(fill) {
    if (fill.mode === "none") return FALLBACK_ACCENT;
    if (fill.mode === "color" && fill.colorMode === "solid") return fill.solidColor;
    if (fill.mode === "tile") {
        // Fixed world coordinates keep the chosen color stable while the map pans or zooms.
        const tiles = planBackground(new Set(), { minX: -16, maxX: 15, minY: -16, maxY: 15 }, fill.tileKind);
        const counts = new Map();
        for (const tile of tiles) counts.set(tile.src, (counts.get(tile.src) ?? 0) + 1);
        const samples = await Promise.all(
            [...counts].map(async ([src, weight]) => {
                const image = await loadImage(src);
                const canvas = createCanvas(32, 16);
                canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
                return canvasSample(canvas, weight);
            }),
        );
        return representativeColor(samples);
    }
    const canvas = createCanvas();
    const context = canvas.getContext("2d");
    const photo = fill.mode === "photo" && fill.photoDataUrl ? await loadImage(fill.photoDataUrl) : null;
    if (fill.mode === "photo" && !photo) return FALLBACK_ACCENT;
    paintFill(context, fill, canvas.width, canvas.height, photo);
    return representativeColor([canvasSample(canvas)]);
}

function sameSample(first, second) {
    if (!first || !second || first.mode !== second.mode) return false;
    if (first.mode === "none") return true;
    if (first.mode === "tile") return first.tileKind === second.tileKind;
    if (first.mode === "photo") return first.photoDataUrl === second.photoDataUrl;
    if (first.colorMode !== second.colorMode) return false;
    return first.colorMode === "solid"
        ? first.solidColor === second.solidColor
        : first.gradientStart === second.gradientStart &&
              first.gradientEnd === second.gradientEnd &&
              first.angle === second.angle;
}

function sampledColor(fill) {
    if (!sameSample(fill, cachedFill)) {
        cachedFill = { ...fill };
        const request = sampleBackground(cachedFill).catch((error) => {
            if (cachedSample === request) cachedFill = undefined;
            throw error;
        });
        cachedSample = request;
    }
    return cachedSample;
}

export async function applyBackgroundTheme(settings, root = document.documentElement) {
    const revision = (revisions.get(root) ?? 0) + 1;
    revisions.set(root, revision);
    let sample;
    try {
        sample =
            settings.uiAccentMode === "manual" ? settings.uiAccentColor : await sampledColor(settings.emptySpaceFill);
    } catch (error) {
        console.error(error);
        sample = FALLBACK_ACCENT;
    }
    if (revisions.get(root) !== revision) return;
    const { action, actionContent, strong } = themeTokensFromHex(sample);
    root.style.setProperty("--color-action-bg", action);
    root.style.setProperty("--color-action-content", actionContent);
    root.style.setProperty(
        "--color-action-icon-filter",
        actionContent === "#000000" ? "brightness(0)" : "brightness(0) invert(1)",
    );
    root.style.setProperty("--color-primary", strong);
    root.style.setProperty("--color-primary-content", "#ffffff");
}
