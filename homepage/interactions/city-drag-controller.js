import { createAreaDrag } from "./area-drag.js";
import { createBuildingDrag } from "./building-drag.js";
import { createPicketDrag } from "./picket-drag.js";

export function createCityDragController({
    world,
    canvas,
    overlay,
    surface,
    toast,
    cityMutations,
    getMapState,
    getLastGroups,
    getDisplayedAreas,
    getRenderWaiting,
    setRenderWaiting,
    render,
    drawCity,
    applyFilter,
    hideTooltip,
}) {
    const buildingDrag = createBuildingDrag({
        world,
        canvas,
        overlay,
        getState: getMapState,
        onStart: hideTooltip,
        preview(result, movingId) {
            drawCity(result ? result.plan.groups : getLastGroups(), { movingId, showMoving: !result });
            applyFilter();
        },
        onEnd({ previewed }) {
            if (getRenderWaiting() || previewed) {
                setRenderWaiting(false);
                render();
            }
        },
        commit: cityMutations.commitMove,
        toast,
    });

    const picketDrag = createPicketDrag({
        world,
        canvas,
        overlay,
        onStart: hideTooltip,
        onEnd() {
            if (getRenderWaiting()) {
                setRenderWaiting(false);
                render();
            }
        },
        commit: cityMutations.commitPicket,
        toast,
    });

    const areaDrag = createAreaDrag({
        surface,
        world,
        canvas,
        getState: getMapState,
        canStart: () =>
            !buildingDrag.isDragging() && !picketDrag.isDragging() && !document.querySelector("dialog[open]"),
        onStart: hideTooltip,
        preview(result, movingId) {
            const before = getDisplayedAreas();
            const groups = result ? result.plan.groups : getLastGroups();
            drawCity(groups, { movingId: null, showMoving: true, fillAll: true });
            applyFilter();
            cityMutations.slideLands(before, groups, movingId);
        },
        async onEnd({ saved, previewed, movingId, before: snapshot }) {
            if (!saved && !previewed && !getRenderWaiting()) return;
            setRenderWaiting(false);
            const before = getDisplayedAreas();
            await render();
            cityMutations.slideLands(before, getLastGroups(), movingId);
            if (!saved) return;
            const moved = getMapState()?.fingerprint;
            toast("카테고리 땅을 옮겼습니다.", "subtle", {
                label: "되돌리기",
                async run() {
                    try {
                        if (!(await cityMutations.restoreLayout(snapshot, moved))) {
                            toast("그 뒤에 지도가 바뀌어 되돌릴 수 없습니다.");
                            return;
                        }
                        const shown = getDisplayedAreas();
                        await render();
                        cityMutations.slideLands(shown, getLastGroups(), null);
                    } catch (error) {
                        console.error(error);
                        toast("이동을 되돌리지 못했습니다.");
                    }
                },
            });
        },
        commit: cityMutations.commitAreaMove,
        toast,
    });

    return { buildingDrag, picketDrag, areaDrag };
}
