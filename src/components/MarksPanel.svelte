<script lang="ts">
import { onMount, tick } from "svelte";

const API_BASE = "https://api.199105.xyz/api/public-memos";
// Kindle 标注只维护一份：直接读说说站仓库里的那份（ACAO=*，可跨域）
const CLIPS_URL = "https://note.199105.xyz/My%20Clippings.txt";
// 卡片网格：手机 3 列 / sm 4 列 / 桌面 5 列。20 能被 4 和 5 整除，桌面每页刚好 4 行满排
const PAGE_SIZE = 20;
const DOUBAN_API = "https://api.199105.xyz/api/douban-search";
const DOUBAN_CACHE_KEY = "douban-subject-ids";

type Tab = "watched" | "watching" | "watchlist" | "clips";
type MediaTab = "watched" | "watching" | "watchlist";
const MEDIA_LABEL: Record<MediaTab, string> = {
	watched: "看过",
	watching: "在看",
	watchlist: "想看",
};
const MEDIA_EMPTY: Record<MediaTab, string> = {
	watched: "还没有看过的记录。",
	watching: "还没有正在看的内容。",
	watchlist: "想看清单是空的。",
};
const labelOf = (t: Tab): string => (t === "clips" ? "" : MEDIA_LABEL[t]);
const emptyOf = (t: Tab): string => (t === "clips" ? "" : MEDIA_EMPTY[t]);

interface MediaItem {
	title: string;
	original_title?: string;
	media_type?: string;
	poster_path?: string;
	release_date?: string;
	vote_average?: string | number;
	douban_url?: string;
	douban_subject_id?: string | number;
	genre_ids?: number[];
	rawDate?: string;
	date?: string;
}

interface ClipItem {
	type: string;
	page: string;
	loc: string;
	added: string;
	content: string;
}

interface ClipBook {
	key: string;
	title: string;
	author: string;
	count: number;
	items: ClipItem[];
	/** 这本书里最近一次标注的时间戳，0 表示解析不出来 */
	lastTime: number;
	/** 最近标注日期，形如 2026/12/15 */
	lastText: string;
}

interface GenreRange {
	id: string;
	name: string;
	from: number;
	to: number;
}

const GENRE_MAP: Record<string, string> = {
	"28": "动作",
	"12": "冒险",
	"16": "动画",
	"35": "喜剧",
	"80": "犯罪",
	"99": "纪录片",
	"18": "剧情",
	"10751": "家庭",
	"14": "奇幻",
	"36": "历史",
	"27": "恐怖",
	"10402": "音乐",
	"9648": "悬疑",
	"10749": "爱情",
	"878": "科幻",
	"10770": "电视电影",
	"53": "惊悚",
	"10752": "战争",
	"37": "西部",
	"10759": "动作冒险",
	"10762": "儿童",
	"10763": "新闻",
	"10764": "真人秀",
	"10765": "科幻奇幻",
	"10766": "肥皂剧",
	"10767": "脱口秀",
	"10768": "战争政治",
};

const MOVIE_GENRES = new Set([
	28, 12, 16, 35, 80, 99, 18, 10751, 14, 36, 27, 10402, 9648, 10749, 878, 10770,
	53, 10752, 37,
]);
const TV_GENRES = new Set([
	10759, 16, 35, 80, 99, 18, 10751, 10762, 9648, 10763, 10764, 10765, 10766,
	10767, 10768, 37,
]);

const RELEASE_RANGES: GenreRange[] = [
	{ id: "90s", name: "90 年代", from: 1990, to: 2000 },
	{ id: "00s", name: "00 年代", from: 2000, to: 2010 },
	{ id: "10s", name: "10 年代", from: 2010, to: 2020 },
	{ id: "20s", name: "20 年代", from: 2020, to: 2200 },
];

let tab: Tab = "watched";

let mediaCache: Record<string, MediaItem[]> = {};
let mediaLoading = false;
let mediaError = "";

let mediaType: "all" | "movie" | "tv" = "all";
let pickedDecades = new Set<string>();
let pickedGenres = new Set<number>();
let genreExpanded = false;
let pageNo = 1;

let clipsBooks: ClipBook[] = [];
let clipsLoading = false;
let clipsError = "";
let currentBook: ClipBook | null = null;

onMount(() => {
	const want = new URLSearchParams(window.location.search).get("tab");
	if (want === "clips") {
		tab = "clips";
		loadClips();
	} else if (want === "watching" || want === "watchlist") {
		tab = want;
		loadMedia(want);
	} else {
		loadMedia("watched");
	}
});

function switchTab(next: Tab) {
	if (tab === next) return;
	saveView(tab);
	tab = next;
	mediaError = "";
	clipsError = "";
	loadForView(next);
}

/* ---------------- 每个页签各自记住自己的状态 ---------------- */

interface ViewState {
	mediaType: "all" | "movie" | "tv";
	decades: string[];
	genres: number[];
	genreExpanded: boolean;
	pageNo: number;
	scrollY: number;
	bookKey: string | null;
}

const emptyView = (): ViewState => ({
	mediaType: "all",
	decades: [],
	genres: [],
	genreExpanded: false,
	pageNo: 1,
	scrollY: 0,
	bookKey: null,
});

const viewState: Record<Tab, ViewState> = {
	watched: emptyView(),
	watching: emptyView(),
	watchlist: emptyView(),
	clips: emptyView(),
};

function saveView(t: Tab) {
	viewState[t] = {
		mediaType,
		decades: [...pickedDecades],
		genres: [...pickedGenres],
		genreExpanded,
		pageNo,
		scrollY: window.scrollY,
		bookKey: currentBook ? currentBook.key : null,
	};
}

// 切回某个页签：先恢复筛选，等一次 flush 再补页码（否则会被「换筛选回第一页」的守卫冲掉），最后落回滚动位置
async function loadForView(next: Tab) {
	const saved = viewState[next];
	mediaType = saved.mediaType;
	pickedDecades = new Set(saved.decades);
	pickedGenres = new Set(saved.genres);
	genreExpanded = saved.genreExpanded;
	currentBook = null;
	await tick();
	pageNo = Math.min(saved.pageNo, totalPages);

	if (next === "clips") await loadClips();
	else await loadMedia(next);

	if (next === "clips" && saved.bookKey) {
		const book = clipsBooks.find((b) => b.key === saved.bookKey);
		if (book) currentBook = book;
	}
	await tick();
	restoreScroll(saved.scrollY);
}

let pendingScroll: number | null = null;

function restoreScroll(y: number) {
	// 0 也必须回顶：否则会继承上一个页签的滚动位置（长列表切短列表时被浏览器夹在底部）
	pendingScroll = Math.max(0, y || 0);
	// 连续两帧，等列表/图片把高度撑起来再落位，否则会被浏览器夹到页面底部
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			const target = pendingScroll;
			pendingScroll = null;
			if (target == null) return;
			window.scrollTo({ top: target, behavior: "instant" as ScrollBehavior });
		});
	});
}

let panelEl: HTMLDivElement;

// 翻页后把视口带回列表顶部（顶部导航高约 4.5rem，留点余量）
function gotoPage(p: number) {
	pageNo = p;
	requestAnimationFrame(() => {
		if (!panelEl) return;
		const top = panelEl.getBoundingClientRect().top + window.scrollY - 88;
		window.scrollTo({ top, behavior: "smooth" });
	});
}

async function loadMedia(view: MediaTab, force = false) {
	if (!force && mediaCache[view]) return;
	mediaLoading = true;
	mediaError = "";
	try {
		const res = await fetch(`${API_BASE}?view=${view}`, {
			headers: { Accept: "application/json" },
		});
		if (!res.ok) throw new Error(`请求失败 (${res.status})`);
		const json = await res.json();
		if (json.error) throw new Error(json.error);
		mediaCache = {
			...mediaCache,
			[view]: Array.isArray(json.data) ? json.data : [],
		};
	} catch (err) {
		mediaError = err instanceof Error ? err.message : String(err);
	} finally {
		mediaLoading = false;
	}
}

async function loadClips(force = false) {
	if (!force && clipsBooks.length) return;
	clipsLoading = true;
	clipsError = "";
	try {
		const res = await fetch(CLIPS_URL, { cache: "default" });
		if (!res.ok) throw new Error(`读取 My Clippings.txt 失败 (${res.status})`);
		clipsBooks = parseClippings(decodeClippings(await res.arrayBuffer()));
	} catch (err) {
		clipsError = err instanceof Error ? err.message : String(err);
	} finally {
		clipsLoading = false;
	}
}

function decodeClippings(buf: ArrayBuffer): string {
	const b = new Uint8Array(buf);
	if (b[0] === 0xff && b[1] === 0xfe)
		return new TextDecoder("utf-16le").decode(buf);
	if (b[0] === 0xfe && b[1] === 0xff)
		return new TextDecoder("utf-16be").decode(buf);
	return new TextDecoder("utf-8").decode(buf);
}

/** 标注时间解析：中文「2022年3月5日星期六 下午10:15:32」/ 英文「Saturday, March 5, 2022 10:15:32 PM」，解析失败返回 0 */
function clipTime(s: string): number {
	if (!s) return 0;
	const str = String(s);
	const m = str.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
	if (m) {
		let h = 0;
		let mi = 0;
		let sec = 0;
		const t = str.match(/(上午|下午)\s*(\d{1,2}):(\d{2}):(\d{2})/);
		if (t) {
			h = (Number(t[2]) % 12) + (t[1] === "下午" ? 12 : 0);
			mi = Number(t[3]);
			sec = Number(t[4]);
		}
		return new Date(
			Number(m[1]),
			Number(m[2]) - 1,
			Number(m[3]),
			h,
			mi,
			sec,
		).getTime();
	}
	const d = new Date(str);
	return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

function parseClippings(text: string): ClipBook[] {
	const blocks: string[][] = [];
	let cur: string[] = [];
	String(text || "")
		.replace(/^\uFEFF/, "")
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.forEach((line) => {
			if (/^={9,}\s*$/.test(line.trim())) {
				blocks.push(cur);
				cur = [];
			} else {
				cur.push(line);
			}
		});
	blocks.push(cur);

	const books = new Map<string, ClipBook>();
	blocks.forEach((lines) => {
		while (lines.length && !lines[0].trim()) lines.shift();
		while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
		if (lines.length < 3) return;
		const titleLine = lines[0].trim();
		const metaLine = lines[1].trim();
		const content = lines.slice(2).join("\n").trim();
		if (!titleLine || !content) return;

		const tm = titleLine.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
		const title = tm ? tm[1].trim() : titleLine;
		const author = tm ? tm[2].trim() : "";

		let type = "标注";
		if (/笔记|note/i.test(metaLine)) type = "笔记";
		else if (/书签|bookmark/i.test(metaLine)) type = "书签";
		const pm = metaLine.match(/第\s*(\d+)\s*页|on page (\d+)/i);
		const page = pm ? pm[1] || pm[2] : "";
		const lm = metaLine.match(
			/位置\s*#?\s*([\d\-–,\s]+)|Location\s*([\d\-–,\s]+)/i,
		);
		const loc = lm ? (lm[1] || lm[2] || "").trim() : "";
		const am = metaLine.match(/添加于\s*(.+)|Added on (.+)/i);
		const added = am ? am[1] || am[2] : "";

		const key = `${title}|${author}`;
		if (!books.has(key))
			books.set(key, {
				key,
				title,
				author,
				count: 0,
				items: [],
				lastTime: 0,
				lastText: "",
			});
		const book = books.get(key);
		if (book) {
			book.items.push({ type, page, loc, added, content });
			book.count = book.items.length;
		}
	});

	return (
		[...books.values()]
			.map((b) => {
				const lastTime = Math.max(
					0,
					...b.items.map((it) => clipTime(it.added)),
				);
				const d = lastTime ? new Date(lastTime) : null;
				const pad = (n: number) => String(n).padStart(2, "0");
				return {
					...b,
					lastTime,
					lastText: d
						? `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
						: "",
				};
			})
			// 书单按最近标注时间倒序：最近在读的书排最前；解析不出时间的按条数、书名兜底
			.sort(
				(a, b) =>
					b.lastTime - a.lastTime ||
					b.count - a.count ||
					a.title.localeCompare(b.title, "zh-CN"),
			)
	);
}

/* ---------------- 筛选 ---------------- */

function yearOf(m: MediaItem): string {
	const y = String(m.release_date || "").slice(0, 4);
	return /^\d{4}$/.test(y) ? y : "";
}

function decadeIdOf(m: MediaItem): string {
	const y = Number(yearOf(m));
	if (!y) return "";
	const hit = RELEASE_RANGES.find((r) => y >= r.from && y < r.to);
	return hit ? hit.id : "";
}

function genresOf(m: MediaItem): number[] {
	return (m.genre_ids || [])
		.map((g) => Number(g))
		.filter((g) => Number.isFinite(g));
}

function pickType(next: "all" | "movie" | "tv") {
	if (mediaType === next) return;
	mediaType = next;
	pickedGenres = new Set();
}

function toggleDecade(id: string) {
	const next = new Set(pickedDecades);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	pickedDecades = next;
}

function toggleGenre(id: number) {
	const next = new Set(pickedGenres);
	if (next.has(id)) next.delete(id);
	else next.add(id);
	pickedGenres = next;
}

function clearFilters() {
	mediaType = "all";
	pickedDecades = new Set();
	pickedGenres = new Set();
}

$: rawList = mediaCache[tab === "clips" ? "watched" : tab] || [];

$: typeScoped = rawList.filter(
	(m) => mediaType === "all" || m.media_type === mediaType,
);

$: decadeScoped = typeScoped.filter(
	(m) => !pickedDecades.size || pickedDecades.has(decadeIdOf(m)),
);

$: filtered = decadeScoped.filter(
	(m) => !pickedGenres.size || genresOf(m).some((g) => pickedGenres.has(g)),
);

$: typeOptions = [
	{ value: "all" as const, label: "全部", count: rawList.length },
	{
		value: "movie" as const,
		label: "电影",
		count: rawList.filter((m) => m.media_type === "movie").length,
	},
	{
		value: "tv" as const,
		label: "剧集",
		count: rawList.filter((m) => m.media_type === "tv").length,
	},
].filter((o) => o.value === "all" || o.count > 0);

$: decadeOptions = RELEASE_RANGES.map((r) => ({
	...r,
	count: typeScoped.filter((m) => decadeIdOf(m) === r.id).length,
})).filter((r) => r.count > 0);

$: genrePool = (() => {
	const allow =
		mediaType === "movie"
			? MOVIE_GENRES
			: mediaType === "tv"
				? TV_GENRES
				: new Set([...MOVIE_GENRES, ...TV_GENRES]);
	const counts = new Map<number, number>();
	decadeScoped.forEach((m) => {
		genresOf(m).forEach((g) => {
			if (!allow.has(g)) return;
			counts.set(g, (counts.get(g) || 0) + 1);
		});
	});
	return [...counts.entries()]
		.map(([id, count]) => ({
			id,
			name: GENRE_MAP[String(id)] || "其他",
			count,
		}))
		.sort((a, b) => b.count - a.count || a.id - b.id);
})();

const GENRE_PREVIEW = 12;

$: visibleGenres = (() => {
	if (genreExpanded) return genrePool;
	const head = genrePool.slice(0, GENRE_PREVIEW);
	// 折叠时也把已选中的题材带上，免得筛了却看不见
	const extra = genrePool.filter(
		(g) => pickedGenres.has(g.id) && !head.some((h) => h.id === g.id),
	);
	return [...head, ...extra];
})();
$: hiddenGenreCount = Math.max(0, genrePool.length - GENRE_PREVIEW);

$: filterKey = `${tab}|${mediaType}|${[...pickedDecades].sort().join(",")}|${[...pickedGenres].sort((a, b) => a - b).join(",")}`;
let lastFilterKey = "";
$: if (filterKey !== lastFilterKey) {
	lastFilterKey = filterKey;
	pageNo = 1;
}

$: totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
$: if (pageNo > totalPages) pageNo = totalPages;
$: slice = filtered.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE);

$: hasFilter =
	mediaType !== "all" || pickedDecades.size > 0 || pickedGenres.size > 0;

/* ---------------- 豆瓣直达 ---------------- */

let doubanIdCache: Record<string, string> = {};
let doubanReady = false;
const doubanMissed = new Set<string>();
const prefetched = new Set<string>();

function ensureDoubanCache() {
	if (doubanReady || typeof window === "undefined") return;
	doubanReady = true;
	try {
		doubanIdCache =
			JSON.parse(localStorage.getItem(DOUBAN_CACHE_KEY) || "{}") || {};
	} catch {
		doubanIdCache = {};
	}
}

function doubanKey(m: MediaItem): string {
	return `${m.title || ""}|${(m.release_date || "").slice(0, 4)}`;
}

function doubanSubjectUrl(id: string | number): string {
	return `https://movie.douban.com/subject/${id}/`;
}

function doubanSearchUrl(title: string): string {
	return `https://search.douban.com/movie/subject_search?search_text=${encodeURIComponent(title || "")}`;
}

function doubanFallbackUrl(m: MediaItem): string {
	return m.douban_url || doubanSearchUrl(m.title);
}

function isMobileDevice(): boolean {
	return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
		typeof navigator !== "undefined" ? navigator.userAgent || "" : "",
	);
}

// 手机走豆瓣官方 universal link，没装 App 会自己回落 H5
function doubanLaunchUrl(webUrl: string): string {
	if (!isMobileDevice()) return webUrl;
	const m = String(webUrl || "").match(/movie\.douban\.com\/subject\/(\d+)/);
	return m
		? `https://www.douban.com/doubanapp/dispatch?uri=/movie/${m[1]}/`
		: webUrl;
}

function resolvedDoubanUrl(m: MediaItem): string | null {
	ensureDoubanCache();
	const id = doubanIdCache[doubanKey(m)] || m.douban_subject_id;
	return id ? doubanLaunchUrl(doubanSubjectUrl(id)) : null;
}

function rememberDouban(
	m: MediaItem,
	data: { id?: string | number; precise?: boolean },
) {
	if (!data || !data.precise || !data.id) return;
	const id = String(data.id);
	doubanIdCache[doubanKey(m)] = id;
	m.douban_subject_id = id;
	try {
		localStorage.setItem(DOUBAN_CACHE_KEY, JSON.stringify(doubanIdCache));
	} catch {
		/* 隐私模式下写不进去就算了 */
	}
}

async function resolveDouban(m: MediaItem, timeoutMs = 5000): Promise<string> {
	const direct = resolvedDoubanUrl(m);
	if (direct) return direct;
	if (doubanMissed.has(doubanKey(m))) return doubanFallbackUrl(m);

	const params = new URLSearchParams({
		q: m.title || "",
		year: (m.release_date || "").slice(0, 4),
		oq: m.original_title || "",
	});
	try {
		const ctl = new AbortController();
		const timer = setTimeout(() => ctl.abort(), timeoutMs);
		let res: Response;
		try {
			res = await fetch(`${DOUBAN_API}?${params}`, {
				signal: ctl.signal,
				headers: { Accept: "application/json" },
			});
		} finally {
			clearTimeout(timer);
		}
		if (!res.ok) throw new Error(`worker HTTP ${res.status}`);
		const data = await res.json();
		if (data && data.precise && data.id) {
			rememberDouban(m, data);
			return doubanLaunchUrl(doubanSubjectUrl(data.id));
		}
		doubanMissed.add(doubanKey(m));
		return (data && data.url) || doubanFallbackUrl(m);
	} catch {
		return doubanFallbackUrl(m);
	}
}

function cssVar(name: string, fallback: string): string {
	if (typeof window === "undefined") return fallback;
	try {
		const v = getComputedStyle(document.documentElement)
			.getPropertyValue(name)
			.trim();
		return v || fallback;
	} catch {
		return fallback;
	}
}

// 「正在打开豆瓣」的中间页，配色跟着站点主题走
function doubanLoadingUrl(m: MediaItem): string {
	const dark =
		(document.documentElement.dataset.theme || "").includes("dark") ||
		document.documentElement.classList.contains("dark");
	const accent = cssVar("--primary", dark ? "#7fd4a3" : "#3f9c68");
	const pageBg = cssVar("--page-bg", dark ? "#141a17" : "#f2f5f3");
	const fg = dark ? "#e8ece9" : "#2f3a34";
	const muted = dark ? "#8d9a92" : "#7c8a82";
	const track = dark ? "rgba(255,255,255,.12)" : "rgba(0,0,0,.08)";
	const esc = (s: string) =>
		String(s || "").replace(
			/[&<>"']/g,
			(c) =>
				({
					"&": "&amp;",
					"<": "&lt;",
					">": "&gt;",
					'"': "&quot;",
					"'": "&#39;",
				})[c] as string,
		);
	const tag = "style"; // 不能写字面量标签，否则预处理会把它当组件样式抽走
	const css = `
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%}
body{display:flex;align-items:center;justify-content:center;background:${pageBg};color:${fg};font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
.wrap{display:flex;flex-direction:column;align-items:center;gap:18px;padding:24px 32px;text-align:center;max-width:min(90vw,360px)}
.loader{position:relative;width:56px;height:56px}
.ring{position:absolute;inset:0;border:2px solid ${track};border-top-color:${accent};border-radius:50%;animation:spin .8s linear infinite}
.mark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:20px;font-weight:700;color:${accent}}
@keyframes spin{to{transform:rotate(360deg)}}
.title{font-size:15px;line-height:1.5;opacity:.9;word-break:break-all}
.hint{font-size:12px;color:${muted};letter-spacing:.06em}
@media(prefers-reduced-motion:reduce){.ring{animation-duration:2s}}
`;
	const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>正在打开豆瓣…</title><${tag}>${css}</${tag}>`;
	const hint = isMobileDevice() ? "正在打开豆瓣 App…" : "正在打开豆瓣…";
	const html = `<!doctype html><html lang="zh-CN"><head>${head}</head><body><div class="wrap"><div class="loader"><div class="ring"></div><span class="mark">豆</span></div><div class="title">${esc(m.title)}</div><div class="hint">${hint}</div></div></body></html>`;
	return URL.createObjectURL(
		new Blob([html], { type: "text/html;charset=utf-8" }),
	);
}

let opening = "";
async function openDouban(m: MediaItem) {
	opening = doubanKey(m);
	const direct = resolvedDoubanUrl(m);
	if (direct) {
		opening = "";
		window.open(direct, "_blank", "noopener");
		return;
	}
	// 先同步占住标签位（成品加载页），查完再导航，免得被当弹窗拦掉
	let win: Window | null = null;
	let blobUrl = "";
	try {
		blobUrl = doubanLoadingUrl(m);
		win = window.open(blobUrl, "_blank");
		if (blobUrl) setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
	} catch {
		win = null;
	}
	const url = await resolveDouban(m);
	opening = "";
	if (win) {
		try {
			win.location.href = url;
			return;
		} catch {
			/* 跨域兜底 */
		}
	}
	window.open(url, "_blank", "noopener");
}

function prefetch(list: MediaItem[]) {
	const queue = list
		.filter((m) => {
			const k = doubanKey(m);
			if (
				!k ||
				prefetched.has(k) ||
				doubanMissed.has(k) ||
				resolvedDoubanUrl(m)
			)
				return false;
			prefetched.add(k);
			return true;
		})
		.slice(0, 8); // 一屏预热 8 部就够，worker 还有边缘缓存
	let i = 0;
	const run = async () => {
		while (i < queue.length) {
			const m = queue[i++];
			await resolveDouban(m, 4000);
		}
	};
	Promise.allSettled([run(), run(), run()]);
}

$: if (slice.length && tab !== "clips") prefetch(slice);

/* ---------------- 杂项 ---------------- */

function posterUrl(p?: string): string {
	if (!p) return "";
	return `https://api.199105.xyz/img?u=${encodeURIComponent(p)}`;
}

function weservUrl(p: string): string {
	const raw = p.replace(/^https?:\/\//, "");
	return `https://images.weserv.nl/?url=${encodeURIComponent(raw)}&w=420&output=webp&n=-1`;
}

function scoreOf(m: MediaItem): string {
	const v = Number(m.vote_average);
	return Number.isFinite(v) && v > 0 ? v.toFixed(1) : "";
}

function pageNumbers(total: number, current: number): number[] {
	const out: number[] = [];
	for (let i = 1; i <= total; i++) {
		if (i === 1 || i === total || Math.abs(i - current) <= 1) out.push(i);
	}
	return out;
}

function onImgError(e: Event) {
	const img = e.currentTarget as HTMLImageElement;
	const step = Number(img.dataset.step || "0");
	const raw = img.dataset.raw || "";
	// 抖动时先隔一秒重试同一个代理，再退 weserv，最后才用源站
	if (step === 0 && raw) {
		img.dataset.step = "1";
		setTimeout(() => {
			img.src = `https://api.199105.xyz/img?u=${encodeURIComponent(raw)}&r=1`;
		}, 1200);
		return;
	}
	if (step === 1 && raw) {
		img.dataset.step = "2";
		img.src = weservUrl(raw);
		return;
	}
	if (step === 2 && raw) {
		img.dataset.step = "3";
		img.src = raw;
		return;
	}
	img.style.visibility = "hidden";
}
</script>

<div class="card-base marks-card px-5 pt-5 pb-7 md:px-8" bind:this={panelEl}>
	<div class="tab-bar">
		<button class="tab-pill text-75" class:is-active={tab === "watched"} on:click={() => switchTab("watched")}>
			看过
			{#if mediaCache.watched}<span class="tab-count">{mediaCache.watched.length}</span>{/if}
		</button>
		<button class="tab-pill text-75" class:is-active={tab === "watching"} on:click={() => switchTab("watching")}>
			在看
			{#if mediaCache.watching}<span class="tab-count">{mediaCache.watching.length}</span>{/if}
		</button>
		<button class="tab-pill text-75" class:is-active={tab === "watchlist"} on:click={() => switchTab("watchlist")}>
			想看
			{#if mediaCache.watchlist}<span class="tab-count">{mediaCache.watchlist.length}</span>{/if}
		</button>
		<button class="tab-pill text-75" class:is-active={tab === "clips"} on:click={() => switchTab("clips")}>
			摘录
			{#if clipsBooks.length}<span class="tab-count">{clipsBooks.length}</span>{/if}
		</button>
	</div>

	{#if tab !== "clips"}
		<div class="mt-4 space-y-2.5">
			<div class="filter-row">
				<span class="filter-label text-50">类型</span>
				{#each typeOptions as opt (opt.value)}
					<button class="chip" class:is-active={mediaType === opt.value} on:click={() => pickType(opt.value)}>
						{opt.label}<span class="chip-count">{opt.count}</span>
					</button>
				{/each}
			</div>

			{#if decadeOptions.length > 1}
				<div class="filter-row">
					<span class="filter-label text-50">年代</span>
					{#each decadeOptions as r (r.id)}
						<button
							class="chip"
							class:is-active={pickedDecades.has(r.id)}
							on:click={() => toggleDecade(r.id)}
						>
							{r.name}<span class="chip-count">{r.count}</span>
						</button>
					{/each}
				</div>
			{/if}

			{#if genrePool.length}
				<div class="filter-row items-start">
					<span class="filter-label pt-1.5 text-50">题材</span>
					<div class="flex flex-1 flex-wrap items-center gap-1.5">
						{#each visibleGenres as g (g.id)}
							<button
								class="chip"
								class:is-active={pickedGenres.has(g.id)}
								on:click={() => toggleGenre(g.id)}
							>
								{g.name}<span class="chip-count">{g.count}</span>
							</button>
						{/each}
						{#if hiddenGenreCount > 0 || genreExpanded}
							<button class="chip-more text-30" on:click={() => (genreExpanded = !genreExpanded)}>
								{genreExpanded ? "收起" : `更多 +${hiddenGenreCount}`}
							</button>
						{/if}
					</div>
				</div>
			{/if}

			<div class="flex flex-wrap items-center gap-2 pt-0.5">
				{#if hasFilter}
					<button class="chip-more text-30" on:click={clearFilters}>清空筛选</button>
				{/if}
				{#if filtered.length}
					<span class="ml-auto text-[11px] text-30">
						{filtered.length} 部{labelOf(tab)} · {pageNo}/{totalPages}
					</span>
				{/if}
			</div>
		</div>

		{#if mediaLoading && !rawList.length}
			<div class="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-4 lg:grid-cols-5">
				{#each Array.from({ length: 10 }) as _}
					<div class="skeleton-poster"></div>
				{/each}
			</div>
		{:else if mediaError}
			<div class="py-14 text-center text-sm text-50">
				<p>{mediaError}</p>
				<button
					class="mt-3 rounded-lg border border-[var(--line-color)] px-4 py-1.5 text-xs hover:text-[var(--primary)] transition"
					on:click={() => loadMedia(tab === "clips" ? "watched" : tab, true)}
				>重试</button>
			</div>
		{:else if !rawList.length}
			<div class="py-16 text-center text-sm text-50">
				{emptyOf(tab)}
			</div>
		{:else if !filtered.length}
			<div class="py-16 text-center text-sm text-50">
				这个组合下没有片子，<button class="underline hover:text-[var(--primary)]" on:click={clearFilters}>清掉筛选</button>再看看？
			</div>
		{:else}
			<div class="mt-5 grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 lg:grid-cols-5">
				{#each slice as m (doubanKey(m) + (m.rawDate || ""))}
					<div class="poster">
						<div class="poster-frame">
							{#if m.poster_path}
								<img
									src={posterUrl(m.poster_path)}
									data-raw={m.poster_path}
									alt={m.title}
									loading="lazy"
									decoding="async"
									on:error={onImgError}
								/>
							{:else}
								<div class="poster-empty text-30">{m.title}</div>
							{/if}
							{#if scoreOf(m)}
								<span class="poster-score">{scoreOf(m)}</span>
							{/if}
						</div>
						<p class="line-clamp-1 mt-1.5 text-[12px] font-semibold leading-snug text-90" title={m.title}>
							{m.title}
						</p>
						<div class="mt-0.5 flex items-center gap-1">
							<span class="text-[10px] text-30">{yearOf(m) || (m.media_type === "tv" ? "剧集" : "电影")}</span>
							<button
								class="db-btn ml-auto"
								data-busy={opening === doubanKey(m)}
								title={`在豆瓣查看《${m.title}》`}
								on:click={() => openDouban(m)}
							>豆瓣</button>
						</div>
					</div>
				{/each}
			</div>

			{#if totalPages > 1}
				<div class="mt-6 flex flex-wrap items-center justify-center gap-1">
					<button class="pager-btn text-75" disabled={pageNo === 1} on:click={() => gotoPage(1)}>«</button>
					{#each pageNumbers(totalPages, pageNo) as i, idx}
						{#if idx > 0 && i - pageNumbers(totalPages, pageNo)[idx - 1] > 1}
							<span class="px-1 text-xs text-30">···</span>
						{/if}
						<button class="pager-btn text-75" class:is-active={i === pageNo} on:click={() => gotoPage(i)}>
							{String(i).padStart(2, "0")}
						</button>
					{/each}
					<button class="pager-btn text-75" disabled={pageNo === totalPages} on:click={() => gotoPage(totalPages)}>
						»
					</button>
				</div>
			{/if}
		{/if}
	{:else}
		{#if clipsLoading}
			<div class="py-16 text-center text-sm text-50">正在读 Kindle 标注…</div>
		{:else if clipsError}
			<div class="py-14 text-center text-sm text-50">
				<p>{clipsError}</p>
				<button
					class="mt-3 rounded-lg border border-[var(--line-color)] px-4 py-1.5 text-xs hover:text-[var(--primary)] transition"
					on:click={() => loadClips(true)}
				>重试</button>
			</div>
		{:else if !clipsBooks.length}
			<div class="py-16 text-center text-sm text-50">没有解析到标注内容。</div>
		{:else if !currentBook}
			<div class="mt-4">
				<p class="mb-2 text-[11px] text-30">
					Kindle 标注 · {clipsBooks.length} 本书 · {clipsBooks.reduce((s, b) => s + b.count, 0)} 条 ·
					按最近标注时间排序 · 来源 note.199105.xyz 的 My Clippings.txt
				</p>
				<ul>
					{#each clipsBooks as b, i}
						<li>
							<button class="book-row" on:click={() => (currentBook = b)}>
								<span class="book-index text-30">{String(i + 1).padStart(2, "0")}</span>
								<span class="min-w-0 flex-1 text-left">
									<span class="line-clamp-1 block text-sm font-semibold text-90">{b.title}</span>
									<span class="line-clamp-1 block text-xs text-30">
										{b.author || "未知作者"} · {b.count} 条标注{#if b.lastText}{" · "}最近 {b.lastText}{/if}									</span>
								</span>
								<span class="text-30">›</span>
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{:else}
			<div class="mt-4">
				<button class="mb-3 text-xs text-50 hover:text-[var(--primary)] transition" on:click={() => (currentBook = null)}>
					‹ 返回书单
				</button>
				<p class="mb-4 text-[11px] leading-relaxed text-30">
					《{currentBook.title}》 · {currentBook.author || "未知作者"} · {currentBook.count} 条标注{#if currentBook.lastText} · 最近 {currentBook.lastText}{/if}
				</p>
				<ul>
					{#each currentBook.items as c, i}
						<li class="clip-row">
							<span class="book-index text-30">{String(i + 1).padStart(2, "0")}</span>
							<div class="min-w-0 flex-1">
								<p class="clip-text text-90">{c.content}</p>
								{#if c.page || c.loc || c.added}
									<p class="mt-1.5 text-[11px] text-30">
										{[c.page ? `第 ${c.page} 页` : "", c.loc ? `位置 ${c.loc}` : "", c.added]
											.filter(Boolean)
											.join(" · ")}
									</p>
								{/if}
							</div>
							<span class="clip-type">{c.type}</span>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}
</div>

<style>
	/* 卡片本身设了 overflow:hidden，会把 sticky 变成不粘，这里放开 */
	.marks-card {
		overflow: visible;
	}

	/* 页签条吸顶：往下翻到某本书的第 N 条，也能就地切页签而不丢位置 */
	.tab-bar {
		position: sticky;
		top: 0;
		z-index: 30;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem;
		margin: 0 -1.25rem;
		padding: 0.5rem 1.25rem 0.75rem;
		background: var(--card-bg);
		border-bottom: 1px solid var(--line-divider);
	}
	@media (min-width: 768px) {
		.tab-bar {
			margin-left: -2rem;
			margin-right: -2rem;
			padding-left: 2rem;
			padding-right: 2rem;
		}
	}

	.tab-pill {
		position: relative;
		border-radius: 0.5rem;
		padding: 0.45rem 0.9rem;
		font-size: 0.9rem;
		font-weight: 700;
		transition: all 0.15s;
	}
	.tab-pill:hover {
		color: var(--primary);
		background: var(--btn-plain-bg-hover);
	}
	.tab-pill.is-active {
		color: var(--primary);
		background: var(--btn-plain-bg-hover);
	}
	.tab-count {
		margin-left: 0.3rem;
		font-size: 0.68rem;
		font-weight: 500;
		opacity: 0.55;
	}

	.filter-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.35rem;
	}
	.filter-label {
		flex-shrink: 0;
		width: 2rem;
		font-size: 0.7rem;
		letter-spacing: 0.04em;
	}

	.chip {
		height: 1.75rem;
		display: inline-flex;
		align-items: center;
		border-radius: 0.5rem;
		padding: 0 0.6rem;
		font-size: 0.78rem;
		background: var(--btn-regular-bg);
		color: var(--btn-content);
		transition: all 0.15s;
	}
	.chip:hover {
		background: var(--btn-regular-bg-hover);
	}
	.chip.is-active {
		background: color-mix(in oklab, var(--primary) 24%, transparent);
		color: var(--primary);
		font-weight: 700;
		box-shadow: inset 0 0 0 1.5px var(--primary);
	}
	.chip-count {
		margin-left: 0.28rem;
		font-size: 0.62rem;
		opacity: 0.55;
		font-weight: 400;
	}
	.chip-more {
		font-size: 0.72rem;
		transition: color 0.15s;
	}
	.chip-more:hover {
		color: var(--primary);
	}

	.poster-frame {
		position: relative;
		aspect-ratio: 2 / 3;
		overflow: hidden;
		border-radius: 0.7rem;
	}
	.poster-frame img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
		transition: transform 0.45s ease;
	}
	.poster:hover .poster-frame img {
		transform: scale(1.035);
	}
	.poster-score {
		position: absolute;
		left: 0.3rem;
		bottom: 0.3rem;
		border-radius: 0.3rem;
		background: rgba(0, 0, 0, 0.55);
		backdrop-filter: blur(2px);
		color: #ffd76a;
		font-size: 0.6rem;
		line-height: 1;
		padding: 0.2rem 0.3rem;
		font-weight: 700;
	}
	.poster-empty {
		display: flex;
		height: 100%;
		align-items: center;
		justify-content: center;
		padding: 0.5rem;
		text-align: center;
		font-size: 0.72rem;
		background: var(--btn-regular-bg);
	}

	.db-btn {
		flex-shrink: 0;
		border: 1px solid var(--line-color);
		border-radius: 0.3rem;
		padding: 0.05rem 0.3rem;
		font-size: 0.62rem;
		line-height: 1.3;
		color: var(--btn-content);
		transition: all 0.15s;
	}
	.db-btn:hover {
		color: var(--primary);
		border-color: var(--primary);
		background: var(--btn-plain-bg-hover);
	}
	.db-btn[data-busy="true"] {
		opacity: 0.5;
		cursor: progress;
	}

	.skeleton-poster {
		aspect-ratio: 2 / 3;
		border-radius: 0.7rem;
		background: var(--btn-regular-bg);
		animation: pulse 1.6s ease-in-out infinite;
	}
	@keyframes pulse {
		0%,
		100% {
			opacity: 0.6;
		}
		50% {
			opacity: 1;
		}
	}

	.pager-btn {
		min-width: 2rem;
		border-radius: 0.45rem;
		padding: 0.25rem 0.5rem;
		font-size: 0.75rem;
		transition: all 0.15s;
	}
	.pager-btn:hover:not(:disabled) {
		color: var(--primary);
		background: var(--btn-plain-bg-hover);
	}
	.pager-btn.is-active {
		color: var(--primary);
		background: var(--btn-plain-bg-hover);
		font-weight: 700;
	}
	.pager-btn:disabled {
		opacity: 0.3;
	}

	.book-row {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 0.75rem;
		border-radius: 0.7rem;
		padding: 0.6rem 0.5rem;
		transition: all 0.15s;
		text-align: left;
	}
	.book-row:hover {
		background: var(--btn-plain-bg-hover);
	}
	.book-index {
		width: 1.9rem;
		flex-shrink: 0;
		text-align: right;
		font-size: 1.1rem;
		font-weight: 300;
		font-variant-numeric: tabular-nums;
	}
	.clip-row {
		display: flex;
		gap: 0.75rem;
		border-bottom: 1px solid var(--line-divider);
		padding: 0.95rem 0;
	}
	.clip-text {
		font-size: 0.92rem;
		line-height: 1.8;
		white-space: pre-wrap;
		word-break: break-word;
	}
	.clip-type {
		flex-shrink: 0;
		height: fit-content;
		border-radius: 0.3rem;
		background: var(--btn-plain-bg-hover);
		padding: 0.1rem 0.32rem;
		font-size: 0.6rem;
		color: var(--primary);
	}
</style>


