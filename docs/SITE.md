# 本站说明：www.199105.xyz

这份文档讲的是**本仓库（`jacktom12/fuwari`）这个站**怎么跑起来的，不是 Fuwari 主题本身的使用说明（主题说明见根目录 `README.md` 和 `docs/README.zh-CN.md`）。

## 一、三个东西，别搞混

```
┌─────────────────────┐   构建    ┌──────────────────┐   推送   ┌───────────────────────┐   部署   ┌─────────────────┐
│ E:\astroblog\fuwari │ ────────▶ │ E:\astroblog\    │ ───────▶ │ jacktom12/hexowen     │ ───────▶ │ Vercel          │
│ 源码（本仓库）        │  pnpm    │ hexowen（静态产物）│  git     │ （纯 dist，公开仓库）    │  自动     │ www.199105.xyz  │
└─────────────────────┘  build   └──────────────────┘  push    └───────────────────────┘          └─────────────────┘
        │                                                                                              ▲
        │ 只是备份/版本记录，不参与部署                                                                     │
        ▼                                                                                       Cloudflare 代理
  github.com/jacktom12/fuwari
```

| 角色 | 位置 | 作用 | 能不能改 |
| --- | --- | --- | --- |
| 源码仓库 | `github.com/jacktom12/fuwari`（fork 自 `saicaca/fuwari`） | 存源码，做版本记录 | 随便改，`git push` 不影响线上 |
| 本地源码 | `E:\astroblog\fuwari` | 实际写代码、构建的地方 | 是唯一的事实来源 |
| 静态产物仓库 | `github.com/jacktom12/hexowen` | 只放 `dist/` 的内容，Vercel 从这里部署 | **不要手改** |
| 部署平台 | Vercel（在 Cloudflare 后面） | 拿到 hexowen 自动重建 | — |

> **源码绝对不能放进 `hexowen`**：`scripts/blog.mjs` 的 `syncDistToSite()` 每次发布都会把 hexowen 里除 `.git` 以外的所有内容删掉，再整份拷 dist 过去。源码放进去，下次发布就没了。
>
> `hexowen` 里那个 `package.json`（`engines.node: 26.x`）是脚本自动写的，删了 Vercel 会因为 Node 版本不可用而构建失败。

## 二、发布


```powershell
cd E:\astroblog\fuwari
node scripts/blog.mjs publish
```

脚本做的事：

1. `python scripts/subset-font.py` — 字体子集化（新文章出现生僻字时自动补字，失败不阻断）
2. `pnpm build` — 构建到 `dist/`
3. `syncDistToSite()` — 清空 `../hexowen`（保留 `.git`）→ 拷入 `dist/` → 写 `package.json`
4. `git add -A && git commit` → 推 `github.com/jacktom12/hexowen.git` 的 `main`
5. 轮询 `https://www.199105.xyz/` 直到线上更新，打印验证结果

常用参数：

| 参数 | 说明 |
| --- | --- |
| `--message "..."` | 自定义提交信息（默认 `rebuilding site <时间>`） |
| `--skip-build` | 跳过构建，直接同步现有 `dist/`（只改了产物时用） |
| `--dry-run` | 构建+提交到本地 hexowen，但不推送 |
| `--no-verify` | 跳过推送后的线上验证 |

GitHub 令牌从 `GITHUB_TOKEN` / `GH_TOKEN` 环境变量读，没有就读仓库根目录的 `github密钥.txt`（首行，**不要提交这个文件**，已在 `.gitignore` 里）。

## 三、数据链路（标记页 / 说说 / 歌单）

前端全部只读接口，不直连数据库、不碰后台 worker：

| 内容 | 接口 | 说明 |
| --- | --- | --- |
| 标记页（看过 / 在看 / 想看）、说说 | `https://api.199105.xyz/api/public-memos` | `view=watched` / `watching` / `watchlist`；`Origin` 必须是 `https://199105.xyz` 或本地调试端口，否则 403 |
| 豆瓣搜索（标记页补全） | `https://api.199105.xyz/api/douban-search` | |
| 摘录 | `https://note.199105.xyz/My%20Clippings.txt` | 纯文本，前端解析 |

底层数据在 Upstash Redis，键名约定 `tmdb:{user}:{watched|watching|watchlist}:ids`，条目详情是 `tmdb:item:*`，统计在 `tmdb:{user}:meta`。写入方是后台 `xxx.199105.xyz`（worker `tmdb.199105.xyz`），本站只读。

「在看」清单在 TMDB 是一个独立片单（list id `8729733`），后台点「加入正在看」就是往这个片单和 Redis 的 `watching:ids` 里加。

## 四、踩过的坑（重要）

### 1. 别用“只写 `[vars]`”的 `wrangler.toml` 部署 worker

给 `pub.199105.xyz` 这样的 worker 部署时，如果配置里只有 `[vars]`，**线上脚本级 secret（Redis token 之类）会被冲掉**。表现为：worker 还活着，但所有 Redis 读取认证失败，又被代码里的 `.catch(() => [])` 吞成空列表 —— 结果就是「看过/想看/说说/书签 全部显示为空」，非常像“数据被清空”，其实数据完好。

正确做法（Cloudflare API，版本继承）：

```text
1. GET  /accounts/{aid}/workers/scripts/{worker}        拿到当前脚本内容
2. POST /accounts/{aid}/workers/scripts/{worker}/versions
        body.bindings 里，secret 用 {"type":"inherit","name":"<KEY>","version_id":"<带该 secret 的旧版本>"}
        plain_text 变量照抄当前值
3. POST /accounts/{aid}/workers/scripts/{worker}/deployments
        {"versions":[{"version_id":"<新版本>","percentage":100}]}
4. 验证线上接口有数据（不是返回空数组）
```

排查口诀：**接口返回空数组 ≠ 数据没了**。先看 worker 的绑定里 secret 是否还在。

### 2. GitHub token 缺 `workflow` 权限推不上带 `.github/workflows/` 的仓库

本仓库历史里有主题自带的 workflow 文件，用普通 `repo` 权限的 PAT 首次推送会被拒（`refusing to allow a Personal Access Token to create or update workflow`）。要么给 token 加 `workflow` 权限，要么用 fork（fork 自带这些文件，推普通提交不会触发限制）。

### 3. 本地工作区曾有一堆未跟踪垃圾

`tmp/` 下堆了 8 万多临时文件、`skills/`、`.claude/` 这类 AI 脚手架都在本地。这些已全部写进 `.gitignore`，不要 `git add -A` 把它们带进仓库。

## 五、本地调试

```powershell
pnpm install
pnpm dev                 # 开发服务器，热更新
pnpm build && pnpm preview --port 4321   # 本地预览构建产物
pnpm check               # astro 类型检查
pnpm exec biome check    # 代码规范
```

标记页支持 `?tab=watchlist` / `?tab=watching` / `?tab=clips` 直达对应页签；每个页签会独立记住筛选条件、页码和滚动位置（存在 sessionStorage）。

## 六、其他仓库

| 域名 | 仓库 / 说明 |
| --- | --- |
| `note.199105.xyz` | `jacktom12/shuoshuo2`（GitHub Pages），数据来自 `pub.199105.xyz` worker |
| `xxx.199105.xyz` | 后台，写 TMDB 片单和 Redis |
| `tmdb.199105.xyz` | 后台 API worker |
| `pub.199105.xyz` | 只读公开 API worker（前端唯一的取数入口） |
| `see.199105.xyz` | 短链服务 |

改这些项目的事，别混到本仓库里做。
