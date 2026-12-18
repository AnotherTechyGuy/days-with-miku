# 如何播放一条语音动画

[情景索引](README.md) · [运行清单](manifest.json) · [声音播放器](../../web/ui/voice-pack.js) · [面部叠加器](../voice-layer.js)

## 先跑通一条

在房间已就绪时创建一个播放器。下面的函数可放在 `web/ui/sound.js` 所在层。传入 `createStage()` 返回的房间对象和现有 `createSounds()` 内的 `master` 增益节点。首次测试可在闲坐时试听 `19B`「お水、飲もうね。」。

```js
import { createVoicePack } from './voice-pack.js';

async function prepareVoices(stage, master) {
  const gain = master.context.createGain();
  gain.gain.value = 0.6; // 试听起点，按项目的音量标定调整
  gain.connect(master);
  const voices = await createVoicePack(stage, gain);
  await voices.preload('focus-rest');
  return voices;
}
```

准备工作可提前进行。用户操作解锁了音频上下文、音量已同步、房间正在闲坐时，调用 `voices.play('19B')` 即可同时播放配音和表情。不要另播一遍 WAV。切场、跳过或退出房间前调用 `voices.stop()`，新房间重新创建播放器。

| 接口 | 行为 |
| --- | --- |
| `voices.events.get('focus-rest')` | 得到情景和两条候选台词。仅查询，无播放副作用 |
| `await voices.preload(key)` | 提前下载并解码这一组的 A/B。成功后复用，失败可重试。加载完成不会自动补播 |
| `voices.play('19B')` | 同步返回是否启动。未知或未就绪的编号、上一句尚未收尾、音频上下文未运行时返回 `false` |
| `voices.active` | 覆盖起势、发音和尾音后的表情回落。音频结束时仍可能为真 |
| `voices.stop()` | 取消尚未起音或正在播放的声音，并结束表情叠加。下一次绘制只显示原动作 |

每个房间共用一个播放器。将语音接入原有音量、静音和淡出链路，不要直接连接扬声器绕开设置。预载失败时记录失败的事件键，保留无声基底动作。文中接口均为主动调用，本分支没有注册新的自动触发。

## 事件与抽取

建议把选择逻辑放在 `web/director/`，由 `web/app/main.js` 将选中的编号交给声音层。下例演示调用方的职责，概率和冷却由产品侧提供。

```js
function chooseTake(event, eligible, chance, random = Math.random) {
  if (!event || !eligible || !(chance > 0 && chance <= 1)) return null;
  if (random() >= chance) return null;
  return event.takes[Math.floor(random() * event.takes.length)];
}
```

1. **先判断资格。** 以本轮计时阶段、触碰次数、委托执行轮次或动作入场为单位生成事件。确认前台可见、声音开启、用户未被其他语音打扰、基底合法、冷却结束。某个事件处理过就记为已消费，包括抽到静默的事件。不要在每个渲染帧重复抽取。
2. **再决定是否出声。** 例如房间自发行为可先试 `chance = 0.2`。抽到静默时继续原动作，不加说话口型。随机数可来自程序已有的可注入伪随机源。
3. **选一次 A/B。** 例如 `const take = chooseTake(voices.events.get('daily-again'), eligible, chance, random)`。选择结果保留到本次动作的起势点，调用 `voices.play(take.id)`。只有返回 `true` 才记录上次成功发声时间。不要给声音和动画分别抽签。
4. **过期即跳过。** 如果动作已取消、提示已经消失、语音仍在播或错过起势窗口，丢弃这次结果。不要等前一句播完后补播。抽到静默时也不要回退到旧问候。原版首次介绍若要保留，应在抽取前单独处理。

语料包的 `triggerHint` 是情景说明，不能当作执行脚本。原语料建议房间自发语音之间至少间隔 15 分钟，同日再次启动距上次问候至少 30 分钟。产品侧可以单独配置这些门槛。计时结束与休息提醒可共用一次事件，避免连播。旧 `startup`、`welcome`、番茄钟提示音和新增语音的互斥也由调用方负责。

## 对齐基底与原声

清单的 `sync` 区分三种时机。每条 `take` 自带 `referenceStartFrame`。同一情景的 A 与 B 可能从不同帧起势。

| sync | 调用方何时开始语音层 |
| --- | --- |
| `action` | 先选版本，在对应基底跨过这条的参考起帧时启动。按前后两次采样判断跨帧，避免严格相等漏触发。动作提前退出就放弃 |
| `current` | 在允许的闲坐、打字、阅读等当前相位直接开始。参考帧仅用于复现审片，不要重置循环、回拨手部或强切镜头 |
| `touch` | 仅当原 `stage.touch()` 成功时，在同一轮开始语音层。未抽中仍保留原触碰反馈。不要为同一次触摸调用两次 `stage.touch()` |

- 07、08 使用原摸头反馈，10 使用掌机受触反馈。09 是闲坐上的脸颊样板，需要程序侧先提供独立的脸颊命中区，并阻止同一次命中再次触发头部反馈。
- 11 的哈欠张口来自原动作。14、15 的掌机眼形和 16 的听歌闭眼沿用基底。保留基底才能得到审片时的完整表情。
- 17、18、21、25、32 的过渡结束后，语音层继续沿同一时钟采样至收尾。循环换相、拿起手机进入阅读也不能重启同一句。真正中断时显式停止。

动画帧号从 **1** 开始，数组下标从 **0** 开始。以 05B 为例，坐姿问候 F35 播放动画层 F1，`startFrame = 10`，在 9 帧即 0.300 秒后起音。正常速度下此时基底到 F44。若先等到 F44 才调用 `play`，原声就会晚 9 帧。

## 自行接音频或渲染时

播放器已经实现下列过程。若使用自有的声音管理器，可只使用 `stage.prepareVoiceLayer(supplement)` 返回的控制器。不要让两个播放器同时控制同一张脸。

```js
// manifestURL 指向 scene/voice/manifest.json。相对路径以这份清单为基准。
const clipURL = new URL(take.clip, manifestURL);
const wavURL = new URL(take.audio, new URL(manifest.audioRoot, manifestURL));
const supplementURL = new URL(manifest.mouthSupplement, manifestURL);
```

1. 清单、补充口型和相应资源均须提前加载。每个场景只初始化一次补充口型。播放器使用同一音频上下文的秒数，`t0` 为语音层起点。调用 `layer.play(clip, () => ctx.currentTime - t0)` 成功后，音频源在 `t0 + (clip.voice.startFrame - 1) / clip.fps` 启动。每秒 30 帧，原始 PCM 每帧 1,600 个采样。设备重采样后仍按秒同步。
2. 先采样原动作、触碰和原有表情，再叠加语音。在浮点帧 `(ctx.currentTime - t0) * 30` 处对相邻两帧线性插值，遍历 `baseMask` 与 `shapes` 的键并集。缺失权重均视为 0。对每个形态键计算 `base = original * (1 - mask)`，再计算 `result = base + (1 - base) * shape`。只看 `shapes` 会遗漏专门用于压住基底嘴型的遮罩。
3. 只在当前绘制期间写入权重，在 `finally` 中还原。描边与本体可能共享同一个权重数组，只能叠加一次。当前 `performer.glb` 的「え」由四个对应网格的局部位移补齐，保留原动画混合器的通道宽度。替换模型后须核对 `performerSha256` 和顶点顺序。
4. `rotations`、`positions` 为空。不要给整套骨架再开一个覆盖动作，也不要重烘双马尾。音频结束后继续采样到归零帧，避免嘴角和眉眼突然弹回。

## 联调时优先复核

检查 05B 的「え」与星星眼，07B 的摸头挤眼，11B 的哈欠，19B 的闲坐微笑，25B 的过渡，29B 的托腮以及 31A 的垂眼。分别测试主动停止、连续事件、无声分支和预载失败。完整校验命令见 [README](README.md)。
