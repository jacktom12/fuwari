#!/usr/bin/env node
/**
 * 我的博客自动化工具（fuwari/astro）
 *
 *   node scripts/blog.mjs upload <图片1> [图片2 ...] [--slug 前缀] [--date YYYY-MM-DD] [--json]
 *       把本地图片上传到 GitHub 图床仓库 jacktom12/blogpic3 的 YYYY/MM/DD/ 目录，
 *       并输出给 markdown 用的 weserv 加速链接。
 *
 *   node scripts/blog.mjs publish [--message "提交说明"] [--skip-build] [--no-verify]
 *       pnpm build -> 同步 dist 到 ../hexowen -> commit -> push（等价于 sssssssssss.sh）
 *
 * 令牌来源：环境变量 GITHUB_TOKEN / GH_TOKEN，否则读同目录上层的 github密钥.txt
 */

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FUWARI = path.resolve(HERE, "..");
const HEXOWEN = path.resolve(FUWARI, "..", "hexowen");

const IMG_REPO = { owner: "jacktom12", repo: "blogpic3", branch: "main" };
const SITE_REPO_URL = "github.com/jacktom12/hexowen.git";
const SITE_DOMAIN = "www.199105.xyz";

/* ---------------- 工具函数 ---------------- */

function fatal(msg) {
	console.error(`\n✖ ${msg}\n`);
	process.exit(1);
}

function token() {
	const env = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
	if (env && env.trim()) return env.trim();
	const files = [path.join(FUWARI, "github密钥.txt"), path.join(FUWARI, "github-key.txt")];
	for (const f of files) {
		if (fs.existsSync(f)) {
			const t = fs.readFileSync(f, "utf8").trim().split(/\r?\n/)[0].trim();
			if (t) return t;
		}
	}
	fatal("找不到 GitHub 令牌：请设置 GITHUB_TOKEN，或在 fuwari 目录放 github密钥.txt");
}

function today() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function stamp() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// 文件名清洗：只留小写字母数字和连字符
function slugify(input, fallback = "image") {
	let s = input
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/\.[a-z0-9]+$/i, "")
		.replace(/[^a-zA-Z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.toLowerCase();
	if (!s) s = fallback;
	return s.slice(0, 60);
}

function mimeOf(ext) {
	return (
		{
			".jpg": "image/jpeg",
			".jpeg": "image/jpeg",
			".png": "image/png",
			".webp": "image/webp",
			".avif": "image/avif",
			".gif": "image/gif",
			".svg": "image/svg+xml",
		}[ext] || "application/octet-stream"
	);
}

const TMP = path.join(FUWARI, "tmp");

// 用系统 curl 发请求：比 node 内置 fetch 在国内网络下稳，自带重试
function curlJson(method, url, { headers = {}, body, retries = 4 } = {}) {
	fs.mkdirSync(TMP, { recursive: true });
	const outFile = path.join(TMP, `resp-${process.pid}-${Date.now()}.json`);
	const tag = `--pid${process.pid}-${Date.now()}`;
	const args = [
		"-sS",
		"-o",
		outFile,
		"-w",
		"%{http_code}",
		"-X",
		method,
		"--retry",
		String(retries),
		"--retry-all-errors",
		"--retry-delay",
		"2",
		"--max-time",
		"120",
		"--connect-timeout",
		"20",
	];
	for (const [k, v] of Object.entries(headers)) args.push("-H", `${k}: ${v}`);
	if (body !== undefined) {
		const bodyFile = path.join(TMP, `body-${process.pid}-${Date.now()}.json`);
		fs.writeFileSync(bodyFile, typeof body === "string" ? body : JSON.stringify(body));
		args.push("--data-binary", `@${bodyFile}`);
	}
	args.push(url);

	const r = spawnSync("curl.exe", args, { encoding: "utf8" });
	if (r.error) fatal(`curl 调用失败：${r.error.message}`);
	const status = Number.parseInt((r.stdout || "0").trim(), 10) || 0;
	let text = "";
	try {
		text = fs.readFileSync(outFile, "utf8");
		fs.rmSync(outFile, { force: true });
	} catch {
		text = "";
	}
	let data = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		data = { raw: text.slice(0, 500) };
	}
	if (status < 200 || status >= 300) {
		const err = new Error(`${method} ${url} -> ${status} ${data?.message || (r.stderr || "").trim()}`);
		err.status = status;
		err.data = data;
		throw err;
	}
	void tag;
	return data;
}

async function gh(method, apiPath, body, tok) {
	const url = `https://api.github.com${apiPath}`;
	return curlJson(method, url, {
		headers: {
			Authorization: `token ${tok}`,
			Accept: "application/vnd.github+json",
			"User-Agent": "fuwari-blog-tool",
			"Content-Type": "application/json",
		},
		body,
	});
}

// 简单 HEAD 探测（返回状态码，失败返回 0）
function headStatus(url) {
	const r = spawnSync(
		"curl.exe",
		["-sS", "-o", "NUL", "-w", "%{http_code}", "-L", "-I", "--retry", "2", "--retry-all-errors", "--max-time", "30", url],
		{ encoding: "utf8" },
	);
	return Number.parseInt((r.stdout || "0").trim(), 10) || 0;
}

function weserv(rawUrl) {
	return `https://images.weserv.nl/?url=${rawUrl}`;
}

function rawUrl(dateDir, name) {
	const { owner, repo, branch } = IMG_REPO;
	return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${dateDir}/${name}`;
}

function parseArgs(argv) {
	const out = { _: [] };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--json") out.json = true;
		else if (a === "--skip-build") out.skipBuild = true;
		else if (a === "--no-verify") out.noVerify = true;
		else if (a === "--dry-run") out.dryRun = true;
		else if (a === "--slug") out.slug = argv[++i];
		else if (a === "--date") out.date = argv[++i];
		else if (a === "--message") out.message = argv[++i];
		else if (a.startsWith("--")) out[a.slice(2)] = argv[++i];
		else out._.push(a);
	}
	return out;
}

/* ---------------- upload ---------------- */

async function cmdUpload(args) {
	const files = args._.filter((f) => fs.existsSync(f));
	const missing = args._.filter((f) => !fs.existsSync(f));
	if (missing.length) fatal(`文件不存在：${missing.join(", ")}`);
	if (!files.length) fatal("用法：node scripts/blog.mjs upload <图片路径...> [--slug 前缀] [--date YYYY-MM-DD]");

	const tok = token();
	const date = args.date || today(); // 2026-12-11
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fatal(`日期格式应为 YYYY-MM-DD，收到：${date}`);
	const dateDir = date.replace(/-/g, "/"); // 2026/12/11  <-- 与图库现有目录一致

	const results = [];
	for (const file of files) {
		const abs = path.resolve(file);
		const ext = path.extname(abs).toLowerCase();
		const base = args.slug ? slugify(args.slug) : slugify(path.basename(abs), `img-${Date.now()}`);
		let name = `${base}${ext}`;
		const content = fs.readFileSync(abs);
		const b64 = content.toString("base64");
		const apiPath = `/repos/${IMG_REPO.owner}/${IMG_REPO.repo}/contents/${dateDir}/${name}`;

		let sha;
		try {
			const exist = await gh("GET", `${apiPath}?ref=${IMG_REPO.branch}`, null, tok);
			sha = exist.sha;
		} catch (e) {
			if (e.status !== 404) throw e;
		}

		// 已存在且内容相同 -> 直接复用；不同 -> 覆盖
		if (sha) {
			const old = await gh("GET", apiPath + `?ref=${IMG_REPO.branch}`, null, tok);
			const oldB64 = (old.content || "").replace(/\n/g, "");
			if (oldB64 === b64) {
				results.push({ file: abs, path: `${dateDir}/${name}`, url: rawUrl(dateDir, name), reused: true });
				continue;
			}
		}

		const body = {
			message: `upload: ${dateDir}/${name}`,
			content: b64,
			branch: IMG_REPO.branch,
		};
		if (sha) body.sha = sha;

		if (args.dryRun) {
			results.push({ file: abs, path: `${dateDir}/${name}`, url: rawUrl(dateDir, name), dryRun: true });
			continue;
		}

		try {
			await gh("PUT", apiPath, body, tok);
		} catch (e) {
			// 同名冲突（并发/大小写）时加时间戳重试一次
			if (e.status === 422 || e.status === 409) {
				name = `${base}-${Date.now().toString().slice(-6)}${ext}`;
				const p2 = `/repos/${IMG_REPO.owner}/${IMG_REPO.repo}/contents/${dateDir}/${name}`;
				await gh("PUT", p2, { message: `upload: ${dateDir}/${name}`, content: b64, branch: IMG_REPO.branch }, tok);
			} else {
				throw e;
			}
		}
		results.push({ file: abs, path: `${dateDir}/${name}`, url: rawUrl(dateDir, name) });
	}

	// 校验可访问性（raw 与 weserv 各一次）
	if (!args.noVerify && !args.dryRun) {
		await new Promise((r) => setTimeout(r, 1500));
		for (const r of results) {
			const st = headStatus(weserv(r.url));
			r.weservOk = st === 200;
			r.weservStatus = st;
		}
	}

	for (const r of results) {
		r.link = weserv(r.url);
		r.markdown = `![](${r.link})`;
	}

	if (args.json) {
		console.log(JSON.stringify(results, null, 2));
		return;
	}
	for (const r of results) {
		console.log(`✔ ${path.basename(r.file)} -> ${IMG_REPO.repo}/${r.path}${r.reused ? "（已存在，复用）" : ""}`);
		console.log(`  链接: ${r.link}`);
		console.log(`  状态: ${r.weservOk === undefined ? "未校验" : r.weservOk ? "weserv 可访问" : `weserv 异常 ${r.weservStatus}`}`);
	}
}

/* ---------------- publish ---------------- */

function run(cmd, cmdArgs, opts = {}) {
	const r = spawnSync(cmd, cmdArgs, {
		cwd: opts.cwd || FUWARI,
		encoding: "utf8",
		shell: opts.shell === true,
		stdio: opts.inherit ? "inherit" : "pipe",
		env: { ...process.env, ...(opts.env || {}) },
	});
	const out = `${r.stdout || ""}${r.stderr || ""}`;
	if (r.status !== 0 && !opts.allowFail) {
		fatal(`命令失败：${cmd} ${cmdArgs.join(" ")}\n${out.slice(-3000)}`);
	}
	return { status: r.status, out };
}

function copyDir(src, dest) {
	fs.mkdirSync(dest, { recursive: true });
	for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
		const s = path.join(src, entry.name);
		const d = path.join(dest, entry.name);
		if (entry.isDirectory()) copyDir(s, d);
		else if (entry.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(s), d);
		else fs.copyFileSync(s, d);
	}
}

function syncDistToSite() {
	if (!fs.existsSync(HEXOWEN)) fatal(`找不到发布仓库目录：${HEXOWEN}`);
	const keep = new Set([".git"]);
	for (const entry of fs.readdirSync(HEXOWEN)) {
		if (keep.has(entry)) continue;
		fs.rmSync(path.join(HEXOWEN, entry), { recursive: true, force: true });
	}
	const dist = path.join(FUWARI, "dist");
	for (const entry of fs.readdirSync(dist, { withFileTypes: true })) {
		const s = path.join(dist, entry.name);
		const d = path.join(HEXOWEN, entry.name);
		if (entry.isDirectory()) copyDir(s, d);
		else fs.copyFileSync(s, d);
	}

	// Vercel 项目设置里的 Node 版本已停用（20.x）会导致部署失败，
	// 仓库根目录放一个 engines 声明可以把版本顶到可用版本，缺了它就部署不了。
	fs.writeFileSync(
		path.join(HEXOWEN, "package.json"),
		`${JSON.stringify(
			{
				name: "hexowen",
				private: true,
				description: "静态站点部署产物（由 fuwari 构建同步）",
				engines: { node: "26.x" },
			},
			null,
			2,
		)}\n`,
	);
}

async function cmdPublish(args) {
	const tok = token();
	const message = args.message || `rebuilding site ${stamp()}`;

	if (!args.skipBuild) {
		console.log("→ 字体子集（新文章出现新字时自动补字）…");
		run("python", ["scripts/subset-font.py"], { inherit: true, allowFail: true });

		console.log("→ pnpm build …");
		const r = run("pnpm", ["build"], { inherit: true, shell: true });
		if (r.status !== 0) process.exit(1);
	} else {
		console.log("→ 跳过构建，直接同步 dist");
	}
	if (!fs.existsSync(path.join(FUWARI, "dist", "index.html"))) fatal("dist 构建产物不存在，构建可能失败");

	console.log("→ 同步 dist -> hexowen …");
	syncDistToSite();

	run("git", ["add", "-A"], { cwd: HEXOWEN });
	const st = run("git", ["status", "--porcelain"], { cwd: HEXOWEN }).out.trim();
	if (!st) {
		console.log("✔ 站点内容无变化，跳过提交");
		return;
	}
	run("git", ["commit", "-m", message], { cwd: HEXOWEN });
	if (args.dryRun) {
		console.log("✔ dry-run：已提交到本地，未推送");
		return;
	}

	console.log("→ git push …");
	const push = spawnSync("git", ["push", `https://x-access-token:${tok}@${SITE_REPO_URL}`, "HEAD:main"], {
		cwd: HEXOWEN,
		encoding: "utf8",
		shell: false,
	});
	const clean = `${push.stdout || ""}${push.stderr || ""}`.split(tok).join("***");
	if (push.status !== 0) fatal(`推送失败：\n${clean.slice(-2000)}`);
	console.log(clean.trim());

	const sha = run("git", ["rev-parse", "--short", "HEAD"], { cwd: HEXOWEN }).out.trim();
	console.log(`\n✔ 已发布  commit ${sha}  ${message}`);

	if (!args.noVerify) {
		console.log("→ 等待站点更新并验证 …");
		const url = args.verifyUrl || `https://${SITE_DOMAIN}/`;
		const pageFile = path.join(TMP, "verify.html");
		fs.mkdirSync(TMP, { recursive: true });
		let ok = false;
		for (let i = 0; i < 12; i++) {
			await new Promise((r) => setTimeout(r, 6000));
			const sep = url.includes("?") ? "&" : "?";
			const code = spawnSync(
				"curl.exe",
				["-sS", "-L", "-o", pageFile, "-w", "%{http_code}", "--max-time", "40", `${url}${sep}t=${Date.now()}`],
				{ encoding: "utf8" },
			).stdout;
			if (Number.parseInt((code || "0").trim(), 10) !== 200) continue;
			const html = fs.readFileSync(pageFile, "utf8");
			if (!args.verifyText || html.includes(args.verifyText)) {
				ok = true;
				break;
			}
		}
		console.log(ok ? `✔ 线上已更新：${url}` : `⚠ 尚未确认线上更新（CDN 可能有延迟）：${url}`);
	}
}

/* ---------------- main ---------------- */

const [, , cmd, ...rest] = process.argv;
const args = parseArgs(rest);

if (cmd === "upload") await cmdUpload(args);
else if (cmd === "publish") await cmdPublish(args);
else {
	console.log(`用法：
  node scripts/blog.mjs upload <图片...> [--slug 前缀] [--date YYYY-MM-DD] [--json] [--dry-run]
  node scripts/blog.mjs publish [--message "说明"] [--skip-build] [--verifyUrl 链接] [--verifyText 关键词] [--dry-run]`);
	process.exit(cmd ? 1 : 0);
}
