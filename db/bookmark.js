import { buildingDesignById } from "../shared/buildings/building-designs.js";
import { isBookmarkEmoji } from "../shared/emoji/emoji-data.js";
import { currentColorMode, isSiteIconUrl } from "../shared/site-icons.js";
import { bookmarkNameError, webUrl } from "../shared/validation.js";
import { storage, withWriteLock } from "./storage.js";

export class Bookmark {
    constructor(_id, _url, _name, _category, _iconUrl = "", _useEmoji = false, _emoji = "😊") {
        this.id = _id;
        this.url = _url;
        this.name = _name;
        this.category = _category;
        this.savedAt = Date.now();
        this.clickCount = 0;
        this.iconUrl = _iconUrl;
        this.savedColorMode = currentColorMode();
        this.useEmoji = _useEmoji;
        this.emoji = _emoji;
    }
}

export class BookmarkDB {
    constructor(_key, initialized = Promise.resolve(), categoryKey, writeChromeBookmark) {
        this.categoryKey = categoryKey;
        this.key = _key;
        this.writeChromeBookmark = writeChromeBookmark;
        this.bookmarks = [];
        // Wait for the initial read so an early mutation cannot overwrite
        // bookmarks already saved in chrome.storage.local.
        this.ready = initialized
            .then(() => storage.get({ [_key]: [] }))
            .then((data) => {
                this.bookmarks = Array.isArray(data[_key]) ? data[_key] : [];
                return this.bookmarks;
            });
    }

    async get(...args) {
        await this.ready;
        return withWriteLock(async () => {
            await this.readBookmarks();
            return args.length > 0 ? this.bookmarks.find((bookmark) => bookmark.id === args[0]) : this.bookmarks;
        });
    }

    // Call only while holding the common write lock, so backfill cannot overwrite a concurrent edit.
    async readBookmarks() {
        await this.ready;
        const data = await storage.get({ [this.key]: [] });
        this.bookmarks = Array.isArray(data[this.key]) ? data[this.key] : [];
        const mode = currentColorMode();
        let changed = false;
        if (mode) {
            for (const bookmark of this.bookmarks) {
                if (bookmark.savedColorMode === "light" || bookmark.savedColorMode === "dark") continue;
                bookmark.savedColorMode = mode;
                changed = true;
            }
        }
        if (changed) await storage.set({ [this.key]: this.bookmarks });
        return this.bookmarks;
    }

    async findBookmark(id) {
        await this.readBookmarks();
        return this.bookmarks.find((bookmark) => bookmark.id === id);
    }

    async add(newBookmark) {
        await this.ready;
        return withWriteLock(async () => {
            const bookmarks = await this.readBookmarks();
            if (!newBookmark || newBookmark.id == null || !newBookmark.url || !newBookmark.name) {
                throw new TypeError("북마크를 저장하려면 ID, 주소, 이름이 필요합니다.");
            }
            const error = bookmarkNameError(newBookmark.name);
            if (error) throw new Error(error);
            if (!webUrl(newBookmark.url)) throw new Error("http 또는 https 주소를 입력해 주세요.");
            let category;
            if (this.categoryKey) {
                const data = await storage.get({ [this.categoryKey]: [] });
                category = data[this.categoryKey].find((item) => item.id === newBookmark.category);
                if (!category) throw new Error("카테고리가 삭제되었습니다. 다시 선택해 주세요.");
            }

            const bookmark = {
                id: newBookmark.id,
                url: newBookmark.url,
                name: newBookmark.name,
                category: newBookmark.category,
                savedAt: newBookmark.savedAt ?? Date.now(),
                savedColorMode:
                    newBookmark.savedColorMode === "light" || newBookmark.savedColorMode === "dark"
                        ? newBookmark.savedColorMode
                        : currentColorMode(),
                clickCount:
                    Number.isInteger(newBookmark.clickCount) && newBookmark.clickCount >= 0
                        ? newBookmark.clickCount
                        : 0,
            };
            if (newBookmark.buildingDesign !== undefined) {
                if (!buildingDesignById(newBookmark.buildingDesign))
                    throw new Error("건물 디자인을 다시 선택해 주세요.");
                bookmark.buildingDesign = newBookmark.buildingDesign;
            }
            if (newBookmark.iconUrl !== undefined) {
                if (!isSiteIconUrl(newBookmark.iconUrl)) throw new Error("아이콘 주소를 확인해 주세요.");
                bookmark.iconUrl = newBookmark.iconUrl;
            }
            validateEmojiFields(newBookmark);
            bookmark.useEmoji = newBookmark.useEmoji ?? false;
            bookmark.emoji = newBookmark.emoji ?? "😊";
            bookmark.isNew = newBookmark.isNew ?? true;
            const chromeId = await this.writeChromeBookmark?.(bookmark, null, category, bookmarks);
            if (chromeId) bookmark.chromeId = chromeId;
            bookmarks.push(bookmark);
            await storage.set({ [this.key]: bookmarks });
            return bookmark;
        });
    }

    async remove(id) {
        await this.ready;
        return withWriteLock(async () => {
            const bookmark = await this.findBookmark(id);
            if (!bookmark) return false;

            this.bookmarks = this.bookmarks.filter((item) => item.id !== id);
            await storage.set({ [this.key]: this.bookmarks });
            return bookmark;
        });
    }

    async edit(id, changes) {
        await this.ready;
        return withWriteLock(async () => {
            const bookmark = await this.findBookmark(id);
            if (!bookmark) return false;
            if (!changes || typeof changes !== "object") {
                throw new TypeError("북마크 변경 내용이 올바르지 않습니다.");
            }
            validateEmojiFields(changes);

            if (changes.name !== undefined) {
                const error = bookmarkNameError(changes.name);
                if (error) throw new Error(error);
            }
            if (changes.url !== undefined && !webUrl(changes.url))
                throw new Error("http 또는 https 주소를 입력해 주세요.");
            if (changes.iconUrl !== undefined && !isSiteIconUrl(changes.iconUrl))
                throw new Error("아이콘 주소를 확인해 주세요.");
            if (changes.buildingDesign !== undefined && !buildingDesignById(changes.buildingDesign))
                throw new Error("건물 디자인을 다시 선택해 주세요.");
            const syncToChrome =
                this.writeChromeBookmark &&
                ["name", "url", "category"].some(
                    (field) => changes[field] !== undefined && changes[field] !== bookmark[field],
                );
            let category;
            if (this.categoryKey && (changes.category !== undefined || syncToChrome)) {
                const data = await storage.get({ [this.categoryKey]: [] });
                const categoryId = changes.category === undefined ? bookmark.category : changes.category;
                category = data[this.categoryKey].find((item) => item.id === categoryId);
                if (changes.category !== undefined && !category)
                    throw new Error("카테고리가 삭제되었습니다. 다시 선택해 주세요.");
            }
            const next = { ...bookmark };
            // A building's cell belongs to its old category's area; the map assigns a new one.
            if (changes.category !== undefined && changes.category !== bookmark.category) delete next.cell;
            for (const field of [
                "url",
                "name",
                "category",
                "isNew",
                "iconUrl",
                "buildingDesign",
                "useEmoji",
                "emoji",
            ]) {
                if (changes[field] !== undefined) next[field] = changes[field];
            }
            if (syncToChrome) {
                const chromeId = await this.writeChromeBookmark(next, bookmark, category, this.bookmarks);
                if (chromeId) next.chromeId = chromeId;
            }
            const updated = this.bookmarks.map((item) => (item === bookmark ? next : item));
            await storage.set({ [this.key]: updated });
            this.bookmarks = updated;
            return next;
        });
    }

    async incrementClickCount(id) {
        await this.ready;
        return withWriteLock(async () => {
            const bookmark = await this.findBookmark(id);
            if (!bookmark) return false;

            const currentCount =
                Number.isInteger(bookmark.clickCount) && bookmark.clickCount >= 0 ? bookmark.clickCount : 0;
            bookmark.clickCount = currentCount + 1;
            bookmark.lastVisitedAt = Date.now();
            await storage.set({ [this.key]: this.bookmarks });
            return bookmark.clickCount;
        });
    }

    // Puts the given bookmarks in this order, in the array slots they already take (the category
    // panel lists a category's buildings in array order). Other bookmarks and all fields stay as they are.
    async reorder(ids) {
        await this.ready;
        return withWriteLock(async () => {
            const saved = await this.readBookmarks();
            const wanted = [...new Set(ids.map(String))];
            const slots = saved.flatMap((item, index) => (wanted.includes(String(item.id)) ? [index] : []));
            const ordered = wanted.map((id) => saved.find((item) => String(item.id) === id)).filter(Boolean);
            if (ordered.length !== slots.length) throw new Error("북마크 목록이 바뀌었습니다. 다시 시도해 주세요.");
            const next = [...saved];
            slots.forEach((slot, index) => {
                next[slot] = ordered[index];
            });
            await storage.set({ [this.key]: next });
        });
    }
}

function validateEmojiFields(bookmark) {
    if (bookmark.useEmoji !== undefined && typeof bookmark.useEmoji !== "boolean")
        throw new Error("이모지 사용 여부는 참 또는 거짓으로 지정해 주세요.");
    if (bookmark.emoji !== undefined && !isBookmarkEmoji(bookmark.emoji))
        throw new Error("대표 아이콘으로 사용할 이모지를 다시 선택해 주세요.");
}
