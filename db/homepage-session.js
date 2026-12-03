const sessionKey = (tabId) => `webprg-bookmarkmap-homepage-session:${tabId}`;

export async function openHomepageSession() {
    const area = globalThis.chrome?.storage?.session;
    if (!area) return null;
    const tab = await chrome.tabs.getCurrent();
    if (tab?.id === undefined) return null;
    const key = sessionKey(tab.id);
    return {
        state: (await area.get(key))[key],
        async write(state) {
            await area.set({ [key]: state });
        },
    };
}

export async function removeHomepageSession(tabId) {
    await globalThis.chrome?.storage?.session?.remove(sessionKey(tabId));
}
