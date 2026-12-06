// The always-present General category supplies the user's color for filled controls.
export function applyActionColor(color, root = document.documentElement) {
    if (!/^#[\da-f]{6}$/i.test(color ?? "")) {
        root.style.removeProperty("--color-primary");
        root.style.removeProperty("--color-primary-content");
        root.style.removeProperty("--color-primary-icon-invert");
        return;
    }
    const channels = color.match(/[\da-f]{2}/gi).map((part) => Number.parseInt(part, 16) / 255);
    const linear = channels.map((channel) =>
        channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    const blackContrast = (luminance + 0.05) / 0.05;
    const whiteContrast = 1.05 / (luminance + 0.05);
    const darkForeground = blackContrast >= whiteContrast;
    root.style.setProperty("--color-primary", color);
    root.style.setProperty("--color-primary-content", darkForeground ? "#000000" : "#ffffff");
    root.style.setProperty("--color-primary-icon-invert", darkForeground ? "0" : "1");
}
