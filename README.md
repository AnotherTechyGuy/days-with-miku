# Days with Miku

面向长期共同工作的个人 Agent。当前实现是普通 Pi SDK 驱动的常驻本地后台，以及复用 Pi 组件的 TUI 和脚本 CLI，用来验证委托、持续交流、独立工作会话和恢复；尚未完成产品设计文档中的 V0.1 全部验收。

- [开发实施指南](./开发实施指南.md)：开发顺序、边界与当前进度。
- [产品设计文档](./Days%20with%20Miku%20产品设计文档.md)：产品行为、Three.js 场景方向与参考资料。

## 当前可用

- 独立常驻后台；CLI 退出不停止工作。
- 主 Agent 默认入口、可编辑人格；任务型工作默认委托 worker，非阻塞派发与结果通知。
- 主 Agent 无需选择项目；普通 session 和 worker 创建时明确指定工作目录。个人数据位置固定，启动位置不改变身份。
- 用户自开普通 session；普通输入、执行中插话、下一轮消息、结束后继续修改使用同一入口。
- 独立 Pi 配置与会话；共享安装 Skill／扩展，复用 Pi 原生 MCP。普通 session 不带主身份、委托工具或长期记忆。
- SQLite 保存产品任务与运行关系，Pi 自己保存原始会话；重启识别遗留运行并标为中断。
- 本机带连接令牌的 HTTP 与 SSE 接口；重新连接先获取快照。
- Pi Editor／Markdown／SelectList／滚动与渲染组件构成的 TUI：中文与多行输入、流式展示、Worker 列表、会话选择及本次连接中的草稿保留。
- TUI `/model [搜索词]`：搜索已有凭据可用的 Pi 模型，保存当前会话的选择，下一轮执行生效。
- 多 worker 与普通 session 可共享实际项目目录并发执行，修改直接生效；F5 查看任务结果。
- 并发容量满时保存并排队，空位释放后启动；主对话不占工作容量。
- `/schedules` 管理定时创建 Worker；`/attention` 管理普通 session 的低频关注。
- 旧版本的副本与文件记录继续保留，通过 /deliveries 访问，不再由新任务自动生成。

新 worker 和普通 session 直接读写选定目录，不自动复制、不锁整个目录、不在每轮结束保存整目录快照，也没有应用成果的必经步骤。各自上下文独立，文件共享；模型通过分工与读取现状协调，系统不保证并发修改绝无冲突。仅在明确要求时使用标准 Git worktree，可把已有 worktree 路径作为工作目录。**旧会话保留实际 cwd，旧副本、版本和成果不删除、不自动迁移。**

长期记忆、Skill 优化和图形界面尚未实现；本轮不新增任务运行限额。TUI 展示流式预览与工具活动，回合结束后以登记结果为准；纯文本模式在回合结束时显示回复。模型返回记录标为 returned（已返回 · 待核验），不等于成果已经验收。

主 Agent 的行为指令默认将调研、检查、实现、修改和测试等执行任务交给 worker，短任务也适用；对话、需求对齐、调度与结果判断由主 Agent 处理。派发后直接回复，后台完成后通知；同一工作的后续要求优先继续原 worker。这条工作规则由 companion 加载，不依赖默认人格文件；完整工具能力保留，不做强制工具拦截。更新代码并构建后需重启后台才会加载新规则，仅重新打开 TUI 不会更新后台。

## 安装与检查

当前本机验证环境为 Node 24.14.0、普通 Pi SDK 与 Pi TUI 1.5.2。依赖采用精确版本和锁文件。内置 SQLite 在 Node 24 下会输出实验性功能提示。

```powershell
npm ci
npm run check
npm test
npm run build
npm run cli -- init
```

init 只在配置不存在时创建数据目录下的 config.json，并显示实际路径，不覆盖已有配置。文中的 npm 命令从安装目录运行；也可在任意目录通过 `node "安装目录/dist/cli.js" ...` 调用，Miku 的身份与数据位置不会随启动目录变化。

默认用户数据位置：Windows 为 `%LOCALAPPDATA%/Days with Miku`，macOS 为 `~/Library/Application Support/Days with Miku`，Linux 为 `$XDG_DATA_HOME/days-with-miku`（未设置时使用 `~/.local/share/days-with-miku`）。首次使用在这个位置的 `data-directory` 文件登记固定的绝对路径。

升级时，若这里还没有数据，会识别安装目录原有的 `.miku` 并登记其绝对路径，继续原地使用配置、历史、共享扩展和旧工作资料；不搬数据库，不改写历史路径。此后从哪里启动都使用同一位置。**已登记的旧 `.miku` 仍是实际数据，请保留它。** 找不到已登记目录时明确报错，不静默创建另一个空白身份。已有用户数据优先，不自动合并多份记录。其他旧数据目录可用 `MIKU_HOME` 显式指定。

`MIKU_HOME` 优先于默认登记，必须是绝对路径，适合自定义数据位置；设置它不会覆盖默认登记。运行 `npm run cli -- doctor` 查看实际 dataDir。项目目录与个人数据目录是两回事，创建工作 session 或 worker 时再指定项目。

## 配置模型

在 TUI 输入 `/model` 打开模型列表，或用 `/model 搜索词` 直接筛选。继续输入可搜索服务商、模型名称与 ID，↑↓ 选择、Enter 确认、Esc 取消。列表标明当前会话已选的模型；切换会保存，重启后保留。从下一轮执行（包括已排队消息）生效，当前执行继续使用原模型，其他会话不变。没有新增设置框架或全局模型管理界面。

列表复用 Pi 模型目录、数据目录下的 `pi/models.json` 和已有凭据，只传递模型名称与标识，不向前端返回密钥。`/model` 是模型选择入口，尚不包含 `/login` 或 API Key 编辑。没有凭据时显示配置引导，不把命令发送给模型。可以在安装目录运行 Pi 原生登录命令，把凭据保存到 Miku 的共享 Pi 目录：

```powershell
$mikuData = (node ./dist/cli.js doctor | ConvertFrom-Json).dataDir
$env:PI_CODING_AGENT_DIR = Join-Path $mikuData "pi"
npx --no-install pi auth login openai --api-key
```

将 `openai` 替换为实际服务商；支持账户登录的服务商也可不带 `--api-key`，由 Pi 引导。密钥在 Pi 的终端提示中输入，不放在命令参数里。配置好后重新打开 `/model`；必要时结束工作再重启后台读取新的凭据。共享 `pi/models.json` 的变更会在下一轮执行读取，当前运行不热切换。模型可用列表不是实际任务成功的保证。

没有会话单独选择时，默认模型沿用 Miku 配置中的 provider/model；未填写时读取共享 Pi `settings.json` 的默认模型。新建 worker 或普通 session 仍使用该默认值；切换主对话不会修改其他会话或新任务的默认值。也可以继续编辑 init 显示的 config.json 设置默认服务商、模型和已有密钥来源，无需指定工作项目。旧配置中的 workspace 字段保留但不参与运行。字段含义如下；没有暗中预选的远程模型。

```json
{
  "maxWorkers": 4,
  "model": {
    "provider": "YOUR_PROVIDER",
    "model": "YOUR_MODEL_ID",
    "apiKeyEnv": "MIKU_API_KEY",
    "apiKeyFile": "api-key"
  }
}
```

在本机设置 MIKU_API_KEY，或把密钥单独写入数据目录下的 api-key 文件。环境变量优先；apiKeyFile 相对本地数据目录解析。不要把密钥写进已跟踪文件或发送到聊天里。doctor 仅显示凭据是否存在，不显示内容。

使用 Pi 内置提供商时填入其准确 provider 和 model。自定义兼容服务额外填写 baseUrl 和 api，例如：

```json
{
  "provider": "my-service",
  "model": "YOUR_MODEL_ID",
  "apiKeyFile": "api-key",
  "baseUrl": "https://your-provider.example/v1",
  "api": "openai-completions",
  "input": ["text", "image"],
  "reasoning": true,
  "contextWindow": 32768,
  "maxTokens": 4096
}
```

将此对象放入配置的 model 字段，按服务的实际能力填写 input、reasoning、contextWindow、maxTokens；上面是字段示例，不是所有模型的推荐参数。已有同 provider/model 的 Pi 模型描述会被保留，包括图像、推理、上下文、输出上限和协议兼容参数。新中转提供商使用 Pi 目录里的准确模型 ID 时，若所有同名描述一致，可以沿用其基础能力；不会带入其他提供商的密钥、价格或协议参数。显式填写的能力值优先。

未知别名且没有能力描述时会明确报错，不再默认为仅文本、无推理或 32K/4K。也可以直接使用 Pi 的 `pi/models.json` 配置模型；协议兼容参数、特殊推理格式、请求头、价格等继续使用 Pi 原生格式。更换 baseUrl 不会删除该提供商的其他模型。支持的协议值见 src/config.ts；中转服务本身是否完整支持仍需实测。未配置价格时的零价格占位不能当成实际费用。当前已支持 read 工具向具备图像能力的模型传图，TUI 粘贴图片／附件入口尚未接入。

人格默认位于安装目录的 personas/miku.md，可直接编辑，或通过配置 personaPath 指向自己的文件；相对路径按安装目录解析，不随启动目录变化，也可以填写绝对路径。手动修改模型连接、人格或配置后重启后台生效；TUI `/model` 切换无需重启。shutdown 会中断仍在执行的工作，后续需核对并继续。

```powershell
npm run cli -- doctor
npm run cli -- start
npm run cli -- chat
```

start 启动隐藏的独立后台进程，日志在数据目录下的 server.log。开发时也可以在单独终端运行 npm run dev；该终端退出会结束它所持有的后台。

`chat` 在交互式终端默认打开 TUI，也可显式运行 `npm run cli -- tui`。`chat --plain` 使用基础文本交互；非交互输入自动使用文本模式。升级前已有后台进程时，请在适当时机 `shutdown` 后再 `start`，避免新界面连接旧接口；关闭后台会中断仍在运行的工作。

## 使用

主对话直接进入 Miku，不需要选择工作文件夹，界面不显示私人运行目录。她保留完整 Harness，系统自动提供执行需要的私人目录。在主对话中自然交代工作，由主 Agent 决定委托；创建 worker 时必须明确传入实际目录。已有任务背景明确时可直接沿用，信息不足时再询问，调研任务也应明确资料或输出位置。执行中可以继续交流或交代新任务。

TUI 默认显示对话区、紧凑 Worker 列表和输入区。F2 展开 Worker 列表，可新建、进入会话、查看结果、追加要求、停止或继续；F3 打开会话列表，F4 返回主 Agent，F5 查看任务结果，F1 查看帮助。列表用上下方向键和 Enter 操作，Esc 返回。终端高度不足时收起紧凑列表，F2 仍可使用。

Enter 发送，Ctrl+J 换行；支持 Shift+Enter 的终端也可用它换行。Pi 编辑器处理多行粘贴、输入历史和补全。PgUp／PgDn 滚动对话，Ctrl+End 回到末尾；前台不捕获鼠标，复制使用终端原生选择。切换 session 保留各自的未发送草稿；草稿仅在本次前台连接中保存。普通 session／worker 创建表单失败或取消后保留已填写内容，重新新建时可继续编辑。

聊天内命令：

| 命令 | 行为 |
| --- | --- |
| /sessions、/tasks | TUI 打开会话／Worker 选择列表；文本模式打印记录 |
| /new [名称] | TUI 填写名称与必填工作目录，创建普通用户 session；文本模式改用 /new 工作目录 |
| /worker [名称] | TUI 填写工作目标与目录，创建后台 Worker；也可由主 Agent 自然委托 |
| /use ID、/main | 切换会话或回到主 Agent |
| 普通输入 | 运行中默认排队；空闲且有容量时沿用原会话开始 |
| /steer 新要求 | 运行中按 Pi 回合边界引导；尚未执行时仍等待容量，不插队 |
| /queue 要求 | 按顺序处理；空闲且有容量时开始 |
| F6、/queue（不带文本） | 查看待发送消息；TUI 可选中一条立即引导或取消 |
| /resources | 共享 Pi 包列表及资源、MCP 配置路径 |
| /reload | 重新加载当前会话的 Pi 资源与工具连接，保留原历史；运行中默认排到下一轮 |
| /model [搜索词] | TUI 搜索并切换当前会话的模型，下一轮执行生效；不更改其他会话或全局默认值 |
| /schedules | TUI 查看、新建、修改、暂停、恢复、删除定时安排，并进入最近一次 Worker；文本聊天打印列表 |
| /attention | TUI 开关普通 session 的低频关注，也可排除当前普通 session |
| /install 来源、/uninstall 来源 | TUI 安装／移除共享 Pi package；纯文本模式使用下面的一次性 CLI 命令 |
| /stop [sessionId] | 停止指定会话，并取消未开始的下一轮消息；不停止其他会话 |
| /resume [sessionId] | 显式继续已有会话，先核对当前记录和文件 |
| /result taskId | 查看委托结果与记录入口 |
| /deliveries | 查看旧版本留下的副本、文件版本与操作记录 |
| /checkpoint | 仅用于手动保存已有历史副本；普通工作目录不生成快照 |
| /quit | 断开前台，后台继续 |

TUI、文本 CLI 和主 Agent 的 work_message 都通过同一后台消息入口。用户默认忙时排队、闲时在有容量的条件下开始；需要影响当前执行时使用 /steer，或从待发送列表中选择“立即引导”。转为引导的消息不会再作为下一轮重复发送。主 Agent 操控 worker 时自行选择 steer 或 followUp；省略模式沿用 steer。前一轮失败、停止或后台重启时，尚未执行的消息保留记录但不会自动续跑。停止进行中发送的新消息会明确报未接收。主对话不占工作容量；自己派出的 worker 完成通知在主对话空闲时汇总，不灌入全部工具日志。maxWorkers 是普通 session 与 worker 共用的并发容量；满时沿用 queued 记录按接收顺序等待，忙碌会话不阻塞其他可执行会话，不提前创建排队任务的 Pi 运行时。计划模式仍未加入。

定时工作可直接告诉主 Agent，也可用 `/schedules`。每次到点创建新的普通 worker；对某一次结果继续修改时沿用该 worker。支持 `in 30m`、`every 2h`、带时区的 ISO 时间和 cron（如 `0 9 * * *`），默认系统时区，可显式填写 `Asia/Shanghai`。Croner 负责时间计算，work 保存和调度，执行仍用现有 Pi 链路。

后台必须保持运行；退出 TUI 不影响，关闭后台或电脑不能准时执行。未开始的过期安排在后台恢复后只触发一次，不逐次补跑错过的周期；同一安排的前一次 worker 仍在排队或执行时不再创建。后台退出打断已有定时 worker 时，关联安排暂停，核对后显式恢复；旧任务不自动重放。暂停／删除安排会取消其尚未启动的工作；已经运行的 worker 使用原有 `/stop`。修改安排只影响之后创建的 worker，暂停的安排修改后仍需恢复。

普通 session 默认每 24 小时检查一次，只提供至少一天未活动且未提供过的少量主题线索；没有候选不调用模型。TUI／文本聊天报告当前查看的 session，退出或连接失效后释放；只用本应用信号，不监控其他软件。用户还在查看、执行或排队普通 session 时推迟检查，查看与输入都会更新最近活动时间。主 Agent 按需读原记录，可忽略或静默，不因新建、回合结束、停止或失败就提醒，不自动接手工作。`/attention` 可关闭检查或排除一个普通 session；这是产品访问偏好，不是操作系统文件隔离。自己的 worker（含定时 worker）始终正常回报。

界面从后台记录恢复输入、追加要求和最终返回，执行中文本预览有 64000 字符上限，重连时恢复最近预览；完整中间工具输出保存在 Pi 原始记录，使用下方 history 命令查看。后台退出后不恢复 token 生成现场。连接中断会显示状态，未确认的请求不会自动重发；网络错误时先核对任务／会话记录再决定是否重试。

也可以用一次性命令：

```powershell
npm run cli -- status
npm run cli -- session "独立工作" "X:/path/to/another-test-project"
npm run cli -- message SESSION_ID "检查这个项目并说明发现"
npm run cli -- queue SESSION_ID "完成当前工作后再补充说明"
npm run cli -- queue SESSION_ID
npm run cli -- queue
npm run cli -- schedules
npm run cli -- schedule "检查项目" "X:/path/to/test-project" "0 9 * * *" "只读检查并报告重要变化" "Asia/Shanghai"
npm run cli -- schedule-control SCHEDULE_ID pause
npm run cli -- attention off
npm run cli -- guide SESSION_ID QUEUED_RUN_ID
npm run cli -- cancel SESSION_ID QUEUED_RUN_ID
npm run cli -- run RUN_ID
npm run cli -- history SESSION_ID
npm run cli -- shutdown
```

history 默认读取前 16000 个字符，返回 nextOffset；可将 offset 作为第三个参数继续读取。会话、运行、任务 ID 含义不同，status 可以查看关联。

`session 名称 工作目录` 的目录参数必填。TUI 创建表单不预选目录；目录输入明确填写后，相对路径按该终端的启动目录解析再发给后台。HTTP `/sessions`、`/tasks` 与主 Agent 的委托工具要求绝对路径，缺失时不回退到后台目录。继续已有会话、选择已有历史副本时沿用已保存的实际路径。

纯文本聊天中也可用 `/queue` 查看待发送记录、`/guide 消息ID` 立即引导、`/cancel 消息ID` 取消。

## Skill、扩展与 MCP

普通工作 session 与 worker 使用 Pi 原生的项目指令继承：从父目录到当前目录加载，遵守 AGENTS.override.md 优先级与 CLAUDE.md 等兼容规则。主 Agent 的私人目录不继承安装目录的项目规则；共享 Pi 目录中的全局身份指令也不注入普通工作会话。

扩展 notify、MCP 配置／连接诊断和工具错误通过后台保存后显示；`/mcp` 的文字状态可直接查看。需要原生弹窗的扩展会明确报错，不静默替用户选择。TUI 显示当前工具输出尾部、错误、请求重试和上下文整理状态；断线重连恢复活动摘要。完整工具内容仍由 Pi 交给模型并保存在 JSONL，界面展示长度不会截短模型收到的工具结果。

资源放在固定数据目录的 `pi/` 下，升级保留旧数据时仍是原 `.miku/pi`。同一个后台只安装一份，主 Agent、worker 和普通 session 分别加载；共享安装不共享会话状态或长期记忆。不会自动读取电脑上其他 Pi 的全局配置。当前只加载这一共享目录中显式安装的资源，不自动信任各工作目录的 `.pi` 可执行扩展、配置或 MCP。

```powershell
npm run cli -- resources
npm run cli -- install "X:/path/to/pi-package"
npm run cli -- install "npm:PACKAGE_NAME"
npm run cli -- uninstall "SOURCE_FROM_RESOURCES"
```

来源支持 Pi 的本地路径、npm 包和 Git 来源。本地包使用绝对路径，或在 CLI／TUI 中输入以 `./`、`../` 开头的路径，由前端按启动目录解析；后台包管理统一以共享资源目录为基准，不依赖任何项目。包列表中的本地来源由 Pi 按共享资源目录保存，可直接复制来卸载。也可以把普通 Skill 放进数据目录的 `pi/skills/名称/SKILL.md`，把扩展放进 `pi/extensions/`。Skill 沿用 Pi 的按需读取，也支持 `/skill:名称`；提示模板与扩展文本命令交给 Pi。包依赖由 Pi 管理，不为 worker 复制安装目录。安装／移除后下一轮执行读取最新资源；请等使用相关扩展的工作结束再移除。安装请求超时或断线时先检查 resources，不自动重复安装。

MCP 直接使用数据目录下的 `pi/mcp.json`，也可使用随依赖安装的 Pi CLI 管理它。在安装目录运行，先从 doctor 取得实际路径：

```powershell
$mikuData = (node ./dist/cli.js doctor | ConvertFrom-Json).dataDir
$env:PI_CODING_AGENT_DIR = Join-Path $mikuData "pi"
npx --no-install pi mcp add filesystem -- npx -y @modelcontextprotocol/server-filesystem "X:/path/to/project"
npx --no-install pi mcp list
npx --no-install pi mcp remove filesystem
```

MCP 支持 stdio 和 streamable HTTP；同一个 session 跨轮保留 Pi 运行时、扩展状态和 MCP 连接，各 session 互相独立。回复结束、停止当前执行、切换模型或关闭前台不会自动关闭工具连接；后台关闭时统一释放。后台重启只恢复历史，不恢复已死亡进程的内存。共享 settings.json、mcp.json、models.json 或项目指令变化，在该 session 下一轮重建运行时；安装／移除包也通过共享配置生效。直接编辑扩展代码或增添 Skill 后可发送 `/reload`，显式重载会重建该会话的工具连接。环境变量密钥在后台进程启动时继承，新增变量后需重启后台。也可以直接编辑 `mcp.json`，例如：

```json
{
  "mcpServers": {
    "docs": {
      "url": "https://your-server.example/mcp",
      "headers": { "Authorization": "Bearer ${DOCS_TOKEN}" },
      "exposure": "direct"
    }
  }
}
```

复用当前锁定的 Pi 1.5.2 的加载器、包管理和原生 MCP，不另建插件平台。当前适配扩展工具、执行事件和无需原生 UI 的文本命令；Pi 的自定义弹窗、快捷键、主题和完整 InteractiveMode 没有接入，不承诺所有 Pi 扩展都可直接使用。参考随依赖安装的 [packages.md](./node_modules/@earendil-works/pi-coding-agent/docs/packages.md)、[skills.md](./node_modules/@earendil-works/pi-coding-agent/docs/skills.md)、[extensions.md](./node_modules/@earendil-works/pi-coding-agent/docs/extensions.md)、[mcp.md](./node_modules/@earendil-works/pi-coding-agent/docs/mcp.md)。

前台关闭与后台停止是不同操作。后台崩溃、退出或机器关机时，本机任务不会继续。后台重启不会自动重放中断工作；resume 利用 Pi 原会话和当前文件继续判断，不恢复任意工具的进程现场。

## 共享文件与旧副本资料

普通工作直接修改指定目录。运行中继续提要求、结束后要求调整，都沿用原 session。仅同一个 session 不并发启动两轮模型执行，多个 session 可以同时使用同一目录。

新工作不提供基于整目录快照的按 session 精确回档。需要撤销时，让模型核对当前文件与已有 Git 差异，针对性改回并保留他人修改；没有恢复依据时不承诺可找回修改前内容，不使用整目录强制 reset。

已有副本与历史操作不会被清除，旧 session 仍在原路径继续。创建副本、准备副本和准备恢复代码已删除；新工作不进入旧文件流程。普通后台启动不打开历史文件管理器，HTTP/SSE 会话快照不包含历史文件资料。`/deliveries` 每次打开时单独读取历史位置、版本和操作；旧 CLI 文件命令也保留。以下命令仅针对旧副本和旧记录，不是新任务的默认工作流程：

```powershell
npm run cli -- deliveries
npm run cli -- checkpoint LEGACY_SESSION_ID
npm run cli -- diff REVISION_ID
npm run cli -- apply REVISION_ID
npm run cli -- undo OPERATION_ID
npm run cli -- recover OPERATION_ID finish
npm run cli -- recover OPERATION_ID rollback
npm run cli -- share WORKSPACE_ID "继续已有副本"
```

历史文件操作前应停止使用相关路径的执行。应用比较保存的基线、候选与当前文件；撤回处理实际 before/after，冲突时保留当前修改。中断操作不自动补写，明确选择完成／回退后仍核对现状；多文件写入不宣称原子事务。旧记录恢复不会删除对话或重放 Agent 任务。

历史快照覆盖普通文件内容和可执行标志，排除 `.git`、后台状态、依赖／构建缓存和常见密钥文件；不跟随符号链接／目录联接。沿用单文件 32 MiB、单快照 256 MiB／10000 文件的旧覆盖边界。这些限制只适用于历史快照操作，不限制新 session 直接使用 Pi 文件与 shell 工具；也不提供外部服务、数据库或任意 shell 副作用的撤销保证。历史副本和内容版本保留在本机，不自动清理。

## 本地数据与边界

下表路径均相对于 doctor 显示的 dataDir；用户位置的 data-directory 只登记这个实际路径。

| 位置 | 内容 |
| --- | --- |
| config.json、api-key | 本机配置与可选凭据 |
| work.sqlite | session／运行／任务、定时安排和低频检查位置；显式访问历史文件功能时才打开副本／文件版本／操作日志表 |
| sessions/ | Pi 原始 JSONL 工作记录 |
| pi/ | 共享 Pi 资源、模型与认证状态，不加载宿主全局目录 |
| companion-workspace/ | 主 Agent 的独立默认工作目录 |
| workspaces/ | 旧版本留下的副本；现有会话可能仍指向这里 |
| file-versions/ | 旧文件内容版本；新直接执行不自动生成 |
| server.json、server.lock | 本机接口连接凭据与进程归属 |

新安装数据位于仓库外，升级保留的 .miku 仍被 Git 忽略；本机凭据、JSONL 记录、SQLite 文件、构建产物与日志也有忽略规则。仓库内临时放置的用户项目和导出记录可使用根目录的 workspaces/、transcripts/，配置示例 miku.example.json 仍纳入版本管理。自定义 MIKU_HOME 优先放在仓库外；若另选仓库内目录，应把该整个目录加入本地忽略规则，避免其他状态文件进入提交。worker 的工具仍具有当前系统用户的实际权限；本阶段的资源加载隔离不等于操作系统沙箱。允许应用使用什么目录和工具，须与实际交代的工作一致。

HTTP 只监听 127.0.0.1，要求本机连接令牌；当前拒绝带 Origin 的浏览器请求。Web 界面接入时再明确配置同源连接，不直接开放任意来源。

## 验证与下一步

npm run check 检查类型、Pi 引用范围、模块公开入口、前后端依赖及循环依赖。Pi 执行 SDK 仅在 src/harness/，Pi TUI 仅在 src/terminal/；终端经 client/protocol 接后台，不嵌入 Pi InteractiveMode、不访问任务数据库。npm test 覆盖并发交流、全局排队、指定会话控制、通知汇总、会话恢复、定时创建／暂停／重启、普通 session 低频筛选与静默、共享目录、统一消息、下一轮顺序与停止边界、TUI 输入／列表／重连／结果、历史资料按需读取与应用／撤回、旧数据兼容、写入中断及子进程直接退出后的恢复，以及违反模块边界的反例。

其中真实 Pi 集成测试使用本地、确定性的模型协议返回器：Pi 实际调用委托与定时工具、执行文件写入，处理改向与取消，再打开原 JSONL 继续；另外验证两个 worker 共用安装的 Skill／扩展／真实 stdio MCP、按需读 Skill、扩展命令和资源清理。TUI 行为测试使用真实 Pi 组件、虚拟终端和受控执行器，低频时间跨度用注入时钟验证。**这些证明工程接线与交互行为，不证明模型会正确规划、自然主动交流或完成真实任务。** 最新验证结果见开发实施指南的当前进度；真实模型任务对照尚未执行。

Pi 组件 TUI、共享目录执行、统一会话消息与下一轮排队已经接通；旧副本能力仅保留历史兼容。配置真实服务后进行 3—5 个直接 Pi／主 Agent 委托对照，再依据问题调整并接一个主记忆候选和薄 Web 界面，不提前搭建扩展平台。
