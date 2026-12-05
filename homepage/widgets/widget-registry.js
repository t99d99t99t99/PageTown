// Widget kinds: gallery name, size in grid cells, and how to draw them.
// `mount(container, context)` returns `{ destroy, update?, setOptions? }`: `update` redraws saved bookmarks,
// `setOptions` takes saved options in place instead of being drawn again.
import { WIDGET_TYPES } from "../../db/settings.js";
import { mountStock, mountWeather, mountYoutubePlayer } from "./embed-widgets.js";
import { mountClock, mountDate, mountHoroscope, mountRecent, mountYoutube } from "./native-widgets.js";

const DEFINITIONS = {
    date: { name: "날짜", w: 11, h: 7, mount: mountDate },
    clock: { name: "시계", w: 8, h: 5, mount: mountClock },
    recent: { name: "최근 북마크", w: 15, h: 8, mount: mountRecent },
    horoscope: { name: "오늘의 운세", w: 7, h: 7, mount: mountHoroscope },
    // weatherwidget.io's current-weather layout at scale 0.8 is about 186×94px.
    weather: { name: "날씨", w: 12, h: 6, mount: mountWeather },
    stock: { name: "주식 동향", w: 11, h: 7, mount: mountStock },
    youtube: { name: "유튜브 바로가기", w: 16, h: 7, mount: mountYoutube },
    // YouTube requires an embedded player of at least 200×200px (the screen is about 314×202px).
    youtubePlayer: { name: "유튜브 플레이어", w: 21, h: 18, mount: mountYoutubePlayer },
};

export const widgetTypes = WIDGET_TYPES.filter((type) => DEFINITIONS[type]);
export const widgetDefinition = (type) => DEFINITIONS[type];
