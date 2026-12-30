# Changelog

All notable changes to this project will be documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/).

- 面向用户的改动(Add/Change/Fix/Remove)必须记录;内部重构在不改变行为时可归入 Internal。
- 每条一行,从用户视角写(他得到/失去什么),不复制 commit message。
- 发版流程:Unreleased 切段 → 版本号 + 日期 → `git tag vX.Y.Z` → 推送 tag，由 GitHub Actions 经 OIDC trusted publishing 发布 npm 并创建 Release（不要本地 `npm publish`）。

## [1.10.0] - 2026-12-30

### Added

- 会话能力面板的 CLI 标签现在显示每个已暴露 CLI 在当前预设、当前工作区近 30 天的调用次数（来自使用分析）；统计未完整覆盖时显示“未记录”并给出范围提示，打开标签时异步加载，不影响能力列表展示。

## [1.9.0] - 2026-12-30

### Added

- 使用分析页新增「优化建议」模块：按公开规则评估各模式当前已启用的 Skills、MCP 与工具，列出所选范围内未观测到调用的可精简能力，并提供直达对应模式配置的按钮；统计未完整覆盖时标注为“可初步精简”，不会自动修改预设或开关。

### Changed

- 能力面板页签与页面文案统一为“能力配置 / 使用分析”，分析页主标题改为“能力使用分析”，说明同步覆盖调用分布、趋势、排行与精简建议。
- 使用分析页打开速度大幅提升：历史会话较多时无需逐个校验已关闭会话的索引，并缓存已解析的历史索引，重复打开几乎即时展示。
- 历史补录改为后台任务：最多同时处理 4 个会话，持续显示进度并可随时中断；单次补录上限提升到 10,000 个会话，选择“不设数量上限”时可一次处理所选范围。
- 预设模式选择器移到能力工具栏并加宽下拉菜单，模式名称与说明更易读；模式 × 场景分布调整到能力排行之后。

## [1.8.2] - 2026-12-29

### Changed

- 补录历史会话的进度与提示改为在弹窗内展示，并明确告知关闭或退出会中断本次补录；运行中不再在主页面显示 loading 条，中断后会刷新已处理进度并给出提示。

## [1.8.1] - 2026-12-29

### Fixed

- 修复会话能力面板弹窗层级低于宿主输入区（composer）而被遮挡的问题，弹窗现在始终显示在输入区上方。

## [1.8.0] - 2026-12-29

### Added

- 会话能力面板新增 CLI 标签，按当前预设只读展示实际暴露给模型的 CLI 说明与来源（本地或插件包），支持搜索和展开查看用法。

### Changed

- 会话能力面板的标签顺序调整为技能、MCP、工具、CLI，CLI 放在最后；触发按钮的提示文案同步调整。

### Fixed

- 修复会话能力面板弹窗在宿主 flex 布局下向上偏移、远离触发按钮的问题；弹窗现在会跟随触发按钮布局变化，并在窄屏下限制在视口内。

## [1.7.0] - 2026-12-29

### Changed

- 调用趋势面板移到能力排行下方，优先展示模式分布与能力排行。
- 能力排行的筛选工具栏新增模式下拉，和上方模式标签共享选中状态；切换后排行标题、列表与模式标签同步更新，清除筛选也会恢复全部模式。已移除但仍保留历史用量的模式会出现在选项中并标注「模式已移除」。
- 能力排行的「全部模式」视图会在悬停提示和明细行中按模式拆分调用次数，快速区分各场景下的工具调用构成；单模式条目改为在标题行内联展示模式与次数，减少重复行。明细列表改为每页 25 项并支持页码跳转，筛选、排序或模式切换后回到第一页，避免大数据量下一次性渲染全部条目；占比不足 1% 时显示为 `<1%`。
- 修正趋势图与排行为屏幕阅读器提供的表格表头，日期列不再标成模式；修复数据不足提示显示原始 key（`insufficient`）、会话能力开关提示位置偏远，以及隐藏表格导致窄屏横向溢出的问题。

## [1.6.0] - 2026-12-29

### Added

- 其他 DSH 插件可通过 `ctx.capabilityPanel.registerCli()` 注册或更新自己的 CLI 使用说明；注册绑定调用插件生命周期，升级/卸载自动生效或撤回，CLI 标签页只读展示，并自动参与对应 preset 的提示注入和调用统计。同名本地条目继续优先，声明不会写入配置文件或安装命令。

### Changed

- 数据统计的历史补录改为弹窗，可选择会话创建时间（最近 7/30/90 天或全部时间）、会话类型（全部会话或仅主会话）、模式和本次最多处理数量（20/100 个或不设上限），并实时汇总所选范围；补录完成后显示所选范围内的剩余会话数。

## [1.5.0] - 2026-12-28

### Added

- CLI 标签页通过 `connectorAccounts` 通用注册表只读展示已注册的 CLI 连接器（含三方实现）的连接器名称与包名；官方飞书、企业微信、钉钉、腾讯会议额外补充命令名。安装、可执行路径与账号仍由连接器管理，本地手写条目与官方命令同名时会标出提示。
- 补齐插件元数据与多语言文档：提供 `locale/*.json`、`docs/DETAIL.md` 与本地化元信息导出，插件市场与设置页可以展示中英文名称和说明。

### Fixed

- 数据统计的 CLI 分类收窄为已登记 CLI：重写 shell 命令提取逻辑，跳过引号、heredoc、重定向、注释、变量赋值和 shell 内建/控制结构，`git`、`pnpm`、`node` 等普通系统命令归回「工具」统计；同一次调用内只统计真实命令，旧脏缓存失效后重新补录即可重建。
- 数据统计的统计口径说明改为跟随对应区域展示：KPI 卡片附短提示，模式 × 场景分布附分类口径，CLI 排行选中时附 CLI 专属口径，移除集中式大块说明，便于按功能阅读。
- 修复宽屏下能力面板标题、标签栏与内容区域左边缘不一致的问题：标签栏不再单独覆盖最大宽度约束，与标题和内容区使用同一居中宽度。

- 数据统计的「补录历史会话」入口从页头操作区移到「覆盖会话」KPI 卡片内，可在查看覆盖会话数时直接触发补录，补录期间按钮显示进行中状态并禁止重复点击。
- 数据统计里的内置模式改用与用户选择时一致的本地化名称（标准模式 / 聊天模式 / PTC 模式 / 极简模式 / 创造模式），不再显示 `standard`、`chat`、`cordis` 等原始 ID；自定义模式名称保持原样。
- 会话上下文面板的搜索现在只筛选当前选中的标签页（技能 / MCP / 工具）：搜索时标签页保持可见、可直接切换且关键词不丢失，匹配计数也按当前标签页统计。
- 兼容 DSH 0.4：设置读写改走宿主的 Config 与 `configEditor.edit()`，保留宿主校验和配置文件结构；宿主未提供可用配置编辑器时返回明确的 503，而不是静默丢失写入。
- 兼容 DSH 0.4：打开技能来源目录重新走宿主的桌面文件服务（`desktopFiles`），沙箱路径校验与部署的"禁止本机打开"策略恢复生效，不再悄悄回退到插件自己的打开器。
- 兼容 DSH 0.4：适配工具注册表把 `registered()` 改名为 `getRegistration()` 的变化，预设与 MCP 的能力清单继续按模型实际可见的工具列出（PTC 模式下不再退化成只剩 `run_code`），工具关闭后的调用拦截也继续覆盖 Agent 自有工具与 MCP 工具。
- 兼容 DSH 0.4：MCP 列表与重载统一走宿主的 `mcpManager`，宿主已声明但暂时没有在线工具的服务器如实显示为不可用，并可一键重试连接。
- 兼容 DSH 0.4：拦截统计与洞察索引统一存入宿主的 `storageDomain`；旧版 `$DSH_HOME/capability-panel/stats.jsonl` 首次读取时一次性导入并重命名为 `stats.jsonl.migrated`。
- 兼容 DSH 0.4：数据路由改由宿主 `webServer` 注册并沿用宿主认证，JSON 响应固定 `no-store`，不再依赖插件自带的 loopback 判断；Agent 销毁时清理其会话队列与状态。
- 兼容 DSH 0.4：客户端交互控件统一改用 DSH 导出的 UI 包（`@deepseek-ai/dsh-client-ui-primitives/client`）中的 Switch、Input、SegmentedTabs、Tooltip 与 Menu，移除 Base UI 依赖；折叠与锚定弹层用本地原生语义实现，不再依赖宿主内部 store 包。设置页自动表单按官方字段关闭，并把设置写入入口收敛到 Host 端统一访问层。

### Removed

- 移除日文、韩文 README，文档只维护中文和英文；文档截图改用合成数据生成，避免暴露真实会话与本地环境信息。
- 移除 DSH 0.3 及更早版本的兼容代码、旧设置读取、旧导入路径与自建打开器/loopback 模块；最低支持版本为 DSH 0.4.0-rc.1。

### Internal

- 依赖声明收敛到 DSH 0.4（`engines.dsh` 与 peer 为 `^0.4.0-rc.1`），客户端改回以 peer/dev 方式依赖官方导出的 UI 包 `@deepseek-ai/dsh-client-ui-primitives`，移除 `@base-ui/react` 并同步锁文件。
- 当前工作树测试 700+（排除嵌套 worktree 副本），补齐生命周期、配置编辑器、存储迁移、MCP 不可用服务器、清理竞态等用例并通过 100% 覆盖率门禁；CI 增加构建、打包与在隔离 DSH 0.4 环境中真实安装的冒烟校验，中英文 README 同步更新并使用合成数据重新截图。
- 重写中英文 README 与 `docs/DETAIL.md`，对齐当前功能与口径：补充按 preset 暴露 CLI 用法、技能侧栏预览、数据统计视图与补录范围，修正“零运行时依赖”“洞察入口开关”等过期表述并清理文档排版。
- 失败诊断、预设损坏原因、打开目录错误与补录警告会先隐藏本机 home 目录前缀（替换为 `~`），覆盖自定义 `HOME`、含空格用户名、UNC 与 URL 编码路径，避免路径中的用户名或绝对路径随面板提示回显；测试 fixture 中的内部工具代号改为中性示例，中英文 README 补充截图使用合成演示数据的说明。

## [1.4.3] - 2026-11-27

### Fixed

- 新建会话与切换预设时直接读取本插件的实时配置，避免反复扫描全部插件设置；只有技能禁用配置时不再扫描工具列表，旧版宿主继续使用兼容读取路径。
- 修复默认禁用与会话显式启用之间反复重放限制的问题，避免工具注册变化引发连续扫描或将用户已开启的工具重新禁用。
- 工具关闭失败不再留下用户切换标记，工具随后注册时仍正确应用预设默认禁用。
- 开启 MCP 服务器会清除其旧的单工具关闭记录，避免后续重放或重启将工具再次关闭；关闭服务器后新增的工具也会补齐限制。

## [1.4.2] - 2026-10-19

### Fixed

- 修复：宿主同时提供 describe/replace 与 legacy register 时（装了给 settings 补 register 的兼容补丁），「设置 → 能力面板」每次读取都返回 HTTP 500 `already registered`——现在优先走现代 API，legacy 仅作老宿主兜底。

## [1.4.1] - 2026-10-16

### Removed

- 移除了会话面板页脚的「全局配置」入口：它要么点击宿主的设置触发按钮、要么合成 `settings.open` 快捷键来打开设置，但在 0.2 桌面端两条路都不成立——触发按钮所在的插槽被宿主的账号启动器（AccountMenu）占用后不再渲染，可配置快捷键又全部改由原生键盘桥处理、合成 DOM 按键事件会被直接丢弃；核实宿主没有提供任何打开设置界面的官方接口（cordis 服务、Remote、可用插槽 ownerProps 均无）后，按"不能工作的入口就不该渲染"移除。宿主日后若开放该接口可以再加回。

### Changed

- 「设置 → 能力面板」改为与宿主内置插件页一致的卡片交互：每个能力是一张卡片（固定双列网格、窗口窄于 520px 自动收单列），**上半部分（标题+描述）整体可点**展开/收起，尾部 chevron 旋转指示；描述以**四行**摘要常驻卡片，展开时原位取消截断，并在卡片底部的着色详情区给出事实信息（技能显示来源与目录、MCP 工具显示完整线名）。**开关移到了卡片底部**——正因为它挪出了内容区，上半部分才能整块成为展开按钮。卡片采用宿主设置卡的专属填充/描边 token 与 xl 圆角，hover 时内容区底色变化而描边不动——观感与内置插件页逐项对齐。各卡片独立展开互不影响；类别切换只由顶部分段控件负责，**去掉了下方重复的可折叠分组头**，「全部」视图里技能 → MCP → 系统工具按序平铺，来源分组分隔线保留并横跨整行。设置页代码同步重整：原来 600 余行的单一巨型组件拆成了 SourceDivider、LeafCard、SkillCard、ToolCard、ServerCard、PresetPicker、KindTabs 等职责单一的组件。

### Fixed

- 技能分组不再只按运行时来源名合并：同来源但落在不同目录的技能现在各自按所在目录成组——此前插件自带技能（如某插件提供的编写指南技能）与宿主内置 Office 技能都报 `bundled` 来源，会被并进同一组，组标题还显示成某一方的目录，看起来就像 Office 技能住在插件安装目录里；「打开源文件夹」也总打开共享该来源的第一个目录。会话面板与「设置 → 能力面板」两处统一按发现根目录分组，打开文件夹精确定位到本组目录（宿主在打开前会用实时技能列表再校验一次该路径）。
- provider 注册但没有上报指令文件路径的技能（典型：宿主内置的 Office 技能，只把文件位置放在私有 `locator` 字段里）恢复了「在侧边栏打开 SKILL.md」入口：目录包的指令文件按约定就是 `<技能目录>/SKILL.md`，面板现在探测这个位置——文件存在才显示入口；指令文件不叫这个名字的技能（如文件名不是 `SKILL.md` 的技能）维持不显示，绝不会指错文件。

## [1.4.0] - 2026-09-30

dsh 0.2 兼容与图标整理：依赖声明放宽到 0.2.0-rc 一代（0.1.x / 0.2 两代宿主通吃）、技能行新增指令文档预览入口、插件卡片有了自己的图标，面板入口与行内图标换成宿主语义明确的图形（工具行不再按名字猜类型）。

### Added

- 插件在「设置 → 插件」里的卡片有了自己的图标（宿主官方插件同款的 36×36 渐变色标，图形取自宿主图标集里的滑杆一枚，不手绘）：此前这张卡片显示的是默认占位图。`icon.svg` 已加入发布文件白名单，随 npm 包一起发出。
- 面板里每个技能行新增「在文档预览中打开 SKILL.md」入口（悬停行时出现在插入斜杠命令的图标旁）：点击即在右侧边栏打开该技能的指令文档。**关掉的技能同样可用**——关闭只是注册了一层运行时影子，而影子此前丢掉了提供方的指令文件路径；插件现在把它一并继承，所以关掉的技能照样能读自己的 SKILL.md。宿主没挂右侧边栏、或该技能没有指令文件时，入口不出现。

### Changed

- 面板入口图标换成宿主图标集里的**滑杆**（宿主自己的「选项」弹层用的同一族，且宿主没有任何界面在用这一枚）：原来那枚「上下文注入」方框读起来像旁边「向下装进方框」的箭头，说不清点开是什么。
- 技能行悬停时的两个动作图标不再是一对箭头：**在侧边栏打开指令文件**改用宿主两侧边栏自己画的面板图标（面板图标＝「把东西放到侧栏」），**把 `/命令` 填入输入框**改用宿主处处表示「添加」的加号。此前是 ↗ 与 ↑——两枚都朝上、都像箭头，看不出各自做什么。
- 工具行不再按名字猜类型图标：宿主自己是用一张「内置工具名」表定类型的，表里没有的一律算「其他工具」（星形标）——因为工具名并不说明工具干什么，而面板里的工具行大多来自第三方 MCP 服务器、名字由作者自定。此前插件用关键词猜（`get_info` 猜成「读取」、`search_issues` 猜成「检索」），等于给宿主从不断言的事情编了个类型。现在**所有工具行统一用宿主的「其他工具」星形标**，前置图标只回答一个问题：这行是什么东西（技能／服务器／工具）。

### Fixed

- 能力行不再整列都是箭头：行首改为宿主自己的行布局——一个 18px 方格里同时放领域图标与折叠箭头，悬停行时图标淡出、箭头淡入，展开的行只显示上箭头；并且每行的图标是宿主自己对这类事物用的那一枚（同样 14px，全部取自宿主图标集，不手绘）：技能用技能图标，工具用宿主给「其他工具」的星形标，MCP 服务器用宿主标记「已加载扩展」的插件图标。此前每行都是一个常驻箭头，且工具行全用终端的 `>_`、服务器行借用面板入口的「上下文注入」图标——两枚都读起来像箭头，还把入口的标记挪到了行里。（面板入口自己的图标随后也一并换了，见 Changed。）
- 打开能力目录改为优先走宿主的文件打开器（会话控制器）：Windows 上 Explorer 的路径编码、WSL 路径翻译、Finder 定位都由宿主负责，并会先经组合文件系统校验路径——沙箱部署因此会明确拒绝根目录之外的路径，而不是静默失败或点了没反应。只有宿主未挂载会话控制器、或拒绝校验该路径时，才回退到插件自己的打开器。
- Windows 下点击来源分组的分隔线现在真的会打开文件夹：此前只在后台闪出一个空控制台，资源管理器没有任何反应。macOS 与 Linux 不受影响。

### Internal

- 依赖声明放宽到 dsh 0.2.0-rc.x 一代（`dsh-client-locale`、`dsh-client-ui-renderer`），并新增 `@deepseek-ai/dsh-util-workspace-path`：文档预览地址由宿主的工具按会话生成，插件不自己拼字符串。

## [1.3.0] - 2026-09-26

dsh 0.1.7 兼容与 UI 全面升级：设置存储迁移到插件条目自身的 volatile Config（两代宿主通吃）、控件换装宿主设计系统、设置页对齐内置插件页、新增全局配置入口与遗留数据自动恢复。

### Added

- 控件全面换装宿主 0.1.7 设计系统组件：开关改用宿主 `Switch`（36×20 胶囊、brand-primary 开态、自带禁用变暗与焦点环，替代手绘的 32×18 控件），设置页分类切换改用宿主 `SegmentedControl`（与模型设置页的模式切换同款，28px/13px 标准尺寸）。均按宿主代际探测——0.1.7+ 用宿主组件，旧宿主回退到本地实现，同一构建两代通吃。

- 设置页（设置 → 能力面板）交互与布局升级，逐项对齐宿主「内置插件」页的实测规格：搜索框改为整行宽、放大镜内置（36px 高、0.5px l4 描边、12px 圆角、聚焦时主题色描边加柔光环）；预设选择器改为宿主的切换器样式（36px 模块平台色胶囊，显示当前预设名 + 展开箭头，替代旧的模型选择器胶囊）；「技能 / MCP / 系统工具」三个分组升级为可折叠组（左箭头触发行 + 等宽数字计数副标题 + 组间 l2 发丝分隔线），默认展开、筛选时强制展开；页面骨架对齐为 760px 宽、14px 间距的列布局。

- 会话面板底部栏（全局配置 / 反馈问题）改为常驻固定：列表过长时不再被卷走。布局沿用宿主 Menu 的固定底栏模型——弹层 flex 列、内容在视口内滚动、底栏 `flex: none` 并加 l2 发丝分隔线。

- 会话面板底部新增「全局配置」入口：点击关闭当前面板并**直达**设置中的「能力面板」页。宿主没有分区深链 API，实现是依次驱动两个官方手势：先沿输入管线触发 `settings.open` 快捷键（⌘/Ctrl+,，已打开则跳过以免触发关闭），弹窗挂载后按我们自己的本地化标签点击左侧导航行——全程不触碰宿主内部对象；导航行未出现时降级为落在设置落地页。注意若用户改绑过设置快捷键，开弹窗手势触发的是新绑定的命令。仅在 0.1.7+ 宿主显示（旧宿主没有该快捷键绑定，入口自动隐藏）。
- 升级即自愈的一次性遗留数据恢复（临时机制，过渡期结束后将移除）：先用旧版插件启动过 dsh 0.1.7 的用户，其 `capability-panel` 设置分节当时被宿主迁移器跳过、搁浅在 `$DSH_HOME/settings.yaml.imported` 里；现在插件激活后会自动把该分节播种回新模型。只在当前存储完全为空时播种（绝不覆盖更新后的数据），遗留分节为空或宿主迁移器尚未运行时安全跳过，写入失败留待下次启动自然重试。随此引入的 `yaml` 依赖届时一并移除。

### Fixed

- dsh 0.1.7 下面板与控件不再泛白半透明：宿主把菜单表面色 `--dsw-specific-menu` 改成了半透明色并配套 `backdrop-filter` 毛玻璃，只取色不取模糊的表面会显得"脏透"。面板弹层补齐毛玻璃；分段控件的轨道/激活项与预设角标的填充改对齐宿主 SegmentedControl/Pill 现行 token（`bg-fill-2` 早在 0.1.6 就已被宿主删除）。旧宿主因 token 兜底保持原样。
- dsh 0.1.7 下面板不再空白：宿主的图标集从像素后缀命名（`IconChevronDownOutline14`）改成了描边粗细变体（`…OutlineRegular`/`…Medium`），旧名在新版包里不复存在，React 拿到 undefined 组件直接渲染崩溃。图标改为按名探测（优先新名、回退旧名），同一构建两代通吃；变体选择对齐宿主会话界面惯例（工具图标一律 Regular）。若未来宿主再次改名，面板降级为无图标但功能完整，不再整页崩溃。

- dsh 0.1.7 下所有读写预设/会话开关的操作不再报 `settings.register is not a function`：该版本删除了设置注册 API，改为把可配置数据挂在插件条目自身的 Config 上（按 profile 条目 id 寻址，且仅 volatile 字段可在线写入）。插件现在声明自己的 volatile Config（`presets`/`presetSkills`/`sessions` 三个字段），读取走 `describe()` 描述符、写入走 `replace(条目id, 完整区段)`；≤ 0.1.6 的旧宿主仍走原 `register()` 通道，同一构建两代通吃。命名空间按运行时实际的 profile 条目 id 解析，未经 Loader 挂载时回退到历史字面量 `capability-panel`。volatile 标记用 `.extra('volatile', true)` 施加而非 `.volatile()`——后者仅 schemastery ≥ 3.18.4 才有，旧副本会直接在加载期抛 TypeError，前者在所有受支持版本上产出完全相同的元数据。
- 新版 dsh 宿主（cordis ≥ 4.0.x）下面板不再 500：可选宿主服务改经非严格 `ctx.get(name, false)` 通道解析，启动或 HMR 重载中处于激活过渡期的提供方也能正常取到——此前 `settings.register` 可能落在一个 undefined 查询结果上导致整页加载失败。settings scope 首次绑定失败后也会重试，不再缓存坏值。已对 cordis 4.0.2（dev 依赖）与 4.0.4（dsh 0.1.7-alpha.2）实测验证。
- dsh 0.1.7 下 Settings → Capability Panel 不再报错：宿主把预设注册表拆到了新包并删除了 `standingKeyFor`，面板改为运行时探测——新版走 `acquireScope` 租约（读取完成即释放），旧版（≤ 0.1.6）继续走 `standingKeyFor`，同一构建两代通吃。
- 新版宿主预设花名册不再携带 `trust`/`path`：面板如实省略该字段而不再判整个 payload 非法（旧宿主仍照常显示）。代价是新版宿主下「按预设名打开其目录」暂不可用；工具、技能、开关等全部功能不受影响。

## [1.2.1] - 2026-09-17

### Fixed

- MCP tools masked by ANOTHER plugin for the session (e.g. a lazy-load manager's session-scoped restrict) no longer display as on in the session panel: rows now reflect the session's actual reachability, matching how system tools and skills were already judged. Previously the MCP list merged the global registry in and only consulted this plugin's own disable tables, so externally masked tools read as callable when the model cannot call them.

## [1.2.0] - 2026-09-17

Feature release: offline MCP visibility, late-registration defaults enforcement, and a restyled preset picker.

### Added

- MCP servers declared in the host composition stay visible even when they currently register no tools (an on-demand local service that isn't running): the row lists the positions already stored off for it, marked honestly as "no tools registered", with a **Reload** button that hot-swaps the plugin instance to retry the connection now instead of waiting out the client's backoff. Both the session panel and Settings → Capability Panel show it.
- A GitHub feedback link sits at the foot of the session panel.

### Changed

- The preset picker in Settings → Capability Panel is now a borderless pill with a theme-owned popup menu, matching the host's model selector instead of the native `<select>`.

### Fixed

- Tools that register mid-session (an on-demand MCP server connecting after the session was created) no longer bypass the preset's stored defaults: registry changes now re-apply the session's masks, idempotently and per-session serialized.
- Enabling an MCP server from its row now also clears per-tool masks a partial default left behind — previously the row read on while those tools stayed denied.
- MCP server defaults seeded by a preset now display correctly in the session panel: a stored default that covers every tool a server exposes registers as a server-level mask (what the server row reads), while a partial default stays per-tool. Previously the per-tool restricts did deny the calls, but the server row read the server-level map and showed the server on.

## [1.1.1] - 2026-09-11

Bugfix release for the preset-defaults lifecycle and two 0.1.5 host changes.

### Fixed

- Preset defaults now apply when a session's agent preset is switched after creation (the picker recomposes a blank session): seeded masks from the original composition survive the scope rebind, so the session's capability state is torn down and re-seeded from the newly selected preset, with the session's own recorded switches replayed on top. Previously the switch left the original preset's defaults in place and never applied the new ones.
- Capability mutations are serialized per session: seeding, restore, re-seed, and panel toggles all interleave skill I/O with the re-seed teardown, so a preset switch landing mid-seed could pile old-preset masks into the fresh state. One queue per session makes every mutation see a coherent state; cross-session work stays parallel.
- The composer's insert-command button no longer replaces an in-progress draft: newer hosts dropped the slot's `input` snapshot prop, which read as an empty draft and overwrote it. The panel now reads the live draft through the `useInput` selector prop and appends the slash command as before.
- Settings → Capability Panel no longer 503s the whole preset list when one preset fails to mount (e.g. a host upgrade tightened a plugin's config schema, as dsh 0.1.5 did for the persona row): the failing preset is listed as broken with the mount error, and every other preset lists and toggles normally.

## [1.1.0] - 2026-09-09

### Added

- **Source provenance everywhere**: Skills and MCP entries — in both the session panel and Settings → Capability Panel — group under labeled divider rules that say where they come from. Preset-bundled entries group under their preset's name (detected by matching the discovery directory against preset paths); every other group shows its real directory, abbreviated (`~`, session-cwd-relative) and middle-ellipsized when long. Hovering a group divider shows the full path and a folder icon; one click opens that source directory in the system file manager (macOS `open`, Windows `start`, freedesktop `xdg-open`) via the new loopback-only `POST /api/capability-panel/open-folder` route, which also resolves user/project/host/preset sources without a session. MCP servers report their configuration source too: `host` for the host composition, or the composing preset's name.

### Changed

- **UI 升级**: Settings → Capability Panel now speaks the session panel's visual language — compact rounded rows with a hover background instead of per-row hairlines, section titles restyled as real headings (primary, semibold) instead of uppercase micro-labels, and ruled source dividers with cleaner spacing that replace the stacked separator lines.

### Fixed

- Panel-disabled skills no longer misreport their source as `custom`: the disable shadow now inherits the original skill's source and provider, so a disabled `~/.agents` skill still groups under its real source.
- Peer dependency ranges now accept dsh 0.1.3/0.1.5 pre-releases (API compatibility verified through `0.1.5-alpha.1`), so installs against newer dsh builds stop warning.

### Internal

- Removed dead code left over from the pre-surface read path (`collectReplacements`, `SurfaceReplacement`, the `RawEvent.surfaceOp` field, and a compat alias). No behavior change.
- Added `pnpm scan:dead-code` (`scripts/dead-code-scan.mjs`), an advisory dead-code report.

### Documentation

- npm/CI/license badges; zero-configuration install guidance and both entry points; a Support section; CONTRIBUTING.md (English/中文); READMEs now in 日本語 and 한국어.

## [1.0.0] - 2026-09-05

Initial public release.

### Added

- Session capability panel in the composer: every skill, MCP server, and system tool with its true in-context state (`loaded` / `truncated` / `evicted` / `not loaded`) read off the live session's in-memory surface — zero-copy, no log folding.
- Per-session switches for skills, tools, and whole MCP servers, persisted per session id and restored when the session resumes (survives dsh restarts, never leaks across sessions).
- Preset-level default capabilities under Settings → Capability Panel, seeded at agent creation and overridable per session.
- Blocked-attempt counts for capabilities the model still calls after being disabled.
- One-click `/skill-name` composer fill, name/description/state filtering, MCP tools grouped by server.
- Loopback-only data route `/api/capability-panel` (+ `/stats`, `/presets`); panel copy in 中文 and English.

[1.4.0]: https://github.com/pure-craft/dsh-capability-panel/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/pure-craft/dsh-capability-panel/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/pure-craft/dsh-capability-panel/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/pure-craft/dsh-capability-panel/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/pure-craft/dsh-capability-panel/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/pure-craft/dsh-capability-panel/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/pure-craft/dsh-capability-panel/releases/tag/v1.0.0
