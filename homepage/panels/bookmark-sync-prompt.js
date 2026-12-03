export function showBookmarkSyncPrompt(dialog, saveChoice) {
    const form = dialog.querySelector("form");
    const buttons = [...form.querySelectorAll("button")];
    const status = dialog.querySelector(".field-error");

    return new Promise((resolve) => {
        function keepOpen(event) {
            event.preventDefault();
        }

        async function submit(event) {
            event.preventDefault();
            if (!event.submitter || buttons[0].disabled) return;
            const enabled = event.submitter.value === "yes";
            for (const button of buttons) button.disabled = true;
            status.hidden = true;
            try {
                await saveChoice(enabled);
                form.removeEventListener("submit", submit);
                dialog.removeEventListener("cancel", keepOpen);
                dialog.close();
                resolve(enabled);
            } catch (error) {
                console.error(error);
                status.textContent = "선택을 적용하지 못했습니다. 다시 시도해 주세요.";
                status.hidden = false;
            } finally {
                for (const button of buttons) button.disabled = false;
                if (dialog.open) event.submitter.focus();
            }
        }

        dialog.showModal();
        buttons[0].focus();
        dialog.addEventListener("cancel", keepOpen);
        form.addEventListener("submit", submit);
    });
}
