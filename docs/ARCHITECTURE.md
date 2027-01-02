# 架构与替换边界

[MCP 使用说明](AI_TOOLS.md) 描述已交付的控制接口和授权范围。独立 CLI 拟采用按需启动的本机宿主，详见 [CLI 设计与验收草案](CLI.md)。当前 MCP 仍按进程隔离。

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

## Windows 独立对话框

[桌面适配](../dialogs_desktop_windows.go) 集中处理 Wails 2.17.4 的内部窗口与 Chromium 字段，升级 Wails 或 go-webview2 时需复核字段、接口和 Windows 实测。每个主窗口进程在自己的 UI 线程上管理一组 Win32 顶层窗口，主窗口持有所有权。宿主只将已登记的单次窗口标识和 `about:blank` 关联到新控制器，限制子窗口导航，不在子窗口重复注入 Bridge。

[前端适配](../frontend/src/adapters/dialogWindow.ts) 先将兼容模式下的空白子窗口初始化为 HTML 标准模式，再同步主界面样式，确保表格使用正常的字体继承规则。DialogFrame 通过 Vue Teleport 移动同一份表单。原组件继续管理状态、校验与取消。系统关闭经 `dialog-cancel` 回到对应组件，卸载时释放控制器并恢复下一层。宿主接口不匹配或创建失败时保留应用内对话框。

## SFTP 通道

files 动作锁定原会话。FileDialog 通过 FilePort 调用 transfer_desktop.go，普通传输和创建工作副本共用窗口级 transferSlot。Gate 在分块边界等待恢复，取消上下文也能解除等待。ListLocalPlaces 只查询 Windows 位置和驱动器元数据。前端选择「此电脑」时清空当前传输目标，选中实际路径后仍调用 ListLocal 获取新令牌。LocalView 接受主目录、用户输入的本机绝对路径、原生目录选择结果和已列出的子目录。前端可展示本地目录路径，双栏传输只提交浏览令牌和单项名称。宿主复查目录、会话、类型和文件身份。文件字节不经过 WebView、命令分发或终端日志。双栏 sftp-progress 带会话、已传字节、总字节和任务 ID。

internal/transfer/transfer.go 的 withFiles 在已认证 ssh.Client 上为每次操作打开独立子通道，使用 github.com/pkg/sftp。传输分块核对长度和关闭结果，先写随机 .part，成功后改名。远端使用普通 SFTP Rename，本地 Windows 用 MoveFile，均禁止覆盖。用户取消或断线可能留下临时文件。MCP 未新增文件权限。

远程编辑由 editor_desktop.go 在原会话下独立监听，编辑器由宿主解析，前端只传预设标识，不接受命令文本。internal/transfer/editor.go 记录 SHA-256、修改时间、权限和属主。回传先独占写入同目录临时文件并校验，复核原件，移动原件到随机备份并再核对后用普通 Rename 发布。失败时尝试恢复，目标被重新创建时禁止覆盖。发布涉及多次远程操作，原路径会短暂无文件。SFTP 无跨客户端事务锁，断线可能留下 .part 和 .part.original，需核对后恢复。避免用于持续写入、硬链接或依赖扩展属性的文件。

两栏各自用 useFileSelection 管理选区。useDualTransfer 冻结目录和项目顺序，useTransferQueue 管理计时、进度和取消。单次只操作一项。FileDialog 提交当前目录和名称、类型快照，file_batch.go 在同一个 SFTP 通道内检查路径和类型，复用单项下载、目录传输和移动实现。删除要求 confirmed，递归时使用 Lstat，遇到子链接只删链接。按项汇总完成数、失败原因和取消状态，部分完成不自动重试。

folders.go 中 TransferFolder 每次任务只开一个 SFTP 通道，预先枚举相对路径、检查名称并计算字节总数。本机使用 os.Root 限定递归范围，逐个复制普通文件，复用传输缓冲区。目录以随机 .part 名称写入，完成后才改名。file_actions.go 中 ChangeRemote 仅接受 mkdir、rename 和 move，移动目标先规范化，再排除重名、自身或后代目录。

## 后端替换约定

| 边界 | 当前 | 后续 |
| --- | --- | --- |
| 终端写入 | TS Transport 与 Go session.Transport，共用 [样例](../contracts/input.v1.json) | 新增 Go SSH 或 Rust 适配器，业务组件只依赖接口 |
| 宿主 | createHost 提供 transport、name、fullscreen | 单列 WindowPort、ClipboardPort 与管理独立窗口的能力标记 |
| 设置 | resolveSettings 和 PreferencesPort.load/save | 按 profileId 读写覆盖项 |
| 连接 | 预览初始两个 ID，新增会话使用递增 ID | SessionPort.open/duplicate/resize/close/subscribe，输出流与回执分离 |
| [AI 自动化](AI_TOOLS.md) | [本地 MCP 入口](../mcp/main.go) → [工具注册](../mcp/server/server.go) → [Service.invoke](../internal/automation/dispatch.go) → prefs.Store 或独立 SSH exec，无需 WebView | 配置共用 revision 和文件锁。桌面在线元数据由 active 目录下的临时文件及进程锁标识。无参数模式独立 SSH 复用 GUI 的凭据与主机指纹 |
| 敏感数据 | 无凭据 | 仅后端持凭据，前端接触凭据引用和授权结果 |

切换步骤为实现等价的输入、输出、错误和窗口行为，注册到 createHost，跑共享样例及路由测试，再做单窗与两窗冒烟。只有宿主适配器和构建入口可依赖具体绑定。真实桌面桥不可用时，正式版须明确报错，禁止自动把真实连接伪装成回显。前端 fixtures 和 Go Echo 仅在离线测试中加载。

## 对象寿命与所有权

- 每个窗口一个 useCommands，维护一次性选择与内存历史。ComposePane 保留每个会话及共享文档的 EditorState，快照中的原文、选区与目标在确认期间固定。只有保存的会话属性、命令定义与界面偏好进入 PreferencesPort。createDelivery 包装统一队列，在发出与接收时检查存活，逐目标核对回执。

- profileId 是保存的连接配置。另存仅复制非敏感配置和用户明确允许的引用。sessionId 是一次独立运行的会话。复制当前会话打开新 Shell，独立光标、日志、转码器与滚动记录。撰写默认共用窗口级文档，关闭共享后按会话保存独立的内存草稿。
- windowId 表示系统顶层窗口，paneId 表示分屏区域。每个区域有一组标签和活动标签。每个终端只由一个区域持有。移动标签迁移所属关系，不重新连接。焦点从编辑器切到菜单时保留最近的终端目标。用 Session.pane 表示窗格位置，groups 派生组内标签，panes 保存各格的可见会话 ID。位置仅用于布局。SplitPane 按运行会话 ID 保留外层节点，TerminalTabs 可随显示状态切换，TerminalView 仅在关闭会话或窗口时释放。
- 每个连接代次有独立标识。断线或关闭后，停止接收新输入，取消未确认请求，清理监听、计时器、流、文件和终端；旧代次到达的输出直接丢弃。共享连接仅最后一个通道关闭时释放。
- 全屏只是展示状态。层级按窗口 → 拆分树 → 窗格 → 标签 → 运行会话组织，不能用布尔 split 长期代替布局树。持久化仅保存布局和配置引用，启动后不得自动重放命令。

## 编码与显示

internal/session/charset.go 使用 x/text 的编码器与独立流式读取器，按 PTY 隔离。前端 core/display.ts 解析显示覆盖及宽字符列，useHighlights 只给当前视口注册 xterm 装饰。FindBar 使用 @xterm/addon-search，关闭时释放搜索实例。MCP 输出协议不变。

## 输出与可靠性

session.Manager 在每个连接上仅允许一个 Read，最多 32 KiB。xterm 消费回调再拉下一块。io.Pipe 无额外排队，SSH 通道自身的流量控制限制未消费数据。会话日志配置只在桌面端使用，MCP 会话详情不公开本机日志路径。useSSH 在核验指纹后、挂载终端前按会话选项调用 StartLog，手动记录和自动记录共用同一记录器。原始日志在解码前截取，文本日志在解码后写入，每个连接独立同步写盘，慢盘会降低该会话读取速度。写入或轮转失败通过 log-failed 事件通知并停记。发送队列按目标分别计算未完成请求与 UTF-8 字节。

终端尺寸变化去抖后发送有效行列，隐藏的零尺寸不传到远端。不得把输出正文放进响应式状态或每个字符触发整页更新。高输出、中断、切换焦点和关窗优先使用可控的本地流测试。

## 批量会话保存

撰写跨窗口路由由 [internal/compose](../internal/compose/hub.go) 负责。每进程一个本机命名管道，限制当前用户，双方核对进程、Windows 会话、用户与可执行文件路径。活动文件仅补充进程号与临时会话 ID，不写正文。MCP 不能使用撰写通道，来自其他窗口的撰写输入会先通知目标窗口暂停 AI。见[发送协议](PROTOCOL.md)。

`internal/prefs/ai.go` 定义桌面权限，MCP 入口使用 FromSettings，按具体会话和逐行命令生成后台授权。配置变更必须通过人工确认和版本检查。旧授权文件不会授予新权限。共享终端每次请求通过独立只读快照检查权限和默认超时，避免改动设置编辑器的版本号。`useAI.ts` 在启动时检查持续许可，按策略变化中断超出授权的 `SharedTask` 并撤销共享，长轮询返回前再次核对原共享对象。`internal/prefs/audit.go` 只接收动作代号、结果和需要计算指纹的引用，使用跨进程文件锁串行写入。MCP 端记录调用，桌面端补充共享状态、接管和任务结束事件。

共享终端通过独立的 Windows 命名管道工作。`internal/compose/control_windows.go` 检查用户、登录会话及同目录程序，`control_desktop.go` 以一次性请求号将请求交到拥有该终端的 WebView。`useAI.ts` 校验开关、标签权限、客户端、人工输入和连接状态，`useSSH.ts` 将唯一 PTY 读取流同时提供给 xterm 和 `aiTerminal.ts`。后者解析本次命令的随机 OSC 标记，分别缓存终端增量和命令输出。共享执行经原发送队列绑定单个连接 ID，禁止广播和重试。

桌面与 MCP 共用 internal/prefs.OpenLocation 和 NewDirectoryStore。location.go 管目录切换和进程锁，sessions.go 的 Migrate、expand、saveTree 负责 v3 迁移、目录读取、临时目录交换及备份。对外仍提供 profiles 和 sessionFolders 两个内存字段，普通偏好写入不重建未变更的目录。revision 和目录摘要防止覆盖其他窗口或文件系统修改。设置和目录分别替换，断电中断时应先核对 Sessions、Sessions.bak 与设置备份。测试见 internal/prefs/directory_test.go。

单会话属性通过 Bridge.SaveSessionPassword 单独提交密码。凭据库在同一把锁内处理新建、覆盖或改名，若偏好保存冲突则还原凭据。编辑器不读取旧密码。默认模板不接受密码和密钥。

SSH 保活通过独立的全局请求发送，生命周期随当前连接结束。TCP 选项在拨号时应用。空闲文本由 core/keepAlive.ts 按运行 ID 计时，经 createDelivery 和 createDispatcher 发送，来源为 `keepalive`，不追加回车。排队期间有新活动或断开时取消本次发送。

internal/secrets/keys.go 在宿主生成或导入密钥，DPAPI 加密后保存。storage_desktop.go 的密钥列表仅向界面提供公钥元数据。ExportKey 通过系统另存为对话框取得路径，在宿主核对密钥标识后用独立口令生成 OpenSSH 加密文件，排他创建，私钥明文不经过前端。session.Manager.KeyAuth 将 managed: 引用交给 Store.Signer 解密签名，兼容原有本地私钥路径。批量密钥会话直接走普通保存，密码批次使用独立凭据接口。测试见 keys_desktop_test.go、frontend/tests/toolbar.test.ts。

会话窗口由 useCatalogSelection 按原行键和可见排序维护选区，core/catalog.ts 从 profiles 与 sessionFolders 计算目录。useCatalogActions 通过 useSSH.save 提交整批设置。会话改名、移动或删除时，Bridge.SaveCatalogPreferences 将来源和目标标识传给 internal/secrets.Store.UpdateCatalog，在原凭据文件锁内迁移或删除密文，拒绝覆盖既有目标，配置写入失败时回滚。两个文件间仍有异常断电窗口。复制粘贴只传公开字段。

core/actions.ts 通过 tabActions 定义标签编号动作，useShell.run 按当前窗格显示顺序解析到会话 ID 后调用 activate。useSSH.dial 在连接成功后、解除弹窗锁前调用 saveLogin，核对保存的会话和端点，再按用户选择保存本次认证方式。回归见 frontend/tests/toolbar.test.ts 与 preferences.test.ts。

批量登录由 SSHManager 按选区快照串行驱动 useSSH，保留管理器，连接成功后用最新标签 ID 定位下一标签。跳过或切换目标时清除本次凭据与指纹，不复用当前连接。

frontend/src/core/batchSessions.ts 生成预览和新增配置，SSHManager 经 useSSH.save 与 PreferencesPort 复用全局校验。桌面适配器将新增数量、全局配置和密码分开传给 Bridge.SaveBatchPreferences。宿主只为末尾新增条目建立凭据，不调用 SSH 传输接口。

internal/secrets.Store.CreatePasswords 在凭据文件锁内检查冲突，逐条用系统保护器加密后一次写入，再调用带版本检查的 prefs.Save。设置提交报错时撤销本批凭据。两个文件各自原子替换，进程在两次替换之间意外终止可能遗留孤立凭据，后续创建会拒绝覆盖。Windows 离线集成测试用 `go test -tags desktop,production . -run TestDesktopBatchPreferences`。

## 安全要求

首连显示算法和指纹供用户核验，确认后按主机和端口记录，密钥变化默认阻断。明文凭据不入 JSON、调试输出、历史或仓库。仅允许本地应用页面使用最小化宿主接口，终端文本不可作为 HTML。剪贴板写入、外部链接和文件访问单列权限。会话日志默认关闭，原始日志也可能包含远端回显的秘密。
