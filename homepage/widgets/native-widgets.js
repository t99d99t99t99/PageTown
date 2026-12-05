// Widgets drawn by the extension itself: date, clock, recent bookmarks, the daily fortune and YouTube
// shortcuts.
import { applyBookmarkIconMode, bookmarkEmoji, bookmarkIconUrl } from "../../shared/site-icons.js";
import { element, safeUrl } from "../dom.js";

const RECENT_COUNT = 3;

function everyMinute(callback) {
    callback();
    let timer;
    const schedule = () => {
        timer = setTimeout(
            () => {
                callback();
                schedule();
            },
            60_000 - (Date.now() % 60_000),
        );
    };
    schedule();
    return () => clearTimeout(timer);
}

export function mountDate(container) {
    const day = element("div", "widget-date-day");
    const month = element("p", "widget-date-month");
    const dayNumber = element("p", "widget-date-number");
    const weekday = element("p", "widget-date-weekday");
    day.append(month, dayNumber, weekday);
    const calendar = element("div", "widget-calendar");
    calendar.setAttribute("aria-hidden", "true");
    container.append(day, calendar);
    let shownDate = "";

    const draw = () => {
        const now = new Date();
        if (now.toDateString() === shownDate) return;
        shownDate = now.toDateString();
        month.textContent = `${now.getMonth() + 1}월`;
        dayNumber.textContent = String(now.getDate());
        weekday.textContent = now.toLocaleDateString("ko-KR", { weekday: "long" });
        container.setAttribute("aria-label", now.toLocaleDateString("ko-KR", { dateStyle: "full" }));

        calendar.replaceChildren(
            ...["일", "월", "화", "수", "목", "금", "토"].map((name) => element("span", "widget-calendar-head", name)),
        );
        const first = new Date(now.getFullYear(), now.getMonth(), 1);
        const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        for (let blank = 0; blank < first.getDay(); blank += 1) calendar.append(element("span"));
        for (let date = 1; date <= days; date += 1) {
            const cell = element("span", date === now.getDate() ? "widget-calendar-today" : "", String(date));
            calendar.append(cell);
        }
    };
    return { destroy: everyMinute(draw) };
}

export function mountClock(container) {
    const place = element("p", "widget-clock-place", "서울");
    const time = element("p", "widget-clock-time");
    const zone = element("p", "widget-clock-zone", "한국 표준시");
    time.setAttribute("role", "timer");
    container.append(place, time, zone);
    const format = new Intl.DateTimeFormat("ko-KR", {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: "Asia/Seoul",
    });
    return { destroy: everyMinute(() => (time.textContent = format.format(new Date()))) };
}

export function mountRecent(container, context) {
    const list = element("ul", "widget-recent-list");
    container.append(list);

    const draw = () => {
        const recent = [...context.getBookmarks()]
            .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
            .slice(0, RECENT_COUNT);
        if (!recent.length) {
            list.replaceChildren(element("li", "widget-empty", "저장한 북마크가 없습니다."));
            return;
        }
        list.replaceChildren(
            ...recent.map((bookmark) => {
                const url = safeUrl(bookmark.url);
                const item = element("li");
                const link = element(url ? "a" : "span", "widget-recent-link");
                if (url) {
                    link.href = url.href;
                    if (context.getOpenInNewTab()) {
                        link.target = "_blank";
                        link.rel = "noopener";
                    }
                }
                const icon = element("span", "widget-recent-icon");
                applyBookmarkIconMode(icon, bookmark);
                const emoji = bookmarkEmoji(bookmark);
                if (emoji) icon.textContent = emoji;
                else {
                    const image = element("img");
                    image.alt = "";
                    image.src = bookmarkIconUrl(bookmark);
                    icon.append(image);
                }
                const text = element("span", "widget-recent-text");
                text.append(
                    element("span", "widget-recent-name", bookmark.name || url?.hostname || bookmark.url),
                    element("span", "widget-recent-domain", url?.hostname ?? ""),
                );
                link.append(icon, text);
                item.append(link);
                return item;
            }),
        );
    };
    draw();
    return { update: draw, destroy() {} };
}

// Omikuji-style daily fortune: one of seven grades, the same all day and new each day.
const FORTUNES = [
    {
        grade: "대길",
        weight: 15,
        notes: [
            "하는 일마다 순풍이 붑니다. 미뤄 둔 일을 시작해 보세요.",
            "기다리던 소식이 들려옵니다. 자신 있게 나서 보세요.",
            "작은 용기가 큰 행운으로 돌아옵니다.",
        ],
    },
    {
        grade: "길",
        weight: 20,
        notes: [
            "차분히 하면 원하는 결과를 얻습니다.",
            "주변 사람의 도움으로 일이 술술 풀려요.",
            "늘 하던 일에서 작은 성과가 보입니다.",
        ],
    },
    {
        grade: "중길",
        weight: 20,
        notes: [
            "꾸준함이 빛을 보는 날이에요. 조금만 더 힘내세요.",
            "계획을 정리하면 갈 길이 또렷해집니다.",
            "반가운 연락이 기분을 밝혀 줍니다.",
        ],
    },
    {
        grade: "소길",
        weight: 15,
        notes: [
            "작은 기쁨이 하루를 채웁니다.",
            "서두르지 않으면 실수 없이 지나갑니다.",
            "가까운 곳에서 행운을 찾게 됩니다.",
        ],
    },
    {
        grade: "말길",
        weight: 15,
        notes: [
            "지금은 씨를 뿌리는 때, 결실은 조금 뒤에 옵니다.",
            "시작은 더뎌도 끝은 좋아요.",
            "오늘의 노력이 나중에 보답받습니다.",
        ],
    },
    {
        grade: "흉",
        weight: 10,
        notes: [
            "무리한 약속은 피하고 한 박자 쉬어 가세요.",
            "물건을 잃기 쉬운 날이에요. 소지품을 챙기세요.",
            "말 한마디를 조심하면 무사히 지나갑니다.",
        ],
    },
    {
        grade: "대흉",
        weight: 5,
        notes: [
            "오늘은 몸을 낮추고 쉬어 가는 날. 내일은 분명 나아집니다.",
            "큰 결정은 미루는 편이 좋아요.",
            "액땜했다고 생각하면 마음이 가벼워집니다.",
        ],
    },
];

const localDateKey = (date = new Date()) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

// FNV-1a: a stable number for a text, so a date always draws the same fortune.
function hash(text) {
    let value = 0x811c9dc5;
    for (const char of text) {
        value ^= char.codePointAt(0);
        value = Math.imul(value, 0x01000193) >>> 0;
    }
    return value;
}

function fortuneFor(dateKey) {
    const total = FORTUNES.reduce((sum, fortune) => sum + fortune.weight, 0);
    const roll = hash(`grade:${dateKey}`) % total;
    let reach = 0;
    const fortune = FORTUNES.find((item) => {
        reach += item.weight;
        return roll < reach;
    });
    return { grade: fortune.grade, note: fortune.notes[hash(`note:${dateKey}`) % fortune.notes.length] };
}

// Front: a fortune cookie. Clicking flips the card to today's result; it stays open until the date changes.
export function mountHoroscope(container, context) {
    const flip = element("div", "widget-fortune");
    const front = element("button", "widget-fortune-face widget-fortune-front");
    front.type = "button";
    front.setAttribute("aria-label", "포춘쿠키를 열어 오늘의 운세 보기");
    const cookie = element("span", "widget-fortune-cookie", "🥠");
    cookie.setAttribute("aria-hidden", "true");
    front.append(cookie, element("span", "widget-fortune-hint", "눌러서 열기"));
    const back = element("div", "widget-fortune-face widget-fortune-back");
    back.setAttribute("aria-live", "polite");
    const title = element("p", "widget-fortune-title", "오늘의 운세");
    const grade = element("p", "widget-fortune-grade");
    const note = element("p", "widget-fortune-note");
    back.append(title, grade, note);
    flip.append(front, back);
    container.append(flip);

    let dateKey = "";
    const show = (opened, animate) => {
        flip.classList.toggle("no-motion", !animate);
        flip.classList.toggle("opened", opened);
        front.inert = opened;
        back.inert = !opened;
    };
    const draw = () => {
        const today = localDateKey();
        if (today === dateKey) return;
        dateKey = today;
        const fortune = fortuneFor(today);
        grade.textContent = fortune.grade;
        grade.dataset.grade = fortune.grade;
        note.textContent = fortune.note;
        show(!context.preview && context.options?.opened === today, false);
    };
    front.addEventListener("click", () => {
        show(true, true);
        context.setOptions({ opened: dateKey });
    });
    // The saved `opened` date comes back after the click; the card is already open.
    return { destroy: everyMinute(draw), setOptions() {} };
}

// YouTube: a search box and shortcuts to the user's own YouTube pages. They open in the browser, where the
// user is signed in, so they show the account's recommendations and subscriptions; nothing is fetched here.
const YOUTUBE_SEARCH = "https://www.youtube.com/results?search_query=";
const YOUTUBE_LINKS = [
    { icon: "🏠", label: "홈", title: "YouTube 홈(내 추천)", href: "https://www.youtube.com/" },
    { icon: "📺", label: "구독", title: "구독", href: "https://www.youtube.com/feed/subscriptions" },
    { icon: "🕒", label: "나중에", title: "나중에 볼 동영상", href: "https://www.youtube.com/playlist?list=WL" },
    { icon: "📜", label: "기록", title: "시청 기록", href: "https://www.youtube.com/feed/history" },
    { icon: "🎵", label: "Music", title: "YouTube Music", href: "https://music.youtube.com/" },
];

export function mountYoutube(container, context) {
    const open = (href) => {
        if (context.getOpenInNewTab()) window.open(href, "_blank", "noopener");
        else window.location.assign(href);
    };

    const form = element("form", "widget-youtube-search");
    form.setAttribute("role", "search");
    const mark = element("span", "widget-youtube-mark");
    mark.setAttribute("aria-hidden", "true");
    const input = element("input", "widget-youtube-input");
    input.type = "search";
    input.placeholder = "YouTube 검색";
    input.setAttribute("aria-label", "YouTube에서 검색할 내용");
    const submit = element("button", "widget-youtube-submit");
    submit.type = "submit";
    submit.setAttribute("aria-label", "YouTube에서 검색");
    const submitIcon = element("img");
    submitIcon.src = "../assets/ui/google/search-submit.svg";
    submitIcon.alt = "";
    submit.append(submitIcon);
    form.append(mark, input, submit);
    form.addEventListener("submit", (event) => {
        event.preventDefault();
        const query = input.value.trim();
        if (!query) {
            input.focus();
            return;
        }
        open(`${YOUTUBE_SEARCH}${encodeURIComponent(query)}`);
        input.value = "";
    });

    const links = element("nav", "widget-youtube-links");
    links.setAttribute("aria-label", "내 YouTube 바로가기");
    for (const { icon, label, title, href } of YOUTUBE_LINKS) {
        const link = element("a", "widget-youtube-link");
        link.href = href;
        link.title = title;
        link.setAttribute("aria-label", title);
        // Follows the "open in new tab" setting at click time.
        link.addEventListener("click", (event) => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            open(href);
        });
        const glyph = element("span", "widget-youtube-icon", icon);
        glyph.setAttribute("aria-hidden", "true");
        link.append(glyph, element("span", "widget-youtube-label", label));
        links.append(link);
    }
    container.append(form, links);
    return { destroy() {} };
}
