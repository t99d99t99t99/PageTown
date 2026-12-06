import { isGeneralCategory } from "../../db/category.js";
import { bookmarks, categories, deleteCategory, mergeCategory } from "../../db/db.js";
import { applyBookmarkIconMode, bookmarkEmoji, bookmarkIconUrl } from "../../shared/site-icons.js";
import { categoryError } from "../../shared/validation.js";
import { buildingReorder } from "../interactions/building-reorder.js";
import { categoryReorder } from "../interactions/category-reorder.js";
import { createBookmarkSearch, searchHighlightRanges } from "./bookmark-search.js";

const $ = (id) => document.getElementById(id);
function node(tag, cls, text) {
    const result = document.createElement(tag);
    result.className = cls;
    if (text !== undefined) result.textContent = text;
    return result;
}
const FALLBACK_ICON = "../assets/icons/icon32.png";
const SVG = "http://www.w3.org/2000/svg";
// Category icon (Figma ".Building Blocks/Category Color"): three stacked tiles in the category color,
// bottom 45%, middle 70%, top 100%. The color comes from the row's --zone-color (CSS color).
function categoryTiles() {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "24");
    svg.setAttribute("height", "24");
    svg.setAttribute("aria-hidden", "true");
    for (const [d, opacity] of [
        ["M2 15L12 20L22 15L12 10L2 15Z", "0.45"],
        ["M2 11L12 16L22 11L12 6L2 11Z", "0.7"],
        ["M2 7L12 12L22 7L12 2L2 7Z", "1"],
    ]) {
        const path = document.createElementNS(SVG, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "currentColor");
        path.setAttribute("fill-opacity", opacity);
        svg.append(path);
    }
    return svg;
}
function defaultCategoryName(items) {
    const names = new Set(items.map((item) => item.name.trim()));
    let number = 1;
    while (names.has(`새 마을 ${number}`)) number++;
    return `새 마을 ${number}`;
}
function highlightText(host, field, tokens) {
    let offset = 0;
    for (const [start, end] of searchHighlightRanges(field, tokens)) {
        host.append(
            document.createTextNode(field.raw.slice(offset, start)),
            node("mark", "", field.raw.slice(start, end)),
        );
        offset = end;
    }
    host.append(document.createTextNode(field.raw.slice(offset)));
}
export function categoryManager({
    search = createBookmarkSearch(),
    openColorPicker,
    closeColorPicker,
    paintCategory,
    highlightCategory,
    toggleCategory,
    toast,
    hoverBuilding,
    selectBuilding,
    onSearchChange = () => {},
    onSessionChange,
}) {
    let saved = [],
        editing = null,
        draft = "",
        deleting = null,
        draftColor = "#485b78",
        draftColorTouched = false;
    let deferredRender = false;
    const sorter = categoryReorder($("category-list"), {
        async commit(ids, original) {
            const latest = (await categories.get()).map((category) => category.id);
            if (JSON.stringify(latest) !== JSON.stringify(original))
                throw new Error("카테고리 목록이 변경되어 이동을 취소했습니다. 다시 시도해 주세요.");
            await categories.reorder(ids);
        },
        error(cause) {
            console.error(cause);
            toast(cause.message || "카테고리 순서를 저장하지 못했습니다.");
        },
        // A category dropped on another one merges into it (Figma USER-MAIN-CATEGORY-001).
        async merge(fromId, toId) {
            if (!(await confirmMerge(fromId, toId))) return;
            const { from, to } = await mergeCategory(fromId, toId);
            toast(`‘${from.name}’ 카테고리를 ‘${to.name}’에 합쳤습니다.`);
        },
        finish() {
            if (deferredRender) {
                deferredRender = false;
                render(lastGroups);
            }
        },
    });
    const buildingSorter = buildingReorder($("category-list"), {
        commit: (ids) => bookmarks.reorder(ids),
        // Dropped on another category's line: the building moves there (the map gives it a new cell).
        async move(id, categoryId) {
            const bookmark = lastGroups.flatMap((group) => group.items).find((item) => item.id === id);
            const target = lastGroups.find((group) => group.category.id === categoryId)?.category;
            const result = await bookmarks.edit(id, { category: categoryId });
            if (!result) throw new Error("삭제된 북마크입니다.");
            if (bookmark && target) toast(`‘${bookmark.name}’을(를) ‘${target.name}’(으)로 옮겼습니다.`);
        },
        error(cause) {
            console.error(cause);
            toast(cause.message || "건물 순서를 저장하지 못했습니다.");
        },
        // A list update that arrived during the drag was held back (see render); show it now.
        finish() {
            if (deferredRender && !sorter.active) {
                deferredRender = false;
                render(lastGroups);
            }
        },
    });
    // Merging deletes the dragged category, so a drop asks first like the delete button does.
    function confirmMerge(fromId, toId) {
        const group = (id) => lastGroups.find((item) => item.category.id === id);
        const from = group(fromId);
        const to = group(toId);
        if (!from || !to) return Promise.resolve(false);
        $("merge-name").textContent =
            `‘${from.category.name}’의 북마크 ${from.items.length}개를 ‘${to.category.name}’(으)로 옮기고 ‘${from.category.name}’ 카테고리를 삭제합니다.`;
        const dialog = $("category-merge");
        return new Promise((resolve) => {
            const finish = (confirmed) => {
                $("confirm-merge").removeEventListener("click", onConfirm);
                $("cancel-merge").removeEventListener("click", onCancel);
                dialog.removeEventListener("close", onCancel);
                if (dialog.open) dialog.close();
                resolve(confirmed);
            };
            const onConfirm = () => finish(true);
            const onCancel = () => finish(false);
            $("confirm-merge").addEventListener("click", onConfirm);
            $("cancel-merge").addEventListener("click", onCancel);
            dialog.addEventListener("close", onCancel);
            dialog.showModal();
        });
    }
    async function attempt(action) {
        try {
            await action();
        } catch (error) {
            toast(error.message || "카테고리를 저장하지 못했습니다.");
            console.error(error);
        }
    }
    function askDelete(category, groups) {
        deleting = category.id;
        $("delete-name").textContent =
            `‘${category.name}’ 카테고리와 북마크 ${groups.find((group) => group.category.id === category.id)?.items.length ?? 0}개가 함께 삭제됩니다.`;
        $("delete-status").textContent = "";
        $("category-delete").showModal();
    }
    function iconButton(src, label, onClick) {
        const button = node("button", "icon-button");
        button.type = "button";
        button.setAttribute("aria-label", label);
        const icon = node("img", "");
        icon.src = src;
        icon.alt = "";
        button.append(icon);
        button.addEventListener("click", onClick);
        return button;
    }
    // A building's row in the panel (Figma "Main / Building List Item"): its icon and name select it, the drag
    // handle (rows under a category only) reorders it. Hovering previews it on the map, clicking pins its card.
    function buildingRow(bookmark, category, sortable, match = null) {
        const row = node("div", "building-row");
        row.dataset.bookmark = bookmark.id;
        row.style.setProperty("--zone-color", category.color);
        const select = node("button", "building-row-select");
        select.type = "button";
        select.dataset.bookmark = bookmark.id;
        select.setAttribute("aria-pressed", "false");
        select.title = bookmark.name;
        const badge = node("span", "building-row-icon");
        applyBookmarkIconMode(badge, bookmark);
        const emoji = bookmarkEmoji(bookmark);
        badge.setAttribute("aria-hidden", "true");
        if (emoji) badge.textContent = emoji;
        else {
            const icon = node("img", "");
            icon.alt = "";
            icon.addEventListener("error", () => {
                if (icon.getAttribute("src") !== FALLBACK_ICON) icon.src = FALLBACK_ICON;
            });
            icon.src = bookmarkIconUrl(bookmark) || FALLBACK_ICON;
            badge.append(icon);
        }
        const name = node("span", "building-row-name");
        if (match) {
            row.classList.add("building-search-row");
            highlightText(name, match.entry.title, currentResult.tokens);
            const copy = node("span", "building-search-copy");
            const detail = node("span", "building-search-detail");
            detail.append(document.createTextNode(`${category.name} · `));
            highlightText(detail, match.entry.domain, currentResult.tokens);
            copy.append(name, detail);
            select.append(badge, copy);
            select.setAttribute("aria-label", `${bookmark.name} · ${category.name} · ${match.entry.domain.raw}`);
        } else select.append(badge, name);
        if (!match) name.textContent = bookmark.name;
        select.addEventListener("click", () => selectBuilding(bookmark.id, row));
        select.addEventListener("focus", () => hoverBuilding(bookmark.id, row));
        select.addEventListener("blur", () => hoverBuilding(null, row));
        row.addEventListener("mouseenter", () => hoverBuilding(bookmark.id, row));
        row.addEventListener("mouseleave", () => hoverBuilding(null, row));
        row.append(select);
        if (sortable) {
            const handle = node("button", "building-row-handle");
            handle.type = "button";
            handle.setAttribute("aria-label", `${bookmark.name} 순서 변경 (위·아래 방향키)`);
            handle.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown");
            // Figma "Main / Drag Handle": three rows of two dots, stacked 2px apart.
            for (let i = 0; i < 3; i++) {
                const dots = node("img", "");
                dots.src = "../assets/ui/categories/drag-handle-row.svg";
                dots.alt = "";
                handle.append(dots);
            }
            row.append(handle);
        }
        return row;
    }
    const searchInput = $("building-search");
    const clearButton = $("building-search-clear");
    const results = $("building-results");
    const searchStatus = $("building-search-status");
    const PAGE_SIZE = 50;
    let query = "";
    let composing = false;
    let searchFrame = 0;
    let currentResult = null;
    let shown = 0;
    let restoredCount = 0;
    let moreButton;
    function updateSearchClear() {
        clearButton.hidden = !searchInput.value;
    }
    function appendResults(count = PAGE_SIZE) {
        moreButton?.remove();
        const page = currentResult.matches.slice(shown, shown + count);
        const fragment = document.createDocumentFragment();
        for (const match of page) {
            const { bookmark, category } = match.entry;
            fragment.append(buildingRow(bookmark, category, false, match));
        }
        shown += page.length;
        results.append(fragment);
        searchStatus.textContent = `검색 결과 ${currentResult.matches.length}개 · ${shown}개 표시`;
        if (shown < currentResult.matches.length) {
            moreButton = node("button", "building-search-more", "검색 결과 더 보기");
            moreButton.type = "button";
            moreButton.addEventListener("click", () => {
                const index = shown;
                appendResults();
                results.querySelectorAll(".building-row-select")[index]?.focus();
            });
            results.append(moreButton);
        }
    }
    function renderResults(force = false) {
        const next = search.find(query);
        if (!force && currentResult === next) return;
        const sameQuery = currentResult?.query === next.query;
        const count = Math.max(PAGE_SIZE, restoredCount, sameQuery ? shown : 0);
        const scroll = sameQuery ? results.scrollTop : 0;
        restoredCount = 0;
        currentResult = next;
        const searching = Boolean(next.query);
        results.hidden = !searching;
        searchStatus.hidden = !searching;
        $("category-list").hidden = searching;
        if (results.contains(document.activeElement)) searchInput.focus();
        results.replaceChildren();
        moreButton = null;
        shown = 0;
        if (!searching) {
            searchStatus.textContent = "";
            return;
        }
        if (next.matches.length) appendResults(count);
        else {
            searchStatus.textContent = "검색 결과 0개";
            results.append(node("p", "building-results-empty", "일치하는 건물이 없습니다."));
        }
        results.scrollTop = scroll;
    }
    function flushSearch() {
        cancelAnimationFrame(searchFrame);
        searchFrame = 0;
        query = searchInput.value;
        updateSearchClear();
        onSearchChange();
        if (!query.trim()) render(lastGroups);
        renderResults();
    }
    function queueSearch() {
        if (composing) return;
        cancelAnimationFrame(searchFrame);
        searchFrame = requestAnimationFrame(flushSearch);
    }
    searchInput.addEventListener("compositionstart", () => {
        composing = true;
        cancelAnimationFrame(searchFrame);
    });
    searchInput.addEventListener("compositionend", () => {
        composing = false;
        queueSearch();
    });
    searchInput.addEventListener("input", (event) => {
        updateSearchClear();
        if (!event.isComposing) queueSearch();
    });
    clearButton.addEventListener("click", () => {
        searchInput.value = "";
        flushSearch();
        searchInput.focus();
    });
    function searchKey(event) {
        if (composing || event.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape" && searchInput.value) {
            event.preventDefault();
            event.stopPropagation();
            searchInput.value = "";
            flushSearch();
            searchInput.focus();
            return;
        }
        if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
        if (event.target === searchInput && searchFrame) flushSearch();
        if (!currentResult?.query) return;
        if (event.key === "Enter") {
            if (event.target !== searchInput) return; // Native Enter activates a focused result or more button.
            event.preventDefault();
            const first = results.querySelector(".building-row-select");
            first?.focus();
            first?.click();
            return;
        }
        if (event.target !== searchInput && !event.target.matches(".building-row-select")) return;
        event.preventDefault();
        let buttons = [...results.querySelectorAll(".building-row-select")];
        const index = buttons.indexOf(document.activeElement);
        let next = index + (event.key === "ArrowDown" ? 1 : -1);
        if (index < 0) next = event.key === "ArrowDown" ? 0 : buttons.length - 1;
        if (next < 0) {
            searchInput.focus();
            return;
        }
        if (next >= buttons.length && shown < currentResult.matches.length) {
            appendResults();
            buttons = [...results.querySelectorAll(".building-row-select")];
        }
        buttons[Math.min(next, buttons.length - 1)]?.focus();
    }
    searchInput.addEventListener("keydown", searchKey);
    results.addEventListener("keydown", searchKey);
    // Editing a category opens its name field and its color picker together.
    function startEdit(category, groups) {
        if (editing !== null) cancelCategoryEdit();
        editing = category.id;
        draft = category.name;
        draftColor = category.color;
        draftColorTouched = false;
        render(groups);
        const list = $("category-list");
        const chip = list.querySelector(`[data-category="${category.id}"] .category-color`);
        if (chip) pickColor(category, chip);
        list.querySelector("input")?.focus();
        onSessionChange();
    }
    function pickColor(category, button, state) {
        const isNew = category.id === "new";
        const isEditing = isNew || editing === category.id;
        openColorPicker(
            category.id,
            button,
            isEditing ? draftColor : category.color,
            isEditing
                ? (value) => {
                      draftColor = value;
                      draftColorTouched = true;
                      button.closest(".category-row").style.setProperty("--zone-color", value);
                  }
                : null,
            state,
        );
    }
    function cancelNewCategory() {
        if (editing !== "new") return false;
        return cancelCategoryEdit();
    }
    function cancelCategoryEdit() {
        if (editing === null) return false;
        const original = saved.find((category) => category.id === editing);
        editing = null;
        closeColorPicker();
        if (original) paintCategory(original.id, original.color);
        render(lastGroups);
        onSessionChange();
        return true;
    }
    function render(groups) {
        if (sorter.active || buildingSorter.active) {
            deferredRender = true;
            return;
        }
        saved = groups.map((group) => group.category);
        if (editing !== "new" && !saved.some((category) => category.id === editing)) editing = null;
        if (query.trim() && !editing) return;
        const list = $("category-list"),
            fragment = document.createDocumentFragment();
        const currentBuildings = list.querySelector(".building-list:not([hidden]) .building-items");
        const currentCategory = currentBuildings?.closest(".category-row")?.dataset.category;
        const buildingScroll = currentBuildings?.scrollTop ?? 0;
        let rebuiltBuildings;
        const rows = [...groups.map((group) => group.category)];
        if (editing === "new") {
            const generalIndex = rows.findIndex(isGeneralCategory);
            rows.splice(generalIndex + 1, 0, { id: "new", name: "", color: draftColor });
        }
        for (const category of rows) {
            const row = node("div", "category-row");
            row.dataset.category = category.id;
            row.style.setProperty("--zone-color", category.color);
            const color = node("button", "category-color");
            color.type = "button";
            color.append(categoryTiles());
            color.setAttribute(
                "aria-label",
                isGeneralCategory(category)
                    ? "카테고리 일반 색상 변경, 기본 버튼에도 적용"
                    : `${category.name || "새 카테고리"} 색상 변경`,
            );
            color.addEventListener("click", () => {
                if (category.id !== "new" && editing !== category.id && !isGeneralCategory(category)) {
                    startEdit(category, groups);
                    return;
                }
                pickColor(category, color);
            });
            row.append(color);
            if (editing === category.id) {
                const form = node("form", "category-edit-form"),
                    wrap = node("div", "category-edit-input"),
                    input = node("input", "field");
                input.value = draft;
                if (category.id === "new") input.placeholder = defaultCategoryName(saved);
                input.setAttribute("aria-label", "카테고리 이름");
                input.autocomplete = "off";
                input.spellcheck = false;
                const message = node("p", "field-error");
                message.id = `category-error-${category.id}`;
                message.setAttribute("role", "status");
                input.setAttribute("aria-describedby", message.id);
                function validate() {
                    const value =
                        category.id === "new" && !input.value.trim() ? defaultCategoryName(saved) : input.value;
                    const error = categoryError(value, saved, category.id);
                    message.textContent = error;
                    input.setAttribute("aria-invalid", String(Boolean(error)));
                    return !error;
                }
                input.addEventListener("input", () => {
                    draft = input.value;
                    validate();
                });
                wrap.append(input);
                const confirm = node("button", "", category.id === "new" ? "생성" : "확인");
                confirm.type = "submit";
                const cancel = node("button", "", "취소");
                cancel.type = "button";
                cancel.addEventListener("click", () => {
                    cancelCategoryEdit();
                });
                form.addEventListener("submit", async (event) => {
                    event.preventDefault();
                    if (category.id !== "new" && !input.value.trim()) {
                        cancelCategoryEdit();
                        return;
                    }
                    if (!validate()) {
                        input.focus();
                        return;
                    }
                    confirm.disabled = true;
                    await attempt(async () => {
                        const latest = await categories.get();
                        const value = category.id === "new" && !draft.trim() ? defaultCategoryName(latest) : draft;
                        const error = categoryError(value, latest, category.id);
                        if (error) throw new Error(error);
                        if (category.id === "new") {
                            const id = crypto.randomUUID();
                            await categories.add({
                                id,
                                name: value.trim(),
                                color: draftColor,
                                customColor: draftColorTouched,
                            });
                            // New categories go to the top of the list, where the input row was.
                            await categories.reorder([id, ...latest.map((item) => item.id)]);
                        } else {
                            const changes = { name: value.trim() };
                            if (draftColorTouched && draftColor !== category.color) changes.color = draftColor;
                            await categories.edit(category.id, changes);
                        }
                        editing = null;
                        closeColorPicker();
                        onSessionChange();
                        render(
                            groups
                                .filter((group) => group.category.id !== "new")
                                .map((group) =>
                                    group.category.id === category.id
                                        ? {
                                              ...group,
                                              category: {
                                                  ...group.category,
                                                  name: value.trim(),
                                                  color: draftColorTouched ? draftColor : group.category.color,
                                              },
                                          }
                                        : group,
                                ),
                        );
                    });
                    confirm.disabled = false;
                });
                form.append(wrap, confirm, cancel, message);
                row.append(form);
            } else {
                const filter = node("button", "category-filter");
                filter.type = "button";
                filter.setAttribute("aria-pressed", "false");
                filter.append(
                    node(
                        "span",
                        "category-name",
                        `${category.name} (${groups.find((group) => group.category.id === category.id)?.items.length ?? 0})`,
                    ),
                );
                filter.addEventListener("click", () => toggleCategory(category.id));
                row.append(filter);
                // The general category cannot be edited or deleted, so it has no buttons.
                if (!isGeneralCategory(category)) {
                    const edit = iconButton("../assets/ui/categories/edit.svg", `${category.name} 수정`, () =>
                        startEdit(category, groups),
                    );
                    const remove = iconButton("../assets/ui/categories/delete.svg", `${category.name} 삭제`, () =>
                        askDelete(category, groups),
                    );
                    remove.classList.add("category-delete-button");
                    row.append(edit, remove);
                }
                // The category's buildings, shown under the row while the category is selected (homepage applyFilter).
                const items = groups.find((group) => group.category.id === category.id)?.items ?? [];
                if (items.length) {
                    const buildings = node("div", "building-list");
                    const expanded = String(category.id) === currentCategory;
                    filter.setAttribute("aria-expanded", String(expanded));
                    buildings.hidden = !expanded;
                    buildings.inert = !expanded;
                    buildings.setAttribute("role", "group");
                    buildings.setAttribute("aria-label", `${category.name} 건물 목록`);
                    // The expansion line sits on the list; the rows scroll inside it past 10 buildings.
                    const list = node("div", "building-items");
                    buildings.style.setProperty("--building-count", items.length);
                    list.append(
                        ...items.map((bookmark, index) => {
                            const item = buildingRow(bookmark, category, true);
                            item.style.setProperty("--building-row-index", index);
                            return item;
                        }),
                    );
                    buildings.append(list);
                    row.append(buildings);
                    if (expanded) rebuiltBuildings = list;
                }
                if (!isGeneralCategory(category)) row.dataset.sortable = "true";
                async function move(id, target) {
                    if ([id, target].some((key) => isGeneralCategory(saved.find((item) => item.id === key)))) return;
                    const ids = saved.map((item) => item.id);
                    const from = ids.indexOf(id),
                        to = ids.indexOf(target);
                    if (from < 0 || to < 0 || from === to) return;
                    ids.splice(from, 1);
                    ids.splice(to, 0, id);
                    await attempt(() => categories.reorder(ids));
                }
                filter.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
                filter.addEventListener("keydown", (event) => {
                    if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                    event.preventDefault();
                    const index = saved.findIndex((item) => item.id === category.id);
                    const target = saved[index + (event.key === "ArrowUp" ? -1 : 1)];
                    if (target)
                        move(category.id, target.id).then(() =>
                            requestAnimationFrame(() =>
                                list.querySelector(`[data-category="${category.id}"] .category-filter`)?.focus(),
                            ),
                        );
                });
            }
            row.addEventListener("mouseenter", () => highlightCategory(category.id));
            row.addEventListener("mouseleave", () => highlightCategory(null));
            fragment.append(row);
        }
        const focused =
            list.contains(document.activeElement) && document.activeElement.matches("input")
                ? { start: document.activeElement.selectionStart, end: document.activeElement.selectionEnd }
                : null;
        list.replaceChildren(fragment);
        if (rebuiltBuildings) rebuiltBuildings.scrollTop = buildingScroll;
        if (editing !== null && editing !== "new" && draftColorTouched) paintCategory(editing, draftColor);
        if (focused) {
            const input = list.querySelector("input");
            input?.focus();
            input?.setSelectionRange(focused.start, focused.end);
        }
    }
    let lastGroups = [];
    $("add-category").addEventListener("click", () => {
        if (editing === "new") {
            const row = $("category-list").querySelector('[data-category="new"]');
            if ($("category-color-picker").hidden) pickColor({ id: "new" }, row.querySelector(".category-color"));
            row.querySelector("input")?.focus();
            return;
        }
        if (editing !== null) cancelCategoryEdit();
        editing = "new";
        draft = "";
        draftColor = "#485b78";
        draftColorTouched = false;
        // Search results hide the category list, so clear the search to show the new row.
        searchInput.value = "";
        flushSearch();
        render(lastGroups);
        const row = $("category-list").querySelector('[data-category="new"]');
        pickColor({ id: "new" }, row.querySelector(".category-color"));
        row.querySelector("input")?.focus();
    });
    $("cancel-delete").addEventListener("click", () => $("category-delete").close());
    $("confirm-delete").addEventListener("click", async () => {
        $("confirm-delete").disabled = true;
        try {
            await deleteCategory(deleting);
            editing = null;
            $("category-delete").close();
            toast("카테고리와 북마크를 삭제했습니다.");
        } catch (error) {
            $("delete-status").textContent = "삭제하지 못했습니다. 다시 시도해 주세요.";
            console.error(error);
        } finally {
            $("confirm-delete").disabled = false;
        }
    });
    return {
        cancelNewCategory,
        cancelCategoryEdit,
        render(groups) {
            lastGroups = groups;
            search.update(groups);
            render(groups);
            renderResults(true);
        },
        get state() {
            return {
                query: searchInput.value,
                shown,
                edit: editing === null ? null : { id: editing, name: draft, color: draftColor, draftColorTouched },
            };
        },
        restore(state) {
            searchInput.value = state.query;
            updateSearchClear();
            query = state.query;
            restoredCount = state.shown;
            editing = null;
            if (!state.edit) return;
            editing = state.edit.id;
            draft = state.edit.name;
            draftColor = state.edit.color;
            draftColorTouched = state.edit.draftColorTouched;
        },
        restoreColorPicker(state) {
            const category = state.id === "new" ? { id: "new" } : saved.find((item) => item.id === state.id);
            const button = $("category-list").querySelector(
                `[data-category="${CSS.escape(state.id)}"] .category-color`,
            );
            if (button && category) pickColor(category, button, state);
        },
    };
}
