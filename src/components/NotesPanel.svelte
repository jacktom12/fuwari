<script lang="ts">
import MarkdownIt from "markdown-it";
import { onMount, tick } from "svelte";
import MediaCard from "./MediaCard.svelte";

export let avatar = "";
export let author = "wen";

const API_BASE = "https://api.199105.xyz/api/public-memos";
const PAGE_SIZE = 12;
/** 图片最多铺 9 格（3×3），多出来的折成 +N */
const MAX_TILES = 9;

interface Memo {
	id: string;
	content?: string;
	images?: string[];
	tags?: string[];
	rawDate?: string;
	date?: string;
}

type CardKind = "movie" | "book" | "music" | "file";

interface Seg {
	t: "text" | "card";
	html?: string;
	kind?: CardKind;
	id?: string;
	url?: string;
}

interface ParsedMemo {
	segs: Seg[];
	images: string[];
	fileTitle: string;
	fileDesc: string;
}

const md = new MarkdownIt({
	html: false,
	linkify: true,
	breaks: true,
	typographer: false,
});

let memos: Memo[] = [];
let pageNo = 0;
let totalPages = 1;
let loading = false;
let error = "";

onMount(() => {
	reset();
});

async function fetchPage(page: number) {
	const params = new URLSearchParams({ view: "say", page: String(page) });
	const res = await fetch(`${API_BASE}?${params.toString()}`, {
		headers: { Accept: "application/json" },
	});
	if (!res.ok) throw new Error(`请求失败 (${res.status})`);
	const json = await res.json();
	if (json.error) throw new Error(json.error);
	return json as {
		data: Memo[];
		total: number;
		page: number;
		totalPages: number;
	};
}

async function reset() {
	loading = true;
	error = "";
	memos = [];
	pageNo = 0;
	try {
		const json = await fetchPage(1);
		memos = json.data || [];
		pageNo = 1;
		totalPages = json.totalPages || 1;
	} catch (err) {
		error = err instanceof Error ? err.message : String(err);
	} finally {
		loading = false;
		await syncLightbox();
	}
}

async function loadMore() {
	if (loading || pageNo >= totalPages) return;
	loading = true;
	error = "";
	try {
		const json = await fetchPage(pageNo + 1);
		memos = [...memos, ...(json.data || [])];
		pageNo = json.page || pageNo + 1;
		totalPages = json.totalPages || totalPages;
	} catch (err) {
		error = err instanceof Error ? err.message : String(err);
	} finally {
		loading = false;
		await syncLightbox();
	}
}

let lightboxTimer: ReturnType<typeof setTimeout> | undefined;

// 内容是在页面挂载之后才插进来的，得让 Layout 里那套 PhotoSwipe 重新扫一遍
async function syncLightbox() {
	await tick();
	if (typeof document === "undefined") return;
	clearTimeout(lightboxTimer);
	lightboxTimer = setTimeout(() => {
		document.dispatchEvent(new CustomEvent("swup:page:view"));
	}, 260);
}

/**
 * 说说按时间线走：24 小时内用相对时间（刚刚 / N 分钟前 / N 小时前），
 * 更早的每条都完整显示日期+时分，不做按天分组。
 * 原始数据是 "YYYY-MM-DD HH:mm"。
 */
function parseTime(raw: string): number | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(
		(raw || "").trim(),
	);
	if (!m) return null;
	const t = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
	return Number.isNaN(t) ? null : t;
}

function dayOf(raw: string): string {
	const m = /^(\d{4}-\d{2}-\d{2})/.exec((raw || "").trim());
	return m ? m[1] : "";
}

function hmOf(raw: string): string {
	const m = /(\d{2}:\d{2})/.exec((raw || "").trim());
	return m ? m[1] : "";
}

function timeText(raw: string): string {
	const t = parseTime(raw);
	if (!t) return raw || "";
	const minutes = Math.floor((Date.now() - t) / 60000);
	if (minutes < 0) return raw;
	if (minutes < 1) return "刚刚";
	if (minutes < 60) return `${minutes} 分钟前`;
	if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
	const date = dayOf(raw);
	const hm = hmOf(raw);
	if (!date) return raw;
	return `${date} ${hm}`.trim();
}

const IMG_RE =
	/!\[([^\]]*)\]\(\s*((?:https?:)?[^)\s]+?)\s*\)|((?:https?:)?\/\/[^\s<>"']+?\.(?:png|jpe?g|gif|webp|avif|bmp)(?:\?[^\s<>"']*)?)|<img[^>]+?src=["']([^"']+)["'][^>]*>/gi;

const CARD_RE =
	/\{(movies|movie|music|book)\s*:\s*id\s*=\s*['"]?(\d{1,20})['"]?\s*\}|\{\s*panfile\s*:\s*url\s*=\s*['"]?([^\s'"}]+)['"]?\s*\}/gi;

/**
 * 句中标题：markdown 的 ATX 标题只在行首生效，但说说里经常是
 * 「一整段话……#### 后面接着写」，原站是在渲染后回填成行内装饰，这里照搬并换成本站配色：
 * ## → 高亮，### → 下划线，#### 及以上 → 波浪线。
 */
function renderText(text: string): string {
	const marks: { text: string; level: number }[] = [];
	const prepared = text
		.split("\n")
		.map((line) => {
			if (/^[ \t]{0,3}#{1,6}\s/.test(line)) return line;
			return line.replace(
				/(#{2,6})[ \t]+([^\n，。！？；：,.!?;:]+)/g,
				(whole, hashes: string, body: string) => {
					const t = body.trim();
					if (!t) return whole;
					const token = `%%IH${marks.length}%%`;
					marks.push({ text: t, level: Math.min(hashes.length, 4) });
					return token;
				},
			);
		})
		.join("\n");

	let html = md.render(prepared);
	if (marks.length) {
		html = html.replace(/%%IH(\d+)%%/g, (_m, i) => {
			const mark = marks[Number(i)];
			return `<span class="ih ih-lv${mark.level}">${md.utils.escapeHtml(mark.text)}</span>`;
		});
	}
	return html;
}

function parseMemo(raw: string): ParsedMemo {
	let content = String(raw || "");
	const images: string[] = [];

	// 电影票根上的网盘按钮：卡片不在这里渲染，先摘出来，后面兜底成网盘卡片
	let extraPan = "";
	content = content.replace(
		/\{\s*moviespan\s*:\s*url\s*=\s*['"]?([^\s'"}]+)['"]?\s*\}/gi,
		(_m, u: string) => {
			if (!extraPan) extraPan = u.trim();
			return "\n";
		},
	);

	content = content.replace(
		IMG_RE,
		(_m, _alt, mdUrl: string, bareUrl: string, htmlUrl: string) => {
			const u = mdUrl || bareUrl || htmlUrl;
			if (u) images.push(u.startsWith("//") ? `https:${u}` : u);
			return "\n";
		},
	);

	const segs: Seg[] = [];
	const pushText = (chunk: string) => {
		const t = chunk.replace(/\n{3,}/g, "\n\n").trim();
		if (t) segs.push({ t: "text", html: renderText(t) });
	};

	let last = 0;
	CARD_RE.lastIndex = 0;
	let m = CARD_RE.exec(content);
	while (m) {
		pushText(content.slice(last, m.index));
		if (m[3]) segs.push({ t: "card", kind: "file", url: m[3].trim() });
		else {
			const kind = (
				m[1].toLowerCase() === "movies" ? "movie" : m[1].toLowerCase()
			) as CardKind;
			segs.push({ t: "card", kind, id: m[2] });
		}
		last = m.index + m[0].length;
		m = CARD_RE.exec(content);
	}
	pushText(content.slice(last));

	const hasFileCard = segs.some((s) => s.t === "card" && s.kind === "file");
	if (extraPan && !hasFileCard)
		segs.push({ t: "card", kind: "file", url: extraPan });

	// 文件卡要一句标题和描述：正文首行进标题，其余压成一行当描述
	const plain = content
		.replace(CARD_RE, " ")
		.replace(/[#*_`>~]/g, "")
		.split(/\n+/)
		.map((s) => s.trim())
		.filter(Boolean);
	const fileTitle = plain[0] || "网盘文件";
	const fileDesc =
		plain.slice(1).join(" ").slice(0, 100) || "点开按钮在网盘里查看";

	return { segs, images, fileTitle, fileDesc };
}

function imagesOf(m: Memo, parsed: ParsedMemo): string[] {
	if (parsed.images.length) return parsed.images;
	return Array.isArray(m.images) ? m.images : [];
}

/**
 * 九宫格按 6 栏栅格切分（每栏 1fr），靠 span 凑成整行：
 * 1 张整行、2 张各半行、3 张各 1/3、4 张 2×2；5 张以上一律 3 列，
 * 末行不满时把剩下的图摊平补齐（剩 2 张各半行、剩 1 张满行），不留空格。
 */
function spanFor(total: number, index: number, tiles: number): number {
	if (total <= 1) return 6;
	if (total === 2) return 3;
	if (total === 3) return 2;
	if (total === 4) return 3;
	const rest = tiles % 3;
	if (rest === 1) return index === tiles - 1 ? 6 : 2;
	if (rest === 2) return index >= tiles - 2 ? 3 : 2;
	return 2;
}
</script>

<div class="notes-page">
	{#if !memos.length && loading}
		<div class="mt-5 space-y-3">
			{#each [0, 1, 2] as _}
				<div class="skeleton-line"></div>
			{/each}
		</div>
	{:else if error && !memos.length}
		<div class="py-14 text-center text-sm text-50">
			<p>{error}</p>
			<button class="more-btn" on:click={reset}>重试</button>
		</div>
	{:else if !memos.length}
		<div class="py-16 text-center text-sm text-50">还没有说说。</div>
	{:else}
		<ul class="memo-list">
			{#each memos as m, idx (m.id)}
				{@const parsed = parseMemo(m.content || "")}
				{@const imgs = imagesOf(m, parsed)}
				{@const stamp = m.rawDate || m.date || ""}
				<li class="memo-item">
						<header class="memo-head">
							{#if avatar}
								<img class="memo-avatar" src={avatar} alt="" loading="lazy" decoding="async" />
							{:else}
								<span class="memo-avatar memo-avatar-fallback">{author.slice(0, 1)}</span>
							{/if}
							<div class="memo-who">
								<span class="memo-name">{author}</span>
								<span class="memo-time">{timeText(stamp)}</span>
							</div>
						</header>

						<div class="notes-md custom-md prose dark:prose-invert prose-base !max-w-none">
							{#each parsed.segs as seg, i (i)}
								{#if seg.t === "text"}
									{@html seg.html}
								{:else}
									<MediaCard
										kind={seg.kind}
										id={seg.id || ""}
										url={seg.url || ""}
										fallbackTitle={parsed.fileTitle}
										fallbackDesc={parsed.fileDesc}
									/>
								{/if}
							{/each}
							{#if imgs.length}
								{@const tiles = imgs.length > MAX_TILES ? MAX_TILES : imgs.length}
								<div class="memo-grid" data-count={tiles}>
									{#each imgs.slice(0, MAX_TILES) as src, i (src + i)}
										{@const span = spanFor(imgs.length, i, tiles)}
										<div
											class="memo-image"
											class:is-wide={span === 6}
											class:is-half={span === 3}
											style={`--span:${span}`}
										>
											<img src={src} alt="" loading="lazy" decoding="async" />
											{#if i === MAX_TILES - 1 && imgs.length > MAX_TILES}
												<span class="memo-more">+{imgs.length - MAX_TILES}</span>
											{/if}
										</div>
									{/each}
								</div>
							{/if}
						</div>
					</li>
				{/each}
			</ul>

		<div class="mt-6 text-center">
			{#if error}
				<p class="mb-2 text-xs text-50">{error}</p>
			{/if}
			{#if pageNo < totalPages}
				<button class="more-btn text-75" disabled={loading} on:click={loadMore}>
					{loading ? "加载中…" : "加载更多"}
				</button>
			{:else}
				<p class="text-[11px] text-30">— 到底啦 —</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	/* ---------- 页面级容器：不套大卡片，每条说说直接浮在页面背景上 ---------- */
	.notes-page {
		padding: 0 0 0.5rem;
	}

	/* ---------- 每条说说：独立卡片，同一天的用一条短线串起来 ---------- */
	.memo-list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.memo-item {
		position: relative;
		border-radius: var(--radius-large);
		/* 和主页博文卡同源：直接用主题卡面变量，不再自己叠渐变提亮 */
		background: var(--card-bg);
		padding: 0.85rem 0.95rem 0.95rem;
		transition: background 0.2s;
	}
	/* 与下一条同一天：卡片底部垂一段虚线，接到下一张的顶边，像联票的骑缝 */
	.memo-head {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		margin-bottom: 0.55rem;
	}
	.memo-avatar {
		width: 2rem;
		height: 2rem;
		flex: none;
		border-radius: 50%;
		object-fit: cover;
		background: var(--btn-regular-bg);
		box-shadow: 0 0 0 1px var(--line-color), 0 1px 3px rgba(0, 0, 0, 0.12);
	}
	:global(.dark) .memo-avatar {
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.45);
	}
	.memo-avatar-fallback {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 0.8rem;
		font-weight: 700;
		color: var(--primary);
	}
	.memo-who {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.4rem;
		min-width: 0;
	}
	.memo-name {
		font-size: 0.82rem;
		font-weight: 700;
		letter-spacing: 0.01em;
		color: rgba(0, 0, 0, 0.88);
	}
	.memo-time {
		font-size: 0.7rem;
		letter-spacing: 0.02em;
		color: rgba(0, 0, 0, 0.45);
		font-variant-numeric: tabular-nums;
	}
	:global(.dark) .memo-name {
		color: rgba(255, 255, 255, 0.93);
	}
	:global(.dark) .memo-time {
		color: rgba(255, 255, 255, 0.55);
	}

	/* 说说里的 Markdown 走和文章页一样的排版，只把行距压紧一点 */
	/* 字号交给 .prose.custom-md（手机上 17px / 桌面 18px），这里只管行距和换行 */
	.notes-md {
		line-height: 1.85;
		word-break: break-word;
	}
	.notes-md :global(p) {
		margin: 0.35rem 0;
	}
	.notes-md :global(p:first-child) {
		margin-top: 0;
	}
	.notes-md :global(p:last-child) {
		margin-bottom: 0;
	}
	.notes-md :global(ul),
	.notes-md :global(ol) {
		margin: 0.4rem 0;
		padding-left: 1.15rem;
	}
	.notes-md :global(li) {
		margin: 0.15rem 0;
	}
	.notes-md :global(h1),
	.notes-md :global(h2),
	.notes-md :global(h3),
	.notes-md :global(h4),
	.notes-md :global(h5),
	.notes-md :global(h6) {
		margin: 0.7rem 0 0.35rem;
		font-size: 1rem;
		font-weight: 700;
		line-height: 1.5;
	}
	.notes-md :global(blockquote) {
		margin: 0.5rem 0;
		font-style: normal;
	}
	.notes-md :global(img) {
		margin: 0;
	}
	.notes-md :global(hr) {
		margin: 0.9rem 0;
	}

	/* 句中标题：## 高亮 / ### 下划线 / #### 波浪线 */
	.notes-md :global(.ih) {
		padding: 0 0.12em;
		border-radius: 0.2rem;
	}
	.notes-md :global(.ih-lv2) {
		background: color-mix(in oklab, var(--primary) 26%, transparent);
	}
	.notes-md :global(.ih-lv3) {
		border-bottom: 2px solid color-mix(in oklab, var(--primary) 55%, transparent);
		padding-bottom: 0.05em;
	}
	.notes-md :global(.ih-lv4) {
		text-decoration: underline wavy color-mix(in oklab, var(--primary) 60%, transparent);
		text-decoration-thickness: 1px;
		text-underline-offset: 4px;
	}

	/* ---------- 图片区：6 栏栅格 + span 拼整行，末行不留空格 ---------- */
	.memo-grid {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 0.28rem;
		margin-top: 0.6rem;
	}
	.memo-image {
		position: relative;
		grid-column: span var(--span, 2);
		overflow: hidden;
		border-radius: 0.4rem;
		background: var(--btn-regular-bg);
		aspect-ratio: 1 / 1;
	}
	/* 两列铺满半行：稍微压扁，和三列方格高度对齐 */
	.memo-image.is-half {
		aspect-ratio: 4 / 3;
	}
	/* 单张占满整行：走横幅比例，不要变成一个巨大的方块 */
	.memo-image.is-wide {
		aspect-ratio: 3 / 1;
	}
	.notes-md .memo-image img {
		width: 100%;
		height: 100%;
		display: block;
		object-fit: cover;
		border-radius: 0;
		cursor: zoom-in;
	}

	/* 单图：按原比例，不硬裁成正形，保持居左 */
	.notes-md .memo-grid[data-count="1"] {
		justify-items: start;
	}
	.notes-md .memo-grid[data-count="1"] .memo-image {
		aspect-ratio: auto;
		max-width: min(100%, 22rem);
		max-height: 30rem;
		justify-self: start;
	}
	.notes-md .memo-grid[data-count="1"] .memo-image img {
		width: auto;
		height: auto;
		max-width: 100%;
		max-height: 30rem;
		object-fit: contain;
	}

	.memo-more {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(0, 0, 0, 0.44);
		color: #fff;
		font-size: 1.15rem;
		font-weight: 700;
		letter-spacing: 0.02em;
		backdrop-filter: blur(1px);
		pointer-events: none;
	}

	.more-btn {
		margin-top: 0.25rem;
		border-radius: 0.6rem;
		border: 1px solid var(--line-color);
		padding: 0.4rem 1.1rem;
		font-size: 0.8rem;
		transition: all 0.15s;
	}
	.more-btn:hover:not(:disabled) {
		color: var(--primary);
		border-color: var(--primary);
	}

	.skeleton-line {
		height: 5rem;
		border-radius: 0.85rem;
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
</style>
