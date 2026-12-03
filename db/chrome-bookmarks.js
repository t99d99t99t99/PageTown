import { webUrl } from "../shared/validation.js";
import { isGeneralCategory } from "./category.js";

export function chromeFolderCategoryName(title) {
    return Array.from(title?.trim() || "이름 없는 폴더")
        .slice(0, 10)
        .join("")
        .trim();
}

function* bookmarkNodes(nodes) {
    for (const node of nodes) {
        if (node.url) yield node;
        else yield* bookmarkNodes(node.children ?? []);
    }
}

function writableContainers(tree) {
    return tree.flatMap((root) => root.children ?? []).filter((folder) => !folder.unmodifiable);
}

function userFolders(containers) {
    return containers.flatMap((container) =>
        (container.children ?? []).filter((node) => !node.url && !node.unmodifiable),
    );
}

export function reconcileChromeFolders(folders, categories) {
    const previousFolders = new Map(
        categories.flatMap((category) => (category.chromeFolderIds ?? []).map((id) => [id, category])),
    );
    const grouped = new Map();
    const namesById = new Map();
    for (const folder of folders) {
        const name = chromeFolderCategoryName(folder.title);
        namesById.set(folder.id, name);
        if (!grouped.has(name)) grouped.set(name, []);
        grouped.get(name).push(folder.id);
    }

    const byFolder = new Map();
    const assigned = new Map();
    let created = 0;
    let changed = false;
    for (const [name, ids] of grouped) {
        let category = categories.find((item) => item.name === name);
        if (!category) {
            // Keep the category when all of its remaining Chrome folders share the new name.
            const previous = new Set(ids.map((id) => previousFolders.get(id)).filter(Boolean));
            const [candidate] = previous;
            if (
                previous.size === 1 &&
                !isGeneralCategory(candidate) &&
                candidate.chromeFolderIds.every((id) => !namesById.has(id) || namesById.get(id) === name)
            ) {
                category = candidate;
                category.name = name;
                changed = true;
            } else {
                category = { id: crypto.randomUUID(), name, createdAt: Date.now() };
                categories.push(category);
                created++;
            }
        }
        assigned.set(category.id, ids.sort());
        for (const id of ids) byFolder.set(id, category);
    }

    for (const category of categories) {
        const ids = assigned.get(category.id) ?? [];
        if (JSON.stringify(ids) === JSON.stringify(category.chromeFolderIds ?? [])) continue;
        if (ids.length) category.chromeFolderIds = ids;
        else delete category.chromeFolderIds;
        changed = true;
    }
    return { byFolder, previousFolders, created, changed };
}

async function destinationFolder(api, containers, category, current) {
    const otherFolders = containers.filter((folder) => folder.folderType === "other");
    const other =
        otherFolders.find((folder) => current && folder.syncing === current.syncing) ??
        otherFolders[0] ??
        containers.find((folder) => folder.id === "2");
    if (!category || isGeneralCategory(category)) {
        if (current && !other) throw new Error("Chrome의 기타 북마크 폴더를 찾지 못했습니다.");
        return other?.id;
    }

    const matching = userFolders(containers).filter(
        (folder) => chromeFolderCategoryName(folder.title) === category.name,
    );
    const linked = matching.filter((folder) => category.chromeFolderIds?.includes(folder.id));
    const available = linked.length ? linked : matching;
    const sameStore = current ? available.filter((folder) => folder.syncing === current.syncing) : available;
    const candidates = sameStore.length ? sameStore : available;
    const folder = candidates.find((node) => node.title === category.name) ?? candidates[0];
    return folder?.id ?? (await api.create({ title: category.name, parentId: other?.id })).id;
}

export function createChromeBookmarkWriter(settings) {
    return async (bookmark, previous, category, savedBookmarks) => {
        const api = globalThis.chrome?.bookmarks;
        if (!api?.getTree || !(await settings.get()).autoSyncBookmarks) return undefined;

        try {
            const tree = await api.getTree();
            const containers = writableContainers(tree);
            const nodes = [...bookmarkNodes(tree)];
            const reserved = new Set(
                savedBookmarks.filter((item) => item.id !== bookmark.id).map((item) => item.chromeId),
            );
            const findUrl = (address) => {
                const href = webUrl(address)?.href;
                return (
                    href &&
                    nodes.find(
                        (node) => !node.unmodifiable && !reserved.has(node.id) && webUrl(node.url)?.href === href,
                    )
                );
            };
            const linked = previous?.chromeId && nodes.find((node) => node.id === previous.chromeId);
            const current = linked || findUrl(previous?.url) || findUrl(bookmark.url);
            if (!current) {
                const parentId = await destinationFolder(api, containers, category);
                return (await api.create({ parentId, title: bookmark.name, url: bookmark.url })).id;
            }
            if (!previous) return current.id;
            if (current.unmodifiable) throw new Error("관리되는 Chrome 북마크는 변경할 수 없습니다.");

            const changes = {};
            const original = {};
            if (previous.name !== bookmark.name && current.title !== bookmark.name) {
                changes.title = bookmark.name;
                original.title = current.title;
            }
            if (previous.url !== bookmark.url && webUrl(current.url)?.href !== webUrl(bookmark.url)?.href) {
                changes.url = bookmark.url;
                original.url = current.url;
            }
            const parentId =
                previous.category !== bookmark.category
                    ? await destinationFolder(api, containers, category, current)
                    : current.parentId;
            const update = Object.keys(changes).length > 0;
            if (update) await api.update(current.id, changes);
            if (parentId !== current.parentId) {
                try {
                    await api.move(current.id, { parentId });
                } catch (error) {
                    if (update) await api.update(current.id, original).catch(console.error);
                    throw error;
                }
            }
            return current.id;
        } catch (cause) {
            throw new Error("Chrome 북마크에 변경 사항을 저장하지 못했습니다. 다시 시도해 주세요.", { cause });
        }
    };
}

export function createChromeCategoryRenamer(settings, readBookmarks) {
    function renameError(cause) {
        throw new Error("Chrome 폴더 이름을 변경하지 못했습니다. 다시 시도해 주세요.", { cause });
    }

    return async (category, name) => {
        const api = globalThis.chrome?.bookmarks;
        if (!api?.getTree || !(await settings.get()).autoSyncBookmarks) return;

        const tree = await api.getTree().catch(renameError);
        const folders = userFolders(writableContainers(tree));
        const matches = folders.filter((folder) => chromeFolderCategoryName(folder.title) === category.name);
        if (!matches.length) return;

        let candidates = matches;
        if (matches.length > 1) {
            const linkedFolders = matches.filter((folder) => category.chromeFolderIds?.includes(folder.id));
            if (linkedFolders.length) candidates = linkedFolders;
            const linkedIds = new Set(
                (await readBookmarks())
                    .filter((bookmark) => bookmark.category === category.id && bookmark.chromeId)
                    .map((bookmark) => bookmark.chromeId),
            );
            const linked = candidates.filter((folder) =>
                [...bookmarkNodes(folder.children ?? [])].some((node) => linkedIds.has(node.id)),
            );
            const exact = candidates.filter((folder) => folder.title === category.name);
            if (linked.length) candidates = linked;
            else if (exact.length) candidates = exact;
        }
        if (candidates.length !== 1) throw new Error("이 카테고리에 해당하는 Chrome 폴더를 하나로 구분할 수 없습니다.");

        const [folder] = candidates;
        if (folders.some((item) => item.id !== folder.id && chromeFolderCategoryName(item.title) === name)) {
            throw new Error("Chrome에 같은 이름의 폴더가 이미 있습니다.");
        }
        await api.update(folder.id, { title: name }).catch(renameError);
    };
}
