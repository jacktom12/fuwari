<script lang="ts">
	import { onMount } from "svelte";
	import Icon from "@iconify/svelte";
	import { state, playTrack, songPage, keepAlive, type PlayerState } from "./player";

	export let kind: "movie" | "book" | "music" | "file" = "movie";
	export let id = "";
	export let url = "";
	export let fallbackTitle = "";
	export let fallbackDesc = "";

	interface CardData {
		title?: string;
		subtitle?: string;
		cover?: string;
		url?: string;
		error?: string;
	}

	const CARD_API = "https://api.199105.xyz/api/media-card";
	const cache = new Map<string, Promise<CardData>>();

	function loadCard(type: string, mid: string): Promise<CardData> {
		const key = `${type}:${mid}`;
		if (!cache.has(key)) {
			cache.set(
				key,
				fetch(`${CARD_API}?type=${encodeURIComponent(type)}&id=${encodeURIComponent(mid)}`, {
					headers: { Accept: "application/json" },
				})
					.then((r) => (r.ok ? r.json() : { error: `HTTP ${r.status}` }))
					.catch((err) => ({ error: String(err && err.message ? err.message : err) })),
			);
		}
		return cache.get(key) as Promise<CardData>;
	}

	let data: CardData | null = null;
	let failed = false;

	onMount(() => {
		if (kind === "file" || !id) return;
		let alive = true;
		loadCard(kind, id).then((res) => {
			if (!alive) return;
			if (res && res.title) data = res;
			else failed = true;
		});
		return () => {
			alive = false;
		};
	});

	const LABEL: Record<string, string> = { movie: "电影", book: "图书", music: "音乐", file: "网盘文件" };

	function hostOf(u: string): string {
		try {
			return new URL(u).hostname.replace(/^www\./, "");
		} catch {
			return "";
		}
	}

	function panPlatform(u: string): { name: string; glyph: string } {
		const host = hostOf(u).toLowerCase();
		if (/(^|\.)baidu\.com$/.test(host)) return { name: "百度网盘", glyph: "度" };
		if (/(^|\.)quark\.cn$/.test(host)) return { name: "夸克网盘", glyph: "夸" };
		if (/aliyundrive|alipan/.test(host)) return { name: "阿里云盘", glyph: "阿" };
		return { name: "网盘", glyph: "盘" };
	}

	function isMobile(): boolean {
		if (typeof navigator === "undefined") return false;
		return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || "");
	}

	function targetUrl(): string {
		if (kind === "file") return url;
		const web = (data && data.url) || url;
		if (!isMobile()) return web;
		if (kind === "movie" || kind === "book") {
			const m = String(web || "").match(/douban\.com\/subject\/(\d+)/);
			if (m) return `https://www.douban.com/doubanapp/dispatch?uri=/${kind}/${m[1]}/`;
		}
		if (kind === "music") {
			const m = String(web || "").match(/[?&#]id=(\d+)/);
			if (m) return `https://music.163.com/#/song?id=${m[1]}`;
		}
		return web;
	}

	function openCard() {
		const target = targetUrl();
		if (target) window.open(target, "_blank", "noopener");
	}

	/* ---------- 音乐卡：交给常驻播放器（换页不断） ---------- */

	let ps: PlayerState = { track: null, playing: false, buffering: false, progress: 0, dead: false };

	onMount(() => {
		keepAlive();
		const unsub = state.subscribe((v) => (ps = v));
		return unsub;
	});

	$: mine = !!ps.track && ps.track.id === id;
	$: playing = mine && ps.playing;
	$: buffering = mine && ps.buffering;
	$: unplayable = mine && ps.dead;
	$: progress = mine ? ps.progress : 0;

	$: songWeb = songPage(id);

	function togglePlay(e?: Event) {
		if (e) e.stopPropagation();
		if (!id) return;
		if (mine && ps.dead) {
			openNetease(e as Event);
			return;
		}
		playTrack({ id, title, sub, cover });
	}

	function openNetease(e?: Event) {
		if (e) e.stopPropagation();
		if (!id) return;
		if (!isMobile()) {
			window.open(songWeb, "_blank", "noopener");
			return;
		}
		// 手机：先试着唤起 APP，1.4s 内没切走就退回网页版
		let left = false;
		const onVis = () => {
			if (document.visibilityState === "hidden") left = true;
		};
		document.addEventListener("visibilitychange", onVis);
		window.setTimeout(() => {
			document.removeEventListener("visibilitychange", onVis);
			if (!left) window.location.href = songWeb;
		}, 1400);
		window.location.href = `orpheus://song/${id}`;
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			togglePlay();
		}
	}

	$: kicker = kind === "file" ? `${panPlatform(url).name} · 文件资源` : LABEL[kind];
	$: cover = (data && data.cover) || "";
	$: title = (data && data.title) || fallbackTitle || (failed ? "未找到条目" : "加载中…");
	$: sub = (data && data.subtitle) || fallbackDesc || "";
	$: cta = kind === "file" ? "打开" : kind === "book" ? "豆瓣读书" : "豆瓣";
	$: musicHint = unplayable ? "版权受限 · 点右侧去网易云" : buffering ? "缓冲中…" : playing ? "正在播放" : "点击播放";
</script>

{#if kind === "music"}
	<div
		class="mc-card"
		class:is-playing={playing}
		class:is-dead={unplayable}
		role="button"
		tabindex="0"
		aria-label={`播放 ${title}`}
		on:click={togglePlay}
		on:keydown={onKey}
	>
		<div class="mc-cover" style={cover ? `background-image:url("${cover}")` : ""}>
			{#if !cover}
				<Icon icon="material-symbols:music-note-rounded" width="18" />
			{/if}
			<span class="mc-hover" class:is-hide={playing}>
				<Icon icon="fa6-solid:play" width="12" />
			</span>
			{#if playing}
				<span class="mc-wave" aria-hidden="true"><i></i><i></i><i></i></span>
			{/if}
		</div>

		<div class="mc-info">
			<div class="mc-kicker">{musicHint}</div>
			<div class="mc-title">{title}</div>
			{#if sub}
				<div class="mc-sub">{sub}</div>
			{/if}
		</div>

		<div class="mc-acts">
			<button
				class="mc-play"
				class:is-playing={playing}
				on:click={togglePlay}
				title={playing ? "暂停" : "播放"}
				aria-label={playing ? "暂停" : "播放"}
			>
				<Icon icon={playing ? "fa6-solid:pause" : "fa6-solid:play"} width="12" />
			</button>
			<button class="mc-link" on:click={openNetease} title="在网易云音乐打开" aria-label="在网易云音乐打开">
				<span>网易云</span>
				<Icon icon="fa6-solid:arrow-up-right-from-square" width="9" />
			</button>
		</div>

		<div class="mc-bar" class:is-on={progress > 0}><span style={`width:${progress.toFixed(2)}%`}></span></div>
	</div>
{:else}
	<div class="sc-card" class:is-file={kind === "file"}>
		<div
			class="sc-thumb"
			class:is-square={kind === "file"}
			style={cover ? `background-image:url("${cover}")` : ""}
		>
			{#if !cover}
				<span class="sc-glyph">{kind === "file" ? panPlatform(url).glyph : LABEL[kind].slice(0, 1)}</span>
			{/if}
		</div>

		<div class="sc-info">
			{#if kind === "file"}
				<div class="sc-title text-90">{panPlatform(url).name}</div>
				<div class="sc-sub text-30">文件资源 · 点右侧打开</div>
			{:else}
				<div class="sc-kicker text-30">{kicker}</div>
				<div class="sc-title text-90">{title}</div>
				{#if sub}
					<div class="sc-sub text-30">{sub}</div>
				{/if}
			{/if}
		</div>

		<button class="sc-open" class:is-file={kind === "file"} on:click={openCard} title={`打开${LABEL[kind]}`}>
			{cta}<span class="sc-arrow">↗</span>
		</button>
	</div>
{/if}

<style>
	.sc-card {
		display: flex;
		gap: 0.7rem;
		align-items: flex-start;
		margin: 0.7rem 0;
		padding: 0.6rem;
		border-radius: 0.7rem;
		background: var(--btn-regular-bg);
		transition: background 0.15s;
	}
	.sc-card:hover {
		background: var(--btn-regular-bg-hover);
	}

	.sc-thumb {
		position: relative;
		flex-shrink: 0;
		width: 3.1rem;
		aspect-ratio: 2 / 3;
		border-radius: 0.45rem;
		overflow: hidden;
		background: var(--btn-regular-bg-hover) center / cover no-repeat;
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.sc-thumb.is-square {
		aspect-ratio: 1 / 1;
		border-radius: 0.5rem;
	}
	.sc-glyph {
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--btn-content);
		opacity: 0.75;
	}

	.sc-info {
		min-width: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.sc-kicker {
		font-size: 0.62rem;
		letter-spacing: 0.04em;
		line-height: 1.3;
	}
	.sc-title {
		margin-top: 0.1rem;
		font-size: 0.88rem;
		font-weight: 700;
		line-height: 1.4;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sc-sub {
		margin-top: 0.15rem;
		font-size: 0.7rem;
		line-height: 1.5;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.sc-open {
		align-self: center;
		flex-shrink: 0;
		height: 1.6rem;
		display: inline-flex;
		align-items: center;
		gap: 0.15rem;
		border-radius: 0.5rem;
		padding: 0 0.6rem;
		font-size: 0.7rem;
		font-weight: 600;
		background: color-mix(in oklab, var(--primary) 20%, transparent);
		color: var(--primary);
		box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary) 45%, transparent);
		transition: all 0.15s;
	}
	.sc-open:hover {
		background: var(--primary);
		color: var(--deep-text);
		box-shadow: none;
	}
	.sc-arrow {
		font-size: 0.62rem;
		opacity: 0.7;
	}

	/* 网盘卡：一行搞定，不重复正文 */
	.sc-card.is-file {
		align-items: center;
		padding: 0.5rem 0.6rem;
	}
	.sc-card.is-file .sc-thumb {
		width: 2.2rem;
		border-radius: 0.5rem;
	}
	.sc-card.is-file .sc-title {
		margin-top: 0;
		font-size: 0.82rem;
	}
	.sc-card.is-file .sc-sub {
		margin-top: 0.05rem;
		-webkit-line-clamp: 1;
	}

	/* ---------- 音乐卡 ---------- */
	.mc-card {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.7rem;
		margin: 0.8rem 0;
		max-width: 32rem;
		padding: 0.55rem 0.6rem;
		border-radius: 0.8rem;
		overflow: hidden;
		cursor: pointer;
		background: var(--btn-regular-bg);
		box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary) 14%, transparent);
		transition:
			background 0.18s,
			box-shadow 0.18s;
	}
	.mc-card:hover {
		background: var(--btn-regular-bg-hover);
		box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary) 32%, transparent);
	}
	.mc-card:focus-visible {
		outline: 2px solid color-mix(in oklab, var(--primary) 55%, transparent);
		outline-offset: 2px;
	}
	.mc-card.is-playing {
		background: color-mix(in oklab, var(--primary) 12%, var(--btn-regular-bg));
		box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary) 40%, transparent);
	}

	.mc-cover {
		position: relative;
		flex-shrink: 0;
		width: 2.9rem;
		height: 2.9rem;
		border-radius: 0.6rem;
		overflow: hidden;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--primary);
		background-color: var(--btn-regular-bg-hover);
		background-position: center;
		background-size: cover;
		background-repeat: no-repeat;
	}
	.mc-hover {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		color: #fff;
		background: rgb(0 0 0 / 0.34);
		opacity: 0;
		transition: opacity 0.16s;
	}
	.mc-card:hover .mc-hover {
		opacity: 1;
	}
	.mc-hover.is-hide {
		display: none;
	}

	.mc-wave {
		position: absolute;
		inset: auto 0 0 0;
		height: 34%;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		gap: 2px;
		padding-bottom: 3px;
		background: linear-gradient(to top, rgb(0 0 0 / 0.42), transparent);
	}
	.mc-wave i {
		display: block;
		width: 2px;
		border-radius: 1px;
		background: #fff;
		animation: mc-eq 0.9s ease-in-out infinite;
	}
	.mc-wave i:nth-child(1) {
		height: 42%;
		animation-delay: -0.2s;
	}
	.mc-wave i:nth-child(2) {
		height: 78%;
		animation-delay: -0.55s;
	}
	.mc-wave i:nth-child(3) {
		height: 55%;
		animation-delay: -0.35s;
	}
	@keyframes mc-eq {
		0%,
		100% {
			transform: scaleY(0.35);
		}
		50% {
			transform: scaleY(1);
		}
	}

	.mc-info {
		min-width: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.05rem;
	}
	.mc-kicker {
		font-size: 0.6rem;
		letter-spacing: 0.04em;
		line-height: 1.35;
		color: var(--primary);
		opacity: 0.85;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mc-card.is-dead .mc-kicker {
		color: color-mix(in oklab, var(--primary) 45%, var(--btn-content));
		opacity: 0.75;
	}
	.mc-title {
		font-size: 0.88rem;
		font-weight: 700;
		line-height: 1.4;
		color: var(--btn-content);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.mc-sub {
		font-size: 0.68rem;
		line-height: 1.45;
		opacity: 0.62;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.mc-acts {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.mc-play {
		width: 1.8rem;
		height: 1.8rem;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		color: var(--deep-text);
		background: var(--primary);
		transition:
			transform 0.15s,
			filter 0.15s;
	}
	.mc-play:hover {
		filter: brightness(1.08);
		transform: scale(1.05);
	}
	.mc-play.is-playing {
		color: var(--primary);
		background: color-mix(in oklab, var(--primary) 18%, transparent);
		box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--primary) 55%, transparent);
	}
	.mc-link {
		height: 1.55rem;
		display: inline-flex;
		align-items: center;
		gap: 0.15rem;
		padding: 0 0.45rem;
		border-radius: 0.45rem;
		font-size: 0.66rem;
		font-weight: 600;
		color: color-mix(in oklab, var(--btn-content) 78%, transparent);
		transition:
			color 0.15s,
			background 0.15s;
	}
	.mc-link:hover {
		color: var(--primary);
		background: color-mix(in oklab, var(--primary) 14%, transparent);
	}

	.mc-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 2px;
		background: transparent;
		opacity: 0;
		transition: opacity 0.2s;
	}
	.mc-bar.is-on {
		opacity: 1;
		background: color-mix(in oklab, var(--primary) 18%, transparent);
	}
	.mc-bar span {
		display: block;
		height: 100%;
		background: var(--primary);
		transition: width 0.25s linear;
	}

	@media (max-width: 480px) {
		.mc-cover {
			width: 2.6rem;
			height: 2.6rem;
		}
		.mc-link span {
			display: none;
		}
		.mc-link {
			padding: 0 0.3rem;
		}
	}
</style>





