# 《拆东墙 · 砖雨围城》Godot 4 迁移方案与资产管线指南

> **架构策略**：同仓双轨演进。现有 `src/` 下的 **Web 3D v0.3 试玩版**（Three.js + Rapier + Vite，112 项单测全绿）保持完整可用；全新 **Godot 4（v0.4+）桌面端演进版**沉淀于 [`godot/`](../godot/)，并由 [`scripts/blender/`](../scripts/blender/) 提供一键可复现的 Blender 5.3.1 无头建模与 Cycles PBR 烘焙管线。

---

## 一、核心世界观、昼夜循环与玩法升级

### 1. 叙事与昼夜闭环
- **主角设定**：被一股古老神秘力量囚禁在险峻城垛上的守城骑士（**Knight Warden**）。
- **傍晚 / 夜晚（围城守卫战）**：怪潮沿山谷攻城古道逼近，城堡周界亮起**内圈符文结界**（`Socket_NightBarrier_01..08`），将骑士的活动范围严格限定在三层立体主堡内；唯有清除全部来袭怪潮，骑士方能安全入眠。
- **白天（自由漫游与布防筹备）**：神秘力量稍稍减弱，城堡内圈结界消散，骑士可走出主堡在 `110×100 m` 盆地山谷内全图自由探索（外圈古符文巨碑作为世界边界），收集昨晚战利品宝箱与残砖补给、探索断桥/废墟/圣坛彩蛋，并在外场攻城道布置铁蒺藜、火油桶与符文陷阱；回到城堡内亦可整理道具架与预砌墙体。
- **最终通关结局**：彻底击退终局怪潮后，怪潮与神秘力量一同粉碎消散，内外双圈结界永久瓦解，骑士重获自由。

### 2. 高后第三人称视角与「亡魂代劳拆砖」机制
- **摄像机定位**：从 Web 版第一人称升级为**高且偏后的第三人称俯瞰视角**（`SpringArm3D`：支点高 `1.45 m`、臂长 `7.5 m`、俯角 `32°`、垂直 FOV `55°`，按 `C` 切换 `10.5 m` 战术拉远），让玩家同时看清骑士在城垛上的精细走位与墙脚三路敌情。
- **职责分工（避免走位与拆砖操作冲突）**：
  - **骑士本体**：专注精细走位躲避敌方远程威胁、在三层城垛/楼梯/箭塔间穿梭、标定战术墙砖与敌群目标、拾取或触发城堡内收集的道具机关。
  - **亡魂小兵（Wraith Minion）**：受神秘力量助力召唤，接到骑士标点后自动扑向目标墙位**撬出楔石触发整垛物理外塌**或搬运重砖精准抛砸。
  - **亡灵法师（Wraith Necromancer）与其他亡魂**：负责释放辅助道具与高消耗法术（减速冰雾、聚怪引燃、符文易伤等）。
- **硬性平衡铁律**：**砖块与整垛城墙外塌在任何时候必须是全场最高伤害与最高破甲手段**（目标占玩家总控场伤害 ≥ 60%）；其他法术与道具严格定位为“聚怪/减速/补刀辅助”或“高冷却/高消耗应急”。

---

## 二、为什么迁移到 Godot 4（Forward+ & Jolt Physics）

| 维度 | Web 3D v0.3（Three.js + Rapier WASM） | Godot 4.4+（Forward+ & Jolt Physics） |
|---|---|---|
| **主分发形态** | 浏览器直玩 / 离线单文件（轻量化优先） | **PC 桌面端原生客户端（画质与规模优先）** |
| **昼夜氛围渲染** | WebGL2 显存与帧率受限，难以叠加大范围体积雾与动态 GI | 原生 CSM 4K 级联阴影、Volumetric Fog、SDFGI/VoxelGI、GPU 粒子 |
| **高大城堡与彩蛋扩展** | 碰撞箱与楼梯台阶硬编码在 `fortress3d.ts` 中 | 编辑器可视化摆场景、`Area3D` 彩蛋触发器、`NavigationServer3D` 寻路 |
| **海量落砖物理** | WASM 刚体池上限紧，需严格控制碎砖数 | 原生 **Jolt Physics** 60 Hz 稳态支撑 84 块扩展砖阵同步物理外塌 |
| **Blender 资产管线** | 需激进 Meshopt + WebP 压缩压包体 | **标准 glTF 2.0 PNG 直导**，原生识别 `-colonly` 碰撞与骨骼动画 |

> **关键取舍说明**：Godot 4 Web 导出需退回 Compatibility（GLES3）后端且首包 30–50 MB，因此 **Godot 4 版明确面向桌面端打造高品质画面**，同时保留 `src/` Web v0.3 作为轻量在线试玩入口。

---

## 三、已完成建模资产全览（Blender 5.3.1 + Cycles OptiX）

全部资产均由 **Codex (`gpt-6.3-astra`, high)** 协同编写的无头 Blender 5.3.1 脚本程序化构建并复用仓内 CC0 KayKit 底模，**严格输出标准二进制 glTF 2.0（Y-Up、1 m 比例、PNG PBR 贴图、零 Meshopt/Draco/WebP）**，可直接拖入 Godot 4 零报错导入。

### 1. 世界场景（`godot/assets/world/`）
采用**混合 PBR 管线**：先生成并缓存 **10 套 1024×1024 无缝平铺 PNG PBR 材质库**（`godot/assets/textures/`：`stone_block`、`stone_trim`、`stone_worn`、`brick`、`oak`、`iron`、`roof_slate`、`grass`、`dirt_road`、`cliff_rock`，每套含 `basecolor` / `normal` / `orm`），建筑与地形使用米级平铺 UV + 顶点色风化，避免大场景单张烘焙发糊。

| 资产 | 尺寸 / 规格 | 视觉 / 碰撞面数 | 锚点（Sockets） | 核心特征 |
|---|---|---:|---:|---|
| `citadel_fortress.glb` | `28 × 22 m`，高 `~16 m`（三层立体） | 视觉 `68k–120k` 内 / 连续 `-colonly` 平滑坡道 | 17 个 | 一层内院/城门厅/阶梯下彩蛋暗室与白天出口；二层退后式马道与三路**完全镂空无碰撞**可拆墙槽口；三层双瞭望箭塔、中央钟楼与宽阔缓坡石梯（宽 ≥ 2.4 m、坡度 ≤ 32°） |
| `siege_valley.glb` | `110 × 100 m`（`X[-55,55], Z[-70,30]`） | 视觉 `117,920` / 地形 `-colonly` `23,472` | 33 个 | 中央 18 m 攻城主道、西翼石拱断桥与溪谷、东翼松林废墟与隐秘石龛、周界玄武岩峭壁、**8 根内圈夜晚结界符文柱** + **10 根外圈白天边界巨碑** |

![高大三层城堡白天实景渲染](renders/godot/castle_hero_day.png)

![傍晚结界亮起与火盆光影渲染](renders/godot/castle_hero_dusk.png)

![高后第三人称骑士城垛视角与山谷全景对比](renders/godot/knight_gameplay_cam.png)

![盆地外景鸟瞰与内外双圈结界布局](renders/godot/valley_overview.png)

![中路 WallBay 可拆墙槽口与石砌倒角近景](renders/godot/wallbay_detail.png)

### 2. 骨骼绑定角色（`godot/assets/characters/`）
完整保留原 KayKit **41 关节骨骼（Armature）、蒙皮权重、绑定姿势与既有动画片段**（通过 45 组动画姿态采样校验），并在骨骼挂点上新增高辨识度部件：

| 资产 | 三角面 | 大小 | 关节 | 保留动画与特色挂件 |
|---|---:|---:|---:|---|
| `knight_warden.glb` | 6,396 | 475 KB | 41 | `Idle`, `Jump_Idle`, `Cheer`；红金星徽守城披风、多层钢金肩甲、右臂青蓝符文战术标点护手（`Socket_MarkHand`） |
| `wraith_minion.glb` | 6,806 | 600 KB | 41 | `Idle_Combat`, `Running_A`, `Hit_A`；幽青自发光眼窝/魂核、破损幽灵披风、右手巨型符文攻城撬棍 |
| `wraith_necromancer.glb` | 9,202 | 731 KB | 41 | `Idle_Combat`, `Running_A`, `Hit_A`；深紫尖帽法袍、悬浮荆棘符文光环、右手晶体奥术法杖（`Socket_CastTip`） |

![主角骑士、亡魂小兵与亡灵法师双视角展示](renders/godot/characters_sheet.png)

### 3. 独立道具、标准砖与攻城器械（`godot/assets/props/` & `godot/assets/siege/`）
所有可生成道具均为**独立 GLB、脚底中心归零**并保留动画枢轴节点；原有 `.cache/hero_raw/` 中的攻城器械已去 Meshopt 化并归零接地：

| 目录 | 资产 | 三角面 | 保留枢轴 / 尺寸规范 |
|---|---|---:|---|
| `props/` | `loot_chest.glb` | 3,704 | 独立 `Lid` 盒盖枢轴 + 内部发光魂晶 |
| `props/` | `brick_cache.glb` | 1,628 | 橡木托盘 + 铁带捆扎备砖堆 |
| `props/` | `caltrops.glb` | 644 | 7 枚锻铁四棱铁蒺藜减速陷阱群 |
| `props/` | `oil_barrel.glb` | 3,068 | 独立 `Fuse` 引信枢轴 + 木架焦油桶 |
| `props/` | `rune_trap.glb` | 1,020 | 独立 `Trigger` 中央压板枢轴 + 八角发光符文石板 |
| `props/` | `castle_rack.glb` | 3,798 | 城头橡木道具架（含备用撬棍、绳索与油瓶） |
| `props/` | `masonry_brick.glb` | 44 | 精确居中 `0.775 × 0.78 × 1.03 m` 倒角 PBR 可拆砖（供 `MultiMeshInstance3D` / `RigidBody3D`） |
| `siege/` | `enemy_ram.glb` | 6,450 | 保留四轮枢轴 `wheel_fl/fr/rl/rr`，车底接地 `Y=0` |
| `siege/` | `enemy_mantlet.glb` | 3,808 | 保留双轮枢轴 `wheel_l/r`，车底接地 `Y=0` |
| `siege/` | `king_crown_shield.glb` | 1,806 | 铁冠王专属钉刺皇冠盾（独立持盾/破盾挂点） |

![模块化道具、标准可拆砖与攻城器械一览](renders/godot/props_siege_sheet.png)

### 4. Phase 3 扩展精模资产（怪潮 Boss、5 类战术城砖、5 件圣所/城防/彩蛋精模与 360° 远山）

全部采用**独立 1K Cycles PBR 烘焙图集**（单砖 ≤ 1.6 MB、单件英雄道具 ≤ 2.4 MB、怪潮单件 ≤ 0.7 MB），并在 **Godot 4.7.1 Forward+（RTX 4060 Vulkan 1.4）+ Jolt Physics** 完成全量 30 件资产同屏实机验收：

| 目录 | 资产 | 三角面 | 体积 | 核心规范与玩法锚点 |
|---|---|---:|---:|---|
| `enemies/` | `enemy_iron_king.glb` | 8,596 | 704 KB | 2.55 m 铁冠王 Boss，41 关节骨骼 + 3 段动画，左臂独立可拆卸 `BossShield` 节点 |
| `enemies/` | `enemy_shield_guard.glb` | 7,802 | 648 KB | 1.75 m 重装盾卫（铁盔、长矛、发光橙晶警告盾） |
| `enemies/` | `enemy_sapper.glb` | 7,556 | 643 KB | 1.75 m 拆墙工兵（攻城镐、高塔盾、背负带引信黑火药桶） |
| `enemies/` | `enemy_skull_runner.glb` | 6,084 | 559 KB | 1.62 m 高速破口快兵（赤红羽冠 + 双切肉刀） |
| `world/` | `horizon_mountains.glb` | 7,488 | 765 KB | `118–225 m` 360° 无碰撞远景雪山岩脊环，彻底封堵天际线空洞 |
| `props/` | `brick_keystone.glb` / `brick_overhang.glb` / `brick_charge.glb` / `brick_heavy.glb` / `brick_ice_rune.glb` | 900–1,600 | 1.5–1.6 MB | 精确居中 `0.775×0.78×1.03 m`（悬挑深 `1.45 m`），32° 俯视角一眼辨识战术功能 |
| `props/` | `castle_bed_sanctum.glb` | ≤8,000 | 2.11 MB | 2.40 m 哥特石拱安眠床圣所（清潮后入眠推进昼夜的叙事锚点） |
| `props/` | `castle_ballista_turret.glb` | ≤10,000 | 2.00 MB | 1.50 m 齿轮转盘床弩，含 `YawPivot → PitchPivot → BoltNode` 三级枢轴 |
| `props/` | `castle_oil_cauldron.glb` | ≤6,000 | 1.99 MB | 1.55 m 铸铁沸油倾倒锅，含 `CauldronPivot` 翻转枢轴 |
| `props/` | `easter_lore_shrine.glb` | ≤10,000 | 2.34 MB | 2.70 m 链锁古代骑士雕像与符文石碑（供城内暗阁与东翼石龛藏彩蛋） |
| `props/` | `wraith_summon_brazier.glb` | ≤6,000 | 1.62 MB | 1.65 m 暗铁魂火召唤火盆基座 |

![Phase 3 怪潮与铁冠王 Boss 棚拍](renders/godot/enemies_sheet.png)

![Phase 3 5 类战术砖与 32° 城墙辨识度实测](renders/godot/tactical_bricks_sheet.png)

![Phase 3 圣所安眠床、城防床弩、沸油锅、召唤火盆与彩蛋碑](renders/godot/castle_hero_props_sheet.png)

![Godot 4.7.1 实机：30 件资产同屏与中路 24 块战术砖 Jolt 物理外塌](renders/godot_live/godot_04_jolt_collapse_live.png)

---

## 四、冻结的坐标与物理契约

Blender 与 Godot 严格遵守 `1 Blender Unit = 1 m` 及 `Blender (X, Y, Z) → Godot (X, Z, -Y)`（`+Y Up`，`-Z` 朝向敌方来路，`+Z` 朝向城堡内院）。

### 1. 三路可拆砖墙槽口（WallBay Contract）
与 Web 版 [`src/siege/fps/fortress3d.ts`](../src/siege/fps/fortress3d.ts) 及 Godot 版 [`godot/scripts/core/wall_contract.gd`](../godot/scripts/core/wall_contract.gd) 保持像素级一致，已通过 SAT 三角形-包围盒碰撞零侵入验证：

| 参数 | 精确值 | 说明 |
|---|---:|---|
| `WALL_Z` | `5.8` | 城墙中心 Z 坐标（内院面 `6.315`，悬挑最外缘 `4.865`） |
| `FLOOR_Y` | `0.17` | 一层马道与三路槽口底面高度 |
| `LANE_X` | `[-6.3, 0.0, 6.3]` | `Socket_WallBay_L / C / R` 底部中心 X |
| `BAY_WIDTH × HEIGHT` | `4.65 × 3.12 m` | 默认 `6×4`（单砖宽 `0.775 m`），扩展 `7×4` |
| `BRICK_HEIGHT` / `WALL_DEPTH` | `0.78 m` / `1.03 m` | 悬挑砖外探 `+0.42 m` |

### 2. Godot 4 物理碰撞分层（已预置在 `godot/project.godot`）

| Layer | 名称 | 用途 |
|---:|---|---|
| 1 | `world_static` | 城堡 `-colonly` 楼梯/马道/承重柱与山谷地形 |
| 2 | `knight_body` | 主角骑士 `CharacterBody3D` |
| 3 | `night_barrier` | **仅阻挡骑士的夜晚城堡结界**（敌兵/砖块/亡魂完全穿透，白天关闭） |
| 4 | `day_boundary` | 外圈山谷结界巨碑（通关结局永久解除） |
| 5 | `masonry_brick` | 可拆城墙与 Jolt 物理外塌落砖刚体（高速投掷开启 CCD） |
| 6 | `enemy_unit` | 怪潮小兵、盾车、攻城锤与铁冠王 Boss |
| 7 | `wraith_summon` | 召唤的亡魂小兵与亡灵法师 |
| 8 | `interactable_trap` | 白天战利品箱、备砖堆、外场陷阱、城内道具架与彩蛋触发区 |

---

## 五、快速上手：导入 Godot 4 与复现 Blender 构建

### 1. 在 Godot 4 中打开工程
1. 安装 **Godot 4.4+（Standard 版本，内置 Jolt Physics）**。
2. 在 Godot 项目管理器点击 **导入（Import）**，选择本仓库的 `godot/project.godot`。
3. 首次打开后，在 `citadel_fortress.glb` 与 `siege_valley.glb` 的 **高级导入设置（Advanced Import Settings）** 中，将 Import Script 指向 `res://scripts/import/godot_asset_post_import.gd` 并点击 **重新导入（Reimport）**，即可自动完成 Layer 1 绑定、`WallBay` 校验与所有 `Socket_*` 节点分组。
4. 材质与着色器预置：
   - 亡魂幽灵边缘光与流动魂雾：`godot/shaders/wraith_spectral.gdshader`（不透明底层 + Fresnel 自发光，零透明排序穿帮）。
   - 内外双圈符文结界光幕：`godot/shaders/rune_barrier.gdshader`（通过 `barrier_opacity` 驱动拂晓消退与终局粉碎）。
   - 音频复用：仓库 [`src/audio/foley/`](../src/audio/foley/) 下 11 段 CC0 Kenney OGG 音效可直接复制到 `godot/assets/audio/`，Godot 原生支持 OGG Vorbis。

### 2. 一键复现或增量重出 Blender 5.3.1 资产
若需修改城堡高度、山谷地貌、角色挂件或道具比例，直接编辑并运行无头 Blender 脚本（自动使用 RTX OptiX，无 GPU 时自动回退 CPU）：

```powershell
# 重建/增量更新世界资产与 5 张场景 QA 渲染图（默认跳过已缓存的 10 套 1K PBR 贴图）
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_godot_world.py -- --only castle valley qa

# 重建角色、7 件道具、标准砖、攻城器械与 2 张棚拍 QA 展示图
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_godot_actors_props.py
```

> **仓库体积与 Git LFS 提示**：`godot/.gitignore` 已忽略 `.godot/` 导入缓存，根目录 `.gitignore` 已忽略 `.cache/godot_blend/` 临时源工程。当前 `godot/assets/` 中单文件最大约 44 MB（低于 GitHub 50 MB 警告线）；若后续继续增加 2K 贴图或角色动画集，建议对 `godot/assets/**/*.glb` 与 `godot/assets/textures/*.png` 启用 **Git LFS**。

---

## 六、TypeScript → GDScript 迁移对照与下一步开发路线图

### 现有逻辑模块迁译映射

| 现 Web v0.3 源码 | 核心复用逻辑 | Godot 4 目标模块 |
|---|---|---|
| [`src/siege/structure.ts`](../src/siege/structure.ts) | 支撑连通性判定、外塌/内塌方向预测、楔石/悬挑/火药连锁、缺口尺寸计算 | `godot/scripts/core/wall_structure.gd`（纯逻辑决定哪些砖失稳，再交给 Jolt 刚体自由落体，保证战术可预测 + 物理真砸击） |
| [`src/siege/stages.ts`](../src/siege/stages.ts) | 四关 60–64s 三幕心流波次节奏、两翼博弈与高潮合围 | `godot/data/waves/*.tres`（自定义 `Resource` 浪潮配置表） |
| [`src/siege/battle.ts`](../src/siege/battle.ts) | 铁冠王两阶段破盾（65% 减伤 → 外塌/重击破甲 10s 1.5× → 60% 狂暴召翼兵） | `godot/scripts/combat/boss_iron_king.gd` + `combat_director.gd` |
| [`src/siege/fps/fortress3d.ts`](../src/siege/fps/fortress3d.ts) | 砖块世界坐标与悬挑外探数学 | 已落地 [`godot/scripts/core/wall_contract.gd`](../godot/scripts/core/wall_contract.gd) |
| 新增昼夜循环与结界 | 白天全图自由探索 ↔ 傍晚预警召回 ↔ 夜晚结界锁城 ↔ 终局解放 | 已落地骨架 [`godot/scripts/core/day_night_cycle.gd`](../godot/scripts/core/day_night_cycle.gd) |

### 后续 4 阶段实机开发里程碑（在 Godot 4 编辑器内推进）
1. **M5 · 可玩白盒闭环（城垛与外塌核心）**：搭建 `main_world.tscn` 实例化城堡与山谷，落地 `knight_warden` 移动/闪避与高后 `SpringArm3D` 相机、三路 `MultiMeshInstance3D + RigidBody3D` 可拆墙与**亡魂小兵撬楔石触发 Jolt 外塌砸敌**核心循环。
2. **M6 · 昼夜交替与外场探索**：接通 `DayNightCycle` 动态太阳/月光/体积雾切换、内圈结界光幕开关、白天出城拾取 `loot_chest` / `brick_cache` 与在 `Socket_TrapSpot_*` 布置铁蒺藜/火油桶/符文阵。
3. **M7 · 亡灵法师、攻城器械与两阶段铁冠王**：接入 `wraith_necromancer` 辅助法术（减速/聚怪/高消耗限制）、`enemy_ram`/`enemy_mantlet` 寻路冲锋与铁冠王破盾战，补齐缺失的跑动/撬墙/抛砖/施法动画片段。
4. **M8 · 彩蛋暗室、终局结界粉碎与桌面端打包**：利用高大城堡的阶梯暗阁、钟楼与东翼石龛埋设隐藏道具/剧情彩蛋，制作“怪潮与神秘力量一同消散、骑士走出山谷”的终局演出，导出 Windows 发行包。
