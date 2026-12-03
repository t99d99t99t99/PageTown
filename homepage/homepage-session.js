export function trackHomepageSession(session, snapshot, onError) {
    if (!session) return () => {};
    let timer;
    let last = JSON.stringify(session.state);

    function flush() {
        clearTimeout(timer);
        timer = undefined;
        const state = snapshot();
        const serialized = JSON.stringify(state);
        if (serialized === last) return;
        last = serialized;
        session.write(state).catch((error) => {
            if (last === serialized) last = undefined;
            onError(error);
        });
    }
    // Capture even events handled by a nested control. Read after its handler has updated the state.
    function schedule() {
        timer ??= setTimeout(flush, 150);
    }
    for (const event of ["input", "change", "compositionend", "click", "keydown", "drop", "close", "scroll"])
        document.addEventListener(event, schedule, true);
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) flush();
    });
    window.addEventListener("pagehide", flush);
    return schedule;
}
