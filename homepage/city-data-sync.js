import { dismissNewBefore, subscribe } from "../db/db.js";

export function attachCityDataSync({ render, bookmarkTooltip, tooltip, showTooltipIcon }) {
    let visibleSince = document.hidden ? null : Date.now();
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            if (visibleSince === null) return;
            const seenBefore = visibleSince;
            visibleSince = null;
            dismissNewBefore(seenBefore).catch((error) => console.error(error));
            return;
        }
        visibleSince = Date.now();
        render();
    });

    subscribe((changes) => {
        const keys = Object.keys(changes);
        const bookmarkChange = changes["webprg-bookmarkmap-bookmarks"];
        if (keys.length === 1 && bookmarkChange?.oldValue && bookmarkChange.newValue) {
            const mapFields = (items) =>
                items.map(({ isNew: _new, preview: _preview, iconUrl: _iconUrl, ...item }) => item);
            if (
                JSON.stringify(mapFields(bookmarkChange.oldValue)) ===
                JSON.stringify(mapFields(bookmarkChange.newValue))
            ) {
                const active = bookmarkTooltip.activeBookmark;
                if (active) {
                    const updated = bookmarkChange.newValue.find((item) => item.id === active.id);
                    if (updated) {
                        bookmarkTooltip.activeBookmark = updated;
                        if (!tooltip.hidden && updated.iconUrl !== active.iconUrl) showTooltipIcon(updated);
                    }
                }
                return;
            }
        }
        render();
    });
}
