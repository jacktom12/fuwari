---
title: "quest2头盔安装中文输入法"
published: 2026-06-20
category: 杂七杂八
tags: 
  - vr
description: ""
draft: false
image: ""
---
meta quest 头盔连个中文输入法都不能简单设置，这家公司对大陆用户简直可以说是歧视了。
- 下载谷歌输入法 https://shurufa.sogou.com/wap/pc 其实这一步完全可以在头盔默认的浏览器里进行安装。如果无法安装，那就用PC的sidequest软件进行安装apk。
- 直接打开“语言和输入法”设置
```bash
adb shell am start -a android.settings.INPUT_METHOD_SETTINGS
#如果上面这条不行就下面这条打开总设置
adb shell am start -n com.android.settings/.Settings
```

:::tip
命令在sidequest里的run adb里输入
:::
`我的quest2 已经是半砖模式了，这个命令出来的是手势设置，所以换一种方式直接设置默认的输入法`
```bash
adb shell ime enable com.sohu.inputmethod.sogou/.SogouIME

adb shell ime set com.sohu.inputmethod.sogou/.SogouIME

```
成功后可以下载via 浏览器搭配使用，因为系统自带的浏览器是不能用搜狗输入法的，真恶心。
当然不愿意折腾的直接用网页输入法，进行复制粘贴也行，B站重度用户也可以在这个网页直接中午快捷搜索。
![](https://images.weserv.nl/?url=https://raw.githubusercontent.com/jacktom12/blogpic3/main/2026-06-20%20095005.png)

哎，我的quest2 已经很老了，感觉有点带不动了，连播放个苹果播客都卡的要死。 带不动了，最后我还是使用自带的浏览器搭配网页输入法使用了。
- 网页输入法
https://vrime.org/