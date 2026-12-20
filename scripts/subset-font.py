# -*- coding: utf-8 -*-
"""把霞鹜文楷整字重字体裁成只含本站实际用到的字符，输出 public/fonts/lxgw-subset.woff2。

- 原始字体放在 tmp/fonts/ 里（不随站点部署），18.45MB；
- 产物约 0.85MB，只有原字体 1/20，正文加载速度完全不同；
- 每次 publish 前会自动跑一次，新文章里出现的新字会被自动补进去。
- 缺 fonttools 时静默跳过（站点退化成上一版字体，不影响构建）。

依赖：pip install fonttools brotli
"""

import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "tmp", "fonts", "LXGWWenKaiGBScreen.ttf")
OUT = os.path.join(ROOT, "public", "fonts", "lxgw-subset.woff2")
CHARS_TXT = os.path.join(ROOT, "tmp", "font-chars.txt")


def collect_chars() -> str:
    chars = set()
    posts_dir = os.path.join(ROOT, "src", "content", "posts")
    sources = [posts_dir, os.path.join(ROOT, "src")]
    for base in sources:
        for dirpath, _dirs, files in os.walk(base):
            for fn in files:
                if not fn.endswith((".md", ".mdx", ".astro", ".ts", ".svelte", ".js", ".mjs", ".css")):
                    continue
                try:
                    with open(os.path.join(dirpath, fn), encoding="utf-8") as f:
                        chars.update(f.read())
                except (UnicodeDecodeError, OSError):
                    pass
    chars.update(chr(c) for c in range(0x20, 0x7F))
    chars.update("　、。，．·；：？！…—～《》〈〉「」『』【】（）〔〕“”‘’￥％＃＠＆＊＋－／＝＼｜")
    return "".join(sorted(c for c in chars if c.strip() or c == " "))


def main() -> int:
    if not os.path.exists(SRC):
        print("[font] 跳过：找不到源字体 tmp/fonts/LXGWWenKaiGBScreen.ttf")
        return 0
    try:
        import brotli  # noqa: F401
        import fontTools  # noqa: F401
    except ImportError:
        print("[font] 跳过：未安装 fonttools/brotli（pip install fonttools brotli）")
        return 0

    text = collect_chars()
    os.makedirs(os.path.dirname(CHARS_TXT), exist_ok=True)
    with open(CHARS_TXT, "w", encoding="utf-8") as f:
        f.write(text)

    subprocess.run(
        [
            sys.executable,
            "-m",
            "fontTools.subset",
            SRC,
            f"--text-file={CHARS_TXT}",
            "--flavor=woff2",
            "--layout-features=*",
            "--no-hinting",
            "--desubroutinize",
            "--drop-tables+=DSIG",
            f"--output-file={OUT}",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    print(
        f"[font] 子集完成：{len(text)} 个字符，"
        f"{os.path.getsize(OUT) / 1048576:.2f} MB（原 {os.path.getsize(SRC) / 1048576:.2f} MB）"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
