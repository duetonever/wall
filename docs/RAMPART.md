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
