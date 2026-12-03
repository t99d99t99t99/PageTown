import { bookmarks, importChromeBookmarks } from "./db/db.js";
import { removeHomepageSession } from "./db/homepage-session.js";
import { webUrl } from "./shared/validation.js";

async function updateSavedPageIcon(tabUrl, tabIconUrl) {
    const pageUrl = webUrl(tabUrl)?.href;
    const iconUrl = webUrl(tabIconUrl)?.href;
    if (!pageUrl || !iconUrl) return;

    const savedBookmarks = await bookmarks.get();
    for (const bookmark of savedBookmarks) {
        if (webUrl(bookmark.url)?.href !== pageUrl || bookmark.iconUrl === iconUrl) continue;
        await bookmarks.edit(bookmark.id, { iconUrl });
    }
}

function handleTabIcon(tabUrl, tabIconUrl) {
    updateSavedPageIcon(tabUrl, tabIconUrl).catch((error) => console.error(error));
}

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (changeInfo.favIconUrl !== undefined) {
        handleTabIcon(tab.url, changeInfo.favIconUrl);
    }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
    chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError) return;
        handleTabIcon(tab.url, tab.favIconUrl);
    });
});
chrome.tabs.onRemoved.addListener((tabId) => removeHomepageSession(tabId).catch(console.error));

let changedBookmarks = new Map();
let movedBookmarks = new Set();
let bookmarkSyncTimer;
let importingBookmarks = false;

function scheduleBookmarkSync() {
    clearTimeout(bookmarkSyncTimer);
    bookmarkSyncTimer = setTimeout(() => {
        const liveChanges = { changed: changedBookmarks, moved: movedBookmarks };
        changedBookmarks = new Map();
        movedBookmarks = new Set();
        importChromeBookmarks({ liveChanges }).catch(console.error);
    }, 100);
}

chrome.bookmarks.onChanged.addListener((id, changes) => {
    changedBookmarks.set(id, { ...changedBookmarks.get(id), ...changes });
    scheduleBookmarkSync();
});
chrome.bookmarks.onMoved.addListener((id, move) => {
    if (move.oldParentId === move.parentId) return;
    movedBookmarks.add(id);
    scheduleBookmarkSync();
});
chrome.bookmarks.onCreated.addListener(() => {
    if (!importingBookmarks) scheduleBookmarkSync();
});
chrome.bookmarks.onRemoved.addListener(scheduleBookmarkSync);
chrome.bookmarks.onImportBegan.addListener(() => {
    importingBookmarks = true;
});
chrome.bookmarks.onImportEnded.addListener(() => {
    importingBookmarks = false;
    scheduleBookmarkSync();
});
