# MITshell 界面规范

采用紧凑的 Windows 桌面工具布局，优先保留终端面积。保留 MITshell 名称、Logo、原生窗口标题栏。菜单栏以“文件”开头，左侧不再重复显示 Logo。品牌标识只维护根目录 `logo.svg`，界面直接引用，`scripts/icon.mjs` 和 `scripts/icon.rc` 负责 Windows 多尺寸资源。未经用户确认，不得更换整体视觉风格。视觉验收与自动化测试分开记录。

桌面对话框使用 Windows 系统标题栏、图标和缩放边框。DialogFrame 经 Teleport 挂载，外框尺寸使用公共样式，避免依赖调用组件的 scoped 属性。内容填满客户区，跟随主界面的风格和配色。浏览器预览和原生宿主不可用时，保留应用内可拖动标题栏。

## 验收方式

- 优先对照用户提供的截图和反馈。按相同缩放与面板状态检查单窗、分屏、菜单、列表、属性及底部停靠区。排除系统任务栏和输入法浮窗，原图和实际连接信息不入库。
- 仅展示已有行为。省去尚无用途的链接行、连接管理与脚本按钮。地址框为 SSH 会话选择器，标签上的绿点表示已连接，红点表示断开，无 SSH 连接时不展示安全锁、远端地址、流量或延迟。

## 尺寸与控件

参数统一由 [variables.css](../frontend/src/styles/variables.css) 提供。下表均为逻辑 CSS px，系统与 WebView2 负责缩放。不得给应用整体再做缩放。

| 对象 | 规范 |
| --- | --- |
| 字体 | Segoe UI、Microsoft YaHei UI、Microsoft YaHei，常规 12，状态栏 11。撰写 Consolas 13，终端默认 Consolas 16，行高系数默认 1.04，已保存字号优先 |
| 外框 | 默认纯白 #fff，输入底 #fff，文字 #0b0c10，次要文字 #515761，细线 #cdd2d7，边框 #9198a1 |
| 状态 | 焦点 #0078d4，悬停 #e0effc，按下 #b6daf8，选中 #cbe6fc，禁用 #878e97。关闭按钮悬停红底，键盘焦点可见 |
| 顶部 | 菜单 24、工具栏 34、地址栏 27、标签栏 28。默认合计 113，不含系统标题栏。矮窗压缩至 24、29、26、26 |
| 标签 | 标准宽 146.5，白底、连接状态圆点（绿为已连接、红为已断开）、编号、名称、关闭按钮。编号对应当前窗格的 Alt+1～9 和 Alt+0，可在快捷键设置中修改。当前格蓝底 #45a8ef，其他格选中项灰底 #a0a7ad。下沿 2，拖动分隔条 4。按住标签拖到窗格边缘可拆分到相邻新窗格 |
| 底部 | 快速命令 30，撰写默认 110、矮窗 72、最小 60，标题 24，状态栏 21。默认显示快速命令、折叠撰写 |
| 顶部折叠 | 图标工具栏右端固定箭头，默认折叠文字菜单和地址栏，窄窗仍可切换。固定模式禁用箭头，Alt 临时菜单覆盖工具栏，不改变终端尺寸 |
| 文件传输 | FileDialog 初始外框按主窗口内容区 96% 宽、94% 高测量，独立窗口扣除应用内标题栏后填满客户区。使用紧凑工具条、左右等宽目录和下方传输记录。活动端蓝底白字，另一端用界面正文色和对比底色。双栏路径均可输入。本地地址栏内右侧为下拉箭头，列表对齐地址框，常用位置带图标，盘符在「此电脑」下缩进并显示卷标。超出高度时滚动。列表共用 FileList，表头固定，远端非根目录在表头下固定一行带文件夹图标的 `..`，名称与图标同一行，列宽不足时优先保留文件名。TransferQueue 按项显示进度和速度，右键行控制队列，日志页查看详情。远程编辑和同步管理使用独立紧凑对话框。 |
| 图标和按钮 | 16×16 原创 SVG 细线图标，工具按钮 24×24，常规间距 4、8，边框 1。工具组之间用分隔线。标题提示从动作表和实际键位生成。对话框按钮高 27，主操作蓝边 |
| 菜单 | 文件、编辑、查看、工具、选项卡、窗口、帮助、风格。下拉与右键共用直角菜单，22.5 高菜单行，左侧图标或勾选列、右侧快捷键、分隔线。禁用项保留位置，弹出时向视口内收边 |
| 对话框 | 白色标题行高 31、纯白工作区、细边框、轻阴影。设置 796×566，左分类、中间分组、右侧确认取消。随窗口缩小，内容可滚动。发送确认以纯文本预览，默认取消 |
| 会话管理器侧边栏 | [SessionSidebar.vue](../frontend/src/components/session/SessionSidebar.vue) 停靠在顶部工具区和底部状态栏之间，标题行提供打开会话对话框和隐藏侧边栏按钮。搜索框下方为带缩进的目录树，使用现有文件夹图标和 MITshell 标识。底部两列表格显示选中项，短窗口内独立滚动。默认宽 260 像素，右边缘拖动范围为 180 至 600 像素，最多占窗口一半 |
| 会话管理器 | 默认纯白底色。会话窗口优先用 Microsoft YaHei UI，表头与数据行均继承界面字号和常规字重。常规缩放样式下字号 12、表头高 20、行高 19，低 DPI 下分别为 14、22、21。会话列表初始尺寸上限为 960×670，上方工具栏、搜索和路径，中央七列表格，下方启动开关和操作按钮。「新建」后依次为「批量新建」「新建文件夹」。路径旁显示选中数量。选中行沿用列表选中色，多选菜单标明批量操作。BatchProperties.vue 左侧逐项勾选，右侧编辑值，未选字段变灰。BatchSessionDialog.vue 上半部填写范围和公共登录信息，下半部用三列表格预览，底部确认按钮显示新增数量。复制与粘贴按钮相邻，路径旁显示复制状态。SessionCatalog.vue 负责列表操作，CatalogMenu.vue 在会话对话框内展示右键菜单，使用公共 dropdown 样式 |
| 会话属性 | 最大 815×710，左侧为可折叠的类别树，中间是白色页标题和分组表单，右侧纵排确定、连接、取消。矮窗滚动中栏，窄窗操作按钮移到底部。只展示已支持的 SSH 功能 |
| 终端 | 配色以 core/settings.ts 的 themes 为基础，叠加会话级颜色，终端边缘继承对应背景。默认 XTerm 黑底、白字、绿色闪烁光标。纯白白底深色字、蓝色块光标，夜间黑底白字、绿色块光标，Xshell 为黑底白字、绿色光标，普通蓝 #2087FF，亮蓝和扩展色 33 对照用户目录截图取 #50BEFF，普通窗口使用 14 宽的 xterm 滚动条。全屏移除滚动条、背景轨道与占位，保留历史和滚轮。夜间与纸面均不改变外框、编辑器或弹窗 |

## 风格

以上尺寸和颜色以默认风格为基准。浅色和深色保持布局、字号和 MITshell 标识，统一作用于菜单、工具栏、输入、会话框、设置、快捷命令、标签、撰写区与状态栏。内置 xshell 配色用于浅色界面。菜单栏、工具栏、地址栏和列表白底黑字，标签栏、状态栏等其余区域浅灰，非活动标签白色，活动标签蓝底白字，未指定终端配色时使用 Xshell 终端配色。快速命令原文字颜色与背景对比过低时显示为正文色，配置保持原值。终端的内容、选区和光标优先使用单独选定的终端方案，缺省跟随界面明暗。调色窗口使用局部预览。

## 缩放与对照

- 上表适用于 125% 和 150% 的常规窗口。100%（不高于 1.1 dppx）使用 14 号界面字、13 号状态字、18 号图标、27 号按钮、168×32 标签。窗口高度不超过 570 时优先压缩工具区。
- 截图对照用浏览器客户区 1534×801、模拟 125%，输出约 1918×1001。以用户图 6 和图 5 为参照，预览在默认字号下，单窗带快速命令为 171 列 30 行，左右分屏带撰写、隐藏快速命令时每格 84 列 26 行。实际行列由 FitAddon 测量，禁止硬编码或改写用户偏好。
- 工具栏前六项依次为新建、文件夹、断链、连接、显示器加齿轮、放大镜。禁用图标保留悬停说明。属性箭头与主按钮分开响应，菜单从主按钮左下角展开，按当前会话、默认会话、分组、未分组的顺序排列。工具组箭头使用 CommandMenu 和已有动作。原会话提示栏已删除，新建 SSH 会话与打开会话管理器由工具栏和标签栏「＋」承担。状态栏以当前 xterm 实例为准，按行、列显示光标，切换目标时解绑旧监听。CAP 和 NUM 随窗口按键事件刷新。

## 布局与行为

- 客户区优先留给终端。每格标签独立横滚，长名称省略，活动项自动可见，窄格隐藏上一个和下一个按钮并保留下拉。主窗口最小 760×460，低高度多格保留可滚动空间。隐藏的栏与未接入的停靠区不占空间。
- 启动时默认打开 SSH 会话管理器，首个终端在连接成功后创建。每个可见分屏有自己的标签、加号、切换与下拉。组内切换、复制或关闭不得重排其他分屏。分屏调整只改可见 ID、顺序、权重和方向。终端按稳定会话 ID 挂载。F11 隐藏全部外框，退出恢复原目标及焦点。
- 空白撰写栏使用 CodeMirror 的灰色占位提示，显示实际发送键和 Ctrl+Enter 换行。输入后提示消失，不占额外行。撰写采用贴边停靠布局，获得焦点时标题变蓝，右侧显示目标名和稳定地址，左侧窄栏发送。折叠不销毁编辑器。标题行内放置选区、目标、历史与暂停记录操作。快速命令维持单行，左端管理与分组，中间按钮横向滚动，右端跨组搜索。管理器用原 DialogFrame、列表和属性编辑区。
- 禁止网页卡片、胶囊标签、聊天输入区、装饰性标题、大渐变、重阴影及 Emoji 功能图标。保留菜单文字入口。未来面板沿用本规范，增加交互时同步更新[交互说明](INTERACTION.md)和针对性测试。

## 显示控件

默认属性和会话属性共用「外观」页。上方为 ANSI 文本预览，下方依次为配色、字体与光标。子页「突出」提供选择框和浏览按钮。工具菜单的 HighlightManager.vue 沿用上方集合、下方三列规则表、右侧纵向操作按钮的布局，HighlightRuleDialog.vue 显示关键字、选项和效果预览。匹配规则在 core/highlights.ts，渲染在 composables/useHighlights.ts，正则经 highlight.worker.ts 隔离。

终端右上角查找条沿用浅灰控件，可用 Esc 关闭。配色仅影响所选终端及其边缘。显示字段共用 components/terminal/DisplayFields.vue。状态栏的字符集取自当前会话。

## 身份验证与保持活动状态

SessionAuthFields.vue 在「连接」和「用户身份验证」中复用密码框、保存复选框和用户密钥列表。密码输入框不回显已保存值。选择用户密钥后隐藏密码框。KeepAliveFields.vue 位于「连接 → 保持活动状态」，使用独立的 SSH 消息、空闲字符串和 TCP 复选框，关联的输入框随开关禁用或启用。

## 日志控件

工具菜单的密钥管理使用 components/session/KeyManager.vue，列表按名称、类型、指纹三列展示，下方只读公钥与复制按钮。工具栏提供创建、导入与导出私钥。导出页显示所选密钥名称、指纹、两个口令框和「另存为…」，成功后在列表上方显示保存位置。会话属性、批量新建和 SSH 登录通过 KeySelect.vue 共用下拉框、导入与管理入口。SettingsDialog.vue 的数据目录页列出当前和下次启动路径，默认复制到空目录，复用已有目录需明确勾选。

会话属性和默认会话属性共用 SessionLogFields.vue，位于「高级 → 日志记录」。沿用属性页双列标签与输入框。日志文件区包含启动开关、目录选择和恢复、命名预览、格式及分卷大小。时间戳区显示格式与只读预览，原始字节模式禁用该区。下方列出模板变量。

会话日志沿用 DialogFrame，位于文件和标签右键菜单，状态栏按钮可重新进入。入口在 components/session/LogDialog.vue 和 composables/useLogs.ts。

## 功能索引

以下路径相对 frontend/src。先找对应入口，避免整页重写。

| 区域 | 入口与边界 |
| --- | --- |
| 主窗口 | App.vue 组装各区，workspace 下 left / right 插槽预留停靠区。components/layout 下 MenuBar、ToolBar、AddressBar、StatusBar 管理主菜单、工具组、地址与会话提示、底部状态 |
| 菜单与动作 | core/actions.ts 的 actionTable，core/keys.ts 的 resolveKey 和 menuMnemonic，composables/useMenus.ts 的 showMenu、handleKey、select。composables/useShell.ts 的 run 负责统一动作，deliver 经 core/delivery.ts 对接 createDispatcher |
| 分屏与终端 | core/workspace.ts 的 groups、focus、open、split、close 按 ID 管理。components/terminal/SplitPane.vue 保留会话外层节点，TerminalTabs.vue 控制组内切换，TerminalView.vue 的 refit 只适配可见尺寸 |
| 终端输入法 | components/terminal/TerminalView.vue 在 term.open 后调用同目录 terminalIme.ts 的 bindTerminalIme。观察该实例的 Shift 与直接上屏事件，未被 xterm 处理的字母经 term.input → onData → 统一发送入口。回归用例见 frontend/tests/terminalIme.test.ts |
| 会话与命令 | components/session/SSHManager.vue 协调 SessionCatalog.vue、SessionProperties.vue 与登录框（密码或 Public Key，默认勾选记住密码或关联托管密钥），composables/useSSH.ts 负责连接生命周期与凭据的记住、迁移，core/secrets.ts 定义凭据规则，后端 internal/secrets 与 internal/protect 以 DPAPI 加密保存。components/common/CommandMenu.vue 展示属性和会话分组，useSSH.properties 单独进入编辑模式。TerminalTabs.vue 双击活动标题复用 dup-tab。components/command 下 QuickCommandBar 发出 quick，ComposePane 的 stateFor 分离草稿和撤销栈，snapshot 固定选区 |
| 命令管理 | components/command 下 CommandManager、TargetDialog、HistoryDialog，composables/useCommands.ts 协调，core/commands.ts 校验配置、解析键位并管理历史，styles/commands.css 控制密度，frontend/tests/commands.test.ts 覆盖失败路径 |
| 公共控件 | components/common 下 Icon、CommandMenu、DialogFrame 复用。components/settings/SettingsDialog.vue 的 recordKey、setKey 管录制，设置仍经 usePreferences 保存 |
| 样式与验证 | styles 下 variables 定义参数，controls 管公共控件，layout 管分区，dialogs 管弹窗。frontend/tests/interaction.test.ts 覆盖按键、分屏与草稿。只需一次代表性对照，真机手感交用户验收 |

## AI 与自动化

设置页统一管理目录访问、可见终端和后台 SSH。只有选中具体会话才显示逐行命令输入框。保留空清单含义和 AI 可见范围的提示。
