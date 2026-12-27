# 拆东墙 · 砖雨围城

城墙就是弹药。开局有 72 块砖，按住左键拆墙连投，遇到重甲纵队就抽掉底砖，把整垛墙砸出去。守完第一章，你可以重新砌墙，自己设计第四场的第一炮。

[在线直玩（维护者部署后开放）](https://duetonever.github.io/wall/siege.html) · **[下载四场试玩版](https://github.com/duetonever/wall/raw/refs/heads/main/play/siege.html)** · [玩法与配方](docs/GUIDE.md) · [旧版五波守城](CLASSIC.md)

下载后用新版 Chrome 或 Edge 打开 `siege.html`。没有 WebGL 2 时自动使用 Canvas 2D，也可打开 `siege.html?mode=2d` 主动使用轻量沙盘。战斗暂停时也可临时切到 2D，遇到 WebGL 中途丢失会自动暂停并保留当前战况。模型和音效都在文件里，可以离线玩。在允许本地存储的浏览器中，战斗中刷新可恢复本场起点。前三战结算可继续领奖或进工坊，工坊草稿可恢复最近 12 步撤销。

![第四场重甲潮，右路抽底触发跳跃震爆，击破六个敌人](docs/siege.png)

## 快速上手

按住左键扫射，右键或空格发动组合炮。用 1、2、3 锁定取砖路，Q 恢复自动。按 P 或 Esc 暂停。触屏在敌人下方按住拖动，点「抽底」发炮。

击败第三场铁冠王后，在工坊把重砖、火药、火药和弹簧从下往上排，试射后点「设为首发」。「实战开场」可先比较预设的击破与伤害，第四战点「瞄准中路 · 抽底开战」复现首炮。通关解锁每日挑战，可用寒冰、磁石与 96 块砖迎战霜冠王。详见[操作、组合数值与存档](docs/GUIDE.md)。

![重组工坊，三路各七垛](docs/workshop.png)

## 本地开发

使用 Node.js 22 和 npm。在仓库根目录运行以下命令。

```sh
npm ci
npm run dev
```

在终端显示的本地地址后加上 `/siege.html` 进入四场试玩。根路径保留五波守城版。

| 命令 | 用途 |
| --- | --- |
| `npm test` | 运行战斗、重组、奖励路线及旧版回归测试 |
| `npm run build:siege` | 类型检查并生成单文件 `dist-siege/siege.html` |
| `npm run build` | 构建旧版 `dist/index.html` |
| `node node_modules/vite-node/vite-node.mjs scripts/daily-balance.ts` | 按准备帧和首发锁路规则比较 30 天、7 种固定策略 |
| `node node_modules/vite-node/vite-node.mjs scripts/siege-balance.ts` | 用固定输入策略模拟不同奖励路线 |

新战役位于 `src/siege/`。运行 `npm run release:siege` 生成许可、检查类型、构建并同步 `play/siege.html`。超过 2,300,000 字节会停止同步。仓库已包含处理好的模型，无需重新下载素材。

角色、场景和音效来源见 [资源与许可](CREDITS.md)。

## Pages 与离线分发

运行 `npm run release:siege`、`npm run build`、`npm run stage:pages`，在 `dist-pages/` 检查双入口门户、新战役和经典版。PR 和 main 提交只验证并提供离线构建产物。维护者决定上线时，在仓库 Pages 设置中选择 GitHub Actions，再从 main 手动运行 **Check and package wall**。根路径为双模式门户，可直接选轻量 2D 或平面棋盘。`/siege.html` 直达新战役，`/classic.html` 打开经典版。

浏览器回归使用独立的 Python Playwright 环境和 Chromium。可设置 `WALL_CHROMIUM` 指向本机浏览器。在完成构建和 `stage:pages` 后，运行 `python scripts/smoke.py`、`python scripts/entry_smoke.py`、`python scripts/touch_smoke.py`、`python scripts/idle_smoke.py`、`python scripts/classic_smoke.py`。设置 `WALL_3D=1` 可在 WebGL 2 重跑第一项。
