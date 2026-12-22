import { writable } from "svelte/store";
import { metingFetch } from "./meting";
import { ICON } from "./music-icons";

/** 播放模式：列表循环 / 单曲循环 / 随机 */
export type PlayMode = "list" | "single" | "shuffle";

export interface Track {
	id: string;
	title: string;
	sub: string;
	cover: string;
	/** 自定义音频地址（歌单用），不填就走网易云外链 */
	src?: string;
	/** 备用地址：主源失败（VIP/版权）时自动回落 */
	altSrc?: string;
	/** 来自歌单队列（决定上/下一首与三段播放模式） */
	queue?: boolean;
}

export interface PlayerState {
	track: Track | null;
	playing: boolean;
	buffering: boolean;
	progress: number;
	time: number;
	duration: number;
	dead: boolean;
	/** 当前曲目是否属于歌单队列（决定显示三段播放模式还是单曲循环开关） */
	inQueue: boolean;
	mode: PlayMode;
	/** 单曲（不在歌单里）时的循环开关 */
	loop: boolean;
}

interface Holder {
	audio: HTMLAudioElement | null;
	mini: HTMLElement | null;
	styled: boolean;
	snap: PlayerState | null;
	queue: Track[];
	mode: PlayMode;
	loop: boolean;
}

interface McSong {
	id: string;
	lrc?: string;
	[key: string]: unknown;
}

type McPlaylistStore = {
	id: string;
	songs: McSong[];
	lyrics: Record<string, LyricLine[]>;
};

interface McWindow extends Window {
	__mcMp?: Holder;
	__mcPL?: McPlaylistStore;
}

const win = window as McWindow;
if (!win.__mcMp) {
	win.__mcMp = {
		audio: null,
		mini: null,
		styled: false,
		snap: null,
		queue: [],
		mode: "list",
		loop: false,
	};
}
const holder: Holder = win.__mcMp;

const empty: PlayerState = {
	track: null,
	playing: false,
	buffering: false,
	progress: 0,
	time: 0,
	duration: 0,
	dead: false,
	inQueue: false,
	mode: "list",
	loop: false,
};

/** 全局播放状态：跨页面（swup）共享，靠 window 暂存，换页不丢 */
export const state = writable<PlayerState>(
	holder.snap ? { ...holder.snap } : empty,
);

/* ---------- Media Session：浏览器/系统媒体条显示歌曲信息，而不是站点标题 ---------- */

let mediaKey = "";
let mediaQMode: boolean | null = null;
let mediaPosAt = 0;
let mediaBound = false;

const hasMediaSession = () =>
	typeof navigator !== "undefined" && "mediaSession" in navigator;

function artworkOf(url: string) {
	if (!url) return [] as MediaImage[];
	// 网易云封面走 meting，尺寸随便报几个，浏览器自己取最合适的
	const sizes = [96, 128, 192, 256, 384, 512];
	return sizes.map((s) => ({
		src: url,
		sizes: `${s}x${s}`,
		type: "image/jpeg",
	})) as MediaImage[];
}

function seekBy(delta: number) {
	const a = holder.audio;
	if (!a) return;
	const dur = a.duration && Number.isFinite(a.duration) ? a.duration : 0;
	a.currentTime = Math.min(
		Math.max(a.currentTime + delta, 0),
		dur || a.currentTime + delta,
	);
	syncPosition(true);
}

function bindMediaActions() {
	if (!hasMediaSession()) return;
	const ms = navigator.mediaSession;
	if (!ms || mediaBound) return;
	mediaBound = true;
	const safe = (fn: () => void) => {
		try {
			fn();
		} catch {
			/* 某些动作老浏览器不支持 */
		}
	};
	ms.setActionHandler("play", () =>
		safe(() => {
			const a = ensureAudio();
			if (a.paused) a.play().catch(() => patch({ playing: false, dead: true }));
		}),
	);
	ms.setActionHandler("pause", () =>
		safe(() => {
			holder.audio?.pause();
		}),
	);
	ms.setActionHandler("stop", () => safe(() => stopPlay()));
	try {
		ms.setActionHandler("seekto", (d) =>
			safe(() => {
				const a = holder.audio;
				if (!a || d.seekTime == null) return;
				const dur = a.duration && Number.isFinite(a.duration) ? a.duration : 0;
				a.currentTime = dur ? Math.min(d.seekTime, dur) : d.seekTime;
				syncPosition(true);
			}),
		);
		ms.setActionHandler("seekbackward", (d) =>
			safe(() => seekBy(-(d.seekOffset || 10))),
		);
		ms.setActionHandler("seekforward", (d) =>
			safe(() => seekBy(d.seekOffset || 10)),
		);
	} catch {
		/* 不支持 seek 就算了 */
	}
}

/** 同步系统媒体条：曲目信息 + 播放状态 + 进度 + 上下首按钮 */
function syncMedia() {
	if (!hasMediaSession()) return;
	const ms = navigator.mediaSession;
	if (!ms) return;
	const v = holder.snap;
	try {
		if (!v || !v.track) {
			ms.metadata = null;
			ms.playbackState = "none";
			mediaKey = "";
			return;
		}
		const t = v.track;
		const key = `${t.id}|${t.cover || ""}`;
		if (key !== mediaKey) {
			mediaKey = key;
			ms.metadata = new MediaMetadata({
				title: t.title || "未知曲目",
				artist: t.sub || "199105.xyz",
				album: "wen · 199105.xyz",
				artwork: artworkOf(t.cover),
			});
		}
		ms.playbackState = v.playing ? "playing" : "paused";
		const q = !!(v.inQueue && holder.queue.length);
		if (q !== mediaQMode) {
			mediaQMode = q;
			ms.setActionHandler("previoustrack", q ? () => playNext(-1) : null);
			ms.setActionHandler(
				"nexttrack",
				q ? () => playNext(holder.mode === "shuffle" ? "random" : 1) : null,
			);
		}
		syncPosition();
	} catch {
		/* 媒体条不可用时静默 */
	}
}

function syncPosition(force = false) {
	if (!hasMediaSession()) return;
	const a = holder.audio;
	const v = holder.snap;
	if (!a || !v || !v.track) return;
	const now = Date.now();
	if (!force && now - mediaPosAt < 900) return;
	mediaPosAt = now;
	const dur = a.duration;
	if (!dur || !Number.isFinite(dur) || dur <= 0) return;
	try {
		navigator.mediaSession?.setPositionState({
			duration: dur,
			playbackRate: a.playbackRate || 1,
			position: Math.min(Math.max(a.currentTime || 0, 0), dur),
		});
	} catch {
		/* 部分浏览器不支持 setPositionState */
	}
}

state.subscribe((v) => {
	holder.snap = v;
	paint();
	syncMedia();
});

const outerUrl = (id: string) =>
	`https://music.163.com/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`;
export const songPage = (id: string) => `https://music.163.com/#/song?id=${id}`;

function patch(p: Partial<PlayerState>) {
	state.update((s) => ({ ...s, ...p }));
}

function ensureAudio(): HTMLAudioElement {
	if (holder.audio) {
		if (!holder.audio.isConnected) document.body.appendChild(holder.audio);
		return holder.audio;
	}
	const a = new Audio();
	a.preload = "none";
	a.style.display = "none";
	a.addEventListener("play", () => patch({ playing: true }));
	a.addEventListener("pause", () => patch({ playing: false }));
	a.addEventListener("playing", () =>
		patch({ playing: true, buffering: false }),
	);
	a.addEventListener("waiting", () => patch({ buffering: true }));
	a.addEventListener("canplay", () => patch({ buffering: false }));
	a.addEventListener("ended", () => {
		patch({ playing: false, progress: 0, time: 0 });
		const cur = holder.snap?.track;
		const inQueue = !!cur?.queue;
		// 单曲（非歌单）只认循环开关
		if (!inQueue) {
			if (holder.loop && cur) {
				a.currentTime = 0;
				a.play().catch(() => patch({ playing: false, dead: true }));
			}
			return;
		}
		if (holder.mode === "single") {
			a.currentTime = 0;
			a.play().catch(() => patch({ playing: false, dead: true }));
			return;
		}
		playNext(holder.mode === "shuffle" ? "random" : 1);
	});
	a.addEventListener("timeupdate", () => {
		const dur = a.duration && Number.isFinite(a.duration) ? a.duration : 0;
		patch({
			time: a.currentTime,
			duration: dur,
			progress: dur ? (a.currentTime / dur) * 100 : 0,
		});
		syncPosition();
	});
	a.addEventListener("error", () => {
		// 清空 src 时会报空源错误，忽略
		const cur = a.getAttribute("src");
		if (!cur) return;
		const t = holder.snap?.track;
		// 主源挂了（常见于版权曲外链返 HTML），自动切备用源
		if (t?.altSrc && cur !== t.altSrc) {
			a.src = t.altSrc;
			a.load();
			a.play().catch(() =>
				patch({ playing: false, buffering: false, dead: true }),
			);
			return;
		}
		patch({ playing: false, buffering: false, progress: 0, dead: true });
	});
	document.body.appendChild(a);
	holder.audio = a;
	return a;
}

/** 点同一个 id = 播放/暂停切换；点别的 id = 换歌 */
export function playTrack(track: Track) {
	const cur = holder.snap;
	const a = ensureAudio();
	const inQueue = !!track.queue;
	if (cur?.track && cur.track.id === track.id) {
		patch({ inQueue });
		if (a.paused) {
			if (!a.getAttribute("src")) {
				a.src = track.src || outerUrl(track.id);
				a.load();
			}
			patch({ buffering: true, dead: false });
			a.play().catch(() =>
				patch({ playing: false, buffering: false, dead: true }),
			);
		} else {
			a.pause();
		}
		return;
	}
	patch({
		track,
		playing: false,
		buffering: true,
		progress: 0,
		time: 0,
		duration: 0,
		dead: false,
		inQueue,
	});
	a.pause();
	a.src = track.src || outerUrl(track.id);
	a.load();
	a.play().catch(() => patch({ playing: false, buffering: false, dead: true }));
}

/** 歌单队列：放完自动下一首 */
export function setQueue(list: Track[]) {
	holder.queue = list;
	const cur = holder.snap?.track;
	patch({ inQueue: !!cur?.queue });
}

export function playNext(step: number | "random" = 1) {
	const q = holder.queue;
	if (!q.length) return;
	const cur = holder.snap?.track;
	const i = cur ? q.findIndex((t) => t.id === cur.id) : -1;
	let next: Track | undefined;
	if (step === "random") {
		if (q.length === 1) next = q[0];
		else {
			let r = i;
			while (r === i) r = Math.floor(Math.random() * q.length);
			next = q[r];
		}
	} else if (i < 0) {
		next = q[0];
	} else {
		// 列表循环：到头/到头尾都接上
		next = q[(i + step + q.length) % q.length];
	}
	if (!next) return;
	playTrack(next);
}

/** 三段播放模式：列表循环 → 单曲循环 → 随机 */
export function cycleMode() {
	const order: PlayMode[] = ["list", "single", "shuffle"];
	holder.mode = order[(order.indexOf(holder.mode) + 1) % order.length];
	patch({ mode: holder.mode });
}

export function toggleLoop() {
	holder.loop = !holder.loop;
	patch({ loop: holder.loop });
}

/** 打开歌曲对应的网易云：桌面走网页，手机优先唤起 APP，1.4s 没走就退回网页 */
export function openSong(id: string) {
	if (!id) return;
	const web = songPage(id);
	const mobile = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(
		navigator.userAgent,
	);
	if (!mobile) {
		window.open(web, "_blank", "noopener");
		return;
	}
	let left = false;
	const onVis = () => {
		if (document.visibilityState === "hidden") left = true;
	};
	document.addEventListener("visibilitychange", onVis);
	window.setTimeout(() => {
		document.removeEventListener("visibilitychange", onVis);
		if (!left) window.location.href = web;
	}, 1400);
	window.location.href = `orpheus://song/${id}`;
}

/** 按比例拖动进度 */
export function seekRatio(r: number) {
	const a = holder.audio;
	const st = holder.snap;
	if (!a || !st || !st.duration) return;
	a.currentTime = Math.min(Math.max(r, 0), 1) * st.duration;
	patch({ time: a.currentTime, progress: Math.min(Math.max(r, 0), 1) * 100 });
}

export function togglePlay() {
	const a = holder.audio;
	if (!a) return;
	if (a.paused) a.play().catch(() => patch({ playing: false, dead: true }));
	else a.pause();
}

export function stopPlay() {
	const a = holder.audio;
	if (a) {
		a.pause();
		a.removeAttribute("src");
		a.load();
	}
	patch({
		track: null,
		playing: false,
		buffering: false,
		progress: 0,
		dead: false,
		inQueue: false,
	});
}

/* ---------- 右下角迷你播放条（常驻，跨页面） ---------- */

const svg = (body: string, size: number) =>
	`<svg width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor">${body}</svg>`;

const MINI_CSS = `
	#mc-mini{position:fixed;left:50%;bottom:1.25rem;z-index:80;display:none;align-items:center;gap:.4rem;
		width:min(25.5rem,calc(100vw - 1.6rem));padding:.4rem .45rem .5rem .4rem;border-radius:.9rem;overflow:hidden;
		background:color-mix(in oklab,var(--page-bg) 88%,var(--primary) 6%);
		box-shadow:0 8px 24px rgb(0 0 0/.22),inset 0 0 0 1px color-mix(in oklab,var(--primary) 26%,transparent);
		backdrop-filter:blur(12px);transform:translate(-50%,8px);opacity:0;transition:transform .22s ease,opacity .22s ease}
	#mc-mini.is-on{display:flex}
	#mc-mini.is-in{transform:translate(-50%,0);opacity:1}
	#mc-mini .mcx-cover{width:2.1rem;height:2.1rem;flex-shrink:0;border-radius:.55rem;overflow:hidden;cursor:pointer;
		background:var(--btn-regular-bg) center/cover no-repeat;display:flex;align-items:center;justify-content:center;color:var(--primary)}
	#mc-mini .mcx-info{min-width:0;flex:1;display:flex;flex-direction:column;gap:.05rem;cursor:pointer}
	#mc-mini .mcx-meta{min-width:0;display:flex;flex-direction:column;gap:.05rem}
	#mc-mini .mcx-title{font-size:.76rem;font-weight:700;line-height:1.35;color:var(--btn-content);
		white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
	#mc-mini .mcx-sub{font-size:.62rem;line-height:1.3;color:var(--btn-content);opacity:.72;
		white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
	#mc-mini .mcx-lyr{display:none;min-width:0;flex-direction:column;justify-content:center;gap:.08rem}
	#mc-mini.is-lyric .mcx-meta{display:none}
	#mc-mini.is-lyric .mcx-lyr{display:flex}
	#mc-mini .mcx-l1{font-size:.74rem;font-weight:700;line-height:1.35;
		color:color-mix(in oklab,var(--primary) 52%,var(--btn-content));
		display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;word-break:break-word}
	#mc-mini .mcx-l1.is-in{animation:mcxLyIn .26s ease}
	#mc-mini .mcx-l2{font-size:.62rem;line-height:1.32;color:var(--btn-content);opacity:.6;
		display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;word-break:break-word}
	#mc-mini .mcx-l2.is-tr{opacity:.78;font-size:.66rem}
	@keyframes mcxLyIn{from{transform:translateY(.28rem);opacity:.3}to{transform:none;opacity:1}}
	#mc-mini .mcx-btn{width:1.6rem;height:1.6rem;flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;
		border-radius:50%;color:var(--btn-content);opacity:.72;transition:all .15s}
	#mc-mini .mcx-btn:hover{opacity:1;background:color-mix(in oklab,var(--primary) 16%,transparent);color:var(--primary)}
	#mc-mini .mcx-toggle{color:var(--deep-text);background:var(--primary);opacity:1}
	#mc-mini .mcx-toggle:hover{filter:brightness(1.08);background:var(--primary)}
	#mc-mini .mcx-mode.is-active{color:var(--primary);opacity:1}
	#mc-mini .mcx-bar{position:absolute;left:0;right:0;bottom:0;height:2px;background:color-mix(in oklab,var(--primary) 16%,transparent)}
	#mc-mini .mcx-bar span{display:block;height:100%;background:var(--primary);transition:width .25s linear}
	@media (max-width:480px){#mc-mini{bottom:.9rem;width:calc(100vw - 1.2rem);max-width:calc(100vw - 1.2rem)}}
	#mc-mini svg{display:block}
	`;

const MODE_ICON: Record<PlayMode, { body: string; label: string }> = {
	list: { body: ICON.repeat, label: "列表循环" },
	single: { body: ICON.repeatOnce, label: "单曲循环" },
	shuffle: { body: ICON.shuffle, label: "随机播放" },
};

/* ---------- 歌词：和歌单抽屉共用 window.__mcPL.lyrics 缓存，同一首只拉一次 ---------- */

type LyricLine = { t: number; text: string; tr: string };

/** 网易云带翻译的歌词把译文塞在行内尾部括号里：原文 (译文)。拆出来，dock 里单独占一行 */
const TR_TAIL = /^(.*?)\s*[（(]([^（）()]*)[）)]\s*$/;
function splitTr(raw: string): { text: string; tr: string } {
	const m = raw.match(TR_TAIL);
	if (m?.[1].trim() && /[\u3400-\u9fff]/.test(m[2]))
		return { text: m[1].trim(), tr: m[2].trim() };
	return { text: raw, tr: "" };
}

function plStore(): McPlaylistStore {
	const w = window as McWindow;
	if (!w.__mcPL) w.__mcPL = { id: "", songs: [], lyrics: {} };
	if (!w.__mcPL.lyrics) w.__mcPL.lyrics = {};
	return w.__mcPL;
}

const lyrBusy: Record<string, boolean> = {};
const lyrFailAt: Record<string, number> = {};
let lyrTrack = "";
let lyrIdx = -1;

function parseLrc(txt: string): LyricLine[] {
	const out: LyricLine[] = [];
	const META =
		/^(作词|作曲|编曲|制作人|监制|出品|发行|录音|混音|母带|吉他|贝斯|鼓|和声|弦乐|钢琴|OP|SP|统筹|企划|策划|词|曲)\s*[:：]/i;
	txt.split(/\r?\n/).forEach((line) => {
		const m = line.match(/^\[(\d{1,2}):(\d{1,2}(?:\.\d+)?)\](.*)$/);
		if (!m) return;
		const text = m[3].trim();
		if (!text || META.test(text) || /^纯音乐/.test(text)) return;
		const { text: body, tr } = splitTr(text);
		out.push({
			t: Number(m[1]) * 60 + Number.parseFloat(m[2]),
			text: body,
			tr,
		});
	});
	return out.sort((a, b) => a.t - b.t);
}

function lineAt(lines: LyricLine[], time: number) {
	const t = time + 0.2;
	let lo = 0;
	let hi = lines.length - 1;
	let ans = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (lines[mid].t <= t) {
			ans = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return ans;
}

function ensureLyrics(id: string) {
	if (!id || lyrBusy[id]) return;
	if (plStore().lyrics[id]?.length) return;
	if (Date.now() - (lyrFailAt[id] || 0) < 15000) return;
	lyrBusy[id] = true;
	(async () => {
		for (let i = 0; i < 3; i++) {
			try {
				const song = plStore().songs?.find((s) => s.id === id);
				const txt = song?.lrc
					? await (await fetch(song.lrc, { cache: "no-store" })).text()
					: await metingFetch(
							`server=netease&type=lrc&id=${encodeURIComponent(id)}`,
						);
				const list = parseLrc(txt);
				if (list.length) {
					plStore().lyrics[id] = list;
					delete lyrBusy[id];
					lyrIdx = -1;
					paint();
					return;
				}
			} catch {
				/* 网络抖动，下面重试 */
			}
			await new Promise((r) => setTimeout(r, 700 * (i + 1)));
		}
		delete lyrBusy[id];
		lyrFailAt[id] = Date.now();
	})();
}

function ensureMini(): HTMLElement {
	if (holder.mini?.isConnected) return holder.mini;
	const el = document.createElement("div");
	el.id = "mc-mini";
	// 样式跟着元素走，swup 换页只替换 main/#toc，这里不会被清掉
	el.innerHTML = `<style id="mc-mini-style">${MINI_CSS}</style>
		<div class="mcx-cover"></div>
		<div class="mcx-info">
			<div class="mcx-meta"><div class="mcx-title"></div><div class="mcx-sub"></div></div>
			<div class="mcx-lyr"><div class="mcx-l1"></div><div class="mcx-l2"></div></div>
		</div>
		<button class="mcx-btn mcx-mode" type="button" aria-label="播放模式">${svg(ICON.repeat, 13)}</button>
		<button class="mcx-btn mcx-toggle" type="button" aria-label="播放/暂停">${svg(ICON.play, 12)}</button>
		<button class="mcx-btn mcx-close" type="button" aria-label="停止播放">${svg(ICON.close, 11)}</button>
		<div class="mcx-bar"><span style="width:0%"></span></div>`;
	el.querySelector(".mcx-toggle")?.addEventListener("click", (e) => {
		e.stopPropagation();
		const t = holder.snap?.track;
		if (t) playTrack(t);
	});
	el.querySelector(".mcx-mode")?.addEventListener("click", (e) => {
		e.stopPropagation();
		const v = holder.snap;
		if (!v || !v.track) return;
		// 歌单里：三段播放模式；单曲：循环开关
		if (v.inQueue) cycleMode();
		else toggleLoop();
	});
	el.querySelector(".mcx-close")?.addEventListener("click", (e) => {
		e.stopPropagation();
		stopPlay();
	});
	const openIt = () => {
		const t = holder.snap?.track;
		if (t) openSong(t.id);
	};
	el.querySelector(".mcx-info")?.addEventListener("click", openIt);
	el.querySelector(".mcx-cover")?.addEventListener("click", openIt);
	document.body.appendChild(el);
	holder.mini = el;
	return el;
}

function paint() {
	const v = holder.snap;
	if (!v || !v.track) {
		if (holder.mini) {
			holder.mini.classList.remove("is-in");
			holder.mini.classList.remove("is-on");
		}
		return;
	}
	const el = ensureMini();
	el.classList.add("is-on");
	requestAnimationFrame(() => el.classList.add("is-in"));

	const cover = el.querySelector(".mcx-cover") as HTMLElement;
	cover.style.backgroundImage = v.track.cover ? `url("${v.track.cover}")` : "";
	cover.innerHTML = v.track.cover ? "" : svg(ICON.notes, 13);

	(el.querySelector(".mcx-title") as HTMLElement).textContent =
		v.track.title || "未知曲目";
	(el.querySelector(".mcx-sub") as HTMLElement).textContent = v.buffering
		? "缓冲中…"
		: v.dead
			? "无法播放"
			: v.track.sub || "";

	// 有歌词就把信息区切成「当前句 + 下一句」滚动显示，没歌词才退回歌名歌手
	if (v.track.id !== lyrTrack) {
		lyrTrack = v.track.id;
		lyrIdx = -1;
	}
	const lines = plStore().lyrics[v.track.id];
	if (lines?.length) {
		const i = Math.max(0, lineAt(lines, v.time));
		if (i !== lyrIdx) {
			lyrIdx = i;
			const l1 = el.querySelector(".mcx-l1") as HTMLElement;
			const l2 = el.querySelector(".mcx-l2") as HTMLElement;
			const cur = lines[i];
			// 一次只给一句：上行原文、下行译文；这句没译文就退回下一句原文
			l1.textContent = cur ? cur.text : "";
			const tr = cur?.tr || "";
			l2.textContent = tr || (lines[i + 1] ? lines[i + 1].text : "");
			l2.classList.toggle("is-tr", !!tr);
			l1.classList.remove("is-in");
			void l1.offsetWidth;
			l1.classList.add("is-in");
		}
		el.classList.add("is-lyric");
	} else {
		el.classList.remove("is-lyric");
		ensureLyrics(v.track.id);
	}
	(el.querySelector(".mcx-toggle") as HTMLElement).innerHTML = svg(
		v.playing ? ICON.pause : ICON.play,
		12,
	);

	const modeEl = el.querySelector(".mcx-mode") as HTMLElement;
	const loopOn = !v.inQueue && v.loop;
	const mode = v.inQueue
		? MODE_ICON[v.mode]
		: { body: ICON.repeat, label: loopOn ? "循环播放：开" : "循环播放：关" };
	modeEl.innerHTML = svg(mode.body, 13);
	modeEl.title = mode.label;
	modeEl.setAttribute("aria-label", mode.label);
	modeEl.classList.toggle("is-active", v.inQueue ? v.mode !== "list" : loopOn);

	(el.querySelector(".mcx-bar span") as HTMLElement).style.width =
		`${v.progress.toFixed(2)}%`;
}

/** 页面重新进入时把常驻元素接回去（swup 只换 main，正常不会掉，兜个底） */
export function keepAlive() {
	if (holder.audio && !holder.audio.isConnected)
		document.body.appendChild(holder.audio);
	if (holder.snap?.track) paint();
	bindMediaActions();
	syncMedia();
}

bindMediaActions();
