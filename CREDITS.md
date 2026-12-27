# 《拆东墙 · 最后一砖》资源清单

## 复用基础

沿用本机 crumblekeep 第一版的 Vite、TypeScript、PixiJS、Vitest、规则内核、求解器、三个关卡、回放格式、输入控制与离线打包。没有重写战斗系统。HTML 内的菜单可查运行库许可。

## 角色、建筑和自然物

以下资源由 Kay Lousberg 发布，许可为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。先通过本机 AssetVault 核对条目，再从作者仓库取得原始文件。每份原始许可证均保留在 src/assets 目录。

| 资源与本机索引 | 采用内容 | 调整 |
| --- | --- | --- |
| [Skeletons](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0/tree/15b62b9bad122f72926c10fb14d622c73819fa54) · f9a0aa64 | Skeleton_Warrior | 保留战斗待机、冲锋、受击。隐藏遮挡脸部的头盔，调整头骨朝向和眼窝 |
| [Adventures](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/tree/672074b73ba276876a19e8816ecdc5241817ab47) · 9e156561 | Knight | 移除未用武器和盾，保留待机、跳跃、庆祝 |
| [Medieval Hexagon](https://github.com/KayKit-Game-Assets/KayKit-Medieval-Hexagon-Pack-1.0/tree/84fa4e91af6a88989be7c99e0891cede11f2ca38) · 3ef1a978 | 红顶主堡、城楼、城墙、旗帜、两种树、石块、木栅栏、桶和长木箱 | 合并静态地景，用主堡和城楼衔接可拆门墙，用桶和木箱拼装攻城锤 |

使用 [Three.js](https://github.com/mrdoob/three.js) 的正交相机、RoundedBoxGeometry、GLTFLoader、SkeletonUtils 和 BufferGeometryUtils。可拆砖、重砖标志、道路、地层、射程框以及碎片是针对本作规则补充的几何体。使用 [glTF Transform](https://github.com/donmccurdy/glTF-Transform) 裁剪数据和封装 GLB。

[资产清单](assets-manifest.json) 固定了源文件 URL 和 Git 对象编号。构建直接使用已处理的 GLB，离线游玩无需访问 GitHub。只有需要重新加工源资产时才执行 `npm run assets`。脚本校验文件后写入本地缓存，再生成 src/assets 中的 GLB。

## 声音

本机已有 [Kenney Starter Kit City Builder](https://github.com/KenneyNL/Starter-Kit-City-Builder) 归档，原仓库 README 将音效列为 CC0。使用其中四段样本变速和叠奏，详见 [音效来源与处理](src/audio/credits.md)。音效保持本地播放。

## 许可

Three.js、PixiJS 及其运行依赖的许可全文由 scripts/notices.mjs 根据 package-lock.json 和本机安装包生成至 [src/notices.txt](src/notices.txt)，并随单文件试玩包提供。
