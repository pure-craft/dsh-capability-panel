# dsh-capability-panel

[![npm](https://img.shields.io/npm/v/dsh-capability-panel)](https://www.npmjs.com/package/dsh-capability-panel) [![CI](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml/badge.svg)](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml) [![license](https://img.shields.io/npm/l/dsh-capability-panel)](LICENSE)


[English](README.en.md) | 中文 | [日本語](README.ja.md) | [한국어](README.ko.md)

**一站式管理 MCP 服务器、技能（Skills）与工具（Tools）：看清 DeepSeek Harness agent 此刻真正能触达什么，并随时开关——按会话或按 preset。**

一个技能与 MCP 管理面板：每个技能、每个 MCP 服务器、每个系统工具，都有真实的"在不在上下文里"状态，和一个从下一步模型调用就生效的开关。

![会话中的能力面板:技能带加载状态、MCP 按服务器分组、每行一个开关](docs/images/panel-session.png)

---

## 速查(agent 快速参考)

| | |
|---|---|
| 是什么 | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)(`dsh`)的 web 插件：一个技能与 MCP 管理面板，列出当前会话的技能（skills）、MCP 服务器（MCP servers）与系统工具（tools）及其真实的在不在上下文状态，并能逐项开关 |
| 什么时候用 | 回答"为什么 agent 不知道这个技能";看一个加载过的技能是否挺过了剪枝/压缩;只在当前会话里关掉某个工具或 MCP 服务器;为 preset 设置默认能力集合;统计关闭后被拦截的调用次数 |
| 安装 | `dsh plugin --profile web add dsh-capability-panel`(然后重启 dsh) |
| 要求 | DSH 0.4 Web 界面（`^0.4.0-rc.1`，完整范围见 `engines.dsh`）。`@deepseek-ai/*` peer 全部由宿主提供 |
| 数据 | 设置区段在当前 profile 补丁中本插件条目的 volatile Config 里（落盘经宿主 `configEditor`）；拦截统计在宿主 `storageDomain` 的 `capability_panel_stats`，全局洞察索引在 `capability_panel_insights`；API `/api/capability-panel` 由宿主 webServer 认证保护 |
| 包 | npm 上的 `dsh-capability-panel`;bundle id `capability-panel` |

## 为什么

技能"装好了"和技能"此刻在模型的上下文里"是两件事——而只有后者能回答"为什么 agent 不知道这个"。两者之间隔着上下文管理：工具结果剪枝器会截断过长的返回，压缩会把整段历史换成一条摘要。你眼看着五分钟前加载过的技能，可能已经部分或全部离开了模型的视野，而它的加载记录还永久躺在日志里，假装一切如常。

有时你也只是想让模型在这一个对话里别再碰某个工具——不是卸载插件，不是改配置文件重启，就只是这一个会话、从下一步开始。

这个插件把这两件事变成输入框右侧的一个面板。

## 功能：Skills、MCP 与工具管理

- **真实的加载状态。** 每个技能报告的是模型在下一次请求里实际能看到什么：`已加载`（完整指令在上下文里）/ `已截断`（剪枝器留下首尾、挖掉中间）/ `已挤出`（被压缩整体吞掉）/ `未加载`——外加累计加载次数，被挤出后重新加载的技能读作"已加载 ×2"。
- **重启不丢的会话级开关。** 关掉当前会话里的一个技能、一个工具或一整个 MCP 服务器：从下一次提示组装生效，重启 dsh 后随该会话恢复，且绝不碰其他会话、绝不动对话历史。

> **DSH 核心限制：**当前版本的 `tools.restrict()` 只能从模型的工具清单中移除继承的工具，不能移除 agent 自己注册的工具。这类会话自有工具关掉后仍会占用模型请求中的工具定义；插件仍会拦截其执行并提示模型不要调用，但不能承诺它从上下文消失。需要核心提供可选择限制自有工具的接口，详见 [Issue #14](https://github.com/pure-craft/dsh-capability-panel/issues/14)。

- **Preset 默认。** 左侧主导航 → 能力面板，为每个 agent preset 存一份默认能力集合；之后新建或恢复的会话继承它。Preset 默认只是起点，会话里仍然可以覆盖。Shell 和终端工具归在 Tools。
- **CLI 用法管理。** 在能力面板的 CLI 标签直接填写命令名和用法并保存。只有启用该条目的预设会把用法加入对应的 Agent 上下文。登记不会检查命令是否安装，不会安装或运行命令，也不改变工具权限。请勿在用法中填写令牌、密码等秘密：用法会传给模型。通过官方机制注册的 CLI 连接器（包括三方实现）会单独只读列出连接器名称与包名；官方飞书、企业微信、钉钉、腾讯会议会额外补充命令名。安装、路径和账号仍由连接器管理；本地有同名条目时会提示。
- **MCP 按服务器分组。** 两个服务器挂着两百个工具也能扫得过来：折叠成每服务器一行，一次开关整组。
- **离线服务器照常列出。** `mcpManager` 里已配置、但当前没注册任何工具的 MCP 服务器（比如没启动的本地按需服务）仍会显示一行——如实标注「无已注册工具」，列出已存的关闭项，并附一个「重载」按钮通过 `mcpManager.restart()` 重试连接。会话中途才注册上来的工具也会自动继承已存的默认。
- **按来源分组。** 技能按真实发现目录在带标签的分隔线下聚类（`~/.dsh/skills`、项目相对路径，过长时中间省略），MCP 服务器按宿主或所属 preset 区分——"这个技能是从哪来的"一眼即有答案。
- **一键打开源文件夹。** 悬停分组分隔线会出现文件夹图标，点击即通过宿主 `desktopFiles` 服务打开该来源目录；部署策略禁止或宿主未提供桌面文件服务时明确提示不可用，不会绕过沙箱自行执行打开器。
- **拦截计数。** 模型在你关掉某项之后仍然尝试调用，面板会计数——这是"模型在凭记忆行动、开关需要更响亮的告知"的信号。
- **一键填入命令。** 技能行上的纸飞机按钮把 `/skill-name` 放进输入框，等你自己的回车。
- **快速筛选。** 按名称、描述或状态文案匹配（搜"已截断"或"truncated"都可以），命中时描述自动展开。

## 工具洞察（MVP）

- **按需查看。** 会话输入区的「工具洞察」入口默认查看当前工作区；**左侧主导航 → 能力面板 → 使用统计**无需会话即可查看全局。可按 preset、工具／Skills 分类、关键词和时间范围筛选。默认以横向条形图显示使用次数排行，也可切换为未使用优先。近 7 天和近 30 天按 UTC 日历日计算（含今天）。
- **统计范围不是开关范围。** 洞察中的能力开关复用现有会话能力开关，只影响当前会话的后续调用，不修改 preset 或全局能力配置。指定 preset 的筛选只读展示使用记录，不会把其他 preset 的统计误当成当前会话清单；没有会话时也不能关闭能力。任何能力都不会自动禁用。
- **缺失不是零。** 统计只覆盖已观测记录；历史覆盖不完整时显示「数据不足」，没有记录的能力不会直接判为未使用。持久化的历史索引只是使用次数的下界（lower bound），宿主重启后必须重新验证日志才能恢复完整覆盖判断，不能据此断言从未使用。
- **历史补录由你触发。** 点击「补录历史会话」按需处理，每批最多读取 2000 个事件、访问 20 个会话，并显示剩余会话数；需要时再次点击继续，不会打开页面就自动全量扫描历史。

## 工程品质

- **测试完备**：700+ 测试，typecheck + 类型感知 lint + 100% 覆盖率门槛（语句/分支/函数/行）在 CI 上对每次 push 和 PR 强制执行，并构建、打包后在隔离的 DSH 0.4 环境中做安装冒烟。
- **失败诚实**:任何一环读不到(技能注册表、会话视图、设置存储),面板显示部分数据加明确的降级提示——绝不把"读失败"伪装成"列表为空"。
- **写入不竞态**:preset 默认和会话开关共享一条串行写队列,两个面板同时写也互不覆盖。
- **不拖累宿主**:agent 创建监听做了完整的失败隔离——插件的任何异常都不会阻止你的会话启动。
- **本地优先，零网络**：数据路由注册在宿主 `webServer` 上并沿用宿主的会话认证与 `no-store` 策略，插件没有外呼、没有遥测、没有第三方服务——配置、统计与洞察索引都只留在本机宿主存储中（见“数据存放”）。
- **长会话依然秒开**:6 万事件、几十 MB 日志的会话上,面板即点即开:零拷贝 surface 直读,打开时才读一次,没有轮询和后台任务。
- **历史保留式开关**:开关永不改写对话历史——被关掉的能力在日志里原样保留,"已关闭"告知在每次组装时现算。每个开关都是可后悔的决定,不是不可逆的手术。
- **只走官方扩展点**：全部能力来自 DSH 0.4 的公开接缝（`Config`/`configEditor`、`storageDomain`、`mcpManager`、`desktopFiles`、`tools.getAll`/`tools.restrict`、`connectorAccounts`、`sessionProjections`、UI slots），客户端交互控件统一使用 DSH 导出的 UI 包（`@deepseek-ai/dsh-client-ui-primitives/client`），不再引入 Base UI 或宿主内部 store 包；没有猴子补丁，宿主升级时更不容易碎。
- **主题免费**:颜色全部走宿主 design token,图标、开关与分段控件直接用宿主组件库——浅色/深色、语言切换都自动跟随,不需要自己维护主题。
- **国际化友好**:面板文案跟随宿主界面语言(中/英),文档四种语言逐节对齐。

## 安装

从插件市场，或直接从仓库安装：

```bash
dsh plugin --profile web add dsh-capability-panel
# 或
dsh plugin --profile web add github:pure-craft/dsh-capability-panel
```

安装后需要重启 dsh 才生效。

需要 DeepSeek Harness 0.4 的 Web 界面（`dsh web` 或桌面应用，最低 `0.4.0-rc.1`）。插件已按 0.4 的插件契约移除旧宿主兼容分支与宿主内部包依赖，不再支持 0.3 及更早版本。所有 `@deepseek-ai/*` 运行时依赖都由宿主提供，无需另行安装。

**安装即用，不需要预先配置。** 重启后可从这些位置访问：

- 任意对话输入框右侧的**面板图标**——点开就是会话面板
- **左侧主导航 → 能力面板**——管理每个 preset 的默认能力、查看全局使用统计

`--profile web` 就是 dsh web GUI 使用的配置档；如果你平时用 `dsh web` 启动界面，照抄命令即可。也可以在插件市场里搜索 "capability panel" 一键安装。卸载用 `dsh plugin --profile web remove dsh-capability-panel`；配置、统计和洞察索引由宿主存储保留（见“数据存放”）。

## 使用

打开任意对话，点输入框右侧的面板图标，面板向上展开。

- 顶部三个分区：**技能 N** / **MCP N** / **工具 N**，各带实时计数
- 每行右侧的开关立即生效——不刷新、不重启
- 点击行本身展开描述
- 顶部筛选框匹配名称、描述或状态文案，下方有 `X / Y` 命中计数
- 分隔线把技能按真实发现目录归类（MCP 按宿主或 preset 归类）——悬停分隔线查看完整路径，点击通过宿主 `desktopFiles` 打开该文件夹（不支持时置灰并说明）
- 被关闭的行变暗，同时模型的系统提示里会被告知"用户关闭了这些能力"
- 底部固定底栏常驻「反馈问题」，直达 issue 页

`run_code` 是保留的 Code Mode 传输通道——注册表禁止遮罩它，所以它的开关锁定为开。

两个作用域，同一组开关：**输入框里的面板**绑定你眼前的会话（重启后随它恢复）；**左侧主导航 → 能力面板**决定之后每个会话从什么状态开始。Preset 默认在会话 agent 创建时读取；插件挂载或重载时，也会为已存在的 agent 恢复默认值和已存的会话开关（会话开关优先）。修改默认值不会立即改写运行中的 agent，也不会改写 preset 文件。


## 工作原理

**生而轻量。** 插件零运行时依赖——React、UI 组件和全部 `@deepseek-ai/*` 都由宿主提供——读取也是零拷贝:加载状态来自 live session 的内存 surface(模型下一次将看到的内容),从不对持久日志重新折叠,打开面板的代价是一次引用扫描,而不是解析历史。

开关是下一次提示组装上的薄覆盖层——技能用同名影子、工具用注册表遮罩——外加一条组装时现算的"你关了什么"的告知。会话开关以会话自己的 id 持久化在插件设置命名空间里,恢复的会话恰好拿回自己的开关,对话日志永不被写入。

## 数据存放

- Preset 默认值、CLI 登记、洞察入口开关与会话绑定的开关位置：存在当前 profile 补丁中本插件条目的 volatile Config（通过宿主 `configEditor.edit()` 读改写，保留注释与宿主校验）。会话开关在 `sessions.<sessionId>` 下，最多保留 200 个会话、最旧的先淘汰。
- 拦截统计：宿主 `storageDomain` 的 `capability_panel_stats` 域。旧版 `$DSH_HOME/capability-panel/stats.jsonl` 会在首次读取时一次性导入该域并重命名为 `stats.jsonl.migrated`，之后不再写入旧文件。
- 洞察索引：宿主 `storageDomain` 的 `capability_panel_insights` 域保存按会话的聚合检查点；打开页面只读取检查点与 live session surface，补录历史由「补录历史会话」按需触发。

数据路由 `/api/capability-panel` 注册在宿主 `webServer` 上，由宿主完成认证；插件不再自行判断连接对端地址，所有 JSON 响应固定 `cache-control: no-store`。

## 开发

```bash
pnpm install
pnpm dev        # watch 构建
pnpm build      # 构建 host 与 client 两半
pnpm test       # 跑测试
pnpm typecheck  # 类型检查
pnpm lint       # oxlint(含 type-aware 规则)
pnpm check      # typecheck + lint + test
pnpm run test:coverage  # 测试 + 100% 覆盖率门禁
pnpm scan:dead-code  # 死代码巡检报告(仅提示,不做门禁)
```

改动 host 半需要重启 dsh;client 半在 `dsh web` 与 watch 构建同时运行时热替换。

## 支持

如果这个面板帮你省过一次排查，点个 [star](https://github.com/pure-craft/dsh-capability-panel) 让更多人能找到它；也欢迎顺手分享给同样在折腾 dsh 的朋友。Issue 和 PR 都欢迎——详见[贡献指南](CONTRIBUTING.zh.md)。

版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

[MIT](LICENSE)
