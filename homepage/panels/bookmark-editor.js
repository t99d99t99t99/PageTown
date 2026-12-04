import { buildingPicker } from "../../shared/buildings/building-picker.js";
import { categorySelect } from "../../shared/category-select.js";
import { createColorPicker } from "../../shared/colors/color-picker.js";
import { isBookmarkEmoji } from "../../shared/emoji/emoji-data.js";
import { createEmojiPicker } from "../../shared/emoji/emoji-picker.js";
import { applyBookmarkIconMode, bookmarkEmoji, bookmarkIconUrl } from "../../shared/site-icons.js";
import { bookmarkNameError, categoryError, webUrl } from "../../shared/validation.js";
import { element } from "../dom.js";
import { buildingTexture } from "../map/building-rules.js";
import { assignCategoryColors, colors } from "../map/category-colors.js";

export function createBookmarkEditor({
    $,
    bookmarks,
    categories,
    toast,
    render,
    hideTooltip,
    getActiveBookmark,
    revealBuilding,
    tooltip,
    onSessionChange,
}) {
    let editingBookmark;
    let draftEditCategory = null;
    let editCategories = [];
    let initialDesign = null;
    let editDesignPreview = null;
    let editIconPreview = null;
    let editUseEmoji = false;
    let editEmoji = "😊";
    function positionEditorPopup(popup, anchor, gap = 0, clampBottom = true) {
        // The dialog is scaled with the homepage; convert viewport bounds to its local coordinates.
        const editor = $("bookmark-editor");
        const bounds = editor.getBoundingClientRect();
        const anchorBounds = anchor.getBoundingClientRect();
        const scaleX = bounds.width / editor.offsetWidth;
        const scaleY = bounds.height / editor.offsetHeight;
        popup.style.left = `${Math.max(
            0,
            Math.min(
                (anchorBounds.left - bounds.left) / scaleX - editor.clientLeft,
                editor.clientWidth - popup.offsetWidth,
            ),
        )}px`;
        const top = (anchorBounds.bottom - bounds.top) / scaleY - editor.clientTop + gap;
        popup.style.top = `${Math.max(0, clampBottom ? Math.min(top, editor.clientHeight - popup.offsetHeight) : top)}px`;
    }
    function renderEditIcon() {
        const preview = $("edit-icon-preview");
        preview.replaceChildren();
        applyBookmarkIconMode(preview, { ...editingBookmark, useEmoji: editUseEmoji });
        if (editUseEmoji) {
            preview.textContent = editEmoji;
            return;
        }
        preview.textContent = "🌐";
        const src = bookmarkIconUrl({ ...editingBookmark, useEmoji: false });
        if (!src) return;
        const image = element("img", "editor-site-icon");
        image.alt = "";
        image.hidden = true;
        image.addEventListener(
            "load",
            () => {
                if (!image.isConnected) return;
                preview.replaceChildren(image);
                image.hidden = false;
            },
            { once: true },
        );
        image.addEventListener("error", () => image.remove(), { once: true });
        image.src = src;
        preview.append(image);
    }
    function editIconChanges() {
        const changes = {};
        if (editUseEmoji !== (editingBookmark.useEmoji === true)) changes.useEmoji = editUseEmoji;
        if (editEmoji !== editingBookmark.emoji && (editUseEmoji || editingBookmark.emoji !== undefined))
            changes.emoji = editEmoji;
        return changes;
    }
    function previewEditIcon() {
        renderEditIcon();
        if (!editingBookmark || !$("bookmark-editor").open) return;
        const changes = editIconChanges();
        editIconPreview = Object.keys(changes).length ? { id: editingBookmark.id, changes } : null;
        render();
    }
    const editEmojiPicker = createEmojiPicker($("edit-emoji-picker"), {
        onChange(emoji) {
            editEmoji = emoji;
            editUseEmoji = true;
            previewEditIcon();
        },
        onUseSiteIcon() {
            editUseEmoji = false;
            previewEditIcon();
        },
        position(picker, trigger) {
            const gap = Number.parseFloat(getComputedStyle(picker).getPropertyValue("--editor-emoji-picker-gap"));
            positionEditorPopup(picker, trigger, gap);
        },
    });
    $("edit-icon").addEventListener("click", () => {
        editCategoryColorPicker.close();
        if (editEmojiPicker.isOpen) editEmojiPicker.close();
        else editEmojiPicker.open($("edit-icon"), editUseEmoji ? editEmoji : "");
    });
    const editCategoryColorPicker = createColorPicker($("edit-new-category-color-picker"), {
        onChange(color) {
            if (!draftEditCategory) return;
            draftEditCategory.color = color;
            draftEditCategory.customColor = true;
            $("edit-new-category-color").style.backgroundColor = color;
            editDesign.setColor(color);
        },
        position(picker, trigger) {
            const field = trigger.closest(".editor-new-category-input") ?? trigger;
            const gap = Number.parseFloat(getComputedStyle(picker).getPropertyValue("--color-picker-trigger-gap"));
            positionEditorPopup(picker, field, gap, false);
        },
    });
    $("edit-new-category-color").addEventListener("click", () => {
        if (!draftEditCategory) return;
        editEmojiPicker.close();
        if (editCategoryColorPicker.isOpen) editCategoryColorPicker.close();
        else editCategoryColorPicker.open(draftEditCategory.color, $("edit-new-category-color"));
    });
    document.querySelector(".editor-content").addEventListener("scroll", () => {
        editCategoryColorPicker.close();
        editEmojiPicker.close();
    });
    const editDesign = buildingPicker({
        host: $("edit-designs"),
        previous: $("edit-previous-design"),
        next: $("edit-next-design"),
        onChange(buildingDesign) {
            if (!editingBookmark || !$("bookmark-editor").open) return;
            editDesignPreview = buildingDesign === initialDesign ? null : { id: editingBookmark.id, buildingDesign };
            render();
        },
    });
    // The design strip shows the walls in the color of the chosen category.
    const paintEditDesign = (id) => {
        const color = editCategories.find((category) => category.id === id)?.color;
        if (color) editDesign.setColor(color);
    };
    const editSelect = categorySelect($("edit-category"), { onChange: paintEditDesign });
    function setEditCategoryMode(create) {
        editCategoryColorPicker.close();
        draftEditCategory = create
            ? {
                  id: crypto.randomUUID(),
                  color: colors.find((color) => !editCategories.some((item) => item.color === color)) ?? colors[0],
                  customColor: false,
              }
            : null;
        $("edit-category").hidden = create;
        $("edit-new-category").hidden = create;
        $("edit-new-category-fields").hidden = !create;
        $("edit-category-label").textContent = create ? "새 카테고리 이름" : "카테고리";
        $("edit-new-category-error").textContent = "";
        $("edit-new-category-name").removeAttribute("aria-invalid");
        if (create) {
            $("edit-new-category-name").value = "일반";
            $("edit-new-category-color").style.backgroundColor = draftEditCategory.color;
            editDesign.setColor(draftEditCategory.color);
            $("edit-new-category-name").focus();
            $("edit-new-category-name").select();
        } else paintEditDesign(editSelect.value);
    }
    $("edit-new-category").addEventListener("click", () => setEditCategoryMode(true));
    $("edit-existing-category").addEventListener("click", () => {
        setEditCategoryMode(false);
        editSelect.trigger.focus();
    });
    function closeEditor() {
        editCategoryColorPicker.close();
        editEmojiPicker.close();
        $("bookmark-editor").close();
        hideTooltip();
    }
    $("cancel-editor").addEventListener("click", closeEditor);
    let editorBackdropPressed = false;
    function isEditorBackdrop(event) {
        const editor = $("bookmark-editor");
        if (event.target !== editor) return false;
        const bounds = editor.getBoundingClientRect();
        return (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
        );
    }
    $("bookmark-editor").addEventListener("pointerdown", (event) => {
        editorBackdropPressed = event.button === 0 && isEditorBackdrop(event);
    });
    $("bookmark-editor").addEventListener("pointercancel", () => {
        editorBackdropPressed = false;
    });
    $("bookmark-editor").addEventListener("click", (event) => {
        const dismiss = editorBackdropPressed && event.button === 0 && isEditorBackdrop(event);
        editorBackdropPressed = false;
        if (dismiss && !$("save-editor").disabled) closeEditor();
    });
    function keepBuildingVisible(left, top) {
        const dialog = $("bookmark-editor");
        if (!dialog.open || !editingBookmark) return;
        const bounds = dialog.getBoundingClientRect();
        dialog.style.left = `${Math.max(12, Math.min(left ?? bounds.left, innerWidth - bounds.width - 12))}px`;
        dialog.style.setProperty(
            "--editor-top",
            `${Math.max(12, Math.min(top ?? bounds.top, innerHeight - bounds.height - 12))}px`,
        );
        revealBuilding(editingBookmark.id, dialog.getBoundingClientRect());
    }

    async function open(id, draft) {
        if (!id) return;
        try {
            editingBookmark = await bookmarks.get(id);
            if (!editingBookmark) {
                if (!draft) toast("삭제된 북마크입니다.");
                hideTooltip();
                return;
            }
            editCategories = assignCategoryColors(await categories.get()).categories;
            editSelect.setItems(editCategories, editingBookmark.category);
            setEditCategoryMode(false);
            // Start from the design the map draws now; bookmarks saved without one get it from their id.
            const { family, variant } = buildingTexture(0, editingBookmark.id, false, editingBookmark.buildingDesign);
            editDesign.select(editingBookmark.buildingDesign, { family, variant });
            initialDesign = editDesign.value;
            paintEditDesign(editingBookmark.category);
            $("edit-name").value = draft?.name ?? editingBookmark.name;
            $("edit-url").value = draft?.url ?? editingBookmark.url;
            editUseEmoji = Boolean(bookmarkEmoji(editingBookmark));
            editEmoji = isBookmarkEmoji(editingBookmark.emoji) ? editingBookmark.emoji : "😊";
            renderEditIcon();
            for (const field of ["edit-name", "edit-url"]) $(field).removeAttribute("aria-invalid");
            for (const field of ["edit-name-error", "edit-url-error", "edit-status"]) $(field).textContent = "";
            const left = draft?.left ?? Number.parseFloat(tooltip.style.left),
                top = draft?.top ?? Number.parseFloat(tooltip.style.top);
            const dialog = $("bookmark-editor");
            // The rest of the map fades further than for the detail card; the building stays sharp.
            $("world").classList.add("editor-focus");
            dialog.showModal();
            hideTooltip();
            if (draft) {
                if (draft.category !== undefined) editSelect.value = draft.category;
                setEditCategoryMode(draft.newCategory !== undefined);
                if (draftEditCategory) $("edit-new-category-name").value = draft.newCategory;
                if (draft.design) editDesign.select(draft.design);
                if (editDesign.value !== initialDesign) editDesignPreview = { id, buildingDesign: editDesign.value };
                editUseEmoji = draft.icon?.useEmoji ?? editUseEmoji;
                editEmoji = draft.icon?.emoji ?? editEmoji;
                const changes = editIconChanges();
                if (Object.keys(changes).length) editIconPreview = { id, changes };
                renderEditIcon();
                if (draft.emojiPicker)
                    editEmojiPicker.open($("edit-icon"), editUseEmoji ? editEmoji : "", draft.emojiPicker);
            }
            keepBuildingVisible(left || 12, top || 12);
            onSessionChange();
        } catch (error) {
            toast("북마크를 불러오지 못했습니다.");
            console.error(error);
        }
    }
    $("edit-bookmark").addEventListener("click", () => open(getActiveBookmark()?.id));
    // Validate changed fields; preserve untouched names and URLs from stored data.
    const nameChanged = () => $("edit-name").value.trim() !== editingBookmark?.name;
    const urlChanged = () => $("edit-url").value.trim() !== editingBookmark?.url;
    function validateEditor() {
        const nameMessage = nameChanged() ? bookmarkNameError($("edit-name").value) : "";
        const urlMessage = !urlChanged() || webUrl($("edit-url").value) ? "" : "http 또는 https 주소를 입력해 주세요.";
        const categoryMessage = draftEditCategory
            ? categoryError($("edit-new-category-name").value, editCategories)
            : "";
        $("edit-new-category-error").textContent = categoryMessage;
        $("edit-new-category-name").setAttribute("aria-invalid", String(Boolean(categoryMessage)));
        $("edit-name-error").textContent = nameMessage;
        $("edit-url-error").textContent = urlMessage;
        $("edit-name").setAttribute("aria-invalid", String(Boolean(nameMessage)));
        $("edit-url").setAttribute("aria-invalid", String(Boolean(urlMessage)));
        return !nameMessage && !urlMessage && !categoryMessage;
    }
    $("edit-name").addEventListener("input", validateEditor);
    $("edit-url").addEventListener("input", validateEditor);
    $("edit-new-category-name").addEventListener("input", validateEditor);
    $("edit-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        if ($("save-editor").disabled) return;
        if (!validateEditor()) return;
        if (!draftEditCategory && !editSelect.value) {
            $("edit-status").textContent = "카테고리를 선택해 주세요.";
            editSelect.trigger.focus();
            return;
        }
        $("save-editor").disabled = true;
        $("cancel-editor").disabled = true;
        document.querySelector(".editor-content").inert = true;
        try {
            if (draftEditCategory) {
                const latest = await categories.get();
                const error = categoryError($("edit-new-category-name").value, latest);
                if (error) throw new Error(error);
                if (!(await bookmarks.get(editingBookmark.id))) throw new Error("삭제된 북마크입니다.");
                const created = await categories.add({
                    ...draftEditCategory,
                    name: $("edit-new-category-name").value.trim(),
                });
                editCategories = assignCategoryColors(await categories.get()).categories;
                editSelect.setItems(editCategories, created.id);
                setEditCategoryMode(false);
            }
            if (!(await categories.get(editSelect.value)))
                throw new Error("카테고리가 삭제되었습니다. 다시 선택해 주세요.");
            const changes = { category: editSelect.value };
            if (nameChanged()) changes.name = $("edit-name").value.trim();
            if (urlChanged()) changes.url = $("edit-url").value.trim();
            if (editDesign.value !== initialDesign) changes.buildingDesign = editDesign.value;
            Object.assign(changes, editIconChanges());
            const result = await bookmarks.edit(editingBookmark.id, changes);
            if (!result) throw new Error("삭제된 북마크입니다.");
            closeEditor();
            toast("북마크를 수정했습니다.");
        } catch (error) {
            $("edit-status").textContent = error.message || "저장하지 못했습니다.";
            console.error(error);
        } finally {
            $("save-editor").disabled = false;
            $("cancel-editor").disabled = false;
            document.querySelector(".editor-content").inert = false;
        }
    });
    $("bookmark-editor").addEventListener("close", () => {
        const hadPreview = editDesignPreview !== null || editIconPreview !== null;
        editDesignPreview = null;
        editIconPreview = null;
        editCategoryColorPicker.close();
        editEmojiPicker.close();
        editingBookmark = null;
        draftEditCategory = null;
        $("world").classList.remove("editor-focus");
        hideTooltip();
        if (hadPreview) render();
    });
    $("bookmark-editor").addEventListener("cancel", async (event) => {
        if ($("save-editor").disabled) {
            event.preventDefault();
            return;
        }
        if (editEmojiPicker.isOpen) {
            event.preventDefault();
            editEmojiPicker.close(true);
            return;
        }
        if (!editDesignPreview && !editIconPreview) return;
        event.preventDefault();
        $("save-editor").disabled = true;
        $("cancel-editor").disabled = true;
        document.querySelector(".editor-content").inert = true;
        try {
            const changes = editIconChanges();
            if (editDesignPreview) changes.buildingDesign = editDesignPreview.buildingDesign;
            const result = await bookmarks.edit(editingBookmark.id, changes);
            if (!result) throw new Error("삭제된 북마크입니다.");
            closeEditor();
        } catch (error) {
            $("edit-status").textContent = "변경 사항을 저장하지 못했습니다. 다시 시도해 주세요.";
            console.error(error);
        } finally {
            $("save-editor").disabled = false;
            $("cancel-editor").disabled = false;
            document.querySelector(".editor-content").inert = false;
        }
    });
    return {
        open,
        keepBuildingVisible,
        get state() {
            const editor = $("bookmark-editor");
            if (!editor.open || !editingBookmark) return null;
            const name = $("edit-name").value;
            const url = $("edit-url").value;
            return {
                id: editingBookmark.id,
                left: Number.parseFloat(editor.style.left),
                top: editor.getBoundingClientRect().top,
                ...(name !== editingBookmark.name ? { name } : {}),
                ...(url !== editingBookmark.url ? { url } : {}),
                ...(draftEditCategory ? { newCategory: $("edit-new-category-name").value } : {}),
                ...(editSelect.value !== editingBookmark.category ? { category: editSelect.value } : {}),
                ...(editDesignPreview ? { design: editDesignPreview.buildingDesign } : {}),
                ...(editIconPreview ? { icon: editIconPreview.changes } : {}),
                emojiPicker: editEmojiPicker.state,
            };
        },
        get designPreview() {
            return editDesignPreview;
        },
        get iconPreview() {
            return editIconPreview;
        },
    };
}
