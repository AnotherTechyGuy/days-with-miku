# Days with Miku

面向长期共同工作的个人 Agent。当前实现是普通 Pi SDK 驱动的本地后台与 CLI，用来验证委托、持续交流、独立工作会话和恢复；尚未完成产品设计文档中的 V0.1 全部验收。

- [开发实施指南](./开发实施指南.md)：开发顺序、边界与当前进度。
- [产品设计文档](./Days%20with%20Miku%20产品设计文档.md)：产品行为、Three.js 场景方向与参考资料。

## 当前可用

- 独立常驻后台；CLI 退出不停止工作。
- 主 Agent 默认入口、可编辑人格、非阻塞 worker 委托与结果通知。
- 用户自开普通 session，发送输入、改向、请求停止和显式继续。
- 项目独立 Pi 配置、会话和空 Skill／扩展加载；普通 session 不带主身份、委托工具或长期记忆。
- SQLite 保存产品任务与运行关系，Pi 自己保存原始会话；重启识别遗留运行并标为中断。
- 本机带连接令牌的 HTTP 与 SSE 接口；重新连接先获取快照。

目前执行器会直接操作指定工作目录。相同或重叠目录的普通工作并发会被拒绝；**自动工作副本、成果应用和文件撤回尚未接入**。开始验证请使用独立测试目录。目录检查不构成文件权限沙箱。

长期记忆、Skill 优化、完整预算控制和图形界面尚未实现。CLI 在回合结束时显示回复，SSE 已提供文本增量。模型返回记录标为 returned，不等于成果已经验收。

## 安装与检查

当前本机验证环境为 Node 24.14.0、普通 Pi SDK 1.5.2。依赖版本和锁文件已提交。内置 SQLite 在 Node 24 下会输出实验性功能提示。

```powershell
npm ci
npm run check
npm test
npm run build
npm run cli -- init
```

init 只在配置不存在时创建 .miku/config.json，不覆盖已有配置。所有命令默认从仓库根目录运行；MIKU_HOME 可指向另一份独立本地数据目录。

## 配置模型

编辑 .miku/config.json，指定实际工作目录、服务商和模型。字段含义如下；没有暗中预选的远程模型。

```json
{
  "workspace": "X:/path/to/isolated-test-project",
  "maxWorkers": 4,
  "model": {
    "provider": "YOUR_PROVIDER",
    "model": "YOUR_MODEL_ID",
    "apiKeyEnv": "MIKU_API_KEY",
    "apiKeyFile": "api-key"
  }
}
```

在本机设置 MIKU_API_KEY，或把密钥单独写入 .miku/api-key 文件。环境变量优先；apiKeyFile 相对本地数据目录解析。不要把密钥写进已跟踪文件或发送到聊天里。doctor 仅显示凭据是否存在，不显示内容。

使用 Pi 内置提供商时填入其准确 provider 和 model。自定义兼容服务额外填写 baseUrl 和 api，例如：

```json
{
  "provider": "my-service",
  "model": "YOUR_MODEL_ID",
  "apiKeyFile": "api-key",
  "baseUrl": "https://your-provider.example/v1",
  "api": "openai-completions",
  "contextWindow": 32768,
  "maxTokens": 4096
}
```

将此对象放入配置的 model 字段，替换示例地址和模型，并按服务的实际限制填写 contextWindow、maxTokens。支持的协议值见 src/config.ts；兼容服务仍需实际试跑，不能仅凭协议名称认定完整兼容。自定义模型尚未配置价格，SDK 中的零价格占位不能当成实际费用。

人格默认位于 personas/miku.md，可直接编辑，或通过配置 personaPath 指向自己的文件。修改模型、人格或配置后重启后台生效；shutdown 会中断仍在执行的工作，后续需核对并继续。

```powershell
npm run cli -- doctor
npm run cli -- start
npm run cli -- chat
```

start 启动隐藏的独立后台进程，日志在 .miku/server.log。开发时也可以在单独终端运行 npm run dev；该终端退出会结束它所持有的后台。

## 使用

在主对话中自然交代工作，由主 Agent 决定委托。执行中可以继续交流或交代新任务。

聊天内命令：

| 命令 | 行为 |
| --- | --- |
| /sessions、/tasks | 查看普通会话或委托工作 |
| /new 名称 | 在配置的工作目录创建并进入普通用户 session |
| /use ID、/main | 切换会话或回到主 Agent |
| /steer 新要求 | 向当前正在运行的会话追加要求，按 Pi 回合边界生效 |
| /stop [sessionId] | 请求停止指定会话；省略时为当前会话，不停止其他会话 |
| /resume [sessionId] | 显式继续已有会话，先核对当前记录和文件 |
| /result taskId | 查看委托结果与记录入口 |
| /quit | 断开前台，后台继续 |

普通输入在当前会话空闲时启动新一轮；忙碌时明确使用 /steer。不同 worker 工作不占用主对话的运行名额。后台完成通知在主对话空闲时汇总进入，不自动灌入全部工具日志。

也可以用一次性命令：

```powershell
npm run cli -- status
npm run cli -- session "独立工作" "X:/path/to/another-test-project"
npm run cli -- message SESSION_ID "检查这个项目并说明发现"
npm run cli -- run RUN_ID
npm run cli -- history SESSION_ID
npm run cli -- shutdown
```

history 默认读取前 16000 个字符，返回 nextOffset；可将 offset 作为第三个参数继续读取。会话、运行、任务 ID 含义不同，status 可以查看关联。

前台关闭与后台停止是不同操作。后台崩溃、退出或机器关机时，本机任务不会继续。后台重启不会自动重放中断工作；resume 利用 Pi 原会话和当前文件继续判断，不恢复任意工具的进程现场。

## 本地数据与边界

| 位置 | 内容 |
| --- | --- |
| .miku/config.json、api-key | 本机配置与可选凭据 |
| .miku/work.sqlite | session、运行与委托任务的产品元数据 |
| .miku/sessions/ | Pi 原始 JSONL 工作记录 |
| .miku/pi/ | 本项目专用的 Pi 模型与认证状态，不加载宿主全局目录 |
| .miku/companion-workspace/ | 主 Agent 的独立默认工作目录 |
| .miku/server.json、server.lock | 本机接口连接凭据与进程归属 |

上述数据全部被 Git 忽略。worker 的工具仍具有当前系统用户的实际权限；本阶段的资源加载隔离不等于操作系统沙箱。允许应用使用什么目录和工具，须与实际交代的工作一致。

HTTP 只监听 127.0.0.1，要求本机连接令牌；当前拒绝带 Origin 的浏览器请求。Web 界面接入时再明确配置同源连接，不直接开放任意来源。

## 验证与下一步

npm run check 检查类型、Pi 引用范围、模块公开入口、前端运行时依赖及循环依赖。npm test 覆盖并发交流、指定会话控制、目录冲突、通知汇总、恢复和前台断开。

其中真实 Pi 集成测试使用本地、确定性的模型协议返回器：Pi 实际调用委托工具、执行文件写入，处理改向与取消，再打开原 JSONL 继续。**它证明工程接线可用，不证明模型会正确规划或完成真实任务。** 当前 9 项自动检查通过；真实模型任务对照尚未执行。

下一步按开发实施指南完成自动工作副本与受管改动撤回，并在配置真实服务后进行 3—5 个直接 Pi／主 Agent 委托对照。通过后接一个主记忆候选和薄 Web 界面，不提前搭建扩展平台。
