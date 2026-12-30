# 城墙、山谷与地平线

接续 [前景重制](FOREGROUND.md)，以 0bda15d 为改造前版本。只处理 Godot 游戏场景。工具使用 Blender 4.3.2、NumPy、Pillow 和 SciPy。材质取自仓库 CC0 清单。对照图从实际导出的 GLB 重导，左旧右新，固定每组镜头、环境光、日光和曝光，CPU Cycles 12 采样，无降噪。没有 Godot 雾效、屏幕效果、动态角色或外置运行时材质。

## 远山

[北向与山脊近视角](renders/rampart/horizon_mountains.jpg)。原环带 70,784 面、无贴图，新版 64,512 面、1 材质、2,718,364 字节。2048 × 256 极坐标高度场在经向闭合。46 轮网格降雨、四向流动、冲刷与沉积提供坡面变化，属于简化模型。高程和坡度控制雪线，[Poly Haven cliff_side](https://polyhaven.com/a/cliff_side) 调制岩层。保留平滑几何低频起伏，残差写入切线法线。嵌入同尺寸颜色与法线两张 JPEG。保留 Godot 原昼夜体积雾与远山禁投影设置。孤立拍摄能看见内圈底边，需在实机高视角检查山谷遮挡与雪线闪烁。

## 复现

运行仓库下载器恢复扫描后，保留基线文件，生成和比较暂存的模型。不要用旧版全量构建覆盖新模型。

```sh
python3 scripts/assets/fetch_cc0_realistic.py
mkdir -p .cache/rampart/original
for id in horizon_mountains citadel_fortress siege_valley; do
  git show "0bda15d:godot/assets/world/$id.glb" > ".cache/rampart/original/$id.glb"
done
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/erode_horizon.py
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/compare_rampart.py -- horizon_mountains
cp .cache/rampart/horizon_mountains.glb godot/assets/world/
godot --headless --path godot --import
godot --headless --path godot --script ../tests/godot_horizon.gd
```

Godot 4.7 无头测试已读回两张 2048 × 256 贴图、64,512 个三角面和 461.32 × 97.37 × 461.32 米包围盒。未验证 Forward+ 画面与帧率。

## 模块化主堡与山谷

| 同机位 GLB | 可见三角面 | 碰撞三角面 | 材质 | 文件字节 |
|---|---:|---:|---:|---:|
| [主堡](renders/rampart/citadel_fortress.jpg) | 212,896 → 215,444 | 3,080 | 14 → 14 | 38,891,524 → 48,461,660 |
| [山谷](renders/rampart/siege_valley.jpg) | 135,372 → 132,240 | 23,472 | 14 → 12 | 32,433,468 → 33,346,976 |

表内文件字节按独立导出计算。仓库交付采用 glTF 2.0 多缓冲布局。两个 GLB 及同目录六个 .bin 必须一起保留，打开 Godot 项目即可导入。石墙和木材的六张相同扫描仅存一份，合计从 81,808,636 降至 76,194,148 字节。打包时对照单文件原件逐字节核验 907 + 531 个 bufferView，保留索引、贴图、材质、节点和碰撞。重建时请同时打包两个场景，核对新旧引用再清理不再使用的 .bin。

三角面按实例计，另列碰撞。保留旧 GLB 的插槽与碰撞数据。主堡 2K 图集含 17 块带缺口的楔石组成的拱券、木门铁箍、战旗、壁挂火盆架和石材模块。前后拱共用母模，后门保持畅通。8 面战旗经过固定顶部的离线 Verlet 松弛与几何破边，未做动态模拟和透明磨损。6 个火盆沿用火焰与灯位。113 块压顶、8 块墙墩顶石、352 块错缝隅石按构件合批。山谷 1K 独立母模 1,110 面，在原 8 个夜间与 10 个白天插槽处按方位、比例与 3 种发光色复用。CC0 来源见 [前景清单](FOREGROUND.md)。黑石为地衣岩与崖壁扫描调色，木门使用旧木板扫描，未验证树种。

母模采用前景同一套 CPU Cycles 高低模法线与 AO、曲率、高度、朝上和材质遮罩。主堡母模 9,832 面，高模 256,431 顶点，UV 覆盖 67.53%，投射回退 70 像素。碑高模 34,270 顶点，覆盖 75.52%，回退 38,064 像素（约 4.81%），尤其要复核凹槽与重叠部件。两套最终栅格的像素中心重叠数均为 0。离线渲染可见火焰仍有硬边和采样噪声。

马道、楼梯与院地 101 个朝上面分成 5 个铺装表面，单独使用 [cobblestone_02](https://polyhaven.com/a/cobblestone_02)。实机着色器设置 UV 缩放 0.44，防止碎石尺度过小。图中只展示 GLB 的原始两米重复。石墙读取已有顶点色并在潮湿缝隙降低粗糙度。缺少外部扫描时保留 GLB 内嵌材质。构建保留整座城堡的平铺扫描，没有给整座建筑烘一张图。

在前述基线准备后运行。缓存中的 master.blend 含烘焙低模，最终模型由 assemble_rampart.py 组装。旧导出脚本只用于提供几何基线。

```sh
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/rampart_kit.py -- Citadel Ward
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/assemble_rampart.py -- siege_valley citadel_fortress
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/compare_rampart.py -- citadel_fortress siege_valley
python3 scripts/assets/package_world.py
godot --headless --path godot --import
godot --headless --path godot --fixed-fps 60 --script ../tests/godot_rampart.gd
```

两份导出通过原 SAT 墙洞、插槽、嵌图和预算检查。Godot 4.7 主场景无头实测读回 7 类构件、5 个采用外部铺石着色器的表面、18 个对齐原位置的碑、3 种发光材质、50 个世界插槽、6 个灯位及 78 块可拆砖。固定步长不代表 GPU 帧率。实机仍需复核远近细节、纹理接缝、昼夜辨识度、材质运行效果和阴影。

## 城砖远距网格

[同光位放大对照](renders/rampart/brick_distance.jpg)。左为原砖，右为略压暗校色且在 14 米外启用的网格。近远共用原来的石材与发光贴图，远距 GLB 只含几何和材质槽，占 1,287,772 字节。颜色系数为 (0.90, 0.915, 0.94)。14 米取在 7.6 和 10.5 米常规跟随镜头之外，属于待实机调校值。

原 Godot 4.7 导入缓存已自动生成多档索引，第一档每件石材部分约 1,808–2,032 面。新距离模型另用 Blender 对保留 UV 的石体减面，发光几何单独保留。导入后单件 932–1,116 面，使用 Godot 原生可见距离切换，不在脚本逐帧轮询。每块砖多一个可视节点。近景依然可以使用引擎自动 LOD。未验证过渡时的闪现、阴影或真实帧时。

```sh
mkdir -p .cache/bricks
for id in brick_keystone brick_ice_rune; do
  git show "e42ed22:godot/assets/props/$id.glb" > ".cache/bricks/$id.glb"
done
python3 scripts/assets/brick_fissures.py .cache/bricks/brick_keystone.glb .cache/bricks/brick_ice_rune.glb
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/brick_distance.py
cp .cache/rampart/brick_distance.glb godot/assets/props/
blender -b --factory-startup --python-exit-code 1 -P scripts/blender/compare_bricks.py
godot --headless --path godot --import
godot --headless --path godot --fixed-fps 60 --script ../tests/godot_distance.gd
```

无头实测 9 种砖节点变换、包围尺寸、材质复用、距离阈值和三路外塌。78 块全部激活，12 个物理帧后仍为有效动态刚体。两套基础索引合计 288,802 与 73,860 三角面。这里没有统计 GPU 实际提交量，也不代表全程稳帧。拱心砖和冰符砖沿原凹槽添加 64 × 256 发光遮罩，截面向两边衰减，原砖扫描底色调制明暗。发光折线轮廓与石体不动，近远共用同一张遮罩。两件近模合计增加 29,276 字节。Godot 4.8 重新检查两档 UV 覆盖、贴图与材质复用。
