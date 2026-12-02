import { dismissNewBefore, subscribe } from "../db/db.js";

export function attachCityDataSync({ $, render, bookmarkTooltip, tooltip, showTooltipIcon }) {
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
                items.map(({ memo: _memo, isNew: _new, preview: _preview, iconUrl: _iconUrl, ...item }) => item);
            if (
                JSON.stringify(mapFields(bookmarkChange.oldValue)) ===
                JSON.stringify(mapFields(bookmarkChange.newValue))
            ) {
                if (bookmarkTooltip.activeBookmark) {
                    const updated = bookmarkChange.newValue.find(
                        (item) => item.id === bookmarkTooltip.activeBookmark.id,
                    );
                    if (updated && updated.iconUrl !== bookmarkTooltip.activeBookmark.iconUrl && !tooltip.hidden) {
                        bookmarkTooltip.activeBookmark.iconUrl = updated.iconUrl;
                        showTooltipIcon(bookmarkTooltip.activeBookmark);
                    }
                    if (updated && document.activeElement !== $("tooltip-memo")) {
                        bookmarkTooltip.activeBookmark = updated;
                        $("tooltip-memo").value = updated.memo ?? "";
                    }
                }
                return;
            }
        }
        render();
    });
}
