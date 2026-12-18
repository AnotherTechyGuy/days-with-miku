# 桌面声音素材

## 界面

九个 WAV 来自 [Nintendo Switch 系统音效整理](https://github.com/TOM-BadEN/Nintendo-Switch-Sounds-Effect)，原音效归 Nintendo 所有。番茄钟按原速播放独立的提示音，休息与整组结束共用一个提示音，重新专注使用另一个。播放前短暂降低音乐音量。

| 文件 | 原始名称 |
| --- | --- |
| ui/click.wav | SeBtnDecide |
| ui/open.wav | SeCheckboxOn |
| ui/close.wav | SeFooterDecideBack |
| ui/on.wav | SeToggleBtnOn |
| ui/off.wav | SeCheckboxOff |
| ui/send.wav | SeSelectFocus |
| ui/receive.wav | EntNso |
| ui/SeDeviceFound_Dtt.wav | SeDeviceFound_Dtt |
| ui/SeDialogOpen_Accent.wav | SeDialogOpen_Accent |

## 动作语音

| 文件 | 场景 | 版本 | 播放增益 |
| --- | --- | --- | --- |
| [startup.wav](voice/startup.wav) | 首次起身问候，第三次起 50% | 「ミクだよ～」，HATSUNE MIKU V6 Original 与 VOCALOID7 制作，按欢迎语的音高调整并柔化起音 | 0.60 |
| [welcome.wav](voice/welcome.wav) | 第二次起身问候，第三次起 50% | 「おかえり」，rinrin 的[ミクVoice vol.1](https://piapro.jp/t/8w6J) 第 21 条，使用调低音高并柔化高频的版本 | 0.60 × 0.81 |

项目维护者确认已取得本项目使用及分发授权。第三方素材保留各自的权利归属。

## C85-E1 日语配音

[voice/ja/audio/](voice/ja/audio/) 收录本仓库 B Turbo 日语修订包中的 64 条原声。对应的 [情景索引](../../scene/voice/README.md) 和 [接入指南](../../scene/voice/integration-guide.md) 说明了每条录音的面部动画、基底动作和播放时机。原有 startup 和 welcome 两条问候保留。
