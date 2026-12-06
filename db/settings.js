import { storage, withWriteLock } from "./storage.js";

// Map look settings shown in the settings panel. One object under one key; fields the panel adds
// later go next to these. Missing or unknown values fall back to the defaults below.
export const DECORATION_DENSITIES = ["low", "normal", "high"];
// "칸 여백": how many land cells each building gets (layout.js `SPACINGS`).
export const LAND_SPACINGS = ["tight", "normal", "wide"];
export const PICKET_SIZE_RANGE = Object.freeze({ min: 50, max: 150, step: 10 });
export const UI_SCALES = Object.freeze([0.5, 0.8, 1, 1.2, 1.5]);
// Ground kinds under "타일" (homepage/map/background.js).
export const TILE_KINDS = ["dirt", "grass", "water", "mixed"];
export const DEFAULT_EMPTY_SPACE_FILL = Object.freeze({
    mode: "none",
    colorMode: "solid",
    solidColor: "#d7e9c8",
    gradientStart: "#d7e9c8",
    gradientEnd: "#b7d6f2",
    angle: 90,
    photoDataUrl: "",
    tileKind: "dirt",
});
// Every app the Google Service launcher can show, in the order "추가 앱" lists them. The launcher
// shows nine of them; the first nine are the default.
export const GOOGLE_LAUNCHER_APPS = Object.freeze([
    "account",
    "search",
    "maps",
    "play",
    "news",
    "gmail",
    "drive",
    "meet",
    "contacts",
    "youtube",
    "gemini",
    "calendar",
    "photos",
    "translate",
    "vids",
    "sheets",
    "docs",
    "slides",
    "one",
    "shopping",
    "store",
    "finance",
    "keep",
    "ad-center",
    "classroom",
    "chat",
    "earth",
]);
export const GOOGLE_LAUNCHER_SIZE = 9;
export const WIDGET_TYPES = Object.freeze([
    "date",
    "clock",
    "recent",
    "horoscope",
    "weather",
    "stock",
    "youtube",
    "youtubePlayer",
]);
export const WIDGET_LIMIT = 20;
export const DEFAULT_SETTINGS = Object.freeze({
    uiAccentMode: "auto",
    uiAccentColor: "#5b7586",
    decorationDensity: "normal",
    landSpacing: "normal",
    picketSize: 100,
    uiScale: 1,
    siteIconScale: 1,
    cityAnimation: true,
    openInNewTab: true,
    webSearchEnabled: true,
    autoSyncBookmarks: false,
    emptySpaceFill: DEFAULT_EMPTY_SPACE_FILL,
    googleLauncher: Object.freeze(GOOGLE_LAUNCHER_APPS.slice(0, GOOGLE_LAUNCHER_SIZE)),
    widgets: Object.freeze([]),
});

const gridCell = (value) => Number.isInteger(value) && value >= 0 && value <= 200;
const widgetOptions = (value) =>
    value === undefined ||
    (value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.values(value).every((item) => typeof item === "string" && item.length <= 500));
const isWidget = (value) =>
    value &&
    typeof value === "object" &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    value.id.length <= 64 &&
    WIDGET_TYPES.includes(value.type) &&
    gridCell(value.x) &&
    gridCell(value.y) &&
    widgetOptions(value.options);

const hexColor = (value) => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
const fillValidators = {
    mode: (value) => ["none", "color", "photo", "tile"].includes(value),
    colorMode: (value) => ["solid", "gradient"].includes(value),
    solidColor: hexColor,
    gradientStart: hexColor,
    gradientEnd: hexColor,
    angle: (value) => Number.isInteger(value) && value >= 0 && value <= 360,
    tileKind: (value) => TILE_KINDS.includes(value),
    photoDataUrl: (value) =>
        typeof value === "string" &&
        (value === "" || /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)),
};

const validators = {
    uiAccentMode: (value) => ["auto", "manual"].includes(value),
    uiAccentColor: hexColor,
    googleLauncher: (value) =>
        Array.isArray(value) &&
        value.length === GOOGLE_LAUNCHER_SIZE &&
        new Set(value).size === GOOGLE_LAUNCHER_SIZE &&
        value.every((id) => GOOGLE_LAUNCHER_APPS.includes(id)),
    widgets: (value) =>
        Array.isArray(value) &&
        value.length <= WIDGET_LIMIT &&
        value.every(isWidget) &&
        new Set(value.map((widget) => widget.id)).size === value.length,
    decorationDensity: (value) => DECORATION_DENSITIES.includes(value),
    landSpacing: (value) => LAND_SPACINGS.includes(value),
    picketSize: (value) =>
        Number.isInteger(value) &&
        value >= PICKET_SIZE_RANGE.min &&
        value <= PICKET_SIZE_RANGE.max &&
        (value - PICKET_SIZE_RANGE.min) % PICKET_SIZE_RANGE.step === 0,
    uiScale: (value) => UI_SCALES.includes(value),
    siteIconScale: (value) => UI_SCALES.includes(value),
    cityAnimation: (value) => typeof value === "boolean",
    openInNewTab: (value) => typeof value === "boolean",
    webSearchEnabled: (value) => typeof value === "boolean",
    autoSyncBookmarks: (value) => typeof value === "boolean",
    emptySpaceFill: (value) =>
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        Object.entries(value).every(([field, item]) => fillValidators[field]?.(item)) &&
        Object.keys(fillValidators).every((field) => fillValidators[field](value[field])),
};

// A fill saved before `tileKind` existed reads as the default dirt tiles.
function withFillDefaults(value) {
    return value && typeof value === "object" && !Array.isArray(value) && !("tileKind" in value)
        ? { ...value, tileKind: DEFAULT_EMPTY_SPACE_FILL.tileKind }
        : value;
}

function withDefaults(saved) {
    const settings = { ...DEFAULT_SETTINGS, emptySpaceFill: { ...DEFAULT_EMPTY_SPACE_FILL } };
    if (saved && typeof saved === "object") {
        const fields = { ...saved, emptySpaceFill: withFillDefaults(saved.emptySpaceFill) };
        for (const [field, valid] of Object.entries(validators))
            if (valid(fields[field]))
                settings[field] = field === "emptySpaceFill" ? { ...fields[field] } : fields[field];
    }
    return settings;
}

export class SettingsDB {
    constructor(_key, initialized = Promise.resolve()) {
        this.key = _key;
        this.ready = initialized;
    }

    async get() {
        await this.ready;
        const data = await storage.get({ [this.key]: null });
        return withDefaults(data[this.key]);
    }

    async getChromeBookmarkSyncChoice() {
        await this.ready;
        const data = await storage.get({ [this.key]: null });
        const value = data[this.key]?.autoSyncBookmarks;
        return typeof value === "boolean" ? value : null;
    }

    // Saves the given fields (other saved fields stay) and returns the full settings.
    async edit(changes) {
        await this.ready;
        for (const [field, value] of Object.entries(changes ?? {})) {
            if (!validators[field]) throw new TypeError(`알 수 없는 설정입니다: ${field}`);
            if (!validators[field](value)) throw new TypeError(`올바르지 않은 설정값입니다: ${field}`);
        }
        return withWriteLock(async () => {
            const data = await storage.get({ [this.key]: null });
            const saved = data[this.key] && typeof data[this.key] === "object" ? data[this.key] : {};
            const next = { ...saved, ...changes };
            await storage.set({ [this.key]: next });
            return withDefaults(next);
        });
    }
}
