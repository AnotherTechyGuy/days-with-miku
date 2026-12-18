# C85-E1 日语语音与面部动画

32 个情景，每个情景有 A、B 两次独立录音和两条对应的表情动画。桌面应用在前台事件到达时选择台词，沿用房间音量和静音设置。首次介绍仍使用「ミクだよ～」，后续问候使用 C85-E1。

**调整频率和 A/B 规则请看 [语音导演](../../web/director/voices.js)。** [接入指南](integration-guide.md) 说明事件时机、冷却和口型叠加。每条语音的基底与起音时间在 [情景清单](manifest.json)。

## 从完整分支启动

本分支已包含桌面触发逻辑、播放器、面部动画、补充口型和原声。在 Windows 上使用 Node.js 24 或更高版本，在仓库根目录运行 `npm ci`，然后运行 `npm run desktop`。语音随房间初始化，无需另合并音频分支、重烘角色或启动额外服务。

使用 `npm run scene` 可以检查基底动作。产品事件由桌面应用提供。要排查某个情景，请先在下表按编号查事件键，再按[事件入口](integration-guide.md#正式版事件入口)核对触发条件。

| 位置 | 用途 |
| --- | --- |
| [main.js](../../web/app/main.js) | 桌面事件、前台状态、房间生命周期和播放记录 |
| [voices.js](../../web/director/voices.js) | 事件去重、优先级、冷却、A/B 选择和动作帧判断 |
| [manifest.json](manifest.json) | 按事件键找台词、基底、同步方式、起帧、动画和音频 |
| [clips/](clips/) | 64 条面部动画，每秒 30 帧，文件名使用小写编号 |
| [原声目录](../../web/media/voice/ja/audio/) | 日语单声道 PCM WAV，48 kHz，16 位 |
| [mouth-e.json](mouth-e.json) | 当前人物模型缺少的「え」形态数据，供 36 条含该口型的动画使用 |
| [voice-layer.js](../voice-layer.js) | 叠加口型与眉眼表情，并在绘制后还原基底 |
| [voice-pack.js](../../web/ui/voice-pack.js) | 按情景预载 A/B 资源，按完整编号播放或停止 |

资产取自已审定的 C85-E1 与本仓库的 [B Turbo 日语修订包](https://github.com/freezinlove/days-with-miku/commit/34239aac576557cc293674d0f9ad5c90b9bb6b63)。单句均为原 WAV，未转码。试听合辑、制作源文件和录像不占用应用包空间。

## 情景索引

选择情景用左列的事件键，播放使用两位数字和大写版本字母，例如 `daily-again` 对应 `05A` 与 `05B`。A/B 是同一事件的两种说法，不能交换录音与表情。

| 事件键 | 编号 | 情景 | 审片基底 | 同步方式 |
| --- | --- | --- | --- | --- |
| `daily-morning` | 01 | 早安 | `startup-greeting` | action |
| `daily-noon` | 02 | 午后见面 | `startup-greeting` | action |
| `daily-evening` | 03 | 傍晚归来 | `startup-greeting` | action |
| `daily-night` | 04 | 深夜见面 | `startup-greeting` | action |
| `daily-again` | 05 | 再次打开 | `seated-greeting` | action |
| `daily-return` | 06 | 离开后回来 | `seated-greeting` | action |
| `touch-head` | 07 | 轻点头部 | `seated-idle` | touch |
| `touch-again` | 08 | 连续摸头 | `seated-idle` | touch |
| `touch-cheek` | 09 | 轻点脸颊 | `seated-idle` | current |
| `touch-gaming` | 10 | 玩掌机时被碰 | `handheld-play` | touch |
| `life-yawn` | 11 | 久坐打哈欠 | `recline-and-yawn` | action |
| `life-sleep` | 12 | 准备小睡 | `fall-asleep` | action |
| `life-wake` | 13 | 睡醒 | `wake-up` | action |
| `life-play` | 14 | 拿起掌机 | `handheld-pickup` | action |
| `life-dock` | 15 | 放回掌机 | `handheld-dock` | action |
| `life-music` | 16 | 听到喜欢的歌 | `headphone-listen` | action |
| `focus-start` | 17 | 首次专注 | `idle-to-typing` | action |
| `focus-done` | 18 | 一轮结束 | `typing-to-idle` | action |
| `focus-rest` | 19 | 开始短休 | `seated-idle` | current |
| `focus-long` | 20 | 开始长休 | `seated-idle` | current |
| `focus-next` | 21 | 下一轮 | `idle-to-typing` | action |
| `focus-last` | 22 | 最后冲刺 | `typing` | current |
| `focus-pause` | 23 | 手动暂停 | `seated-idle` | current |
| `focus-resume` | 24 | 继续专注 | `typing` | current |
| `focus-complete` | 25 | 全部完成 | `typing-to-idle` | action |
| `work-accept` | 26 | 接受委托 | `typing` | current |
| `work-continue` | 27 | 继续旧任务 | `typing` | current |
| `work-check` | 28 | 需要确认 | `phone-pickup` | action |
| `work-stuck` | 29 | 工作受阻 | `chin-rest` | action |
| `work-success` | 30 | 工作完成 | `phone-reading` | current |
| `work-failed` | 31 | 执行失败 | `phone-reading` | current |
| `work-cancel` | 32 | 停止委托 | `typing-to-idle` | action |

## 验证

在项目根目录安装依赖并按仓库说明还原锁定的场景资源后运行以下命令。

```sh
node scripts/check-voice-pack.mjs
npm run scene:check
npm run check
node --import tsx --test tests/voice.test.ts tests/voice-triggers.test.ts tests/director.test.ts
npm run build
npm run desktop:check -- --voices
npm run desktop:check -- --voice-playback
```

第一项核对 64 条原声的 SHA-256、采样格式、时间轴、首尾权重、触碰叠加与模型兼容性。替换任何一条音频时，都需要重新核对口型、样本数和起音时间。

两项桌面检查均使用临时配置。`--voices` 走应用界面与计时器事件，检查坐姿欢迎、重复启动、轻触和首次专注。`--voice-playback` 在独立的 Three.js 场景里按清单切换基底动作，逐条原速播放 A/B，检查起音次数、静音输出前的音频信号、面部权重变化和收尾还原。该项直接调用播放器，事件选择和去重由触发用例覆盖。

设置环境变量 `MIKU_CHECK_SHOTS` 为输出目录后，全量播放检查会为每条语音保存一张面部权重变化最大的采样帧，并输出 `playback.json`。截图适合复核姿势和表情，口型与发音的自然程度仍需看连续画面。

## Windows 打包核对

在 Windows x64 开发环境运行 `npm run pack:win -- --dir` 生成本地解包目录，再运行 `npm run pack:check`。检查会将发行目录中的语音代码、JSON 和 WAV 与工作目录逐份比对，并排除手动试播面板。可用 `npm run desktop:check -- --voices --unpacked` 检查该目录的正式触发路径。

打包脚本通过 Git 跟踪清单收集 `web/` 与 `scene/`。添加或替换资源时，将清单、动画和对应原声放在同一提交里。保留 [场景锁文件](../../scene-assets.lock.json) 及其指定的角色模型，避免从其他场景版本单独拷贝模型。
