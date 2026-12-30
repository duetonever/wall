# 城垛前景重制

以 e42ed22 为基线。Blender 4.3.2 后台 CPU Cycles，Python 需有 NumPy、SciPy 和 Pillow。Godot 4.7 官方 Linux 版。旧脚本仍能复原旧版，直接运行旧全量导出会覆盖新版。新工具仅在 .cache/foreground 暂存，审核通过后才复制 GLB。

## 复现单件

在仓库根目录执行。对照需要保留基线提交，浅克隆请先取回该提交。

```sh
python3 scripts/assets/fetch_cc0_realistic.py
name=wraith_summon_brazier
family=props
folder=.cache/foreground/$name
mkdir -p "$folder"
git show e42ed22:godot/assets/$family/$name.glb > "$folder/baseline.glb"
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/build_foreground.py -- "$name"
python3 scripts/assets/check_foreground.py "$name"
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/compare_foreground.py -- "$name"
# 检查 docs/renders/foreground 下同机位、同灯光、旧左新右的实物 GLB 对照，再替换。
cp "$folder/$name.glb" "godot/assets/$family/"
godot --headless --path godot --import
godot --headless --path godot --fixed-fps 60 --quit-after 16
godot --path godot
```

## 来源与烘焙

- 沿用仓库 [CC0 清单](../CREDITS.md)。作者页和授权见 [Poly Haven CC0](https://polyhaven.com/license)。火盆使用 [金属](https://polyhaven.com/a/metal_plate_02)、[锈层](https://polyhaven.com/a/rust_coarse_01)、[地衣岩](https://polyhaven.com/a/lichen_rock) 和 [崖壁](https://polyhaven.com/a/cliff_side)。碎炭和魂晶由岩石扫描再着色。石座没有独立玄武岩扫描。
- 新增 [人字毛织物](https://polyhaven.com/a/poly_wool_herringbone)、[粗亚麻](https://polyhaven.com/a/rough_linen)、[褐皮革](https://polyhaven.com/a/brown_leather) 至同一下载器和本地清单。原扫描仍由 git 忽略。
- 高模在低模坐标系倒角、细分，用实拍位移起伏。Cycles 以 3.2 mm 投射外扩、9 mm 射线限制输出切线法线、12 采样 AO。实际输出在单件缓存目录的 cage_NORMAL 和 cage_AO。UV 栅格化另存材质 ID、归一化高度、向上分量和带符号二面角近似曲率。后两张由低模计算。磨白、积尘与下摆污泥由这些遮罩控制。Mikk 切线、法线、UV 一起转换至 glTF。扫描颜色和粗糙度依照片调制，未做测光仪校准。
- 每件共用一组 2048² BaseColor、Normal、ORM 和 Emission。前三张以 4:4:4 JPEG 压缩，发光遮罩为 PNG。中间无损图仅留缓存。投射失效或背面像素回退到平坦宏观法线和无遮挡，再叠扫描细节。窄边需要检查低 mip 串色。
- 对照图是从 GLB 重导入 Blender 的 8 采样棚拍，有采样噪点。未模拟 Godot 的屏幕特效和角色叠加材质。

## 检查记录

[双火盆单体](renders/foreground/wraith_summon_brazier.jpg) 从 20,696 三角面、4 材质、10,879,380 字节变为 9,780 三角面、1 材质、7,188,000 字节。外包尺寸 1.10 × 1.65 × 1.10 m，底中心为原点。高模 194,192 顶点。UV 覆盖 63.83%，像素中心重叠数 0，投射回退 30,441 像素，约占覆盖区 1.14%。较细的金属圈近看仍有硬边，魂晶保留棱面。

### 常驻角色

复现时 family 取 characters，name 分别取下表文件名。复用 R4 参数化几何，在原披风网格上做离线 Verlet 布料松弛、肩线固定、边长和弯曲约束及下摆修形。骑士静态姿势额外让开原剑鞘。未做全身动态布料碰撞，检查奔跑、闪避及施法时的局部穿插。亡魂保留游戏内独立叠加着色器。旧资产部分金属已经是扫描底材，本次集中修复布料、分散表面与结构遮蔽。锁甲、骨质以扫描金属和岩石转色近似，没有独立锁甲与骨骼扫描。

| 同灯位对照 | 三角面变化 | 材质变化 | 新文件字节 | 高模顶点 | UV 覆盖 | 投射回退像素 |
|---|---:|---:|---:|---:|---:|---:|
| [knight_warden](renders/foreground/knight_warden.jpg) | 17,512 → 17,512 | 9 → 1 | 5,677,448 | 201,578 | 60.38% | 2,584 |
| [wraith_minion](renders/foreground/wraith_minion.jpg) | 23,828 → 19,200 | 9 → 1 | 5,468,524 | 224,992 | 60.38% | 3,132 |
| [wraith_necromancer](renders/foreground/wraith_necromancer.jpg) | 23,614 → 19,200 | 8 → 1 | 5,726,540 | 331,046 | 52.91% | 430 |

三件从 11,851,640 增至 16,872,512 字节。重排后 2K 像素中心重叠均为 0，不代表无限精度的 UV 无交叠证明。赋权按原 R4 源网格生成，减面后重归一化。逐项比对基线节点、逆绑定矩阵及 15 条动画的输入输出数组。执行 godot --headless --path godot --script ../tests/godot_foreground.gd，逐人验证导入的单表面、贴图、23 骨骼和全部动作采样，Pry_Loop 经 Godot 导入为控制器实际调用的 Pry。需要人工复核法师腰带穿披风、骑士剑鞘附近的局部暗点和远距离贴图闪烁。

### 有枢轴的两件道具

复现用 family=props。使用原 R4 前的虚构外形和层级，缩窄方形饰件倒角，减面后统一烘焙，按已有枢轴拆回局部空间。木材为 [Poly Haven dark_wooden_planks](https://polyhaven.com/a/dark_wooden_planks) 调色，未验证特定树种。石座、金属、织物和油渍使用上文同一组扫描。仅处理既有视觉表现。

| 对照 | 三角面 | 材质 | 新字节数 | 高模顶点 | UV 覆盖 | 投射回退 |
|---|---:|---:|---:|---:|---:|---:|
| [castle_oil_cauldron](renders/foreground/castle_oil_cauldron.jpg) | 24,676 → 13,700 | 4 → 1 | 6,995,560 | 193,200 | 43.30% | 7,895 |
| [castle_ballista_turret](renders/foreground/castle_ballista_turret.jpg) | 33,644 → 13,700 | 1 → 1 | 6,529,448 | 315,688 | 56.74% | 148,975 |

两件在像素中心均未检测到 UV 重叠。后者回退约 6.26%，集中于相邻金属饰件和木片，仍有平坦宏观法线区域。各件使用一个共享材质，但活动子网格仍分别提交。游戏入口获取的 YawPivot、PitchPivot、BoltNode 和 CauldronPivot 均保留。Godot 4.7 完成导入后运行六件资源测试通过，逐件检查 GLB 旧节点层级与变换，导入后道具分别为 2 和 4 个可见网格。

## 攻城角色

对照的左侧仍为 e42ed22（这四件在 0bda15d 未变更）。按上文复现命令使用 family=enemies。铁冠王的 BossShield 仍为挂在前臂的刚性节点，烘焙时单独移开避免交叉投射，输出恢复原局部空间并与本体共用一张 2K 图集。三名普通敌兵各 1K。材质依据原始 R4 部件身份分配，木材、皮革、织物、金属和岩石来自同一套 CC0 扫描。保留原盔甲和游戏道具设计，仅调整表面、披风形态和网格密度。

| 对照 | 三角面 | 材质 | 字节 | 高模顶点 | UV 覆盖 | 回退像素 |
|---|---:|---:|---:|---:|---:|---:|
| [铁冠王](renders/foreground/enemy_iron_king.jpg) | 23,104 → 19,200 | 8 → 1 | 6,480,876 | 265,394 | 55.65% | 1,962 |
| [盾卫](renders/foreground/enemy_shield_guard.jpg) | 15,644 → 15,644 | 11 → 1 | 2,767,308 | 203,354 | 62.54% | 701 |
| [工兵](renders/foreground/enemy_sapper.jpg) | 15,700 → 15,700 | 12 → 1 | 2,857,812 | 213,276 | 64.99% | 704 |
| [骷髅跑者](renders/foreground/enemy_skull_runner.jpg) | 24,256 → 19,200 | 11 → 1 | 3,244,448 | 258,264 | 56.49% | 1,436 |

储存量从 16,593,944 字节降至 15,350,444 字节。初次 UV 检查出现的少量重叠片已移到预留区域。最终四件 UV 像素中心重叠均为 0。check_foreground.py 核对了原始节点、逆绑定矩阵与 24 条动画采样数组，Godot 4.7 无头重新导入后 tests/godot_foreground.gd 检查 7 名角色各 23 根骨骼、共 39 条动画、王盾 BoneAttachment3D 及共享材质，另复查三件前景道具。实机仍需核验角色在昼夜逆光下的辨识度、破盾弹飞动作、披风和护具穿插以及 1K 远视距细节。

## 攻城、室内与补给道具

左侧为 e42ed22，右侧为本次重烘。点开看相同机位的全貌和局部。前三件攻城道具和两件室内道具各用一套 2048² 图集，后六件各用 1024²。共享材质仍保留可动子网格，表面数量不能直接当作绘制调用次数。

| 对照图 | 网格 | 三角面（不变） | 材质 | 文件字节 |
|---|---:|---:|---:|---:|
| [enemy_ram](renders/foreground/enemy_ram.jpg) | 5 | 6,450 | 1 → 1 | 1,113,472 → 4,190,436 |
| [enemy_mantlet](renders/foreground/enemy_mantlet.jpg) | 3 | 3,808 | 1 → 1 | 959,024 → 3,439,324 |
| [king_crown_shield](renders/foreground/king_crown_shield.jpg) | 1 | 1,806 | 1 → 1 | 778,120 → 3,171,528 |
| [castle_bed_sanctum](renders/foreground/castle_bed_sanctum.jpg) | 1 | 25,780 | 2 → 1 | 11,883,136 → 9,192,824 |
| [easter_lore_shrine](renders/foreground/easter_lore_shrine.jpg) | 1 | 28,328 | 3 → 1 | 11,709,928 → 9,544,116 |
| [brick_cache](renders/foreground/brick_cache.jpg) | 7 | 1,628 | 5 → 1 | 15,693,184 → 1,026,892 |
| [rune_trap](renders/foreground/rune_trap.jpg) | 11 | 1,020 | 7 → 1 | 11,487,272 → 1,137,676 |
| [loot_chest](renders/foreground/loot_chest.jpg) | 15 | 3,704 | 7 → 1 | 7,665,680 → 1,441,616 |
| [castle_rack](renders/foreground/castle_rack.jpg) | 16 | 3,798 | 10 → 1 | 7,623,280 → 1,235,368 |
| [oil_barrel](renders/foreground/oil_barrel.jpg) | 10 | 3,068 | 7 → 1 | 7,557,256 → 1,043,168 |
| [caltrops](renders/foreground/caltrops.jpg) | 2 | 644 | 2 → 1 | 3,163,172 → 1,000,912 |

11 件合计 79,633,524 → 36,423,860 字节，六件小道具 53,189,844 → 6,885,632 字节。保留原节点、枢轴与造型，油桶与补给砖采用旧网格重烘，未整件替换为扫描模型。攻城道具的原图已合并材质，按连通部件的底色与金属度中值估计材料分区，沿用前景的 CC0 底料与投射流程。局部金属与木头的分类可能有误差。室内道具压暗石材、织物和饰边，保留符文色。补给砖表面斑驳，宝箱木纹比旧版淡。需要在夜景检查近远拾取物的辨识度。

几何核验对每一对网格做双向最近点比较，最大偏移约 1.2 × 10⁻⁷ 个场景单位，并核对三角面总数、节点、贴图尺寸、UV 范围、法线和切线长度。独立展示盾和铁冠王骨架上的 BossShield 是两套资源。游戏破盾测试检查后者与分离刚体共用网格。

### 复现与核验

先安装前文依赖并取回 CC0。以下命令从基线取原件，以当前提交的模型复核。要重烘，在检查前运行注释中的 Blender 命令。

```sh
names="enemy_ram enemy_mantlet king_crown_shield castle_bed_sanctum easter_lore_shrine brick_cache rune_trap loot_chest castle_rack oil_barrel caltrops"
for name in $names; do
  family=props
  case "$name" in enemy_*|king_crown_shield) family=siege ;; esac
  folder=.cache/foreground/$name
  mkdir -p "$folder"
  git show "e42ed22:godot/assets/$family/$name.glb" > "$folder/baseline.glb"
  cp "godot/assets/$family/$name.glb" "$folder/"
done
# blender -b --factory-startup --python-exit-code 1 -P scripts/blender/atlas_props.py -- $names
python3 scripts/assets/check_atlas_props.py $names
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/compare_foreground.py -- $names
godot --headless --path godot --import
godot --headless --path godot --fixed-fps 60 --script ../tests/godot_atlas_props.gd
```
