# 《拆东墙》性能与战斗回归

[本轮实测结果及 CSV 数据](performance/README.md)

同一台机器使用同版 Godot 4.7.1、同一个 Windows 导出模板和相同游戏资产。对照版本为 e42ed22。回放、逻辑微基准、渲染计时分别执行。逐帧日志会影响耗时，不能直接用来计算 FPS。

## Windows

先按 [项目说明](../README.md) 准备第三方资产并导入项目。导出预设保存在本机。若没有 Windows 预设，在 Godot 导出窗口添加 Windows Desktop，命名为 Windows，选择 x86_64、导出所有资源、关闭嵌入 PCK 和加密。原始文件保留，去重工具只合并逐字节相等的数据块，按路径复核新文件后才写出。仅适用于本项目未加密的 Godot 4.7 v4 包。工具不会删除原模型或修改导入配置。发布到本地时将 compact.pck 复制为独立目录里的 Wall.pck，配上相同版本的 Wall.exe 和原许可文件。

~~~powershell
$work = (New-Item -ItemType Directory -Force .cache/verify).FullName
$engine = (Get-Command Godot_v4.7.1-stable_win64_console.exe).Source
& $engine --headless --path godot --export-pack Windows "$work/raw.pck"
python -X utf8 scripts/compact_pck.py "$work/raw.pck" -o "$work/compact.pck"
~~~

从仓库根目录用 PowerShell 执行下列命令。将 $exe 指向本机的 Windows 试玩程序，参数 --main-pack 可直接切换原包和待测包。每个版本使用不同的 $tag。输出目录里保留逐帧日志、关键帧和引擎报告。运行前关闭其它高负载任务，保持窗口可渲染，避免鼠标键盘输入。

~~~powershell
$exe = (Resolve-Path './Wall.exe').Path  # 按实际位置填写同版 Windows 导出程序路径
$tag = "after"
$out = (New-Item -ItemType Directory -Force "$work/$tag").FullName
$common = @('--main-pack', "$work/compact.pck", '--audio-driver', 'Dummy', '--fixed-fps', '60')
$video = @('--windowed', '--resolution', '1920x1080', '--disable-vsync', '--position', '4000,4000')
$tests = (Resolve-Path tests).Path
$env:WALL_PICS = $out
$env:WALL_INPUT = (Resolve-Path tests/godot_oil.inputs).Path
foreach ($case in 'feedback','logic','perf','head','key') {
    $script = if ($case -in 'head','key') {'replay'} else {$case}
    $display = @(if ($case -in 'perf','key') {$video} else {'--headless'})
    $env:WALL_TRACE = "$out/$case.trace"
    & $exe @common @display --log-file "$out/$case.txt" --script "$tests/godot_$script.gd" | Out-Null
    if ($LASTEXITCODE -ne 0 -or (Select-String -Path "$out/$case.txt" -Pattern 'ERROR:|^FAIL |^RESULT FAIL')) {
        throw "检查 $case.txt"
    }
}
Get-FileHash "$out/*.trace"
~~~

- feedback 有 12 项输入回归。logic 对静止、变化两类输入分别预热后做 7 × 1,200 次调用，并核对 HUD、墙砖、取砖、修复和坍塌后的遮挡。计时精度为 1 微秒，短调用关注批次均值。
- perf 用实际墙钟间隔计时，白天和夜间各预热 60 帧，再各采 240 帧。TIMES 是微秒数组。按原版、优化版交错运行，合并同场景样本，按升序第 ceil(N × p) 个取分位值。BOOT 的 ready 不包括随后两个物理帧才执行的自然物布置。worst30 表示最初 30 帧的最大间隔。进程峰值工作集和 CPU 时间要另用系统工具测量。
- 日、暮、夜、近、远五图用于检查轮廓、阴影和材质。火盆随墙钟变化，先比较同版重复采样的噪声。画面检查不能取代连续移动试玩。
- head 和 key 共用输入文件。必须在同一模式内比较每一行，不强求两种模式相等。固定 1920 × 1080、seed 1229，12,710 帧。首次分叉用下方命令定位。门血在黎明会重置，读最后一个夜战帧及终局帧。新录制时将 WALL_INPUT 指向不存在的文件，在有画面模式运行一次，再重放同一文件。只有录制时策略才根据战况选择操作。

~~~powershell
python -X utf8 -c "import sys,itertools,pathlib; a,b=[pathlib.Path(p).read_text(encoding='utf8').splitlines() for p in sys.argv[1:]]; print(next(((x,y) for x,y in itertools.zip_longest(a,b) if x!=y),'一致'))" "$work/before/key.trace" "$work/after/key.trace"
~~~

## Web

~~~powershell
New-Item -ItemType Directory -Force .cache/verify | Out-Null
npm ci
npm run typecheck
npm test
node node_modules/vite-node/vite-node.mjs scripts/siege-balance.ts --fps
node node_modules/vite-node/vite-node.mjs scripts/bench-wall.ts --out .cache/verify/after.json
npm run build:siege
npm run build
npm run stage:pages
python scripts/smoke_3d.py --dist dist-siege --shots .cache/verify/web
python scripts/classic_smoke.py
~~~

浏览器测试需 Playwright，可将 WALL_CHROMIUM 指向本机 Chrome。基准使用相同的八种策略、四关、Three 和 Rapier 后端。对比 battles 内各局 result、frames、frameDigests 和实际的 setMatrixAt 写入次数。脚本调用游戏的实例池与同步方法，不创建 WebGLRenderer，未计鼠标悬停或 GPU 时间。矩阵写入量的变化不能换算成帧率。CI 在两次打包前共用一次类型检查，独立 build 和 build:siege 仍会运行检查。
