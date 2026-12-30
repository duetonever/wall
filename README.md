# 拆东墙 · 砖雨围城

城墙就是弹药。投一块砖救门，还是等敌军聚齐再推倒整段城垛？白天出城取补给、布陷阱，夜里指挥亡魂，守住三夜。

**Godot v0.5.1 目前仅供本机试玩，未提供 Windows 公开下载。**

[本轮优化实测](docs/performance/README.md) · 1080p 白天与夜战开局中位帧时间降低约 8%，Windows 资源包缩小 65.30 MiB。

## Windows 本机试玩 v0.5.1

在本机试玩目录中双击 **Wall.exe**，将 **Wall.pck** 保留在同一目录。无需另装引擎或联网。建议使用支持 Vulkan 的显卡、键盘和带中键的鼠标。

![白天站在中路城垛前，画面显示储备 28 份，墙砖 26 块，投后剩 25 块](docs/renders/v0.5.1/day.jpg)

### 第一夜怎么玩

1. **找补给。** 按住中键拖动鼠标，回头看正中拱门。下到庭院，从后门出城，沿外墙绕到两侧。靠近箱子或砖堆按 E，获得 12 份储备和 2 份陷阱零件。
2. **布陷阱。** 绕到城前，在进攻路线上按 E 布防。按 N 迎战，黄昏倒计时结束后自动回到城墙。
3. **选路守门。** 鼠标指向左、中、右任一墙段。青魂会短暂牵制近门敌人，法师用紫圈标出聚集点。金圈表示预计会被外塌砸中的敌人，实际命中还会受移动和碰撞影响。

### 键鼠操作

| 输入 | 作用 |
| --- | --- |
| WASD · Shift | 随镜头方向移动。按 Shift 闪避，按住疾跑 |
| 按住中键拖动 | 环视时锁定选路并暂停发令，松开后移动鼠标重新瞄准 |
| X · C | X 回正镜头，C 切换远近 |
| 右键 | 从所选墙段顶层取一块砖，出手才扣砖。空墙无法投掷 |
| 左键或 F | 撬塌当前墙段，释放剩余墙砖 |
| R | 用储备修墙，每份最多补四块砖 |
| G · H | G 驻守当前路，H 召回。两者都可取消青魂尚未执行的命令 |
| Q | 在当前路施放冰霜聚敌。等敌群进入落砖区再拆墙 |
| E | 白天取物、布防，夜间在器械旁操作弩机或倾泻沸油 |
| N · Enter | N 提前迎战。失守后按 Enter 重试，恢复入夜时的墙砖、储备和陷阱 |

**墙砖与储备分开计算。** 满墙 26 块，连投 10 次后剩 16 块，此时按 F 就落下 16 块。投砖不花储备，从空墙修到满墙需要 7 份储备。青魂忙碌时会提示未接令原因和剩余时间，等空闲后再下令。

### 新版实机画面

**回望后门**　左右两侧都能绕到城外。镜头转向后，W 仍朝画面前方走。

![中键回望庭院和正中后门](docs/renders/v0.5.1/rear-gate.jpg)

**首夜预警**　当前瞄准左路，右路已有敌人逼近城门。法师标出了中路的敌群。

![首夜的金色命中预估、紫色聚集标记和右路预警](docs/renders/v0.5.1/warning.jpg)

**拆墙复盘**　这次左路落下 26 块，命中 2 人，漏过 1 人。同一次外塌砸中同一敌人多次只计一人。

![左墙外塌后显示命中和漏过人数](docs/renders/v0.5.1/collapse.jpg)

**铁冠王重盾**　外塌命中可直接破盾，其他攻击累计达到 240 点减免前伤害也能破盾。上方显示当前进度。

![第三夜重盾已累计 222 点伤害，距离破盾还差 18 点](docs/renders/v0.5.1/iron-king.jpg)

<details>
<summary>查看三夜通关画面和试玩路线</summary>

这次回放前两天取西侧补给，在城前布好三处陷阱，第三天再多取一份东侧补给。夜间配合弩机、沸油和外塌，最后城门剩余 306 / 500。

![三夜胜利，城门剩余 306 点，第三夜外塌命中 8 人次](docs/renders/v0.5.1/victory.jpg)

</details>

## Godot 开发与美术资源

Windows 三夜守城位于 `godot/`，使用 Godot 4.7.1、Forward+ 和 Jolt Physics。Web 四场战役位于 `src/`，使用 Three.js、Rapier3D 和 Vite。两个版本的操作不同，以下按平台分别说明。

[性能基准与战斗回放](docs/PERFORMANCE.md) · [Godot 迁移与资产管线](docs/GODOT_MIGRATION.md) · [在线玩 Web 四场战役](https://duetonever.github.io/wall/siege.html) · [下载 Web 四场试玩版](https://github.com/duetonever/wall/raw/refs/heads/main/play/siege.html) · [Web 玩法与配方](docs/GUIDE.md) · [经典版说明](CLASSIC.md)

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

四场战役需要 WebGL 2。请保留 `play/assets/` 与 `play/siege.html` 的相对位置，运行 `python -m http.server 8080 --bind 127.0.0.1 --directory play` 后用新版 Chrome 或 Edge 访问 [本机试玩](http://127.0.0.1:8080/siege.html)。没有 WebGL 2 时可玩[经典版](CLASSIC.md)。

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

# 首次运行先导入资源，随后启动试玩
& "Godot_v4.7.1-stable_win64_console.exe" --headless --path godot --import
& "Godot_v4.7.1-stable_win64_console.exe" --path godot

# Phase R1-R5 Blender 5.3.1 无头重建指令（按需增量重出）：
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_godot_world.py -- --only castle valley qa
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_realistic_bricks.py
& "E:\SteamLibrary\steamapps\common\Blender\blender.exe" --background --python-exit-code 1 --python scripts/blender/build_realistic_characters.py
```

完成资源导入后，可在仓库根目录执行 12 项输入回归测试。测试失败时进程返回非零值。

```powershell
& "Godot_v4.7.1-stable_win64_console.exe" --headless --path godot --fixed-fps 60 --script ../tests/godot_feedback.gd
```

开发对照实验可在游戏启动命令的 `--` 后传入 `--buffer`（80 毫秒起步、60 毫秒制动）、`--free-throw`（墙段有砖时免扣砖）或 `--no-guard`（关闭驻守与主动支援）。正常试玩无需参数。

角色、场景和音效开源许可与署名见 [资源与许可](CREDITS.md)。

## Pages 与离线分发

运行 `npm run release:siege`、`npm run build`、`npm run stage:pages`，在 `dist-pages/` 检查双入口门户、新战役和经典版。浏览器烟雾回归可使用 `python scripts/smoke.py`、`python scripts/entry_smoke.py`、`python scripts/touch_smoke.py`、`python scripts/idle_smoke.py`、`python scripts/classic_smoke.py`（设置 `WALL_3D=1` 启用 WebGL 2 实测）。
