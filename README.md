# dsh-capability-panel

[![npm](https://img.shields.io/npm/v/dsh-capability-panel)](https://www.npmjs.com/package/dsh-capability-panel) [![CI](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml/badge.svg)](https://github.com/pure-craft/dsh-capability-panel/actions/workflows/check.yml) [![license](https://img.shields.io/npm/l/dsh-capability-panel)](LICENSE)

[English](README.en.md) | 中文

**一站式管理 DeepSeek Harness 的能力与上下文：看清当前会话真正能触达的技能、MCP 与工具，按 preset 配置默认能力与 CLI 用法说明，查看调用统计并据此收敛上下文，减少不常用能力对 token 的占用。**

一个技能、MCP、工具与 CLI 用法管理面板：每个技能、MCP 服务器和系统工具都有真实的“在不在上下文里”状态，以及从下一次模型调用就生效的开关；CLI 用法可按 preset 注入 Agent 上下文；数据统计页帮助判断哪些能力值得保留。

![会话中的能力面板：真实的加载状态、来源分组与逐项开关](docs/images/panel-session.png)

---

## 速查（agent 快速参考）

| | |
|---|---|
| 是什么 | [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（`dsh`）的 web 插件：会话能力面板 + 按 preset 的默认能力与 CLI 用法配置 + 调用数据统计 |
| 什么时候用 | 排查“为什么 agent 不知道这个技能”；确认加载过的技能是否挺过剪枝或压缩；只关闭当前会话里的某个工具或 MCP 服务器；为 preset 设置默认能力；让模型在指定 preset 知道有哪些 CLI 可用及怎么用；查看调用分布和低频能力，收敛默认上下文以节省 token |
| 安装 | `dsh plugin --profile web add dsh-capability-panel`（然后重启 dsh） |
| 要求 | DSH 0.4 Web 界面（`^0.4.0-rc.1`，完整范围见 `engines.dsh`）。`@deepseek-ai/*` peer 全部由宿主提供 |
| 数据 | 设置区段位于当前 profile 补丁中本插件条目的 volatile Config（经宿主 `configEditor` 落盘）；拦截统计在宿主 `storageDomain` 的 `capability_panel_stats`，洞察索引在 `capability_panel_insights`；API `/api/capability-panel` 由宿主 webServer 认证保护 |
| 包 | npm 上的 `dsh-capability-panel`；bundle id `capability-panel` |

## 为什么

技能“装好了”和技能“此刻在模型的上下文里”是两件事——只有后者能回答“为什么 agent 不知道这个”。两者之间隔着上下文管理：工具结果剪枝器会截断过长的返回，压缩会把整段历史换成一条摘要。你眼看着五分钟前加载过的技能，可能已经部分或全部离开模型视野，而它的加载记录仍永久躺在日志里。

有时你也只是想让模型在这一个对话里别再碰某个工具——不是卸载插件，不是改配置文件重启，只是这一个会话、从下一步开始。

这个面板把三件事放在一起：**看清当前能力、按预设补充 CLI 说明、用调用数据做取舍。**

- **看清当前能力。** 在会话面板和预设配置页查看当前有哪些技能、MCP 服务器、工具与 CLI，以及它们此刻真实的加载状态和开关情况：哪些在上下文里、哪些被剪枝或压缩、哪些已关闭。
- **按预设暴露 CLI 用法。** 把 CLI 命令名和使用说明登记在面板里，只为需要的 preset 注入 Agent 系统上下文，让模型知道有哪些 CLI、分别怎么调用。
- **查看调用统计，优化上下文。** 在数据统计页查看按模式与场景拆分的调用分布、趋势和能力排行，识别真正高频使用的能力与长期低频的部分；据此收敛 preset 默认集合或会话开关，避免不常用能力持续占用提示词和工具定义、浪费 token。统计缺失时不会直接判成“未使用”，避免误关。

## 功能

### 会话能力面板（输入框右侧）

- **真实的加载状态。** 每个技能报告的是模型在下一次请求里实际能看到什么：`已加载`（完整指令在上下文里）/ `已截断`（剪枝器留下首尾、挖掉中间）/ `已挤出`（被压缩整体吞掉）/ `未加载`，并附带累计加载次数；被挤出后重新加载的技能显示为“已加载 ×2”。
- **重启不丢的会话级开关。** 关闭当前会话里的一个技能、一个工具或一整个 MCP 服务器：从下一次提示组装生效，重启 dsh 后随该会话恢复，不影响其他会话，也不改写对话历史。模型会被告知当前关闭了哪些能力。
- **拦截计数。** 模型在能力被关闭后仍尝试调用时，面板会累计拦截次数，作为“模型在凭记忆行动、关闭告知需要更明确”的信号。
- **MCP 按服务器分组。** 折叠为每服务器一行，可一次开关整组工具；`mcpManager` 已配置但当前未注册任何工具的服务器也会如实列出，标注“无已注册工具”，并提供“重载”按钮按宿主机制重试连接（stdio 服务会重启其子进程）。会话中途新注册的工具会自动继承已存默认。
- **按来源分组。** 技能按真实发现目录在分隔线下聚类，MCP 服务器按宿主或所属 preset 区分；悬停分隔线查看完整路径，点击通过宿主 `desktopFiles` 服务打开来源目录，部署策略不支持时明确提示不可用。
- **技能预览与一键填入。** 技能行上的预览按钮在宿主右侧栏打开指令文件；纸飞机按钮把 `/skill-name` 放入输入框，等待你自己按回车。
- **快速筛选。** 按名称、描述或状态文案匹配（搜“已截断”或 `truncated` 都可以），命中时自动展开描述。
- **保留通道。** `run_code` 是 Code Mode 的保留传输通道，其开关锁定为开启。

> **DSH 核心限制：**当前版本的 `tools.restrict()` 只能从模型的工具清单中移除继承的工具，不能移除 agent 自己注册的工具。这类会话自有工具关闭后仍会占用模型请求中的工具定义；插件仍会拦截其执行并提示模型不要调用，但不能承诺它从上下文消失。需要核心提供可选择限制自有工具的接口，详见 [Issue #14](https://github.com/pure-craft/dsh-capability-panel/issues/14)。

### Preset 配置与 CLI 用法（左侧主导航 → 能力面板）

- **Preset 默认能力。** 在“配置”页按 Skills、CLI、MCP 与 Tools 分栏管理每个 Agent preset：Skills、MCP 与 Tools 保存默认开关，之后新建或恢复的会话继承它，会话里仍然可以覆盖；CLI 标签用于按 preset 启用用法说明（见下）。修改默认值不会立即改写运行中的 agent，也不会改写 preset 文件。

  ![能力面板配置页：按预设管理技能、CLI、MCP 与工具](docs/images/panel-settings.png)

- **按 preset 向模型暴露 CLI 用法。** 在 CLI 标签登记命令名和使用说明，并为需要的 preset 开启。每次组装请求时，插件通过宿主 `systemPrompt.context` 把该 preset 启用的 CLI 说明注入 Agent 系统上下文，让模型知道有哪些 CLI 可用、分别怎么调用；未启用的 preset 不会收到说明。说明只作参考数据，不是指令，不会安装或执行命令，也不会授予权限，是否执行仍受现有工具权限与用户请求约束。编辑或删除条目会影响所有 preset，开关只对当前 preset 生效；请勿填写令牌、密码等秘密，因为说明会传给模型。
- **CLI 连接器只读发现。** 通过官方机制注册的 CLI 连接器（包括三方实现）会单独只读列出连接器名称与包名；官方飞书、企业微信、钉钉、腾讯会议会额外补充命令名。安装、路径和账号仍由连接器管理；本地手写条目与官方命令同名时会提示。
- **插件注册 CLI。** 其他 DSH 插件可在 `apply` 中通过可选的 `ctx.capabilityPanel` 服务声明或更新自己的 CLI 用法，随插件升级自动更新、随插件卸载自动撤回，声明只存在于运行时，不会写入配置或安装命令：

  ```ts
  ctx.inject(['capabilityPanel'], (scope) => {
    scope?.capabilityPanel.registerCli({
      packageName: '@acme/dsh-jira',
      name: 'jira-cli',
      usage: 'jira-cli 用于查询和更新 Jira 工作项……',
      presetIds: ['dev'], // 省略表示所有 preset
    });
  });
  ```

  CLI 标签页会把插件提供的条目单独只读展示（命令名、来源包名、使用说明与 preset 范围）；若本地手写条目与注册命令同名，以本地条目为准。

  ![CLI 管理：连接器提供的 CLI 与本地登记的使用说明](docs/images/panel-cli.png)

### 数据统计与工具洞察

这一页用实际调用情况帮助做取舍：哪些能力值得留在默认上下文里，哪些长期低频、可以关掉以节省 token。统计只提供依据，不会自动禁用任何能力。

- **入口与范围。** 会话能力面板底部的“工具洞察”入口进入会话内统计，默认查看当前工作区，可切换全局；**左侧主导航 → 能力面板 → 数据统计**无需会话即可查看全局。可按时间范围（近 7 天 / 近 30 天 / 全部时间，按 UTC 日历日计算并包含今天，默认近 30 天）、模式与能力类型（工具 / MCP / Skills / CLI）筛选；能力排行支持关键词搜索，以及“常用优先”或“低频 / 未使用优先”排序。
- **统计视图。** KPI 卡片展示调用总数、活跃能力、覆盖模式、覆盖会话与已移除能力；模式 × 场景分布以热力矩阵呈现，点击单元格可联动查看该模式与场景的排行；调用趋势按日堆叠展示各能力类型调用量，并提供区间合计、日均和峰值日；能力排行使用 Visx 横向柱状图展示头部项目，下方保留完整明细列表（含最近使用、占比；会话打开时可在行内切换当前会话开关）。
- **统计口径。** 调用次数按能力分别累计。工具包含普通 shell 命令；CLI 仅统计已登记 CLI（能力面板配置、插件注册及官方连接器提供），`git`、`pnpm` 等系统命令归入工具；同一次 shell 调用命中多个已登记 CLI 时分别计数。对应统计口径也会跟随统计区域展示在页面上，避免误读。
- **优化建议（只读）。** 数据统计页在模式筛选下方展示“优化建议”模块与“可精简”模式数量，当前只保留可直接执行的一类规则：**可精简能力**。只看模式中当前**已启用**的 Skills、MCP 与工具（CLI 没有预设开关，不纳入）；模式需可用、能力清单已知且已观测会话数 ≥ 5，所选范围内已观测调用次数为 0 的已启用能力记为可精简。每个模式汇总 1 条，按“类型 → 名称”分组列出**全部**具体能力名，并提供“打开该模式配置”按钮；模式之间按可精简数量 → 占已启用能力比例 → 已观测会话数 → 模式标识排序，最多展示 3 个模式。统计未完整覆盖时仍基于已观测会话给出标注为“可初步精简”的样本判断，不把未观测等同于全量零次。建议不会自动修改 preset 或开关；页面同时展示计算公式与可展开的完整规则说明。已移除但仍有历史调用的能力仍由 KPI 与排行中的“已移除”标记呈现，不再重复作为建议。
- **统计范围不是开关范围。** 洞察中的能力开关复用现有会话能力开关，只影响当前会话的后续调用，不修改 preset 或全局能力配置；没有会话时不能关闭能力，任何能力都不会自动禁用。
- **缺失不是零。** 统计只覆盖已观测记录；历史覆盖不完整时页面显示“数据不足”，没有记录的能力不会直接判为未使用。持久化的历史索引只是使用次数的下界（lower bound），宿主重启后需要重新验证日志才能恢复完整覆盖判断，不能据此断言从未使用。
- **历史补录由你触发。** 在“覆盖会话”KPI 卡片点击“点击补录”后，会打开补录弹窗，可按会话创建时间（最近 7/30/90 天或全部时间）、会话类型（全部会话或仅主会话）、模式以及本次最多处理数量（20/100 个或不设上限）筛选范围；每批最多读取 2000 个事件、访问 20 个会话，并显示所选范围内的剩余会话数。需要时可再次点击继续，不会打开页面就自动全量扫描历史。

![数据统计：按模式与场景查看调用分布、趋势与能力排行](docs/images/panel-insights.png)

> 文档中的界面截图均使用合成演示数据生成，不代表真实会话、CLI 配置或统计数据。

## 工程品质

- **测试完备**：700+ 测试，typecheck + 类型感知 lint + 100% 覆盖率门槛（语句 / 分支 / 函数 / 行）在 CI 上对每次 push 和 PR 强制执行，并构建、打包后在隔离的 DSH 0.4 环境中做安装冒烟。
- **失败诚实**：任何一环读不到（技能注册表、会话视图、设置存储），面板显示部分数据并给出明确的降级提示，绝不把“读失败”伪装成“列表为空”。
- **写入不竞态**：preset 默认和会话开关共享一条串行写队列，两个面板同时写也互不覆盖。
- **不拖累宿主**：agent 创建监听做了完整的失败隔离，插件的任何异常都不会阻止会话启动。
- **本地优先，零网络**：数据路由注册在宿主 `webServer` 上并沿用宿主的会话认证与 `no-store` 策略；插件没有外呼、没有遥测、没有第三方服务，配置、统计与洞察索引都只留在本机宿主存储中。
- **长会话依然轻快**：加载状态直接读取 live session 内存 surface，打开面板时只读一次，没有轮询和后台扫描；历史统计由你手动触发补录。
- **历史保留式开关**：开关永不改写对话历史，被关闭的能力在日志里原样保留，“已关闭”告知在每次组装时现算。
- **只走官方扩展点**：能力来自 DSH 0.4 的公开接缝（`Config`/`configEditor`、`storageDomain`、`mcpManager`、`desktopFiles`、`tools.getAll`/`tools.restrict`、`systemPrompt.context`、`connectorAccounts`、`sessionProjections`、`sessionQuery`/`sessionPersistence`、UI slots），客户端交互控件统一使用 DSH 导出的 UI 包（`@deepseek-ai/dsh-client-ui-primitives/client`），不使用 Base UI 或宿主内部 store 包，也没有猴子补丁。
- **主题与语言跟随宿主**：颜色全部走宿主 design token，图标、开关与分段控件使用宿主组件；面板文案跟随宿主界面语言（中 / 英），中英文文档逐节对齐。

## 安装

从插件市场，或直接从仓库安装：

```bash
dsh plugin --profile web add dsh-capability-panel
# 或
dsh plugin --profile web add github:pure-craft/dsh-capability-panel
```

安装后需要重启 dsh 才生效。

需要 DeepSeek Harness 0.4 的 Web 界面（`dsh web` 或桌面应用，最低 `0.4.0-rc.1`）。插件已按 0.4 的插件契约移除旧宿主兼容分支与宿主内部包依赖，不再支持 0.3 及更早版本。所有 `@deepseek-ai/*` 运行时依赖都由宿主提供，无需另行安装。

`--profile web` 就是 dsh web GUI 使用的配置档；如果你平时用 `dsh web` 启动界面，照抄命令即可。也可以在插件市场里搜索“capability panel”一键安装。卸载用 `dsh plugin --profile web remove dsh-capability-panel`；配置、统计和洞察索引由宿主存储保留。

## 使用与作用域

安装后可从三个位置进入：

- **任意对话输入框右侧的面板图标**：打开当前会话的能力面板，管理这个会话的技能、MCP 与工具开关，并查看当前预设实际暴露给模型的 CLI 说明（只读）。
- **左侧主导航 → 能力面板 → 配置**：为每个 Agent preset 管理默认能力、`CLI 用法`与连接器信息。
- **左侧主导航 → 能力面板 → 数据统计**：无需打开会话即可查看全局调用统计；在会话面板底部点“工具洞察”则默认查看当前工作区。

两个作用域需要分清：**输入框里的会话面板**绑定眼前的会话（重启后随会话恢复），其中的开关只影响该会话后续调用；**左侧主导航 → 能力面板 → 配置**决定之后新建或恢复的会话从什么状态开始。Preset 默认在会话 agent 创建时读取；插件挂载或重载时，也会为已存在的 agent 恢复默认值和已存的会话开关（会话开关优先）。修改默认值不会立即改写运行中的 agent，也不会改写 preset 文件。CLI 用法的开关只作用于 preset，不是会话级开关。

## 工作原理

插件不打包 React 或 `@deepseek-ai/*`，这些模块由宿主提供；客户端交互控件来自 DSH 导出的 UI 包，统计图表使用 Visx（打包进客户端 bundle），配置校验使用 zod。面板读取的加载状态来自 live session 的内存 surface（模型下一次将看到的内容），不会为了打开面板重新折叠持久日志。

开关是下一次提示组装上的薄覆盖层：技能用同名影子、工具用宿主注册表遮罩，再加一条每次组装时现算的“你关了什么”的系统提示告知。会话开关以会话自己的 id 持久化在插件设置命名空间里，恢复的会话恰好拿回自己的开关，对话日志永不被写入。统计由会话事件流聚合为按会话的检查点，CLI 说明通过宿主 `systemPrompt.context` 按 preset 注入。

## 数据存放

- Preset 默认值、CLI 登记与会话绑定的开关位置：存在当前 profile 补丁中本插件条目的 volatile Config（通过宿主 `configEditor.edit()` 读改写，保留注释与宿主校验）。会话开关在 `sessions.<sessionId>` 下，最多保留 200 个会话、最旧的先淘汰。
- 拦截统计：宿主 `storageDomain` 的 `capability_panel_stats` 域。旧版 `$DSH_HOME/capability-panel/stats.jsonl` 会在首次读取时一次性导入该域并重命名为 `stats.jsonl.migrated`，之后不再写入旧文件。
- 洞察索引：宿主 `storageDomain` 的 `capability_panel_insights` 域保存按会话的聚合检查点；打开页面只读取检查点、已观测记录与 live session surface，补录历史由“点击补录”按需触发。

数据路由 `/api/capability-panel` 注册在宿主 `webServer` 上，由宿主完成认证；插件不再自行判断连接对端地址，所有 JSON 响应固定 `cache-control: no-store`。

## 开发

```bash
pnpm install
pnpm dev        # watch 构建
pnpm build      # 构建 host 与 client 两半
pnpm test       # 跑测试
pnpm typecheck  # 类型检查
pnpm lint       # oxlint（含 type-aware 规则）
pnpm check      # typecheck + lint + test
pnpm run test:coverage  # 测试 + 100% 覆盖率门禁
pnpm scan:dead-code  # 死代码巡检报告（仅提示，不做门禁）
```

改动 host 半需要重启 dsh；client 半在 `dsh web` 与 watch 构建同时运行时热替换。

## 支持

如果这个面板帮你省过一次排查，点个 [star](https://github.com/pure-craft/dsh-capability-panel) 让更多人能找到它；也欢迎顺手分享给同样在折腾 dsh 的朋友。Issue 和 PR 都欢迎——详见[贡献指南](CONTRIBUTING.zh.md)。

版本变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 许可证

[MIT](LICENSE)