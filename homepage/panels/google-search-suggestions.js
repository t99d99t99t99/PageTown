const SUGGEST_ORIGIN = "https://suggestqueries.google.com";
const DEBOUNCE_MS = 300;
const TIMEOUT_MS = 2500;

export function createGoogleSuggestions(onResults) {
    let timer;
    let controller;

    function abortRequest() {
        controller?.abort();
        controller = null;
    }

    function cancel() {
        clearTimeout(timer);
        timer = undefined;
        abortRequest();
    }

    async function fetchSuggestions(query) {
        const permissions = globalThis.chrome?.permissions;
        if (!permissions) return;

        const current = new AbortController();
        controller = current;
        const timeout = setTimeout(() => current.abort(), TIMEOUT_MS);
        let terms = [];
        try {
            const granted = await permissions.contains({ origins: [`${SUGGEST_ORIGIN}/*`] });
            if (!granted || current.signal.aborted) return;

            const url = new URL("/complete/search", SUGGEST_ORIGIN);
            url.search = new URLSearchParams({ client: "firefox", hl: "ko", q: query });
            const response = await fetch(url, {
                signal: current.signal,
                cache: "no-store",
                credentials: "omit",
                referrerPolicy: "no-referrer",
                redirect: "error",
            });
            if (!response.ok) return;
            const data = await response.json();
            if (!current.signal.aborted && Array.isArray(data) && Array.isArray(data[1])) {
                terms = data[1].filter((item) => typeof item === "string" && item.length <= 200);
            }
        } catch {
            // Local suggestions stay available if the service or network is unavailable.
        } finally {
            clearTimeout(timeout);
            if (controller === current) {
                controller = null;
                onResults(terms);
            }
        }
    }

    function request(query) {
        if (!query) {
            cancel();
            return;
        }
        const leading = timer === undefined;
        clearTimeout(timer);
        abortRequest();
        timer = setTimeout(() => {
            timer = undefined;
            if (!leading) fetchSuggestions(query);
        }, DEBOUNCE_MS);
        if (leading) fetchSuggestions(query);
    }

    return { cancel, request };
}
