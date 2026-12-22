// 自己的 meting Worker（meting-worker/，Cloudflare 部署，绑 meting.199105.xyz）优先，
// 公共实例只作为兜底；哪个能用就记住哪个（存 localStorage），下次直接用。
const HOSTS = [
	"https://meting.199105.xyz/",
	"https://api.injahow.cn/meting/",
	"https://meting.zhheo.com/",
];
const KEY = "mc-meting-host-v2";

function storedHost(): string {
	try {
		return typeof localStorage !== "undefined"
			? localStorage.getItem(KEY) || ""
			: "";
	} catch {
		return "";
	}
}

let base = storedHost();

function remember(host: string) {
	base = host;
	try {
		localStorage.setItem(KEY, host);
	} catch {
		/* 隐私模式下写不了，忽略 */
	}
}

export function metingBase(): string {
	return base || HOSTS[0];
}

/** 拉一次 meting 接口，返回纯文本（歌单是 JSON、歌词是 LRC，调用方自己解析） */
export async function metingFetch(
	query: string,
	timeout = 5000,
): Promise<string> {
	const order = base
		? [base, ...HOSTS.filter((h) => h !== base)]
		: HOSTS.slice();
	let lastErr: unknown = null;
	for (const host of order) {
		const ctrl = new AbortController();
		const timer = setTimeout(() => ctrl.abort(), timeout);
		try {
			const r = await fetch(`${host}?${query}`, {
				signal: ctrl.signal,
				cache: "no-store",
			});
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			const txt = await r.text();
			if (!txt.trim()) throw new Error("empty body");
			if (host !== base) remember(host);
			return txt;
		} catch (e) {
			lastErr = e;
		} finally {
			clearTimeout(timer);
		}
	}
	throw lastErr instanceof Error ? lastErr : new Error("meting unavailable");
}
