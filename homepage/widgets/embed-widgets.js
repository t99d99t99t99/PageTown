// Widgets that show a provider's official embed in an iframe. The frame's inside cannot be styled.
// Keep the providers' attribution links: their free terms require them.
import { element } from "../dom.js";

// GitHub Pages wrapper (github.com/taerim2003/webprg-widget-wrappers) for the YouTube player. YouTube refuses
// embeds without a Referer (Error 153), which extension pages lack; loaded from github.io, they play.
const YOUTUBE_WRAPPER = "https://taerim2003.github.io/webprg-widget-wrappers/youtube.html";

// weatherwidget.io: its embed script only makes this frame and posts the settings to it, so the extension
// does the same without loading outside scripts. The background follows the current weather
// ("weather_one" theme). The frame has no Korean, so the description is in English.
const WEATHER_FRAME = "https://weatherwidget.io/w/";
const WEATHER_SETTINGS = {
    href: "https://forecast7.com/en/37d57126d98/seoul/",
    label_1: "서울",
    theme: "weather_one",
    mode: "Current",
    icons: "Climacons Animated",
    scale: "0.8",
};

// KRX symbols are refused in TradingView widgets ("TradingView에서만 볼 수 있습니다"), so the default is
// the iShares MSCI South Korea ETF.
const STOCK_CONFIG = {
    symbol: "AMEX:EWY",
    width: "100%",
    height: "100%",
    locale: "kr",
    dateRange: "1M",
    colorTheme: "light",
    isTransparent: true,
    autosize: true,
};
const STOCK_LINK = "https://kr.tradingview.com/";

function frame(container, src, title) {
    const iframe = element("iframe", "widget-frame");
    iframe.src = src;
    iframe.title = title;
    iframe.loading = "lazy";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    container.append(iframe);
    return iframe;
}

function credit(container, href, text) {
    const link = element("a", "widget-credit", text);
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener";
    container.append(link);
}

export function mountWeather(container) {
    const iframe = frame(container, WEATHER_FRAME, "서울 현재 날씨");
    iframe.scrolling = "no";
    iframe.addEventListener("load", () =>
        iframe.contentWindow.postMessage(
            { ...WEATHER_SETTINGS, id: `weatherwidget-io-${crypto.randomUUID()}` },
            "https://weatherwidget.io",
        ),
    );
    return { destroy() {} };
}

export function mountStock(container) {
    const src = `https://s.tradingview.com/embed-widget/mini-symbol-overview/?locale=kr#${encodeURIComponent(JSON.stringify(STOCK_CONFIG))}`;
    frame(container, src, "TradingView 주식 시세");
    credit(container, STOCK_LINK, "TradingView 제공");
    return { destroy() {} };
}

// YouTube player: presets for background music and news, an address box, and a button that takes the
// video from an open YouTube tab. The choice is saved in `options` as `v` and/or `list`.
const VIDEO_ID = /^[\w-]{11}$/;
const LIST_ID = /^[\w-]{10,64}$/;
const YOUTUBE_PRESETS = [
    // 24/7 live streams. A channel's live streams get new IDs when restarted; replace them if one ends.
    { label: "로파이", title: "Lofi Girl 24시간 라이브", source: { v: "rFZHOHl-L8A" } },
    { label: "재즈", title: "재즈 피아노 라이브", source: { v: "Dx5qFachd3A" } },
    { label: "인기곡", title: "한국 인기곡 TOP 100", source: { list: "PL4fGSI1pDJn6jXS_Tv_N9B8Z0HTRVJE0m" } },
    { label: "뉴스", title: "YTN 24시간 라이브", source: { v: "aZyD6EPl6KU" } },
];

// Saved options as a source, keeping only valid IDs.
function cleanSource(options) {
    const source = {};
    if (VIDEO_ID.test(options?.v ?? "")) source.v = options.v;
    if (LIST_ID.test(options?.list ?? "")) source.list = options.list;
    return source.v || source.list ? source : null;
}

// A YouTube video or playlist address as a source. Private lists (watch later, likes) and automatic mixes
// cannot be embedded, so they are dropped.
function youtubeSource(raw) {
    let url;
    try {
        url = new URL(String(raw ?? "").trim());
    } catch {
        return null;
    }
    const host = url.hostname.replace(/^(www|m|music)\./, "");
    let video = "";
    if (host === "youtu.be") video = url.pathname.slice(1);
    else if (host === "youtube.com")
        video = url.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1] ?? url.searchParams.get("v") ?? "";
    else return null;
    const list = url.searchParams.get("list") ?? "";
    const embeddableList = !["WL", "LL"].includes(list) && !list.startsWith("RD");
    return cleanSource({ v: video, list: embeddableList ? list : "" });
}

const sameSource = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// YouTube hides the volume slider behind the big play button in players narrower than about 400px, so the
// player is laid out at its recommended width and scaled down to the screen.
const PLAYER_WIDTH = 480;

export function mountYoutubePlayer(container, context) {
    let current = null;
    const screen = element("div", "widget-player-screen");
    const fit = () => {
        const iframe = screen.querySelector("iframe");
        if (!iframe || !screen.clientWidth) return;
        const scale = screen.clientWidth / PLAYER_WIDTH;
        iframe.style.width = `${PLAYER_WIDTH}px`;
        iframe.style.height = `${screen.clientHeight / scale}px`;
        iframe.style.transform = `scale(${scale})`;
    };
    const resize = new ResizeObserver(fit);
    resize.observe(screen);
    const presets = element("div", "widget-player-presets");
    const presetButtons = YOUTUBE_PRESETS.map((preset) => {
        const button = element("button", "widget-player-preset", preset.label);
        button.type = "button";
        button.title = preset.title;
        button.addEventListener("click", () => choose(preset.source));
        presets.append(button);
        return button;
    });

    const form = element("form", "widget-player-form");
    const input = element("input", "widget-player-input");
    input.type = "url";
    input.placeholder = "영상·재생목록 주소";
    input.setAttribute("aria-label", "YouTube 영상이나 재생목록 주소");
    const play = element("button", "widget-player-button", "재생");
    play.type = "submit";
    form.append(input, play);
    const tabs = globalThis.chrome?.tabs;
    if (tabs?.query) {
        const fromTab = element("button", "widget-player-button", "탭에서");
        fromTab.type = "button";
        fromTab.title = "열려 있는 YouTube 탭의 영상 가져오기";
        fromTab.addEventListener("click", async () => {
            try {
                const open = await tabs.query({ url: ["*://*.youtube.com/*", "*://youtu.be/*"] });
                const found = open
                    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))
                    .map((tab) => youtubeSource(tab.url))
                    .find(Boolean);
                if (found) choose(found);
                else complain("열려 있는 YouTube 영상 탭이 없습니다.");
            } catch (error) {
                console.error(error);
                complain("YouTube 탭을 읽지 못했습니다.");
            }
        });
        form.append(fromTab);
    }
    // The browser's own bubble keeps the card from growing for one line of error.
    const complain = (message) => {
        input.setCustomValidity(message);
        input.reportValidity();
    };
    input.addEventListener("input", () => input.setCustomValidity(""));
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const source = youtubeSource(input.value);
        if (!source) {
            complain("YouTube 영상이나 재생목록 주소를 넣어 주세요.");
            return;
        }
        input.value = "";
        choose(source);
    });

    // Plays on load only when the user just picked it, so a new tab never starts sound by itself.
    function show(source, autoplay) {
        current = source;
        for (const [index, button] of presetButtons.entries())
            button.setAttribute("aria-pressed", String(sameSource(YOUTUBE_PRESETS[index].source, source)));
        if (!source) {
            screen.replaceChildren(element("p", "widget-player-empty", "아래에서 채널을 고르거나 주소를 넣어 주세요."));
            return;
        }
        const params = new URLSearchParams(source);
        if (autoplay) params.set("autoplay", "1");
        const iframe = element("iframe", "widget-frame");
        iframe.src = `${YOUTUBE_WRAPPER}?${params}`;
        iframe.title = "YouTube 플레이어";
        iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
        iframe.allowFullscreen = true;
        iframe.referrerPolicy = "strict-origin-when-cross-origin";
        screen.replaceChildren(iframe);
        fit();
    }
    function choose(source) {
        if (sameSource(source, current)) return;
        show(source, true);
        context.setOptions(source);
    }

    show(context.preview ? null : cleanSource(context.options), false);
    container.append(screen, presets, form);
    return {
        destroy() {
            resize.disconnect();
        },
        // Another tab changed the choice: show it without playing.
        setOptions(options) {
            const source = cleanSource(options);
            if (!sameSource(source, current)) show(source, false);
        },
    };
}
