import { createColorPicker } from "../../shared/colors/color-picker.js";

export function createCategoryColorEditor({ $, categories, paintCategory, toast, onSessionChange }) {
    let pickerCategory = null;
    let colorSaveTimer;
    let pendingColorChange = null;
    let draftColorChange = null;

    function persistPendingColor() {
        const change = pendingColorChange;
        pendingColorChange = null;
        if (!change) return;
        return categories.edit(change.categoryId, { color: change.color }).catch((error) => {
            toast("카테고리 색상을 저장하지 못했습니다.");
            console.error(error);
        });
    }

    function positionColorPicker(picker, trigger) {
        const canvas = $("canvas");
        const bounds = canvas.getBoundingClientRect();
        const anchor = trigger.getBoundingClientRect();
        const scaleX = bounds.width / canvas.offsetWidth;
        const scaleY = bounds.height / canvas.offsetHeight;
        const panel = trigger.closest(".category-panel")?.getBoundingClientRect() ?? anchor;
        const gap = Number.parseFloat(getComputedStyle(picker).getPropertyValue("--category-panel-overlay-gap"));
        picker.style.left = `${Math.max(8, (panel.left - bounds.left) / scaleX - picker.offsetWidth - gap)}px`;
        picker.style.top = `${Math.max(8, (anchor.top - bounds.top) / scaleY)}px`;
    }

    function updatePickerColor(color) {
        paintCategory(pickerCategory, color);
        if (draftColorChange) {
            draftColorChange(color);
            onSessionChange();
            return;
        }
        pendingColorChange = { categoryId: pickerCategory, color };
        clearTimeout(colorSaveTimer);
        colorSaveTimer = setTimeout(persistPendingColor, 180);
        onSessionChange();
    }

    const picker = createColorPicker($("category-color-picker"), {
        onChange: updatePickerColor,
        onClose() {
            clearTimeout(colorSaveTimer);
            persistPendingColor();
        },
        onError: toast,
        position: positionColorPicker,
        ignoreOutside: (target) => Boolean(target.closest(".category-color, .category-edit-input")),
    });

    function openColorPicker(categoryId, trigger, color, onDraftChange = null, state) {
        if (pendingColorChange && pendingColorChange.categoryId !== categoryId) {
            clearTimeout(colorSaveTimer);
            persistPendingColor();
        }
        if (pickerCategory === categoryId && picker.isOpen) {
            picker.close();
            return;
        }
        pickerCategory = categoryId;
        draftColorChange = onDraftChange;
        picker.open(state?.pendingColor ?? color, trigger, state?.picker);
        if (state?.pendingColor && state.pendingColor !== color) updatePickerColor(state.pendingColor);
    }

    function resetPending() {
        clearTimeout(colorSaveTimer);
        pendingColorChange = null;
    }

    return {
        openColorPicker,
        picker,
        resetPending,
        get state() {
            return picker.isOpen
                ? { id: pickerCategory, picker: picker.state, pendingColor: pendingColorChange?.color }
                : null;
        },
    };
}
