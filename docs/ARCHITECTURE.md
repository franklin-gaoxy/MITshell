# 架构与替换边界

[P8 设计方案](P8_AI_CONTROL.md) 规划了 MCP 和 CLI 共用的本机控制接口、共享终端读写边界和运行状态。以下记录当前实现。

## 当前实现

```text
App.vue → components · xterm.js / CodeMirror / Pinia 工作区
    ↓  composables/useShell、useMenus、useCommands、useSSH
    ↓  交互意图
core/keys.ts    core/settings.ts    core/workspace.ts
    ↓
core/delivery.ts → core/send.ts →  Transport.send(Input)  →  Receipt
                     └─ adapters/host.ts → Wails Bridge → Go session.Manager → SSH PTY
```

应用以 Windows 桌面为首个目标。Vue 负责界面，xterm.js 处理终端控制序列，CodeMirror 6 管理文本编辑与撤销栈。终端和编辑器对象由视图管理，不进入可序列化的 Pinia 状态。窗口生命周期由宿主管理。当前 Go 入口仅在 desktop 构建标签下编译。Go 单测可在没有前端产物时执行。

## SFTP 通道

files 动作通过 useShell 锁定当前运行 ID，FileDialog 仅调用 FilePort。桌面 Bridge 的 ListRemote、TransferFile、TransferFolder、ChangeRemote、BatchRemote、CancelTransfer 共用窗口级 transferSlot，原生文件选择器决定本地路径。文件字节不经过 WebView、命令分发、终端编码和日志。进度事件 sftp-progress 只带会话 ID 和字节计数。

internal/session/transfer.go 的 withFiles 在已认证 ssh.Client 上为每次操作打开独立子通道，使用 github.com/pkg/sftp。传输分块核对长度和关闭结果，先写随机 .part，成功后改名。远端使用普通 SFTP Rename，本地 Windows 用 MoveFile，均禁止覆盖。用户取消或断线可能留下临时文件。MCP 未新增文件权限。

useFileSelection 按名称和锚点管理选区。FileDialog 提交当前目录和名称、类型快照，file_batch.go 在同一个 SFTP 通道内检查路径和类型，复用单项下载、目录传输和移动实现。删除要求 confirmed，递归时使用 Lstat，遇到子链接只删链接。按项汇总完成数、失败原因和取消状态，部分完成不自动重试。

folders.go 中 TransferFolder 每次任务只开一个 SFTP 通道，预先枚举相对路径、检查名称并计算字节总数。本机使用 os.Root 限定递归范围，逐个复制普通文件，复用传输缓冲区。目录以随机 .part 名称写入，完成后才改名。file_actions.go 中 ChangeRemote 仅接受 mkdir、rename 和 move，移动目标先规范化，再排除重名、自身或后代目录。

## 后端替换约定

| 边界 | 当前 | 后续 |
| --- | --- | --- |
| 终端写入 | TS Transport 与 Go session.Transport，共用 [样例](../contracts/input.v1.json) | 新增 Go SSH 或 Rust 适配器，业务组件只依赖接口 |
| 宿主 | createHost 提供 transport、name、fullscreen | 单列 WindowPort、ClipboardPort 与管理独立窗口的能力标记 |
| 设置 | resolveSettings 和 PreferencesPort.load/save | 按 profileId 读写覆盖项 |
| 连接 | 预览初始两个 ID，新增会话使用递增 ID | SessionPort.open/duplicate/resize/close/subscribe，输出流与回执分离 |
| [AI 自动化](AI_TOOLS.md) | 本地 MCP stdio → internal/automation.Service → prefs.Store 或独立 SSH exec，无需 WebView | 配置共用 revision 和文件锁。桌面在线元数据由 active 目录下的临时文件及进程锁标识。独立 SSH 默认用 known_hosts，saved 模式复用 GUI 的凭据与主机指纹 |
| 敏感数据 | 无凭据 | 仅后端持凭据，前端接触凭据引用和授权结果 |

切换步骤为实现等价的输入、输出、错误和窗口行为，注册到 createHost，跑共享样例及路由测试，再做单窗与两窗冒烟。只有宿主适配器和构建入口可依赖具体绑定。真实桌面桥不可用时，正式版须明确报错，禁止自动把真实连接伪装成回显。前端 fixtures 和 Go Echo 仅在离线测试中加载。

## 对象寿命与所有权

- 每个窗口一个 useCommands，维护一次性选择与内存历史。ComposePane 保留每个会话及共享文档的 EditorState，快照中的原文、选区与目标在确认期间固定。只有保存的会话属性、命令定义与界面偏好进入 PreferencesPort。createDelivery 包装统一队列，在发出与接收时检查存活，逐目标核对回执。

- profileId 是保存的连接配置。另存仅复制非敏感配置和用户明确允许的引用。sessionId 是一次独立运行的会话。复制当前会话打开新 Shell，独立光标、日志、转码器、草稿与滚动记录。
- windowId 表示系统顶层窗口，paneId 表示分屏区域。每个区域有一组标签和活动标签。每个终端只由一个区域持有。移动标签迁移所属关系，不重新连接。焦点从编辑器切到菜单时保留最近的终端目标。P2.5 用 Session.pane 表示窗格位置，groups 派生组内标签，panes 保存各格的可见会话 ID。位置仅用于布局。SplitPane 按运行会话 ID 保留外层节点，TerminalTabs 可随显示状态切换，TerminalView 仅在关闭会话或窗口时释放。
- 每个连接代次有独立标识。断线或关闭后，停止接收新输入，取消未确认请求，清理监听、计时器、流、文件和终端；旧代次到达的输出直接丢弃。共享连接仅最后一个通道关闭时释放。
- 全屏只是展示状态。层级按窗口 → 拆分树 → 窗格 → 标签 → 运行会话组织，不能用布尔 split 长期代替布局树。持久化仅保存布局和配置引用，启动后不得自动重放命令。

## P5 编码与显示

internal/session/charset.go 使用 x/text 的编码器与独立流式读取器，按 PTY 隔离。前端 core/display.ts 解析显示覆盖及宽字符列，useHighlights 只给当前视口注册 xterm 装饰。FindBar 使用 @xterm/addon-search，关闭时释放搜索实例。MCP 输出协议不变。

## P6 输出与可靠性

session.Manager 在每个连接上仅允许一个 Read，最多 32 KiB。xterm 消费回调再拉下一块。io.Pipe 无额外排队，SSH 通道自身的流量控制限制未消费数据。原始日志在解码前截取，文本日志在解码后写入，每个连接独立同步写盘，慢盘会降低该会话读取速度。写入或轮转失败通过 log-failed 事件通知并停记。发送队列按目标分别计算未完成请求与 UTF-8 字节。

## 输出与性能设计（P4 起）

每会话单独接收 SSH 字节，原始日志按需分流，流式解码后按序分批发给终端。接收队列设置字节上限和高低水位。xterm.write 的处理回调发消费确认。达到上限时压低对应连接的读取速度，避免阻塞其他会话。日志写满或失败单独报告。终端尺寸变化去抖后发送有效行列，隐藏的零尺寸不传到远端。

不得把输出正文放进响应式状态或每个字符触发整页更新。先用可控本地流测试高输出、中断、切焦点和关窗，再在授权设备上验证。P0 的逐次回显只用于交互试验。

## 批量会话保存

撰写跨窗口路由由 [internal/compose](../internal/compose/hub.go) 负责。每进程一个本机命名管道，限制当前用户，双方核对进程、Windows 会话、用户与可执行文件路径。活动文件仅补充进程号与临时会话 ID，不写正文。MCP 不能使用撰写通道，来自其他窗口的撰写输入会先通知目标窗口暂停 AI。见[发送协议](PROTOCOL.md)。

`internal/prefs/ai.go` 定义桌面权限，独立 SSH 将其与本机策略取交集。共享终端每次请求通过独立只读快照检查权限，避免改动设置编辑器的版本号。`internal/prefs/audit.go` 只接收动作代号、结果和需要计算指纹的引用，使用跨进程文件锁串行写入。MCP 端记录调用，桌面端补充共享状态、接管和任务结束事件。

共享终端通过独立的 Windows 命名管道工作。`internal/compose/control_windows.go` 检查用户、登录会话及同目录程序，`control_desktop.go` 以一次性请求号将请求交到拥有该终端的 WebView。`useAI.ts` 校验开关、标签权限、客户端、人工输入和连接状态，`useSSH.ts` 将唯一 PTY 读取流同时提供给 xterm 和 `aiTerminal.ts`。后者解析本次命令的随机 OSC 标记，分别缓存终端增量和命令输出。共享执行经原发送队列绑定单个连接 ID，禁止广播和重试。

桌面与 MCP 共用 internal/prefs.OpenLocation 和 NewDirectoryStore。location.go 管目录切换和进程锁，sessions.go 的 Migrate、expand、saveTree 负责 v3 迁移、目录读取、临时目录交换及备份。对外仍提供 profiles 和 sessionFolders 两个内存字段，普通偏好写入不重建未变更的目录。revision 和目录摘要防止覆盖其他窗口或文件系统修改。设置和目录分别替换，断电中断时应先核对 Sessions、Sessions.bak 与设置备份。测试见 internal/prefs/directory_test.go。

internal/secrets/keys.go 在宿主生成或导入密钥，DPAPI 加密后保存。storage_desktop.go 仅向界面提供公钥元数据。session.Manager.KeyAuth 将 managed: 引用交给 Store.Signer 解密签名，兼容原有本地私钥路径。批量密钥会话直接走普通保存，密码批次使用独立凭据接口。测试见 keys_desktop_test.go、frontend/tests/toolbar.test.ts。

会话窗口由 useCatalogSelection 按原行键和可见排序维护选区，core/catalog.ts 从 profiles 与 sessionFolders 计算目录。useCatalogActions 通过 useSSH.save 提交整批设置。会话改名、移动或删除时，Bridge.SaveCatalogPreferences 将来源和目标标识传给 internal/secrets.Store.UpdateCatalog，在原凭据文件锁内迁移或删除密文，拒绝覆盖既有目标，配置写入失败时回滚。两个文件间仍有异常断电窗口。复制粘贴只传公开字段。

core/actions.ts 通过 tabActions 定义标签编号动作，useShell.run 按当前窗格显示顺序解析到会话 ID 后调用 activate。useSSH.dial 在连接成功后、解除弹窗锁前调用 saveLogin，核对保存的会话和端点，再按用户选择保存本次认证方式。回归见 frontend/tests/toolbar.test.ts 与 preferences.test.ts。

批量登录由 SSHManager 按选区快照串行驱动 useSSH，保留管理器，连接成功后用最新标签 ID 定位下一标签。跳过或切换目标时清除本次凭据与指纹，不复用当前连接。

frontend/src/core/batchSessions.ts 生成预览和新增配置，SSHManager 经 useSSH.save 与 PreferencesPort 复用全局校验。桌面适配器将新增数量、全局配置和密码分开传给 Bridge.SaveBatchPreferences。宿主只为末尾新增条目建立凭据，不调用 SSH 传输接口。

internal/secrets.Store.CreatePasswords 在凭据文件锁内检查冲突，逐条用系统保护器加密后一次写入，再调用带版本检查的 prefs.Save。设置提交报错时撤销本批凭据。两个文件各自原子替换，进程在两次替换之间意外终止可能遗留孤立凭据，后续创建会拒绝覆盖。Windows 离线集成测试用 `go test -tags desktop,production . -run TestDesktopBatchPreferences`。

## 安全要求

首连显示算法和指纹供用户核验，确认后按主机和端口记录，密钥变化默认阻断。明文凭据不入 JSON、调试输出、历史或仓库。仅允许本地应用页面使用最小化宿主接口，终端文本不可作为 HTML。剪贴板写入、外部链接和文件访问单列权限。会话日志默认关闭，原始日志也可能包含远端回显的秘密。
