export function attachBookmarkActions({ $, bookmarks, bookmarkTooltip, hideTooltip, toast }) {
    $("copy-link").addEventListener("click", async () => {
        try {
            await navigator.clipboard.writeText(bookmarkTooltip.activeBookmark.url);
            $("copy-link").textContent = "복사 완료";
            toast("클립보드에 복사되었습니다.", "subtle");
        } catch (error) {
            toast("링크를 복사하지 못했습니다. 다시 시도해 주세요.");
            console.error(error);
        }
    });

    let deletingBookmark = null;
    const deleteDialog = $("bookmark-delete");
    $("delete-bookmark").addEventListener("click", () => {
        if (!bookmarkTooltip.activeBookmark) return;
        deletingBookmark = { id: bookmarkTooltip.activeBookmark.id, name: bookmarkTooltip.activeBookmark.name };
        hideTooltip();
        $("bookmark-delete-name").textContent = `‘${deletingBookmark.name}’ 북마크가 삭제됩니다.`;
        $("bookmark-delete-status").textContent = "";
        deleteDialog.showModal();
    });
    $("cancel-bookmark-delete").addEventListener("click", () => deleteDialog.close());

    let deleteBackdropPressed = false;
    function isDeleteBackdrop(event) {
        if (event.target !== deleteDialog) return false;
        const bounds = deleteDialog.getBoundingClientRect();
        return (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
        );
    }
    deleteDialog.addEventListener("pointerdown", (event) => {
        deleteBackdropPressed = event.button === 0 && isDeleteBackdrop(event);
    });
    deleteDialog.addEventListener("pointercancel", () => {
        deleteBackdropPressed = false;
    });
    deleteDialog.addEventListener("click", (event) => {
        const dismiss = deleteBackdropPressed && event.button === 0 && isDeleteBackdrop(event);
        deleteBackdropPressed = false;
        if (dismiss && !$("confirm-bookmark-delete").disabled) deleteDialog.close();
    });

    $("confirm-bookmark-delete").addEventListener("click", async () => {
        if (!deletingBookmark) return;
        $("confirm-bookmark-delete").disabled = true;
        try {
            const removed = await bookmarks.remove(deletingBookmark.id);
            deleteDialog.close();
            toast(removed ? "북마크를 삭제했습니다." : "이미 삭제된 북마크입니다.");
        } catch (error) {
            $("bookmark-delete-status").textContent = "삭제하지 못했습니다. 다시 시도해 주세요.";
            console.error(error);
        } finally {
            $("confirm-bookmark-delete").disabled = false;
        }
    });
}
