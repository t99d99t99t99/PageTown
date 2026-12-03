// Google apps launcher, used like the one on Google's home page: "내 즐겨찾기" holds nine apps, the
// rest follow below. The pencil starts editing: apps are rearranged by dragging one onto another,
// then 완료 saves and 취소 puts them back. Every app is a link in homepage.html; this only moves the
// links between the nine favorite slots (saved) and the list below.
// ponytail: drag and drop only; add a keyboard way to rearrange if that is needed.
export function createGoogleLauncher({ load, save, onError, onChange }) {
    const $ = (id) => document.getElementById(id);
    const section = $("google-services");
    const grid = section.querySelector(".google-grid");
    const more = $("google-extra-grid");
    const apps = [...section.querySelectorAll("a[data-app]")]; // HTML order is the order of the list below.
    let saved = apps.slice(0, grid.children.length).map((app) => app.dataset.app);
    let dragged = null;
    const editing = () => section.classList.contains("editing");

    function show(ids) {
        grid.replaceChildren(...ids.map((id) => apps.find((app) => app.dataset.app === id)));
        more.replaceChildren(...apps.filter((app) => !ids.includes(app.dataset.app)));
    }
    function setEditing(on) {
        section.classList.toggle("editing", on);
        $("google-edit").hidden = on;
        section.querySelector(".google-heading").hidden = on;
        $("google-cancel").hidden = !on;
        $("google-save").hidden = !on;
        $("google-hint").hidden = !on;
        // Links drag by default; outside editing they only open their app.
        for (const app of apps) app.draggable = on;
    }
    function cancel() {
        show(saved);
        setEditing(false);
    }
    // An app can be dropped on any other app, except between two apps of the list below (their order is fixed).
    function slot(event) {
        const target = dragged && event.target.closest("a[data-app]");
        return target && target !== dragged && (grid.contains(target) || grid.contains(dragged)) ? target : null;
    }
    function mark(target) {
        for (const app of apps) app.classList.toggle("drop-target", app === target);
    }
    // Only the list below scrolls (the favorites stay in view). While an app is dragged within EDGE px of
    // that list's top, or near or past its bottom, it scrolls that way, faster the closer to the edge:
    // Chrome's own edge scrolling only starts a few pixels from the edge. Above the list (over the
    // favorites) it stays put. dragover keeps firing while the pointer rests, so holding still keeps scrolling.
    const EDGE = 72;
    const MAX_STEP = 12;
    function edgeScroll(event) {
        const { top, bottom } = more.getBoundingClientRect();
        const up = event.clientY >= top ? top + EDGE - event.clientY : 0;
        const down = event.clientY - (bottom - EDGE);
        const depth = up > 0 ? -up : down > 0 ? Math.min(down, EDGE) : 0;
        if (depth) more.scrollTop += Math.round((depth / EDGE) * MAX_STEP);
    }

    function setFolded(folded) {
        section.classList.toggle("folded", folded);
        $("google-fold").setAttribute("aria-expanded", String(!folded));
        $("google-fold").setAttribute("aria-label", folded ? "추가 앱 펼치기" : "추가 앱 접기");
    }
    $("google-fold").addEventListener("click", () => setFolded(!section.classList.contains("folded")));
    $("google-edit").addEventListener("click", () => setEditing(true));
    $("google-cancel").addEventListener("click", cancel);
    $("google-save").addEventListener("click", async () => {
        const next = [...grid.children].map((app) => app.dataset.app);
        try {
            await save(next);
            saved = next;
            setEditing(false);
            onChange();
        } catch (error) {
            console.error(error);
            onError("내 즐겨찾기를 저장하지 못했습니다. 다시 시도해 주세요.");
        }
    });
    // While editing, a click on an app does not open it.
    section.addEventListener("click", (event) => {
        if (editing() && event.target.closest("a[data-app]")) event.preventDefault();
    });
    section.addEventListener("dragstart", (event) => {
        dragged = editing() ? event.target.closest("a[data-app]") : null;
        if (!dragged) {
            event.preventDefault();
            return;
        }
        event.dataTransfer.effectAllowed = "move";
        // Not as a link: with the app's address in the drag, Chrome offers to open it (split view, new tab).
        event.dataTransfer.clearData();
        event.dataTransfer.setData("application/x-google-app", dragged.dataset.app);
        // Only the app's icon follows the pointer, held where it was grabbed. Chrome photographs a drag
        // image element together with whatever is painted behind it (the tile's hover background), so it
        // gets a bare copy of the icon, set apart off screen, instead of the icon itself.
        const icon = dragged.querySelector(".google-service-icon");
        if (icon) {
            const box = icon.getBoundingClientRect();
            // In the icon's own pixels: the page may be scaled down to fit the window.
            const at = (client, start, size, own) => Math.min(Math.max((client - start) / size, 0), 1) * own;
            const x = at(event.clientX, box.left, box.width, icon.offsetWidth);
            const y = at(event.clientY, box.top, box.height, icon.offsetHeight);
            const copy = icon.cloneNode(true);
            for (const node of [copy, ...copy.querySelectorAll("[id]")]) node.removeAttribute("id");
            copy.style.cssText = `position: fixed; top: -1000px; left: 0; width: ${icon.offsetWidth}px; height: ${icon.offsetHeight}px; margin: 0; background: transparent;`;
            document.body.append(copy);
            event.dataTransfer.setDragImage(copy, x, y);
            requestAnimationFrame(() => copy.remove());
        }
        // Its place fades once the browser has taken the drag image (taken right after dragstart).
        const app = dragged;
        requestAnimationFrame(() => app === dragged && app.classList.add("dragging"));
    });
    // On the whole page, so dragging past the launcher's top or bottom keeps scrolling it.
    document.addEventListener("dragover", (event) => {
        if (dragged) edgeScroll(event);
    });
    section.addEventListener("dragend", () => {
        dragged?.classList.remove("dragging");
        dragged = null;
        mark(null);
    });
    section.addEventListener("dragover", (event) => {
        const target = slot(event);
        mark(target);
        if (target) event.preventDefault();
    });
    // The two apps trade places: within the favorites, or one from below coming up for the other.
    section.addEventListener("drop", (event) => {
        const target = slot(event);
        if (!target) return;
        event.preventDefault();
        const ids = [...grid.children].map((app) => app.dataset.app);
        const from = ids.indexOf(dragged.dataset.app);
        const to = ids.indexOf(target.dataset.app);
        if (from >= 0) ids[from] = target.dataset.app;
        if (to >= 0) ids[to] = dragged.dataset.app;
        show(ids);
    });
    setEditing(false);

    return {
        cancel,
        get state() {
            return {
                folded: section.classList.contains("folded"),
                draft: editing() ? [...grid.children].map((app) => app.dataset.app) : null,
            };
        },
        // Reads the saved launcher (first load, and after a full reset).
        async refresh(state) {
            saved = [...(await load())];
            cancel();
            setFolded(state?.folded === true);
            const draft = state?.draft;
            if (draft?.length === saved.length && draft.every((id) => apps.some((app) => app.dataset.app === id))) {
                show(draft);
                setEditing(true);
            }
        },
    };
}
