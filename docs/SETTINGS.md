# 设置模型

「AI 与自动化」使用全局偏好 `aiEnabled`（布尔，默认关闭）与 `aiTimeout`（1～300 秒整数，默认 30）。缺省、非法值或恢复默认时使用默认值。此开关只控制桌面窗口接入，MCP 不能自行改写这两个字段。终端共享权限只对本次连接有效，断开不继承。独立 SSH 仍需本机策略，详见 [AI 工具](AI_TOOLS.md)。

持续运行受 `aiPermissions.defaults.continuous` 或目标单独规则的 `rights.continuous` 控制。缺省和旧规则均按关闭处理。只有读写上限与本次标签读写共享同时有效时才能使用。将上限改为只读或禁止会清除这项许可。撤销持续许可会尝试中断该目标的持续任务并收回对应标签的共享，其他限时任务按原时限继续。改变默认超时只影响随后启动的命令。

`aiPermissions` 保存目录访问级别、默认规则和完整会话目标的单独规则。无参数模式下目录权限默认为只读，旧 write 值也按只读处理。ask 允许逐次确认写入。rules[].rights.commands 是具体会话的多行命令清单，最多 16384 个 UTF-16 代码单元，空行忽略。默认规则禁止填入命令。后台访问同时要求 independent、saved 和非空清单。打开标签需确认，关闭默认禁止，终端仍须逐标签授权。无效权限阻止访问，可用「撤销全部权限」替换。普通「全部恢复默认」保留权限对象并关闭桌面接入。工具的偏好修改接口不能写入此对象。

`ai-audit.jsonl` 与 `ai-audit.jsonl.1` 位于当前数据目录，按 1 MiB 轮转，跨进程写入使用独立锁。目录迁移时一同复制，不复制运行锁。访问范围与撤销时机见 [AI 工具](AI_TOOLS.md)。

`composeScope` 保存撰写范围 current、window 或 all，缺省或非法时为 current。仅保存范围，不保存选中的会话或命令原文。切换前合并最新配置。快速命令的 `mode` 新建默认 run，已有 fill、text、run 沿用原值。

[提示框开关](../frontend/src/core/prompts.ts) 各自独立，全局布尔值默认 true。沿用 `confirmMultilinePaste` 并新增 `confirmMultilineSend` 与 `confirmBroadcast`。旧配置缺失、值非法或全部恢复默认时均提示。设置中的「开启所有提示」只重置提示开关，确定后保存。关闭删除确认会直接执行对应删除，远端永久删除独立于本地会话删除。SSH 身份验证与主机密钥核验仍需完成。

键鼠偏好包括 `copyOnSelect`（布尔，默认 false）、`keyBindings`（动作 ID 到键位弦，'' 表示清除）、`rightClick`（menu / paste / none，默认 menu）和 `wordSeparator`（字符串，默认与 xterm.js 一致，上限 64 字符）。

## 终端显示

全局 fontFamily 缺省为 Consolas，fontSize 缺省 16 像素，lineHeight 缺省 1.04。字体使用系统已安装的等宽字体。行高倍率 1～3，步长 0.01，最多两位小数。旧配置无须迁移，加载时无效的新增全局值回落到默认。设置恢复默认时清除全局显示偏好，保留会话内的覆盖值。

Xshell 终端方案单独调整 ANSI 普通蓝、亮蓝及 256 色索引 33。XTerm 保持原色。应用直接输出的真彩色不重映射。

uiStyle 缺省为纯白界面。未保存 theme 时，默认风格使用 XTerm，浅色及以浅色为基础的自定义方案使用纯白终端，深色及深色自定义方案使用夜间终端，xshell 使用 Xshell 终端配色。已有显式终端配色优先。全局「跟随风格」删除 theme 字段。

## 界面风格文件

全局 uiStyle 可选 default、light、dark、xshell 或 custom，旧配置缺省为 default。xshell 为内置配色，以浅色为基础，不可直接修改，可在「编辑风格」中以它为起点另存为自定义风格。customStyle 保存一份校验后的配色对象，不记录路径。加载时忽略损坏的自定义配色，若原来选用了该配色则回落到默认风格。恢复默认保留自定义内容并取消选用。只读配置不允许更改风格。

参考 [海松.json](海松.json)，使用 UTF-8 JSON，最大 16 KiB。顶层只允许 version（整数 1）、name（1～32 个 UTF-16 代码单元）、base（light 或 dark）、colors（颜色对象）。颜色以 #RRGGBB 填写。只需提供要覆盖的项。

| 字段 | 用途 |
| --- | --- |
| face / paper | 窗口底色、输入框与列表底色 |
| text / muted | 正文、辅助文字 |
| line / edge | 分隔线、边框 |
| accent / hover / selected | 强调色、悬停、选中项 |
| tab-active / tab-passive | 活动与非活动标签 |
| warn | 提示文字 |

不允许外部样式、链接或脚本字段。正文与窗口、输入框、悬停、选中和非活动标签底色的对比度须达到 3 比 1。导入后会保存已应用的内容，移走文件不影响启动。修改外部文件后需重新导入。

## 会话日志

会话文件的 `logging` 和新建模板的 `sessionDefaults.logging` 使用相同字段。`autoStart` 默认关闭，`directory` 为空时动态使用当前数据目录下的 `logs`，也可指定本机绝对目录。`filename` 默认 `%n_%Y-%m-%d_%t.log`，扩展名限 .log、.txt 或 .bin。`mode` 默认 text，`sizeMiB` 默认 10，范围 1～1024。`timestamp` 默认关闭，`timeFormat` 默认 `[%a]`，仅用于可读文本。按模板独占新建文件，同名或分卷追加序号，不清理自选目录。恢复日志默认值移除此覆盖项。没有覆盖项时仍按全局手动选项记录。

全局 logging 仅保存用户明确保存的选项。mode 默认 text，也支持 raw。folder 默认“默认”，prefix 默认 SSH，均为 1～32 个汉字、英文字母、数字、下划线或短横线。sizeMiB 默认 10，范围 1～1024。timestamp 默认开启，仅在可读文本逐行生效。days 默认 0，不删除，范围 0～3650。恢复全局默认会移除全局日志参数。只有会话明确启用自动记录才会在连接时新开日志。

全局手动日志根目录为当前数据目录下的 `logs`。每次开启生成独立的 `group-子目录\MITshell-前缀-UTC时间-随机编号-卷号.txt` 或 .bin 文件。保留天数大于 0 时，仅在开启时按修改时间清理本子目录同前缀且文件名符合规则的过期成品。未正常关闭的 .partial 文件不清理。原始字节保留终端控制序列，可读日志过滤控制序列并规范换行，不重建屏幕。仅记录远端输出，敏感内容仍可能被远端回显。文件未加密。

## 标签快捷键与登录方式

keyBindings 中 tab-1 到 tab-10 分别控制当前窗格的前十个标签。默认使用 Alt+1 至 Alt+9 和 Alt+0。已分配给其他动作的数字键位优先保留。支持把动作重设为其他组合或以空串禁用。

已保存会话登录成功后默认记住本次方式。凭据文件只记录认证方式及加密密码或外部密钥路径。取消勾选、认证失败或指纹确认前均不写入新凭据。外部私钥临时不可读时保留路径。托管密钥优先使用会话中的 keyId，改用其他方式并成功记住后解除失效引用。

## 数据目录与会话文件（v3）

「工具 → 设置 → 数据目录」可指定本机目录。默认根目录为 `%APPDATA%\MITshell`，固定位置的 `location.json` 只记录当前路径、待切换路径与复用选项，`location.lock` 用于协调多窗口和 MCP。恢复一般偏好不重置目录。点确定后仍使用当前目录，退出所有窗口和桌面模式 MCP 后首次启动时生效。

- 选择空目录时复制设置、备份、会话目录、凭据、托管密钥、主机指纹及日志，原目录保留。复制失败继续使用原位置，目标可能留有已复制文件。
- 勾选「使用已有 MITshell 数据目录」后直接打开目标目录。只使用可信目录，因为会同时加载其中的配置和主机信任记录。两边数据不会合并。目录不可访问时请先恢复磁盘或核对固定位置的路径。
- 桌面端首次加载旧格式时保留 `settings.json.before-sessions.bak`，将会话拆到 `Sessions\分组\名称.json`，空文件夹也会保留。名称的 Windows 特殊字符会转义，过长的文件名使用摘要。修改后重新打开管理器即可读取。文件夹和文件名决定位置与名称，手工移动不会更新密码关联。请在程序内改名或移动。
- 全局偏好、界面风格、快速命令及突出显示集仍在 `settings.json`。会话树更新时保留上一代 `Sessions.bak`。请完整备份整个数据目录。旧版软件不能编辑 v3。
- `Keys` 中每把密钥一个文件，包含公钥信息和由 Windows DPAPI 加密的私钥。会话仅记录可选 `keyId`。换 Windows 账户或重装系统可能无法解密密码和密钥，单独保管可恢复的原始私钥。旧版登录时记住的外部私钥路径继续可用，外部文件需手动导入才纳入托管。
- `active` 为运行期元数据，退出后不参与复制。MCP 后台 SSH 复用当前目录内的登录方式与主机指纹。

v2 旧设置缺省不启用日志。首次保存 v1 时单独备份至 `settings.json.v1.bak`，每次成功替换前备份上一完整版本到 .bak。主文件缺失或损坏时尝试加载 .bak 并提示，修复保存保留 .corrupt。进程文件锁、revision 和同目录临时文件共同防止并发覆盖。未来版本只读。卸载程序不删除此目录。

## 会话列表

全局布尔值 `showSessionsOnStartup` 缺省为开启，加载非法值时回退到缺省。列表左下角切换后立即保存，写入失败时恢复原值。恢复默认后再次开启。

会话配置可选 `description`（多行说明，最多 512 个 UTF-16 代码单元，明文保存，请勿填凭据）与 `modifiedAt`（Unix 毫秒整数）。旧配置缺少这两项时显示空白。只在确认保存新建、复制或编辑的条目时更新该条目的时间，按本地时区显示。取消和临时连接不更改配置。

## 会话显示

全局 highlightSets 按稳定 ID 引用，最多 64 组，每组最多 64 条规则。首次提供未启用的示例集，保存空数组后不再生成示例。恢复全局偏好保留定义。删除集合使原引用按「无」处理。定义与会话分别保存，不保存终端输出。旧版 keywords 仍按大小写和字面量匹配，排在集合规则后面。

会话与模板 display 可选 highlightId、cursorStyle（block / bar / underline）、cursorBlink、blinkMs（100～5000，默认 500 毫秒为半周期），以及 #RRGGBB 的 foreground、background、selectionBackground、cursor 和 cursorAccent。默认光标为闪烁方块。未设置新建模板和显式全局配色时，新会话预填 XTerm。已设置的全局配色或模板仍然有效。配色、光标及集合选择同时受桌面 MCP 会话 schema 校验。

旧配置缺少 encoding 时使用 UTF-8。display 可省略，theme、font、size、lineHeight 分别继承全局主题、字体、字号和行间距，字号为 8～48 整数。font 支持 Consolas，可选 Cascadia Mono、Courier New、Lucida Console，实际效果取决于系统字体。keywords 缺省为空，最长 256 字符，以逗号分隔。临时显示在重连时保留，关闭标签后丢弃。恢复当前显示默认值只移除本标签覆盖。搜索词不保存。

## 合并与存储

终端显示优先使用当前运行的临时值，其次为会话覆盖、全局偏好和内置默认值。分组仅用于整理会话。设置页打开后 `draft` 为全局层的完整编辑副本，预览只看副本，取消即丢弃。恢复默认值保留 quickGroups、profiles、sessionFolders、sessionDefaults、highlightSets、customStyle 和 aiPermissions，其他覆盖项清空。不预置任何可执行的快速命令。

`settings.json` 包含 schemaVersion、revision、global。运行状态、连接 ID、草稿和凭据不写入设置。每个窗口是独立进程，`internal/prefs` 保存时核对 revision，其他窗口已提交修改时须重新加载。旧格式样例见 [preferences.v1.json](../contracts/preferences.v1.json)。

全局 sessionDefaults 仅预填新建会话的端口、用户名、编码、外观及日志。缺省为 22、空用户名、UTF-8 和 XTerm 配色，已明确设置全局配色时继承该值。端口及显示参数沿用会话校验，用户名允许留空，正式连接必须填写。旧配置无需迁移，非法模板回退到内置值。只保存上述字段，不接收主机、名称、凭据或其他字段。恢复全局偏好会保留模板，编辑已有配置和复制标签不套用模板。

运行时 profiles 缺省为空数组，每项包含 name、group、host、port、user，可选 encoding、display。同组名称唯一，端口为 1～65535。group 为空表示根目录，反斜线分隔多级文件夹，例如 `机房\生产`。目录只用于整理，不改变偏好。运行时的 sessionFolders 存放显式目录路径数组，缺省为空，路径不重复、最长 253 个字符，每级名称非空且不能为点或双点。读取 Sessions 时按实际路径构造列表。已记住的凭据单独存于数据目录的 `credentials.json`，按完整分组路径和名称关联。GUI 信任记录在数据目录的 `hostkeys` 下，文件名为规范化主机和端口组合的 SHA256 十六进制值，内容为算法和指纹。MCP 的 saved 模式复用该记录，其他模式使用独立的 known_hosts。

| 设置分类 | 建议默认与作用域 | 当前进度 |
| --- | --- | --- |
| 字体 fontFamily | 默认 Consolas | 全局、会话、临时覆盖 |
| 行间距 lineHeight | 默认 1.04 倍，1～3 倍 | 全局、会话、临时覆盖 |
| 字号 fontSize | 16，整数 8～48，全局/会话/临时覆盖 | 已开放编辑、预览并持久化 |
| 历史行 scrollback | 3000，整数 0～100000，全局/会话 | 已校验并用于终端，未开放编辑入口 |
| 主题 theme | xterm / white / night / paper / xshell，缺省跟随风格 | 已开放，仅切换终端区配色并持久化；界面外框由风格菜单独立设置。xshell 为内置方案，显式固定 16 色 |
| 发送后清空 clearAfterSend | true，仅全文发送全部成功且草稿未变时清空 | 已保存的 false 继续生效 |
| 键鼠 | Ctrl+C 条件复制、Ctrl+V 粘贴，选中自动复制默认关，右键默认弹菜单，双击分隔符可自定义 | 键位可改、清除、恢复默认并持久化（`keyBindings`）；`copyOnSelect`、`rightClick`、`wordSeparator`、`confirmMultilinePaste` 已开放；终端右键菜单已做 |
| 共享草稿 sharedDraft | true，每个窗口共用一份 | false 时按标签独立，切换模式保留原稿 |
| 撰写高度 composeHeight | 缺省使用响应式高度，整数 60～4096 CSS px | 拖动结束保存，显示时按窗口尺寸限制 |
| 快速命令 quickGroups | 缺省一个空分组 | 仅手工保存，非法配置禁用所有命令与命令键位 |
| 命令 | 目标默认当前，多行与群发确认，危险操作不自动重试 | 支持记忆范围、一次性手选和跨窗口发送 |
| 菜单栏和地址栏 | 全局 `headerMode` 为 remember（默认）、closed、open。仅记忆模式读写 `headerExpanded` 布尔值，缺省收起 | 固定模式优先，不覆盖上次手动选择 |
| 布局 | 全屏 F11、单窗/并排、面板可见性、尺寸和分割比例 | 不保存布局 |
| 字符集 | 默认 UTF-8，按会话覆盖，新连接使用独立解码器 | 已支持 UTF-8、GBK、GB18030、Big5、Shift_JIS |
| 日志 | 默认关，目录、命名、轮转、保留天数、时间戳、可读/原始 | 已交付 |
| 安全 | 已保存会话成功登录后默认记住密码或私钥路径，登录时可取消 | 密码使用 Windows DPAPI 加密，主机密钥变化阻止连接 |

## 设置页验收

全局 quickGroups 是有序数组，每组含 name、items，每个按钮含 label、text、mode（fill / text / run）、color（#RRGGBB）、shortcut（空串表示未绑定）。分组名不可重复，命令快捷键跨组唯一。内容及备份均为明文，禁止录入凭据。高度和命令保存也经过 PreferencesPort 版本检查。窗口历史和草稿不落盘。

打开编辑副本，修改可预览的字段后即时显示，取消完整回滚。保存先校验所有改动，再一次提交。重启结果与保存时一致。上述路径已由 `preferences.test.ts` 和 `commands.test.ts` 覆盖。每个新字段需有回退、边界、覆盖与重置测试。
