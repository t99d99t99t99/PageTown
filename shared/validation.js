export function bookmarkNameError(value) {
    return typeof value === "string" && value.trim() ? "" : "페이지 이름을 입력해 주세요.";
}
export function categoryError(value, categories, exceptId) {
    const name = value.trim();
    if (!name) return "카테고리 이름을 입력해 주세요.";
    if (categories.some((item) => item.id !== exceptId && item.name.trim() === name))
        return "이미 사용 중인 카테고리 이름입니다.";
    return "";
}
export function webUrl(value) {
    try {
        const url = new URL(value);
        return ["https:", "http:"].includes(url.protocol) ? url : null;
    } catch {
        return null;
    }
}
