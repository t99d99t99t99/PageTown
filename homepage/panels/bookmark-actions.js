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
    $("delete-bookmark").addEventListener("click", () => {
        if (!bookmarkTooltip.activeBookmark) return;
        deletingBookmark = { id: bookmarkTooltip.activeBookmark.id, name: bookmarkTooltip.activeBookmark.name };
        hideTooltip();
        $("bookmark-delete-name").textContent = `‘${deletingBookmark.name}’ 북마크가 삭제됩니다.`;
        $("bookmark-delete-status").textContent = "";
        $("bookmark-delete").showModal();
    });
    $("cancel-bookmark-delete").addEventListener("click", () => $("bookmark-delete").close());
    $("confirm-bookmark-delete").addEventListener("click", async () => {
        $("confirm-bookmark-delete").disabled = true;
        try {
            const removed = await bookmarks.remove(deletingBookmark.id);
            $("bookmark-delete").close();
            toast(removed ? "북마크를 삭제했습니다." : "이미 삭제된 북마크입니다.");
        } catch (error) {
            $("bookmark-delete-status").textContent = "삭제하지 못했습니다. 다시 시도해 주세요.";
            console.error(error);
        } finally {
            $("confirm-bookmark-delete").disabled = false;
        }
    });

    let memoQueue = Promise.resolve();
    $("tooltip-memo").addEventListener("input", (event) => {
        if (!bookmarkTooltip.activeBookmark) return;
        const id = bookmarkTooltip.activeBookmark.id;
        const memo = event.currentTarget.value;
        bookmarkTooltip.activeBookmark.memo = memo;
        memoQueue = memoQueue
            .then(() => bookmarks.edit(id, { memo }))
            .catch((error) => {
                console.error(error);
                toast("메모를 저장하지 못했습니다.");
            });
    });
}
