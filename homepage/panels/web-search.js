import { searchTermKey } from "../../db/search-history.js";
import { applyBookmarkIconMode, bookmarkEmoji, bookmarkIconUrl } from "../../shared/site-icons.js";
import { element, safeUrl } from "../dom.js";
import { createGoogleSuggestions } from "./google-search-suggestions.js";

const FALLBACK_BOOKMARK_ICON = "../assets/icons/icon32.png";

function directAddress(text) {
    if (/\s/.test(text)) return null;
    if (/^https?:\/\//i.test(text)) return safeUrl(text);

    // Require a domain before treating a scheme-less entry as an address.
    if (!/^(?:[\p{L}\d-]+\.)+(?:[\p{L}]{2,}|xn--[\w-]+)(?::\d+)?(?:[/?#]|$)/iu.test(text)) return null;
    return safeUrl(`https://${text}`);
}

function optionLabel(text, query) {
    const label = element("span", "web-search-option-label");
    if (!query) {
        label.textContent = text;
        return label;
    }

    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let end = 0;
    for (const match of text.matchAll(new RegExp(literal, "giu"))) {
        label.append(text.slice(end, match.index), element("strong", null, match[0]));
        end = match.index + match[0].length;
    }
    label.append(text.slice(end));
    return label;
}

export function setupWebSearch({ $, showMessage, bookmarkSearch, searchHistory, getOpenInNewTab }) {
    const searchBox = $("web-search");
    const form = $("web-search-form");
    const input = $("web-search-input");
    const clear = $("web-search-clear");
    const popup = $("web-search-popup");
    const list = $("web-search-options");
    const clearHistory = $("web-search-clear-history");

    let typed = input.value;
    let suggestions = [];
    let active = -1;
    let selectedByArrow = false;
    let completion = null;
    let composing = false;
    let pending = false;
    let recent = [];
    let historyRead = 0;
    let completeOnHistoryLoad = false;
    let googleQuery = "";
    let googleTerms = [];
    const googleSuggestions = createGoogleSuggestions(replaceGoogleOptions);

    function select(index, byArrow = false) {
        list.children[active]?.setAttribute("aria-selected", "false");
        active = index;
        selectedByArrow = byArrow && index !== -1;
        const option = list.children[active];
        if (option) {
            option.setAttribute("aria-selected", "true");
            input.setAttribute("aria-activedescendant", option.id);
            option.scrollIntoView({ block: "nearest" });
        } else input.removeAttribute("aria-activedescendant");
    }

    function closeSuggestions() {
        googleSuggestions.cancel();
        googleQuery = "";
        googleTerms = [];
        historyRead++;
        completeOnHistoryLoad = false;
        select(-1);
        if (completion) input.value = typed;
        completion = null;
        popup.hidden = true;
        input.setAttribute("aria-expanded", "false");
    }

    function optionNode(suggestion, index) {
        const option = element("div", "web-search-option");
        option.id = `web-search-option-${index}`;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        option.append(optionIcon(suggestion), optionLabel(suggestion.text, typed.trim()));
        if (suggestion.detail) option.append(element("span", "web-search-option-detail", suggestion.detail));
        option.addEventListener("click", () => open(suggestion));
        return option;
    }

    function optionIcon({ bookmark, recent }) {
        const iconSlot = element("span", "web-search-option-icon");
        iconSlot.setAttribute("aria-hidden", "true");
        const emoji = bookmark && bookmarkEmoji(bookmark);
        if (emoji) {
            iconSlot.textContent = emoji;
            return iconSlot;
        }
        const icon = element("img");
        icon.alt = "";
        if (bookmark) {
            applyBookmarkIconMode(iconSlot, bookmark);
            icon.className = "web-search-bookmark-icon";
            icon.addEventListener("error", () => {
                if (icon.getAttribute("src") !== FALLBACK_BOOKMARK_ICON) icon.src = FALLBACK_BOOKMARK_ICON;
            });
            icon.src = bookmarkIconUrl(bookmark) || FALLBACK_BOOKMARK_ICON;
        } else {
            icon.src = recent ? "../assets/ui/emoji/emoji-clock.svg" : "../assets/ui/google/search-submit.svg";
        }
        iconSlot.append(icon);
        return iconSlot;
    }

    function appendGoogleOptions(terms = googleTerms) {
        const seen = new Set(suggestions.map(({ text }) => searchTermKey(text)));
        let added = 0;
        for (const term of terms) {
            const text = term.trim();
            const key = searchTermKey(text);
            if (!key || seen.has(key)) continue;
            const suggestion = { text, google: true };
            list.append(optionNode(suggestion, suggestions.length));
            suggestions.push(suggestion);
            seen.add(key);
            if (++added === 4) break;
        }
    }

    function replaceGoogleOptions(terms) {
        const selected = suggestions[active];
        const firstGoogleOption = suggestions.findIndex(({ google }) => google);
        if (firstGoogleOption !== -1) {
            if (selected?.google) select(-1);
            suggestions.length = firstGoogleOption;
            while (list.children.length > firstGoogleOption) list.lastElementChild.remove();
        }

        const localCount = suggestions.length;
        appendGoogleOptions(terms);
        googleTerms = suggestions.slice(localCount).map(({ text }) => text);
        if (selected?.google) {
            const key = searchTermKey(selected.text);
            select(
                suggestions.findIndex(({ google, text }) => google && searchTermKey(text) === key),
                true,
            );
        }
    }

    function requestGoogleSuggestions() {
        const text = typed.trim();
        const canSend =
            text.length >= 2 && text.length <= 200 && !directAddress(text) && !/^(?:https?:|www\.)|@/i.test(text);
        const query = canSend ? text : "";
        if (query === googleQuery) return;
        googleQuery = query;
        if (!query) googleTerms = [];
        googleSuggestions.request(query);
    }

    function refresh(autocomplete = false) {
        select(-1);
        if (completion) input.value = typed;
        completion = null;
        const query = typed.trim();
        requestGoogleSuggestions();
        const queryKey = searchTermKey(query);
        clear.hidden = !typed;
        suggestions = query ? [{ text: query }] : [];
        const recentMatches = recent.filter((item) => {
            const key = searchTermKey(item);
            return key !== queryKey && key.includes(queryKey);
        });
        for (const text of recentMatches.slice(0, query ? 4 : 6)) {
            suggestions.push({ text, recent: true, detail: "최근 검색" });
        }
        if (query) {
            const matches = bookmarkSearch.find(query).matches.slice(0, 4);
            for (const { entry } of matches) {
                const address = safeUrl(entry.url);
                if (address) {
                    suggestions.push({
                        text: entry.title.raw,
                        address,
                        detail: entry.domain.raw,
                        bookmark: entry.bookmark,
                    });
                }
            }
        }

        list.replaceChildren(...suggestions.map(optionNode));
        clearHistory.hidden = Boolean(query) || !recent.length;
        popup.hidden = !suggestions.length;
        input.setAttribute("aria-expanded", String(!popup.hidden));

        if (autocomplete && query && !directAddress(query)) {
            const prefix = typed.toLowerCase();
            const index = suggestions.findIndex(
                ({ text }) => text.length > typed.length && text.toLowerCase().startsWith(prefix),
            );
            if (index !== -1) {
                completion = suggestions[index];
                input.value = typed + completion.text.slice(typed.length);
                input.setSelectionRange(typed.length, input.value.length);
                select(index);
            }
        }
        appendGoogleOptions();
    }

    async function loadRecent() {
        const request = ++historyRead;
        refresh();
        try {
            const terms = await searchHistory.get();
            if (request !== historyRead) return;
            recent = terms;
            if (!composing && active < 0) {
                refresh(
                    completeOnHistoryLoad && document.activeElement === input && input.selectionEnd === typed.length,
                );
            }
        } catch (error) {
            console.error(error);
            if (request === historyRead) showMessage("최근 검색어를 불러오지 못했습니다.");
        }
    }

    function clearQuery() {
        typed = "";
        input.value = "";
        input.focus();
        refresh();
    }

    async function open(suggestion) {
        if (composing || pending) return;
        const text = (suggestion?.text ?? typed).trim();
        if (!text) {
            input.focus();
            return;
        }

        closeSuggestions();
        const address = suggestion?.google ? null : (suggestion?.address ?? directAddress(text));
        const newTab = getOpenInNewTab();
        if (address) {
            if (newTab) window.open(address.href, "_blank", "noopener");
            else window.location.assign(address.href);
            return;
        }

        const search = globalThis.chrome?.search;
        if (!search?.query) {
            showMessage("Chrome 확장 프로그램에서 웹 검색을 사용할 수 있습니다.");
            return;
        }
        pending = true;
        try {
            await searchHistory.remember(text).catch(console.error);
            await search.query({ text, disposition: newTab ? "NEW_TAB" : "CURRENT_TAB" });
        } catch (error) {
            console.error(error);
            showMessage("웹 검색을 실행하지 못했습니다. 다시 시도해 주세요.");
        } finally {
            pending = false;
        }
    }

    input.addEventListener("focus", loadRecent);
    input.addEventListener("click", () => {
        if (popup.hidden && !composing) loadRecent();
    });
    input.addEventListener("input", (event) => {
        const canComplete = event.inputType === "insertText" && input.selectionEnd === input.value.length;
        typed = input.value;
        completion = null;
        completeOnHistoryLoad = canComplete;
        if (!composing && !event.isComposing) refresh(canComplete);
    });
    input.addEventListener("compositionstart", () => {
        composing = true;
        completion = null;
        closeSuggestions();
    });
    input.addEventListener("compositionend", () => {
        composing = false;
        typed = input.value;
        refresh();
    });
    searchBox.addEventListener("keydown", (event) => {
        if (event.isComposing || composing || event.keyCode === 229) {
            event.stopPropagation();
            return;
        }
        if (event.key === "Escape" && (!popup.hidden || typed)) {
            event.preventDefault();
            event.stopPropagation();
            if (popup.hidden) clearQuery();
            else {
                if (event.target === clearHistory) input.focus();
                closeSuggestions();
            }
            return;
        }
        if (event.target !== input || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
        if (popup.hidden) refresh();
        if (!suggestions.length) return;
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        select(
            active < 0
                ? delta > 0
                    ? 0
                    : suggestions.length - 1
                : (active + delta + suggestions.length) % suggestions.length,
            true,
        );
    });
    list.addEventListener("mousedown", (event) => event.preventDefault());
    searchBox.addEventListener("focusout", (event) => {
        if (!searchBox.contains(event.relatedTarget)) closeSuggestions();
    });
    clear.addEventListener("click", clearQuery);
    clearHistory.addEventListener("click", async () => {
        input.focus();
        clearHistory.disabled = true;
        try {
            await searchHistory.clear();
            recent = [];
            historyRead++;
            if (searchBox.contains(document.activeElement) && !popup.hidden && !composing) refresh();
        } catch (error) {
            console.error(error);
            showMessage("최근 검색어를 지우지 못했습니다. 다시 시도해 주세요.");
        } finally {
            clearHistory.disabled = false;
        }
    });
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        open(selectedByArrow && !popup.hidden ? suggestions[active] : null);
    });

    return {
        get query() {
            return typed;
        },
        restoreQuery(query) {
            closeSuggestions();
            typed = query;
            input.value = query;
            clear.hidden = !query;
        },
        setEnabled(enabled) {
            searchBox.hidden = !enabled;
            if (!enabled) closeSuggestions();
        },
    };
}
