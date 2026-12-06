import { createDemoData, withoutDemoData } from "../demo/seed-data.js";
import { currentColorMode, siteIconUrlForPage } from "../shared/site-icons.js";
import { webUrl } from "../shared/validation.js";
import { BookmarkDB } from "./bookmark.js";
import { CategoryDB, GENERAL_CATEGORY_NAME, generalCategoryFirst, isGeneralCategory } from "./category.js";
import { createChromeBookmarkWriter, createChromeCategoryRenamer, reconcileChromeFolders } from "./chrome-bookmarks.js";
import { SearchHistoryDB } from "./search-history.js";
import { DEFAULT_SETTINGS, SettingsDB } from "./settings.js";
import { storage, subscribeStorage, withWriteLock } from "./storage.js";

const BOOKMARK_DB_KEY = "webprg-bookmarkmap-bookmarks";
const CATEGORY_DB_KEY = "webprg-bookmarkmap-categories";
const DATA_VERSION_KEY = "webprg-bookmarkmap-data-version";
const ICON_BACKFILL_KEY = "webprg-bookmarkmap-icon-backfill-v1";
const SETTINGS_DB_KEY = "webprg-bookmarkmap-settings";
const SEARCH_HISTORY_DB_KEY = "webprg-bookmarkmap-search-history";

function fillMissingBookmarkIcons(savedBookmarks) {
    let updatedCount = 0;
    const updatedBookmarks = savedBookmarks.map((bookmark) => {
        if (bookmark.iconUrl) return bookmark;
        const iconUrl = siteIconUrlForPage(bookmark.url);
        if (!iconUrl) return bookmark;
        updatedCount++;
        return { ...bookmark, iconUrl };
    });
    return { updatedBookmarks, updatedCount };
}

function keepOldestBookmarksByUrl(savedBookmarks) {
    const oldestIndexByUrl = new Map();
    for (const [index, bookmark] of savedBookmarks.entries()) {
        if (typeof bookmark.url !== "string") continue;
        const oldestIndex = oldestIndexByUrl.get(bookmark.url);
        const oldest = savedBookmarks[oldestIndex];
        if (
            !oldest ||
            bookmark.savedAt < oldest.savedAt ||
            (bookmark.savedAt === oldest.savedAt && bookmark.id < oldest.id)
        ) {
            oldestIndexByUrl.set(bookmark.url, index);
        }
    }
    return savedBookmarks.filter(
        (bookmark, index) => typeof bookmark.url !== "string" || oldestIndexByUrl.get(bookmark.url) === index,
    );
}

const DATA_MIGRATIONS = [
    {
        version: 1,
        async migrate(versionMissing) {
            const data = await storage.get({
                [BOOKMARK_DB_KEY]: [],
                [ICON_BACKFILL_KEY]: false,
                [SETTINGS_DB_KEY]: null,
            });
            const savedBookmarks = data[BOOKMARK_DB_KEY];
            let updatedBookmarks = savedBookmarks;
            const changes = {};
            if (versionMissing && data[SETTINGS_DB_KEY]?.autoSyncBookmarks !== true) {
                const uniqueBookmarks = keepOldestBookmarksByUrl(savedBookmarks);
                if (uniqueBookmarks.length < savedBookmarks.length) updatedBookmarks = uniqueBookmarks;
            }
            if (siteIconUrlForPage("https://example.com") && data[ICON_BACKFILL_KEY] !== true) {
                const icons = fillMissingBookmarkIcons(updatedBookmarks);
                if (icons.updatedCount) updatedBookmarks = icons.updatedBookmarks;
                changes[ICON_BACKFILL_KEY] = true;
            }
            if (updatedBookmarks !== savedBookmarks) changes[BOOKMARK_DB_KEY] = updatedBookmarks;
            return changes;
        },
    },
    {
        version: 2,
        async migrate() {
            const data = await storage.get({ [SETTINGS_DB_KEY]: null });
            const saved = data[SETTINGS_DB_KEY];
            if (saved?.emptySpaceFill?.mode !== "none") return {};
            return {
                [SETTINGS_DB_KEY]: {
                    ...saved,
                    emptySpaceFill: { ...saved.emptySpaceFill, mode: "color", colorMode: "gradient" },
                },
            };
        },
    },
];

// Run under the common write lock. Each migration returns changes for a single storage write.
async function migrateData() {
    if (DATA_MIGRATIONS.some(({ version }, index) => version !== index + 1)) {
        throw new Error("데이터 마이그레이션 버전은 1부터 순서대로 이어져야 합니다.");
    }
    const { [DATA_VERSION_KEY]: savedVersion } = await storage.get([DATA_VERSION_KEY]);
    for (const { version, migrate } of DATA_MIGRATIONS) {
        if (version <= (savedVersion ?? 0)) continue;
        const changes = await migrate(savedVersion === undefined);
        await storage.set({ ...changes, [DATA_VERSION_KEY]: version });
    }
}

export async function backfillMissingBookmarkIcons() {
    await ready;
    if (!siteIconUrlForPage("https://example.com")) return 0;

    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [] });
        const { updatedBookmarks, updatedCount } = fillMissingBookmarkIcons(data[BOOKMARK_DB_KEY]);
        if (updatedCount) await storage.set({ [BOOKMARK_DB_KEY]: updatedBookmarks });
        return updatedCount;
    });
}

function assignUncategorized(data) {
    const savedCategories = data[CATEGORY_DB_KEY];
    const general = savedCategories.find(isGeneralCategory);
    if (!general) return false;
    const known = new Set(savedCategories.map((category) => String(category.id)));
    let changed = false;
    for (const bookmark of data[BOOKMARK_DB_KEY]) {
        if (known.has(String(bookmark.category))) continue;
        bookmark.category = general.id;
        delete bookmark.cell;
        changed = true;
    }
    return changed;
}

// Seed only a new demo installation; an existing empty array is also user data.
async function initializeData() {
    const existing = await storage.get([BOOKMARK_DB_KEY, CATEGORY_DB_KEY]);
    if (existing[BOOKMARK_DB_KEY] === undefined && existing[CATEGORY_DB_KEY] === undefined) {
        const demo = createDemoData();
        await storage.set({ [BOOKMARK_DB_KEY]: demo.bookmarks, [CATEGORY_DB_KEY]: demo.categories });
    }
    await withWriteLock(async () => {
        await migrateData();
        const data = await storage.get({ [CATEGORY_DB_KEY]: [], [BOOKMARK_DB_KEY]: [] });
        const saved = data[CATEGORY_DB_KEY];
        let general = saved.find(isGeneralCategory);
        if (!general) {
            general = saved.find((category) => category.name === GENERAL_CATEGORY_NAME);
            if (general) general.isGeneral = true;
            else {
                general = {
                    id: crypto.randomUUID(),
                    name: GENERAL_CATEGORY_NAME,
                    createdAt: Date.now(),
                    isGeneral: true,
                };
                saved.push(general);
            }
            await storage.set({ [CATEGORY_DB_KEY]: generalCategoryFirst(saved) });
        } else if (general.name !== GENERAL_CATEGORY_NAME || saved[0] !== general) {
            general.name = GENERAL_CATEGORY_NAME;
            await storage.set({ [CATEGORY_DB_KEY]: generalCategoryFirst(saved) });
        }
        if (assignUncategorized(data)) await storage.set({ [BOOKMARK_DB_KEY]: data[BOOKMARK_DB_KEY] });
    });
}

export const ready = globalThis.navigator?.locks
    ? navigator.locks.request("webprg-bookmarkmap-initialize", initializeData)
    : initializeData();

export const settings = new SettingsDB(SETTINGS_DB_KEY, ready);
export const bookmarks = new BookmarkDB(BOOKMARK_DB_KEY, ready, CATEGORY_DB_KEY, createChromeBookmarkWriter(settings));
export const categories = new CategoryDB(
    CATEGORY_DB_KEY,
    ready,
    createChromeCategoryRenamer(settings, () => bookmarks.readBookmarks()),
);
export const searchHistory = new SearchHistoryDB(SEARCH_HISTORY_DB_KEY, ready);
Promise.all([bookmarks.ready, categories.ready]).catch(console.error);

// Reset only this extension's data. Keep explicit empty bookmarks so demo data is not seeded again.
export async function resetAllData() {
    await ready;
    return withWriteLock(async () => {
        await storage.set({
            [BOOKMARK_DB_KEY]: [],
            [CATEGORY_DB_KEY]: [
                { id: crypto.randomUUID(), name: GENERAL_CATEGORY_NAME, createdAt: Date.now(), isGeneral: true },
            ],
            [SETTINGS_DB_KEY]: structuredClone(DEFAULT_SETTINGS),
            [SEARCH_HISTORY_DB_KEY]: [],
            [DATA_VERSION_KEY]: 0,
            [ICON_BACKFILL_KEY]: false,
        });
    });
}

export async function importChromeBookmarks({ onboarding = false, liveChanges } = {}) {
    await ready;
    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [], [CATEGORY_DB_KEY]: [], [SETTINGS_DB_KEY]: null });
        if (liveChanges && data[SETTINGS_DB_KEY]?.autoSyncBookmarks !== true) return;
        // Read Chrome under the same lock as outgoing writes so this snapshot includes their new IDs.
        const tree = await globalThis.chrome.bookmarks.getTree();
        const { categories: savedCategories, bookmarks: savedBookmarks } = onboarding
            ? withoutDemoData(data[CATEGORY_DB_KEY], data[BOOKMARK_DB_KEY])
            : { categories: data[CATEGORY_DB_KEY], bookmarks: data[BOOKMARK_DB_KEY] };
        const general = savedCategories.find(isGeneralCategory);
        if (!general) throw new Error("기본 카테고리를 찾지 못했습니다. 새로고침 후 다시 시도해 주세요.");
        // `chromeId` links a bookmark to the Chrome bookmark it came from, so that deleting it
        // in Chrome deletes it here. Unlinked extension bookmarks are kept.
        const linked = new Map(savedBookmarks.filter((item) => item.chromeId).map((item) => [item.chromeId, item]));
        const inChrome = new Set();
        // User folders directly inside Chrome's system containers correspond to map categories.
        const nodes = tree.flatMap((root) => (root.children ?? []).flatMap((container) => container.children ?? []));
        const folders = reconcileChromeFolders(
            nodes.filter((node) => node.url === undefined),
            savedCategories,
        );
        const result = { bookmarks: 0, categories: folders.created, duplicates: 0, skipped: 0, removed: 0 };
        let changed = folders.changed;
        const unlinked = [];

        function updateLinked(bookmark, node, url, category, moved, renamedFrom) {
            const updates = liveChanges?.changed.get(node.id);
            const name = node.title?.trim() || url.hostname;
            if (updates?.title !== undefined && bookmark.name !== name) {
                bookmark.name = name;
                changed = true;
            }
            if (updates?.url !== undefined && bookmark.url !== url.href) {
                bookmark.url = url.href;
                bookmark.iconUrl = siteIconUrlForPage(url.href);
                changed = true;
            }
            const categorySplit = renamedFrom !== undefined && bookmark.category === renamedFrom;
            if ((moved || categorySplit) && bookmark.category !== category.id) {
                bookmark.category = category.id;
                delete bookmark.cell;
                changed = true;
            }
        }

        function collect(node, category, ancestorMoved = false, renamedFrom) {
            const moved = ancestorMoved || liveChanges?.moved.has(node.id);
            if (node.url !== undefined) {
                inChrome.add(node.id);
                const url = webUrl(node.url);
                if (!url) {
                    result.skipped++;
                    return;
                }
                const connected = linked.get(node.id);
                if (connected) {
                    updateLinked(connected, node, url, category, moved, renamedFrom);
                    result.duplicates++;
                } else unlinked.push({ node, category, url });
            } else {
                for (const child of node.children ?? []) collect(child, category, moved, renamedFrom);
            }
        }

        for (const node of nodes) {
            const category = folders.byFolder.get(node.id) ?? general;
            const previousId = folders.previousFolders.get(node.id)?.id;
            collect(node, category, false, previousId === category.id ? undefined : previousId);
        }
        // Compare unlinked URLs after applying edits to linked bookmarks in the same snapshot.
        const byUrl = new Map(savedBookmarks.map((bookmark) => [webUrl(bookmark.url)?.href ?? bookmark.url, bookmark]));
        for (const { node, category, url } of unlinked) {
            const existing = byUrl.get(url.href);
            if (existing) {
                // Link bookmarks imported before `chromeId` existed (same address).
                if (!existing.chromeId) {
                    existing.chromeId = node.id;
                    changed = true;
                }
                result.duplicates++;
                continue;
            }
            const iconUrl = siteIconUrlForPage(url.href);
            const added = {
                id: crypto.randomUUID(),
                chromeId: node.id,
                url: url.href,
                name: node.title?.trim() || url.hostname,
                category: category.id,
                savedAt: node.dateAdded ?? Date.now(),
                savedColorMode: currentColorMode(),
                lastVisitedAt: Date.now(),
                clickCount: 0,
                isNew: true,
                ...(iconUrl ? { iconUrl } : {}),
            };
            savedBookmarks.push(added);
            byUrl.set(url.href, added);
            result.bookmarks++;
        }
        const kept = savedBookmarks.filter((bookmark) => !bookmark.chromeId || inChrome.has(bookmark.chromeId));
        result.removed = savedBookmarks.length - kept.length;
        if (onboarding || result.bookmarks || result.categories || result.removed || changed) {
            await storage.set({
                [CATEGORY_DB_KEY]: generalCategoryFirst(savedCategories),
                [BOOKMARK_DB_KEY]: kept,
                ...(onboarding ? { [SETTINGS_DB_KEY]: { ...data[SETTINGS_DB_KEY], autoSyncBookmarks: true } } : {}),
            });
        }
        return result;
    });
}

// Saves planned map positions (category `area`, bookmark `cell`) in one write so
// both arrays stay in step. Only the given ids change; other fields are kept.
export async function saveLayout(areas, cells) {
    await ready;
    return withWriteLock(async () => {
        await ready;
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [], [CATEGORY_DB_KEY]: [] });
        const savedCategories = data[CATEGORY_DB_KEY].map((category) =>
            areas.has(category.id) ? { ...category, area: areas.get(category.id) } : category,
        );
        const savedBookmarks = data[BOOKMARK_DB_KEY].map((bookmark) =>
            cells.has(bookmark.id) ? { ...bookmark, cell: cells.get(bookmark.id) } : bookmark,
        );
        await storage.set({ [BOOKMARK_DB_KEY]: savedBookmarks, [CATEGORY_DB_KEY]: savedCategories });
    });
}

export async function saveCategoryColors(colors) {
    await ready;
    return withWriteLock(async () => {
        await ready;
        const data = await storage.get({ [CATEGORY_DB_KEY]: [] });
        const savedCategories = data[CATEGORY_DB_KEY].map((category) =>
            colors.has(category.id) ? { ...category, color: colors.get(category.id) } : category,
        );
        await storage.set({ [CATEGORY_DB_KEY]: savedCategories });
    });
}

// Saves where a category's name picket was dragged to: an offset {x, y} from the corner of its area,
// so the picket moves along with the land. layout.js falls back to its own spot when that cell is taken.
export async function saveCategoryPicket(id, picket) {
    if (!picket || !Number.isInteger(picket.x) || !Number.isInteger(picket.y) || picket.x < 0 || picket.y < 0)
        throw new TypeError("표지판 위치가 올바르지 않습니다.");
    await ready;
    return withWriteLock(async () => {
        await ready;
        const data = await storage.get({ [CATEGORY_DB_KEY]: [] });
        if (!data[CATEGORY_DB_KEY].some((category) => category.id === id)) return false;
        const savedCategories = data[CATEGORY_DB_KEY].map((category) =>
            category.id === id ? { ...category, picket: { x: picket.x, y: picket.y } } : category,
        );
        await storage.set({ [CATEGORY_DB_KEY]: savedCategories });
        return true;
    });
}

export function subscribe(listener) {
    return subscribeStorage((changes) => {
        if (
            Object.keys(changes).length === 0 ||
            BOOKMARK_DB_KEY in changes ||
            CATEGORY_DB_KEY in changes ||
            SETTINGS_DB_KEY in changes
        )
            listener(changes);
    });
}

export async function updateCity(planner) {
    await ready;
    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [], [CATEGORY_DB_KEY]: [] });
        data[BOOKMARK_DB_KEY] = await bookmarks.readBookmarks();
        const reassigned = assignUncategorized(data);
        const result = planner(generalCategoryFirst(data[CATEGORY_DB_KEY]), data[BOOKMARK_DB_KEY]);
        const { areas, cells } = result.plan.changed;
        const families = result.families ?? new Map();
        if (reassigned || areas.size || cells.size || result.colors.size || families.size) {
            await storage.set({
                [CATEGORY_DB_KEY]: data[CATEGORY_DB_KEY].map((item) => ({
                    ...item,
                    ...(areas.has(item.id) ? { area: areas.get(item.id) } : {}),
                    ...(result.colors.has(item.id) ? { color: result.colors.get(item.id) } : {}),
                    ...(families.has(item.id) ? { buildingFamily: families.get(item.id) } : {}),
                })),
                [BOOKMARK_DB_KEY]: data[BOOKMARK_DB_KEY].map((item) =>
                    cells.has(item.id) ? { ...item, cell: cells.get(item.id) } : item,
                ),
            });
        }
        return { groups: result.plan.groups, total: data[BOOKMARK_DB_KEY].length };
    });
}
// Moves a building on the map. `update(categories, bookmarks)` reads the latest arrays inside
// the write lock and returns the arrays to save, or null to cancel (for example when another
// tab changed the layout since the drag started). Both arrays are saved in one write.
export async function moveBookmark(update) {
    await ready;
    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [], [CATEGORY_DB_KEY]: [] });
        const next = update(data[CATEGORY_DB_KEY], data[BOOKMARK_DB_KEY]);
        if (!next) return false;
        await storage.set({ [CATEGORY_DB_KEY]: next.categories, [BOOKMARK_DB_KEY]: next.bookmarks });
        return true;
    });
}
export async function deleteCategory(id) {
    await ready;
    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [], [CATEGORY_DB_KEY]: [] });
        if (isGeneralCategory(data[CATEGORY_DB_KEY].find((category) => category.id === id)))
            throw new Error("카테고리 일반은 삭제할 수 없습니다.");
        await storage.set({
            [CATEGORY_DB_KEY]: data[CATEGORY_DB_KEY].filter((item) => item.id !== id),
            [BOOKMARK_DB_KEY]: data[BOOKMARK_DB_KEY].filter((item) => item.category !== id),
        });
    });
}
// Merges a category into another (a category dropped on another in the panel): its bookmarks move to the
// target, which places them anew (their cells belonged to the old area), and the category is removed.
export async function mergeCategory(fromId, toId) {
    await ready;
    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [], [CATEGORY_DB_KEY]: [] });
        const from = data[CATEGORY_DB_KEY].find((category) => category.id === fromId);
        const to = data[CATEGORY_DB_KEY].find((category) => category.id === toId);
        if (!from || !to || fromId === toId) throw new Error("카테고리가 바뀌었습니다. 다시 시도해 주세요.");
        if (isGeneralCategory(from)) throw new Error("카테고리 일반은 다른 카테고리로 병합할 수 없습니다.");
        const bookmarks = data[BOOKMARK_DB_KEY].map((item) => {
            if (item.category !== fromId) return item;
            const { cell: _cell, ...rest } = item;
            return { ...rest, category: toId };
        });
        await storage.set({
            [CATEGORY_DB_KEY]: data[CATEGORY_DB_KEY].filter((item) => item.id !== fromId),
            [BOOKMARK_DB_KEY]: bookmarks,
        });
        return { from, to };
    });
}
// A page re-entry acknowledges only bookmarks saved before that entry.
export async function dismissNewBefore(time) {
    await ready;
    return withWriteLock(async () => {
        const data = await storage.get({ [BOOKMARK_DB_KEY]: [] });
        if (!data[BOOKMARK_DB_KEY].some((item) => item.isNew && item.savedAt < time)) return;
        await storage.set({
            [BOOKMARK_DB_KEY]: data[BOOKMARK_DB_KEY].map((item) =>
                item.isNew && item.savedAt < time ? { ...item, isNew: false } : item,
            ),
        });
    });
}
