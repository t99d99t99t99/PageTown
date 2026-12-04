export function createToast($) {
    const DEFAULT_DURATION = 3000;
    const ACTION_DURATION = 7000;
    let toastTimer;

    // `action` ({ label, run }) adds a button to the message, e.g. "되돌리기"; it stays up longer.
    function toast(message, tone = "default", action = null) {
        clearTimeout(toastTimer);
        $("toast").classList.toggle("toast-subtle", tone === "subtle");
        $("toast").textContent = message;
        $("toast").classList.toggle("toast-with-action", Boolean(action));
        if (action) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "toast-action";
            button.textContent = action.label;
            button.addEventListener("click", () => {
                $("toast").hidden = true;
                action.run();
            });
            $("toast").append(button);
        }
        $("toast").hidden = false;
        toastTimer = setTimeout(
            () => {
                $("toast").hidden = true;
            },
            action ? ACTION_DURATION : DEFAULT_DURATION,
        );
    }

    return toast;
}
