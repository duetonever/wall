# 《拆东墙 · 砖雨围城》资源清单

## 复用基础

经典版保留 Vite、TypeScript、PixiJS、Vitest、规则内核、求解器、三个关卡、回放格式、输入控制与离线打包。实时版采用独立的 60 Hz 战斗逻辑与 Three.js 渲染。HTML 内的菜单可查运行库许可。

## 角色、建筑和自然物

以下资源由 Kay Lousberg 发布，许可为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。先通过本机 AssetVault 核对条目，再从作者仓库取得原始文件。每份原始许可证均保留在 src/assets 目录。

| 资源与本机索引 | 采用内容 | 调整 |
| --- | --- | --- |
| [Skeletons](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0/tree/15b62b9bad122f72926c10fb14d622c73819fa54) · f9a0aa64 | Skeleton_Warrior | 保留战斗待机、冲锋、受击。隐藏遮挡脸部的头盔，调整头骨朝向和眼窝 |
| [Adventures](https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/tree/672074b73ba276876a19e8816ecdc5241817ab47) · 9e156561 | Knight + 武器/盾牌配件（crossbow、arrow、shield_spikes、shield_square、staff、axe、smokebomb） | 保留待机、跳跃、庆祝；基于其甲胄护手、弩、盾等 CC0 部件经 Blender 无头脚本二次改模与 Cycles PBR 烘焙生成 `src/assets/hero/` 下 8 件英雄 GLB |
| [Dungeon Remastered](https://github.com/KayKit-Game-Assets/KayKit-Dungeon-Remastered-1.0/tree/b0ca9bd96a8072ab36a3a5464f00ed1e06a16d07) | keg_decorated、barrel_large_decorated、torch_lit、sword_shield_gold、floor_tile_big_spikes | 用于 Blender 改模烘焙滚油铁釜、喷火筒引信、臼炮膛、攻城锤铁钉与铁冠王重盾 |
| [Medieval Hexagon](https://github.com/KayKit-Game-Assets/KayKit-Medieval-Hexagon-Pack-1.0/tree/84fa4e91af6a88989be7c99e0891cede11f2ca38) · 3ef1a978 | 红顶城楼、旗帜、两种树、石块、木栅栏、桶和长木箱 | 合并静态地景，用城楼衔接可拆门墙，用桶和木箱改制攻城锤与盾车 |

使用 [Three.js](https://github.com/mrdoob/three.js) 的透视/正交相机、RoundedBoxGeometry、GLTFLoader + MeshoptDecoder、SkeletonUtils 和 BufferGeometryUtils。可拆砖、重砖标志、道路、地层、射程框以及碎片是针对本作规则补充的几何体。使用 [glTF Transform](https://github.com/donmccurdy/glTF-Transform) 与 [meshoptimizer](https://github.com/zeux/meshoptimizer) 裁剪和无损压缩 GLB。

[资产清单](assets-manifest.json) 固定了源文件 URL 和 Git 对象编号。构建直接使用已处理的 GLB，离线游玩无需访问 GitHub。只有需要重新加工源资产时才执行 `npm run assets` 或 `npm run assets:hero`。

## 声音

本机已有 [Kenney Starter Kit City Builder](https://github.com/KenneyNL/Starter-Kit-City-Builder) 归档，并从官方 [KenneyNL](https://github.com/KenneyNL) GitHub 仓库（`Starter-Kit-3D-Platformer`、`Starter-Kit-FPS`、`Starter-Kit-Racing`、`Starter-Kit-City-Builder`）引入 11 段 CC0 OGG Foley 音效至 `src/audio/foley/`，详见 [音效来源与处理](src/audio/credits.md)。音效保持本地播放。

## 许可

两个入口分别生成运行库许可。实时版的 [许可](src/siege/notices.txt) 只含 Three.js，经典版的 [许可](src/notices.txt) 还包含 PixiJS 及运行依赖。模型和音效许可另见上文。

资产清单记录加工来源。主堡 building_castle_red.glb 和墙段 wall_straight.glb 保留在仓库，两个入口都不内联。实时版对实际使用的十份 GLB 逐个进行 gzip 无损压缩，启动时由浏览器解压。

## Godot 4 写实重制开源资产（Phase R1–R3）

以下写实摄影扫描 PBR 贴图、4K 天空 HDRI 与 3D 扫描模型均通过官方公开 API 拉取并登记至本机 AssetVault，全部采用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 公有领域协议，存放于 `godot/assets/third_party/`：

| 来源平台 | 协议 | 采用资产 ID | 用途 |
| --- | --- | --- | --- |
| [Poly Haven](https://polyhaven.com/textures) | CC0 1.0 | `castle_brick_01`, `castle_wall_slates`, `castle_brick_broken_06`, `rustic_stone_wall_02`, `mossy_brick`, `cobblestone_02`, `cliff_side`, `lichen_rock`, `brown_mud_rocks_01`, `forest_ground_04`, `grey_roof_tiles_02`, `dark_wooden_planks`, `metal_plate_02`, `rust_coarse_01` | 城堡主体、二层前沿突堞危墙、高模雕刻复石砖、山谷地形与城防器械 2K 真实 PBR 材质 |
| [Poly Haven](https://polyhaven.com/hdris) | CC0 1.0 | `drakensberg_solitary_mountain_puresky`, `approaching_storm`, `kloppenheim_02_puresky` | 昼/暮/夜 4K 未裁切环境光天空 HDRI |
| [Poly Haven](https://polyhaven.com/models) | CC0 1.0 | `fir_tree_01`, `fir_sapling`, `fern_02`, `grass_medium_01`, `boulder_01`, `coastal_cliff_01`, `coastal_cliff_02`, `coast_rocks_01`, `Barrel_01`, `Lantern_01` | 山谷真实叶片冷杉林、蕨类草丛、摄影扫描峭壁巨石与中世纪写实道具 |
| [ambientCG](https://ambientcg.com) | CC0 1.0 | `Rock064`, `Ground106`, `Moss002` | 苔岩悬崖、湿泥车辙攻城道与石缝青苔 2K PBR 补充 |
