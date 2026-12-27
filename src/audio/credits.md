# 战斗音效

从本机归档的 [Kenney · Starter Kit City Builder](https://github.com/KenneyNL/Starter-Kit-City-Builder#license) 复用四段 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 录音。原包 README 明确将音效列为 CC0。本模块未使用原包的 Godot 代码。

| 来源文件 | 本地处理及用途 |
| --- | --- |
| sounds/placement-a.ogg | 投掷与低沉撞击 |
| sounds/placement-c.ogg | 拔砖、松手与撞击瞬态 |
| sounds/removal-a.ogg | 墙体碎裂与失守 |
| sounds/rotate.ogg | 变速叠奏胜负提示 |

均转为同名单声道 WAV，22.05 kHz、16 位 PCM，做峰值归一化与首尾短淡化。Vite 将四段声音嵌入 HTML。使用时实例化一次 `new Sound()`，在用户手势中调用 `unlock()`，再调用 `play('pick')` 等。将 `enabled` 设为 `false` 可立即静音。
