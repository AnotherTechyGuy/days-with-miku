# 桌面界面原型

按[产品设计文档 11.3](<../../Days with Miku 产品设计文档.md#113-v02-场景式桌面>)做的可交互 HTML 原型，用来一起打磨界面和镜头。它不连接后端，对话、任务和成果都是脚本模拟的。

在仓库根目录启动一个静态服务器，然后用浏览器打开 `http://127.0.0.1:4433/docs/design/prototype/`。

```powershell
python -m http.server 4433 --bind 127.0.0.1
```

主镜头直接载入 `scene-assets/` 里的正式场景包，需要先按仓库 README 取得场景包，并安装依赖（`npm install`，原型从 `node_modules/three` 读取 Three.js）。

## 镜头

| 镜头 | 来源 |
| --- | --- |
| 主镜头 | 实时 Three.js，与 `npm run scene` 相同的场景、材质和打字循环 |
| 手机近景 | 美术仓库 `review-scenes/12-phone-sequence.blend` 用 Eevee 渲染成四段：拿起推镜、阅读循环、回信循环、放回退镜 |
| CRT 选歌 | 美术仓库的 `crt-closeup.mp4`，最后一帧上叠可点的歌单 |
| 作品展板 | 美术仓库的 `achievements-closeup.mp4`，最后一帧上叠作品的点击区 |

面板机位还没做，打开面板时沿用主镜头。手机片段是离线渲染，亮度和实时主镜头不完全一致；正式版应由 Three.js 实时播放这些动作。

## 原型开关

按 `` ` `` 显示原型开关：让她主动来信、立刻完成报表任务、来一件等你决定的事、模拟首次使用、重新开始。
