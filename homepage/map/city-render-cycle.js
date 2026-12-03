import { layoutFingerprint, snapshotFromGroups } from "../interactions/building-move.js";
import { isDamaged } from "./building-rules.js";

export function createCityRenderCycle({
    $,
    settings,
    arrangeCity,
    getLandSpacing,
    setLandSpacing,
    setLandSpacingInLayout,
    setDecorationDensity,
    setOpenInNewTab,
    setWebSearchEnabled,
    setPicketSize,
    setEmptySpaceFill,
    traffic,
    isBusy,
    setRenderWaiting,
    getBookmarkEditor,
    hideTooltip,
    setLastGroups,
    setMapState,
    getEmptySpaceFill,
    getDecorationDensity,
    getDrawnSignature,
    setDrawnSignature,
    drawCity,
    categoryFocus,
    renderCategories,
    bookmarkTooltip,
    applyFilter,
    getOpenInNewTab,
}) {
    let renderVersion = 0;

    async function render() {
        if (isBusy()) {
            setRenderWaiting(true);
            return;
        }
        const version = ++renderVersion;
        try {
            const mapSettings = await settings.get();
            const refit = getLandSpacing() !== null && getLandSpacing() !== mapSettings.landSpacing;
            setLandSpacing(mapSettings.landSpacing);
            setLandSpacingInLayout(mapSettings.landSpacing);
            const { groups, total } = await arrangeCity(refit);
            if (version !== renderVersion) return;
            setDecorationDensity(mapSettings.decorationDensity);
            setOpenInNewTab(mapSettings.openInNewTab);
            setWebSearchEnabled(mapSettings.webSearchEnabled);
            setPicketSize(mapSettings.picketSize);
            setEmptySpaceFill(mapSettings.emptySpaceFill);
            traffic.setEnabled(mapSettings.cityAnimation);
            if (isBusy()) {
                setRenderWaiting(true);
                return;
            }

            const snapshot = snapshotFromGroups(groups);
            setMapState({ snapshot, fingerprint: layoutFingerprint(snapshot.categories, snapshot.bookmarks) });
            const bookmarkEditor = getBookmarkEditor();
            if (bookmarkEditor.designPreview || bookmarkEditor.iconPreview)
                for (const group of groups)
                    group.items = group.items.map((bookmark) => {
                        const design =
                            bookmark.id === bookmarkEditor.designPreview?.id ? bookmarkEditor.designPreview : null;
                        const icon = bookmark.id === bookmarkEditor.iconPreview?.id ? bookmarkEditor.iconPreview : null;
                        return design || icon
                            ? {
                                  ...bookmark,
                                  ...(design ? { buildingDesign: design.buildingDesign } : {}),
                                  ...icon?.changes,
                              }
                            : bookmark;
                    });

            hideTooltip();
            setLastGroups(groups);
            const { photoDataUrl: photo, ...fill } = getEmptySpaceFill();
            const signature = JSON.stringify([
                getDecorationDensity(),
                fill,
                photo.length,
                photo.slice(0, 64),
                photo.slice(-64),
                groups
                    .map((group) => ({
                        id: group.category.id,
                        category: group.category,
                        area: group.area,
                        picket: group.picket,
                        items: group.items
                            .map((bookmark) => ({
                                ...bookmark,
                                damaged: isDamaged(bookmark),
                                cell: group.cells.get(bookmark.id),
                            }))
                            .sort((a, b) => String(a.id).localeCompare(String(b.id))),
                    }))
                    .sort((a, b) => String(a.id).localeCompare(String(b.id))),
            ]);
            if (signature !== getDrawnSignature()) {
                drawCity(groups);
                setDrawnSignature(signature);
            }

            if (
                categoryFocus.selectedCategory &&
                !groups.some((group) => group.category.id === categoryFocus.selectedCategory)
            )
                categoryFocus.selectedCategory = null;
            renderCategories(groups);
            if (
                bookmarkTooltip.activeBookmark &&
                !groups.some((group) => group.items.some((item) => item.id === bookmarkTooltip.activeBookmark.id))
            )
                hideTooltip();
            $("map-status").textContent = total
                ? ""
                : "저장한 페이지가 아직 없습니다. 확장프로그램에서 첫 페이지를 저장해 보세요.";
            if ($("bookmark-editor").open && bookmarkEditor.editingBookmark) {
                bookmarkTooltip.activeLink = $("buildings").querySelector(
                    `.building[data-bookmark="${CSS.escape(String(bookmarkEditor.editingBookmark.id))}"] .building-link`,
                );
                bookmarkTooltip.activeLink?.closest(".building").classList.add("focused-building");
            }
            applyFilter();
            for (const link of $("buildings").querySelectorAll(".building-link"))
                link.target = getOpenInNewTab() ? "_blank" : "_self";
        } catch (error) {
            if (version !== renderVersion) return;
            $("map-status").textContent = "북마크를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.";
            console.error(error);
        }
    }

    return { render };
}
