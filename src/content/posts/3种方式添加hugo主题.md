---
title: "3种方式添加hugo主题"
published: 2024-01-21
category: 学习
tags:
  - Hugo
  - 博客搭建
description: "InstallNewsroomThemeNote:Newsroomusesisstyledinsass.Thefore,hugoextendedversionmustbeinstalledonyoursystem.Opt…"
draft: false
---

## Install Newsroom Theme

**Note:** Newsroom uses is styled in sass. Thefore, **hugo-extended version** must be installed on your system.

### Option 1: Add Newsroom as a git submodule

Add this theme as a Git submodule inside your Hugo site folder:

```text

git submodule add https://github.com/onweru/newsroom.git themes/newsroom
```

### Option 2: Add Newsroom as a hugo module **(Recommended)**

In your config.toml file, set `theme` field value as follows

```text

theme = ["github.com/onweru/newsroom"]
```

Then run

```text

hugo mod init yourWebsiteName && hugo mod get -u .
```

### Option 3: Install Newsroom into your theme directory **(Least diserable)**

From the root of your Hugo website run:

```text

git clone https://github.com/onweru/newsroom themes/newsroom
```

In your config.toml file, set `theme` field value as follows

```text

theme = "newsroom"
```
