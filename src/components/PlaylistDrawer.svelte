<script lang="ts">
import { onDestroy, onMount } from "svelte";
import { metingFetch } from "./meting";
import { iconSvg } from "./music-icons";
import {
	cycleMode,
	openSong,
	type PlayerState,
	type PlayMode,
	playNext,
	playTrack,
	seekRatio,
	setQueue,
	state,
	type Track,
	toggleLoop,
	togglePlay,
} from "./player";

const LIST_ID = "9127652363";

interface Song {
	id: string;
	name: string;
	artist: string;
	pic: string;
	url: string;
	lrc: string;
}

type LyricLine = { t: number; text: string; tr: string };

interface PlCache {
	id: string;
	songs: Song[];
	lyrics: Record<string, LyricLine[]>;
}

interface SwupLike {
	hooks: { on: (event: string, cb: () => void) => void };
}

interface PlWindow extends Window {
	__mcPL?: PlCache;
	swup?: SwupLike;
}

/** 触发器样式：nav = 导航条文案按钮，icon = 图标按钮 */
export let variant: "nav" | "icon" = "nav";

let open = false;
let loading = false;
let error = "";
let songs: Song[] = [];
let ps: PlayerState = {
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
let lyrics: { t: number; text: string; tr: string }[] = [];
let lyricFor = "";
let lyricBox: HTMLElement | null = null;
let listBox: HTMLElement | null = null;
let popEl: HTMLElement | null = null;
let maskEl: HTMLElement | null = null;
let trigger: HTMLButtonElement;

const MODES: {
	id: PlayMode;
	icon: "repeat" | "repeatOnce" | "shuffle";
	label: string;
}[] = [
	{ id: "list", icon: "repeat", label: "列表循环" },
	{ id: "single", icon: "repeatOnce", label: "单曲循环" },
	{ id: "shuffle", icon: "shuffle", label: "随机播放" },
];

const plWin = window as PlWindow;
if (!plWin.__mcPL) {
	plWin.__mcPL = { id: "", songs: [], lyrics: {} };
}
const cache = plWin.__mcPL;

const unsub = state.subscribe((v) => {
	ps = v;
});

/* 歌单里的歌：三段播放模式；单独一首（说说音乐卡）：只有循环开关 */
$: queueMode = ps.inQueue || !ps.track;
$: modeMeta = MODES.find((m) => m.id === ps.mode) || MODES[0];
$: modeIcon = iconSvg(queueMode ? modeMeta.icon : "repeat", 14);
$: modeLabel = queueMode
	? `播放模式：${modeMeta.label}`
	: `循环播放：${ps.loop ? "开" : "关"}`;
$: modeOn = queueMode ? ps.mode !== "list" : ps.loop;

function trackOf(s: Song): Track {
	// 主源用网易云外链（起播快），失败自动回落 meting（VIP 曲）
	return {
		id: s.id,
		title: s.name,
		sub: s.artist,
		cover: s.pic,
		src: `https://music.163.com/song/media/outer/url?id=${s.id}.mp3`,
		altSrc: s.url,
		queue: true,
	};
}

// 把弹层挪到 body，躲开卡片 overflow:hidden 和祖先 transform 对 fixed 的影响
function portal(node: HTMLElement) {
	document.body.appendChild(node);
	return {
		destroy() {
			node.remove();
		},
	};
}

async function loadList() {
	if (songs.length) return;
	if (cache.id === LIST_ID && cache.songs.length) {
		songs = cache.songs;
		setQueue(songs.map(trackOf));
		return;
	}
	loading = true;
	error = "";
	try {
		const txt = await metingFetch(`server=netease&type=playlist&id=${LIST_ID}`);
		const arr = JSON.parse(txt) as Partial<Song>[];
		songs = arr
			.map((x) => {
				let id = "";
				try {
					id = new URL(x.url || "").searchParams.get("id") || "";
				} catch {}
				return {
					id,
					name: x.name || "未知曲目",
					artist: x.artist || "",
					pic: x.pic || "",
					url: x.url || "",
					lrc: x.lrc || "",
				};
			})
			.filter((s) => s.id);
		cache.id = LIST_ID;
		cache.songs = songs;
		setQueue(songs.map(trackOf));
	} catch (e) {
		error = "歌单加载失败，点这里重试";
	}
	loading = false;
}

// 网易云把译文放在行内尾部括号里：原文 (译文)，拆出来单独一行显示
const TR_TAIL = /^(.*?)\s*[（(]([^（）()]*)[）)]\s*$/;
function splitTr(raw: string) {
	const m = raw.match(TR_TAIL);
	if (m?.[1].trim() && /[\u3400-\u9fff]/.test(m[2]))
		return { text: m[1].trim(), tr: m[2].trim() };
	return { text: raw, tr: "" };
}

function parseLrc(txt: string) {
	const out: { t: number; text: string; tr: string }[] = [];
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

async function loadLyrics(id: string) {
	if (!id) return;
	lyricFor = id; // 先占位，避免 store 高频更新时反复触发
	if (cache.lyrics[id]) {
		lyrics = cache.lyrics[id];
		return;
	}
	const song = songs.find((s) => s.id === id);
	// meting 偶发返回空文本/超时，重试几次；空结果不写缓存，下次打开还能再拉
	for (let i = 0; i < 3; i++) {
		try {
			const txt = song?.lrc
				? await (await fetch(song.lrc, { cache: "no-store" })).text()
				: await metingFetch(`server=netease&type=lrc&id=${id}`);
			if (lyricFor !== id) return;
			const list = parseLrc(txt);
			if (list.length) {
				lyrics = list;
				cache.lyrics[id] = list;
				return;
			}
		} catch {
			if (lyricFor !== id) return;
		}
		await new Promise((r) => setTimeout(r, 600 * (i + 1)));
		if (lyricFor !== id) return;
	}
	if (lyricFor === id) lyrics = [];
}

$: if (ps.track && ps.track.id !== lyricFor) loadLyrics(ps.track.id);

$: idx = (() => {
	if (!lyrics.length) return -1;
	const t = ps.time + 0.2;
	let lo = 0;
	let hi = lyrics.length - 1;
	let ans = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (lyrics[mid].t <= t) {
			ans = mid;
			lo = mid + 1;
		} else hi = mid - 1;
	}
	return ans;
})();

let lastIdx = -2;
$: if (idx !== lastIdx) {
	lastIdx = idx;
	if (open && idx >= 0 && lyricBox) {
		const el = lyricBox.children[idx] as HTMLElement;
		if (el) {
			const br = lyricBox.getBoundingClientRect();
			const er = el.getBoundingClientRect();
			const target =
				lyricBox.scrollTop + (er.top - br.top) - (br.height - er.height) / 2;
			lyricBox.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
		}
	}
}

/** 点遮罩也收起抽屉 */
function onMaskClick() {
	open = false;
}

/** 打开时把正在播放的那条滚到列表中间 */
function centerCurrent() {
	if (!listBox) return;
	const row = listBox.querySelector(".pl-row.is-cur") as HTMLElement | null;
	if (!row) return;
	const lb = listBox.getBoundingClientRect();
	const rb = row.getBoundingClientRect();
	const top =
		listBox.scrollTop + (rb.top - lb.top) - (lb.height - rb.height) / 2;
	listBox.scrollTop = Math.max(0, top);
}

function toggle() {
	if (open) {
		open = false;
		return;
	}
	open = true;
	loadList();
	requestAnimationFrame(() => {
		setTimeout(centerCurrent, 60);
	});
}

let centeredFor = "#";
$: if (open && songs.length && (ps.track?.id ?? "") !== centeredFor) {
	// 歌单刚到 / 歌刚换，若当前曲在列表里就定位过去
	centeredFor = ps.track?.id ?? "";
	requestAnimationFrame(centerCurrent);
}

function fmt(s: number) {
	if (!s || !Number.isFinite(s)) return "0:00";
	const m = Math.floor(s / 60);
	const r = Math.floor(s % 60);
	return `${m}:${String(r).padStart(2, "0")}`;
}

function onSeek(e: MouseEvent) {
	const el = e.currentTarget as HTMLElement;
	const r = el.getBoundingClientRect();
	seekRatio((e.clientX - r.left) / r.width);
}

function onMode() {
	if (queueMode) cycleMode();
	else toggleLoop();
}

function openNetease() {
	if (ps.track) openSong(ps.track.id);
}

function playFirst() {
	if (ps.track) togglePlay();
	else if (songs[0]) playTrack(trackOf(songs[0]));
}

function onKey(e: KeyboardEvent) {
	if (e.key === "Escape") open = false;
}

// 点站内链接（换页）也顺手收起
function onLinkClick(e: MouseEvent) {
	if (!open) return;
	const a = (e.target as HTMLElement)?.closest?.(
		"a[href]",
	) as HTMLAnchorElement | null;
	if (!a) return;
	if (a.closest(".pl-pop")) return;
	if (a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey) return;
	const href = a.getAttribute("href") || "";
	if (href.startsWith("#") || href.startsWith("http")) return;
	open = false;
}

function bindSwup(tries = 0) {
	const swup = (window as PlWindow).swup;
	if (swup?.hooks.on) {
		swup.hooks.on("page:view", () => {
			open = false;
		});
		return;
	}
	if (tries < 40) setTimeout(() => bindSwup(tries + 1), 250);
}

onMount(() => {
	// 换页时收起抽屉（导航条常驻，面板不该跨页挂着）
	bindSwup();
	document.addEventListener("click", onLinkClick, true);
	document.addEventListener("keydown", onKey);
});

onDestroy(() => {
	unsub();
	document.removeEventListener("keydown", onKey);
	document.removeEventListener("click", onLinkClick, true);
	maskEl?.remove();
});
</script>

{#if variant === "icon"}
	<button
		bind:this={trigger}
		class="btn-plain scale-animation rounded-lg h-11 w-11 active:scale-90 flex items-center justify-center"
		class:pl-on={open}
		on:click={toggle}
		aria-expanded={open}
		aria-label="打开歌单"
	>
		<span class="pl-ico">{@html iconSvg("notes", 16)}</span>
	</button>
{:else}
	<button
		bind:this={trigger}
		class="btn-plain scale-animation rounded-lg h-11 px-4 active:scale-95 flex items-center gap-1.5 font-bold"
		class:pl-on={open}
		on:click={toggle}
		aria-expanded={open}
		aria-label="打开歌单"
	>
		<span class="pl-ico pl-ico-sm">{@html iconSvg("notes", 14)}</span>
		<span>歌单</span>
	</button>
{/if}

{#if open}
	<div use:portal bind:this={maskEl} class="pl-mask" on:click={onMaskClick} aria-hidden="true"></div>
	<div
		use:portal
		bind:this={popEl}
		class="pl-pop"
		role="dialog"
		aria-label="歌单"
	>
		<div class="pl-head">
			<span class="pl-h-count">{songs.length ? `${songs.length} 首` : loading ? "加载中…" : ""}</span>
			<button class="pl-x" on:click={() => (open = false)} aria-label="关闭">
				{@html iconSvg("close", 12)}
			</button>
		</div>

		<div class="pl-now">
			<button class="pl-cover" on:click={openNetease} title={ps.track ? "在网易云打开" : ""} aria-label="在网易云打开">
				{#if ps.track && ps.track.cover}
					<img src={ps.track.cover} alt="" />
				{:else}
					<span class="pl-cover-ph">{@html iconSvg("notes", 18)}</span>
				{/if}
				{#if ps.track}
					<span class="pl-cover-out">{@html iconSvg("external", 10)}</span>
				{/if}
			</button>

			<div class="pl-lyric" bind:this={lyricBox}>
				{#if lyrics.length}
					{#each lyrics as l, i (i)}
						<div class="pl-line" class:is-cur={i === idx}>
							<span class="pl-src">{l.text}</span>
							{#if l.tr}<span class="pl-tr">{l.tr}</span>{/if}
						</div>
					{/each}
					{:else if ps.track}
					<div class="pl-fallback">
						<div class="pl-name">{ps.track.title}</div>
						<div class="pl-artist">{ps.buffering ? "缓冲中…" : ps.track.sub || "未知歌手"}</div>
					</div>
				{/if}
			</div>
		</div>

		<div class="pl-ctrls">
			{#if queueMode}
				<button class="pl-btn" on:click={() => playNext(-1)} aria-label="上一首" title="上一首">{@html iconSvg("back", 14)}</button>
			{/if}
			<button class="pl-play" on:click={playFirst} aria-label={ps.playing ? "暂停" : "播放"} title={ps.playing ? "暂停" : "播放"}>
				<span class="pl-play-ico">{@html iconSvg(ps.playing ? "pause" : "play", 14)}</span>
			</button>
			{#if queueMode}
				<button class="pl-btn" on:click={() => playNext(1)} aria-label="下一首" title="下一首">{@html iconSvg("forward", 14)}</button>
				<span class="pl-sep" aria-hidden="true"></span>
			{/if}
			<button class="pl-mode" class:is-on={modeOn} on:click={onMode} aria-label={modeLabel} title={modeLabel}>
				{@html modeIcon}
			</button>
		</div>

		<div class="pl-prog" on:click={onSeek} role="presentation">
			<span style={`width:${ps.progress.toFixed(2)}%`}></span>
		</div>
		<div class="pl-times"><span>{fmt(ps.time)}</span><span>{fmt(ps.duration)}</span></div>

		<div class="pl-list" bind:this={listBox}>
			{#if loading && !songs.length}
				{#each [0, 1, 2, 3, 4, 5] as _}
					<div class="pl-skeleton"></div>
				{/each}
			{/if}
			{#if error}
				<button class="pl-hint" on:click={loadList}>{error}</button>
			{/if}
			{#each songs as s, i (s.id)}
				<button class="pl-row" class:is-cur={ps.track && ps.track.id === s.id} on:click={() => playTrack(trackOf(s))}>
					<span class="pl-idx">{i + 1}</span>
					<span class="pl-thumb">
						{#if s.pic}<img src={s.pic} alt="" loading="lazy" decoding="async" />{/if}
					</span>
					<span class="pl-info">
						<b>{s.name}</b>
						<i>{s.artist}</i>
					</span>
					{#if ps.track && ps.track.id === s.id}
						<span class="pl-eq" aria-hidden="true"><i></i><i></i><i></i></span>
					{/if}
				</button>
			{/each}
			{#if songs.length}
				<div class="pl-end">— 共 {songs.length} 首 —</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.pl-ico {
		display: inline-flex;
		color: var(--primary);
	}
	.pl-ico :global(svg) {
		display: block;
		width: 1rem;
		height: 1rem;
	}
	.pl-ico-sm :global(svg) {
		width: 0.8rem;
		height: 0.8rem;
	}
	.pl-on {
		color: var(--primary);
	}

	.pl-mask {
		position: fixed;
		inset: 0;
		z-index: 89;
		background: rgb(0 0 0 / 0.28);
		animation: pl-mask-in 0.2s ease;
	}
	@keyframes pl-mask-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}

	.pl-pop {
		/* 语义色：亮色深字、暗色浅字，跟主题解耦，避免 button 默认黑字糊在深底上 */
		--pl-strong: rgb(0 0 0 / 0.88);
		--pl-mid: rgb(0 0 0 / 0.68);
		--pl-weak: rgb(0 0 0 / 0.5);
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 90;
		display: flex;
		flex-direction: column;
		width: min(22rem, 86vw);
		padding: 0.5rem 0.75rem 0.6rem;
		border-radius: 1rem 0 0 1rem;
		overflow: hidden;
		background: var(--card-bg);
		box-shadow:
			-18px 0 44px rgb(0 0 0 / 0.28),
			inset 0 0 0 1px color-mix(in oklab, var(--primary) 18%, transparent);
		animation: pl-drawer-in 0.22s ease;
	}
	:global(html.dark) .pl-pop {
		--pl-strong: rgb(255 255 255 / 0.95);
		--pl-mid: rgb(255 255 255 / 0.74);
		--pl-weak: rgb(255 255 255 / 0.52);
	}
	@keyframes pl-drawer-in {
		from {
			transform: translateX(100%);
		}
		to {
			transform: translateX(0);
		}
	}

	.pl-head {
		position: relative;
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.15rem 0 0.35rem;
	}
	.pl-h-count {
		font-size: 0.62rem;
		color: var(--pl-mid);
	}
	.pl-x {
		color: var(--pl-mid);
		margin-left: auto;
		width: 1.4rem;
		height: 1.4rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		transition: all 0.15s;
	}
	.pl-x :global(svg) {
		width: 0.62rem;
		height: 0.62rem;
	}
	.pl-x:hover {
		color: var(--pl-strong);
		background: var(--btn-regular-bg-hover);
	}

	/* 当前曲目：封面 + 滚动歌词 */
	.pl-now {
		flex: 0 0 auto;
		display: flex;
		align-items: stretch;
		gap: 0.6rem;
		padding: 0.5rem 0 0.2rem;
	}
	.pl-cover {
		position: relative;
		width: 4.4rem;
		height: 4.4rem;
		align-self: center;
		flex-shrink: 0;
		border-radius: 0.75rem;
		overflow: hidden;
		background: var(--btn-regular-bg) center / cover no-repeat;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--primary);
		transition: filter 0.15s;
	}
	.pl-cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.pl-cover-ph :global(svg) {
		width: 1.1rem;
		height: 1.1rem;
		display: block;
	}
	.pl-cover-out {
		position: absolute;
		right: 0.16rem;
		bottom: 0.16rem;
		width: 0.95rem;
		height: 0.95rem;
		border-radius: 50%;
		background: color-mix(in oklab, var(--primary) 92%, #000);
		color: var(--deep-text);
		display: flex;
		align-items: center;
		justify-content: center;
		opacity: 0;
		transition: opacity 0.15s;
	}
	.pl-cover-out :global(svg) {
		width: 0.55rem;
		height: 0.55rem;
		display: block;
	}
	.pl-cover:hover {
		filter: brightness(1.06);
	}
	.pl-cover:hover .pl-cover-out {
		opacity: 1;
	}

	.pl-lyric {
		flex: 1;
		min-width: 0;
		height: 6rem;
		overflow-y: auto;
		scrollbar-width: none;
		text-align: center;
		mask-image: linear-gradient(to bottom, transparent, #000 18%, #000 82%, transparent);
		-webkit-mask-image: linear-gradient(to bottom, transparent, #000 18%, #000 82%, transparent);
	}
	.pl-lyric::-webkit-scrollbar {
		display: none;
	}
	.pl-line {
		font-size: 0.72rem;
		line-height: 1.55;
		padding: 0.08rem 0.2rem;
		color: var(--pl-mid);
		transition:
			opacity 0.2s,
			color 0.2s;
	}
	/* 原文一行、译文一行；译文小一号，当前句时也跟着变亮 */
	.pl-line .pl-src {
		display: block;
	}
	.pl-line .pl-tr {
		display: block;
		font-size: 0.62rem;
		line-height: 1.4;
		opacity: 0.62;
	}
	.pl-line.is-cur .pl-tr {
		opacity: 0.9;
		font-weight: 400;
	}
	.pl-line.is-cur {
		color: var(--primary);
		font-weight: 700;
	}
	.pl-fallback {
		height: 100%;
		display: flex;
		flex-direction: column;
		justify-content: center;
		align-items: center;
		gap: 0.15rem;
		padding: 0 0.3rem;
	}
	.pl-name {
		max-width: 100%;
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--pl-strong);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.pl-artist {
		max-width: 100%;
		font-size: 0.68rem;
		color: color-mix(in oklab, var(--pl-strong) 80%, transparent);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* 控件：上一首 / 播放 / 下一首 / 播放模式 */
	.pl-ctrls {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.3rem;
		padding: 0.2rem 0 0.45rem;
	}
	.pl-btn,
	.pl-mode {
		width: 1.7rem;
		height: 1.7rem;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		color: var(--pl-mid);
		transition: all 0.15s;
	}
	.pl-btn :global(svg),
	.pl-mode :global(svg) {
		width: 0.82rem;
		height: 0.82rem;
		display: block;
	}
	.pl-btn:hover,
	.pl-mode:hover {
		color: var(--primary);
		background: color-mix(in oklab, var(--primary) 14%, transparent);
	}
	.pl-mode.is-on {
		color: var(--primary);
		background: color-mix(in oklab, var(--primary) 12%, transparent);
	}
	.pl-sep {
		width: 1px;
		height: 0.9rem;
		margin: 0 0.15rem;
		background: color-mix(in oklab, var(--btn-content) 18%, transparent);
	}
	.pl-play {
		width: 1.95rem;
		height: 1.95rem;
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		background: var(--primary);
		color: var(--deep-text);
		transition: filter 0.15s;
	}
	.pl-play:hover {
		filter: brightness(1.08);
	}
	.pl-play-ico {
		display: inline-flex;
	}
	.pl-play-ico :global(svg) {
		width: 0.78rem;
		height: 0.78rem;
		display: block;
	}

	.pl-prog {
		flex: 0 0 auto;
		height: 3px;
		border-radius: 2px;
		background: color-mix(in oklab, var(--btn-content) 14%, transparent);
		cursor: pointer;
		overflow: hidden;
	}
	.pl-prog span {
		display: block;
		height: 100%;
		background: var(--primary);
		transition: width 0.2s linear;
	}
	.pl-times {
		flex: 0 0 auto;
		display: flex;
		justify-content: space-between;
		font-size: 0.58rem;
		color: var(--pl-weak);
		padding: 0.1rem 0 0;
	}

	/* 列表：暗色下白色滚动条太扎眼，改成主题色细条 */
	.pl-list {
		flex: 1 1 0;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		margin-top: 0.35rem;
		padding: 0.25rem 0.1rem 0.1rem 0;
		border-top: 1px solid var(--line-divider);
	}
	.pl-list::-webkit-scrollbar {
		width: 6px;
	}
	.pl-list::-webkit-scrollbar-track {
		background: transparent;
	}
	.pl-list::-webkit-scrollbar-button {
		display: none;
		width: 0;
		height: 0;
	}
	.pl-list::-webkit-scrollbar-corner {
		background: transparent;
	}
	.pl-list::-webkit-scrollbar-thumb {
		background: color-mix(in oklab, var(--btn-content) 22%, transparent);
		border-radius: 99px;
	}
	.pl-list::-webkit-scrollbar-thumb:hover {
		background: color-mix(in oklab, var(--primary) 55%, transparent);
	}

	.pl-row {
		color: var(--pl-strong);
		display: flex;
		align-items: center;
		gap: 0.45rem;
		width: 100%;
		padding: 0.3rem 0.35rem;
		border-radius: 0.5rem;
		text-align: left;
		transition: background 0.15s;
	}
	.pl-row:hover {
		background: var(--btn-regular-bg-hover);
	}
	.pl-row.is-cur {
		background: color-mix(in oklab, var(--primary) 12%, transparent);
	}
	.pl-idx {
		width: 1rem;
		flex-shrink: 0;
		font-size: 0.6rem;
		color: var(--pl-mid);
		text-align: center;
	}
	.pl-row.is-cur .pl-idx {
		color: var(--primary);
	}
	.pl-thumb {
		width: 1.6rem;
		height: 1.6rem;
		flex-shrink: 0;
		border-radius: 0.35rem;
		overflow: hidden;
		background: var(--btn-regular-bg);
	}
	.pl-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		display: block;
	}
	.pl-info {
		min-width: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.pl-info b {
		font-size: 0.72rem;
		font-weight: 600;
		color: var(--pl-strong);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.pl-info i {
		font-size: 0.62rem;
		font-style: normal;
		color: color-mix(in oklab, var(--pl-strong) 78%, transparent);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.pl-row.is-cur .pl-info b {
		color: var(--primary);
	}

	.pl-eq {
		display: inline-flex;
		align-items: flex-end;
		gap: 2px;
		height: 0.8rem;
		flex-shrink: 0;
		padding-right: 0.15rem;
	}
	.pl-eq i {
		display: block;
		width: 2px;
		border-radius: 1px;
		background: var(--primary);
		animation: pl-eq 0.9s ease-in-out infinite;
	}
	.pl-eq i:nth-child(1) {
		height: 40%;
		animation-delay: -0.2s;
	}
	.pl-eq i:nth-child(2) {
		height: 80%;
		animation-delay: -0.55s;
	}
	.pl-eq i:nth-child(3) {
		height: 55%;
		animation-delay: -0.35s;
	}
	@keyframes pl-eq {
		0%,
		100% {
			transform: scaleY(0.35);
		}
		50% {
			transform: scaleY(1);
		}
	}

	.pl-skeleton {
		height: 2rem;
		margin: 0.3rem 0.35rem;
		border-radius: 0.5rem;
		background: linear-gradient(
			90deg,
			var(--btn-regular-bg) 25%,
			var(--btn-regular-bg-hover) 37%,
			var(--btn-regular-bg) 63%
		);
		background-size: 400% 100%;
		animation: pl-shimmer 1.4s ease infinite;
	}
	@keyframes pl-shimmer {
		from {
			background-position: 100% 0;
		}
		to {
			background-position: 0 0;
		}
	}
	.pl-hint {
		display: block;
		width: 100%;
		padding: 1rem 0.5rem;
		font-size: 0.72rem;
		color: var(--pl-mid);
		text-align: center;
	}
	.pl-end {
		text-align: center;
		font-size: 0.6rem;
		color: var(--pl-weak);
		padding: 0.6rem 0 0.4rem;
	}

	@media (max-width: 480px) {
		.pl-pop {
			width: min(19rem, 92vw);
			border-radius: 0.9rem 0 0 0.9rem;
			padding: 0.45rem 0.65rem 0.55rem;
		}
		.pl-lyric {
			height: 5.4rem;
		}
		.pl-cover {
			width: 3.7rem;
			height: 3.7rem;
		}
		.pl-line {
			font-size: 0.7rem;
		}
		.pl-btn,
		.pl-mode {
			width: 1.9rem;
			height: 1.9rem;
		}
		.pl-play {
			width: 2.15rem;
			height: 2.15rem;
		}
		.pl-x {
			width: 1.65rem;
			height: 1.65rem;
		}
	}
</style>








