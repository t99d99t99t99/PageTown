const definitions = [
    [
        "수업 자료",
        [
            ["수업 공지", "https://example.com/class-notice"],
            ["팀 과제 안내", "https://example.com/team-project"],
        ],
    ],
    [
        "작업 도구",
        [
            ["Figma", "https://www.figma.com/"],
            ["GitHub", "https://github.com/"],
        ],
    ],
    [
        "즐겨찾기",
        [
            ["YouTube", "https://www.youtube.com/"],
            ["네이버", "https://www.naver.com/"],
        ],
    ],
    [
        "구글",
        [
            ["Gmail", "https://mail.google.com/"],
            ["Google Drive", "https://drive.google.com/"],
        ],
    ],
];

// Demo categories and bookmarks in the DB storage format.
export function createDemoData() {
    const now = Date.now();
    const categories = [];
    const bookmarks = [];
    for (const [name, links] of definitions) {
        const category = { id: crypto.randomUUID(), name, createdAt: now };
        categories.push(category);
        for (const [title, url] of links) {
            bookmarks.push({ id: crypto.randomUUID(), url, name: title, category: category.id, savedAt: now });
        }
    }
    return { categories, bookmarks };
}

export function withoutDemoData(categories, bookmarks) {
    // Older data has no demo flag. Seeding creates all four categories and eight bookmarks at the same time.
    const seededAt = categories.find(({ name }) => name === definitions[0][0])?.createdAt;
    if (!Number.isFinite(seededAt)) return { categories, bookmarks };

    const demoByCategory = new Map();
    for (const [name, links] of definitions) {
        const category = categories.find((item) => item.name === name && item.createdAt === seededAt);
        if (!category) return { categories, bookmarks };
        demoByCategory.set(category.id, links);
    }

    const keptBookmarks = bookmarks.filter((bookmark) => {
        if (
            bookmark.savedAt !== seededAt ||
            bookmark.chromeId ||
            bookmark.memo ||
            bookmark.buildingDesign ||
            bookmark.useEmoji
        )
            return true;
        return !demoByCategory
            .get(bookmark.category)
            ?.some(([name, url]) => bookmark.name === name && bookmark.url === url);
    });
    const occupiedCategories = new Set(keptBookmarks.map(({ category }) => category));
    const keptCategories = categories.filter(
        (category) =>
            !demoByCategory.has(category.id) ||
            category.customColor ||
            category.picket ||
            occupiedCategories.has(category.id),
    );
    return { categories: keptCategories, bookmarks: keptBookmarks };
}
