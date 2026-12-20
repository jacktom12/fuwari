---
title: "免费安装hevc，杜比视界插件"
published: 2026-06-16
category: 学习
tags: 
  - 插件
description: ""
draft: false
image: ""
---
- 网站
 [Microsoft Store - Generation Project (v1.2.3) [by @rgadguard & mkuba50] (rg-adguard.net)](https://store.rg-adguard.net/)
- 安装方法（hevc）
![](https://images.weserv.nl/?url=https://raw.githubusercontent.com/jacktom12/blogpic3/main/Pasted%20image%2020230906174152.png)
选择==Productld==输入 ==9n4wgh0z6vhq==搜索
杜比视界的productid    `9PLTG1LWPHLF` 官方的是`9N0866FS04W8`
直接用微软商店软件详情页面的URL也可以进行搜索。
- 查看命令
```bash
Get-AppxPackage | select Name,PackageFullName,NonRemovable #全量查询
Get-AppxPackage  | Where Name -Match "HEVC" | Select Name,PackageFullName,NonRemovable #查询HEVC
```
![](https://images.weserv.nl/?url=https://raw.githubusercontent.com/jacktom12/blogpic3/main/20260616141139325.png)

- 卸载命令
```bash
Remove-AppxPackage Microsoft.HEVCVideoExtension #单独下载
Get-AppxPackage *DolbyVisionHDR* | Remove-AppxPackage   #一键查询删除
```
- 更新命令
```bash
Add-AppxPackage -Path "D:\Download\Microsoft.HEVCVideoExtension_2.5.10.0.appxbundle" -ForceApplicationShutdown
```
`不过貌似直接点击下载的appxbundle也能更新`

