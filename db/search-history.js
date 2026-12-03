import { storage, withWriteLock } from "./storage.js";

const MAX_TERMS = 20;
const MAX_TERM_LENGTH = 200;

export function searchTermKey(text) {
    return text.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

export class SearchHistoryDB {
    constructor(key, ready) {
        this.key = key;
        this.ready = ready;
    }

    async get() {
        await this.ready;
        const data = await storage.get({ [this.key]: [] });
        const terms = data[this.key];
        return Array.isArray(terms)
            ? terms
                  .filter((term) => typeof term === "string" && term.trim() && term.length <= MAX_TERM_LENGTH)
                  .slice(0, MAX_TERMS)
            : [];
    }

    async remember(text) {
        await this.ready;
        const term = text.trim();
        if (!term || term.length > MAX_TERM_LENGTH) return;
        const key = searchTermKey(term);
        return withWriteLock(async () => {
            const existing = await this.get();
            const terms = [term, ...existing.filter((item) => searchTermKey(item) !== key)].slice(0, MAX_TERMS);
            await storage.set({ [this.key]: terms });
        });
    }

    async clear() {
        await this.ready;
        return withWriteLock(() => storage.set({ [this.key]: [] }));
    }
}
