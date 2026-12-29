# 拆东墙 · 砖雨围城

城墙就是弹药。拆掉楔石让整垛城墙向外轰然坍塌，把盾阵与攻城器械压成齑粉。

本项目当前采用 **同仓双轨架构**：
- **Web 3D v0.3（现行可玩版 · `src/`）**：基于 Three.js + Rapier3D + Vite 的 3D 攻城四场战役（含 8 件 Blender Cycles 烘焙英雄模型、11 段 CC0 Foley 音效、三幕 60 秒心流关卡与两阶段铁冠王 Boss），可直接在浏览器或离线运行。
- **Godot 4 v0.5 暗黑中世纪写实可玩版（Phase R1–R5 已落地 · `godot/`）**：面向 PC 桌面端高画质演进——基于 **Poly Haven / ambientCG 2K 真实摄影扫描 PBR + 昼/暮/夜真实 HDRI + SSIL/SSAO/体积雾 + Jolt Physics**，重构为 **二层前沿突堞错缝危墙（78 块复石模组 4.4 m 高空外塌）** 与 **7.5 头身写实骨骼角色/铁冠王攻城军团**，完整实现**白天出城漫游布防 ↔ 黄昏召回 ↔ 三夜攻城与两阶段铁冠王破盾战 ↔ 终局双结界粉碎**桌面可玩闭环（RTX 4060 1080p 稳态 71 FPS）。详阅 **[Godot 4 迁移方案与资产管线指南](docs/GODOT_MIGRATION.md)**。

[在线直玩 Web 版](https://duetonever.github.io/wall/siege.html) · **[下载 Web 四场试玩版](https://github.com/duetonever/wall/raw/refs/heads/main/play/siege.html)** · [Godot 4 迁移与建模文档](docs/GODOT_MIGRATION.md) · [Web 玩法与配方](docs/GUIDE.md) · [旧版五波守城](CLASSIC.md)

---

## Godot 4.7 写实化重制（Phase R1–R5）实机预览

基于 **Blender 5.3.1（Cycles OptiX）+ Poly Haven/ambientCG CC0 扫描资产 + Godot 4.7.1（Forward+ / Jolt Physics）** 已完成全套环境、错缝复石城垛、7.5 头身骨骼角色与完整昼夜攻防闭环实机验收：

![Godot 4.7.1 实机：32° 第三人称玩法视角、写实 7.5 头身骑士与亡魂、二层错缝危墙与暗黑中世纪 HUD](docs/renders/godot_live/godot_03_knight_gameplay_cam.png)

![Godot 4.7.1 实机：铁冠王重盾粉碎弹飞、亡灵法师奥术聚怪阵与二阶段 Boss 战 HUD](docs/renders/godot_live/godot_06_boss_combat_hud.png)

![Godot 4.7.1 + Jolt 实机：4.4 m 高空 26 块错缝石垛外塌砸向写实铁冠王与盾卫](docs/renders/godot_live/godot_04_jolt_collapse_live.png)

![Godot 4.7.1 实机：写实 7.5 头身骑士与亡魂小兵立于二层错缝城垛近景](docs/renders/godot_live/godot_05_parapet_closeup.png)

![Cycles 棚拍：Phase R4 全套 7 位写实 7.5 头身中世纪角色与铁冠王攻城军团](docs/renders/godot/realistic_characters_sheet.png)

![Cycles 棚拍：5 类写实复石战术城砖（楔石/悬挑/火药/重砖/寒冰）](docs/renders/godot/tactical_bricks_sheet.png)

| 模块目录 | 已就绪内容（Phase R1–R5） | 复现脚本 |
| --- | --- | --- |
| `godot/assets/world/` & `third_party/` | 三层主堡 `citadel_fortress.glb`（一层铁箍拱门实墙 + 二层三路突堞危墙槽口）、`110×100 m` 山谷与 360° 远山 + Poly Haven/ambientCG 2K PBR、3 套真实 HDRI 与扫描冷杉/峭壁/巨石/蕨草 | [`scripts/assets/fetch_cc0_realistic.py`](scripts/assets/fetch_cc0_realistic.py) · [`build_godot_world.py`](scripts/blender/build_godot_world.py) |
| `godot/assets/characters/` | 3 位写实 7.5 头身骨骼英雄（23 关节 + 完整动作库）：`knight_warden.glb`、`wraith_minion.glb`、`wraith_necromancer.glb` | [`scripts/blender/build_realistic_characters.py`](scripts/blender/build_realistic_characters.py) |
| `godot/assets/enemies/` | 4 位写实攻城敌军/Boss：`enemy_iron_king.glb`（2.58 m 含可拆卸弹飞 `BossShield`）、`enemy_shield_guard.glb`、`enemy_sapper.glb`、`enemy_skull_runner.glb` | [`scripts/blender/build_realistic_characters.py`](scripts/blender/build_realistic_characters.py) |
| `godot/assets/props/` & `siege/` | **写实复石错缝砖族**（普通 3 变体 + 半砖收口 + 楔石/悬挑/火药/重砖/寒冰）、11 件城防/互动/彩蛋精模与 3 件攻城器械 | [`build_realistic_bricks.py`](scripts/blender/build_realistic_bricks.py) · [`build_godot_tactical_props.py`](scripts/blender/build_godot_tactical_props.py) |
| `godot/scripts/` & `shaders/` | 完整可玩三夜昼夜攻防主控（`citadel_test_stage.gd`、`siege_hud.gd`、`wall_structure.gd`、`enemy_agent.gd`、`wraith_controller.gd`、`foley_audio.gd`、`day_night_cycle.gd`）+ 三平面风化石砌/地形/溪流/结界/亡魂着色器 | 详见 [docs/GODOT_MIGRATION.md](docs/GODOT_MIGRATION.md) |

---

## Web 3D v0.3 试玩版快速上手

下载后用新版 Chrome 或 Edge 打开 `siege.html`（或通过本地开发服访问 `/siege.html`）。没有 WebGL 2 时自动回退 Canvas 2D，也可通过 `siege.html?mode=2d` 主动使用轻量 2D 沙盘。

![第四场重甲潮，右路抽底触发跳跃震爆，击破六个敌人](docs/siege.png)

- **3D 攻城操作**：WASD 在城头与双箭塔移动、`Shift` 疾跑、`C` 登垛探头俯瞰墙脚盲区、`Q` 战术慢放、左键撬抽楔石触发物理外塌或发射重武、`1–5` 切换撬棍/床弩/滚油/喷火/臼炮、`R` 消耗备砖紧急补墙。
- **2D 沙盘 / 工坊**：按住左键连投，右键或空格发动组合炮；战间在工坊定制楔石、悬挑、火药与箭缝并预览外塌区。详见 [操作、组合数值与存档](docs/GUIDE.md)。

![重组工坊，三路各七垛](docs/workshop.png)

---

## 本地开发（Web v0.3）与资产构建

使用 Node.js 22 和 npm。在仓库根目录运行：

```sh
npm ci
npm run dev
```

在终端显示的本地地址后加上 `/siege.html` 进入四场 3D 试玩，根路径保留五波守城经典版。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行 12 组 112 项战斗、重组、结构力学与旧版回归测试 |
| `npm run typecheck` | TypeScript 全量严格类型检查 |
| `npm run build:siege` | 生成 3D 新战役多文件构建产物 `dist-siege/` |
| `npm run build` | 构建旧版单文件 `dist/index.html` |
| `npm run release:siege` | 生成许可、检查类型、构建并同步 `play/` |
| `node node_modules/vite-node/vite-node.mjs scripts/siege-balance.ts --fps` | 8 流派确定性平衡仿真矩阵 |
| `node node_modules/vite-node/vite-node.mjs scripts/daily-balance.ts` | 30 天每日挑战 7 策略平衡对比 |

### Godot 4.7 快速运行与 Blender 5.3.1 资产复现

```powershell
# 首次克隆拉取 Poly Haven / ambientCG CC0 2K 写实扫描包与 3 套昼/暮/夜 HDRI（仓库已忽略大体积第三方缓存）
python scripts/assets/fetch_cc0_realistic.py

# 启动 Godot 4.7.1 桌面可玩版（Forward+ / Jolt Physics）
& "Godot_v4.7.1-stable_win64_console.exe" --path godot

# Phase R1-R5 Blender 5.3.1 无头重建指令（按需增量重出）：
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_godot_world.py -- --only castle valley qa
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_realistic_bricks.py
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_realistic_characters.py
```

角色、场景和音效开源许可与署名见 [资源与许可](CREDITS.md)。

## Pages 与离线分发

运行 `npm run release:siege`、`npm run build`、`npm run stage:pages`，在 `dist-pages/` 检查双入口门户、新战役和经典版。浏览器烟雾回归可使用 `python scripts/smoke.py`、`python scripts/entry_smoke.py`、`python scripts/touch_smoke.py`、`python scripts/idle_smoke.py`、`python scripts/classic_smoke.py`（设置 `WALL_3D=1` 启用 WebGL 2 实测）。
