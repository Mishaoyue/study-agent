# Clean Agent Standalone: Implemented Features

## 1. 项目定位

`clean-agent-standalone` 是一个独立的 clean-room 终端 AI Agent 项目，目标是复现一套现代 agent runtime 的核心架构，但不直接复制原始仓库实现。

当前项目特征：

- 独立 TypeScript 项目
- 终端 REPL 交互
- 本地会话持久化
- 多工具执行循环
- 子代理委派
- 团队协作与 coordinator/worker 模式
- 经验迁移与失败修复框架
- 可观测性、快照、诊断、恢复能力
- MCP 连接与外部工具扩展

## 2. 运行时核心能力

已实现：

- Agent 主循环
  - 文件: `src/agent/Agent.ts`
  - 支持用户消息、模型响应、工具调用、工具结果回填
- 多步执行
  - Agent 会在单轮请求中执行多轮 tool call
- 流式输出
  - 支持 token 级流式事件
  - CLI 中带 spinner 和流式渲染
- 并行工具执行
  - 通过 `StreamingToolExecutor` 并行执行已批准的工具
- 上下文压缩
  - `ContextCompressor`
  - `/compact`
- 成本估算
  - `CostTracker`
  - `/cost`
- Session 切换与刷新
  - `switchSession`
  - `refreshContext`

相关文件：

- `src/agent/Agent.ts`
- `src/agent/StreamingToolExecutor.ts`
- `src/agent/ContextCompressor.ts`
- `src/agent/CostTracker.ts`
- `src/query/QueryEngine.ts`
- `src/cli.ts`

## 3. 模型层

已实现：

- 统一模型接口
  - `src/model/ModelClient.ts`
- 本地 heuristic model
  - 离线可运行
  - `src/model/HeuristicModelClient.ts`
- OpenAI-compatible provider
  - `src/model/OpenAICompatibleModelClient.ts`
- provider 创建与切换
  - `src/model/createModelClient.ts`
- CLI 配置命令
  - `/provider`

当前支持的配置方向：

- model mode
- provider
- OpenAI model
- OpenAI base URL

## 4. 工具系统

已实现：

- Tool 注册中心
  - `ToolRegistry`
- 工具权限检查
  - `PermissionGate`
- 工具目录搜索
  - `/tool-search`

内置工具包括：

- `agent`
- `bash`
- `background_bash`
- `delegate`
- `read_file`
- `write_file`
- `file_edit`
- `glob_files`
- `grep_text`
- `notebook_edit`
- `todo_write`
- `export_session`
- `tasks_list`
- `task_get`
- `task_stop`
- `task_decompose`
- `config`
- `send_message`
- `web_fetch`
- `web_search`

相关文件：

- `src/tools/*`
- `src/agent/ToolRegistry.ts`
- `src/services/tools/ToolDiscoveryService.ts`

## 5. 会话与恢复能力

已实现：

- Session 持久化
  - `.clean-agent/sessions`
- 列出可恢复会话
  - `/sessions`
  - `/resume`
- 查看会话详情
  - `/session-info [sessionId]`
  - `/resume inspect <sessionId>`
- 预览历史会话
  - `/resume preview <sessionId> [limit]`
- 搜索历史会话
  - `/session-search <query>`
- 克隆会话
  - `/replay clone <sessionId> [targetSessionId]`
- 基于旧会话创建隔离 replay 分支并继续跑
  - `/replay run <sessionId> <prompt>`
- session bridge 导出/导入/恢复
  - `/bridge export <path>`
  - `/bridge import <path>`
  - `/bridge restore <path> [sessionId]`
  - `/bridge restore-current <path> [sessionId]`

相关文件：

- `src/agent/SessionStore.ts`
- `src/services/session/SessionRecoveryService.ts`
- `src/bridge/SessionBridge.ts`

## 6. 快照、日志与诊断

已实现：

- 运行时快照持久化
  - `.clean-agent/snapshots`
  - `/persist [name]`
- 浏览快照
  - `/snapshots`
  - `/snapshots show <name>`
- 运行时日志
  - `.clean-agent/runtime.log`
  - `/logs`
  - `/logs tail [count]`
- 环境信息
  - `/env`
- 版本信息
  - `/version`
- 对话摘要
  - `/summary`
- 运行时诊断
  - `/doctor`
- Git/worktree 检查
  - `/worktree`

相关文件：

- `src/utils/filePersistence.ts`
- `src/services/logging/RuntimeLogger.ts`
- `src/services/diagnostics/DoctorService.ts`
- `src/utils/shellInfo.ts`
- `src/utils/releaseInfo.ts`
- `src/utils/messageSummary.ts`
- `src/utils/worktree.ts`

## 7. 权限、治理与配置

已实现：

- 工具权限模式
  - `allow-all`
  - `ask`
  - `deny-flagged`
- 权限命令
  - `/permissions`
- hooks 总开关与重载
  - `/hooks-control`
- hook 列表查看
  - `/hooks`
- 本地 settings 存储
  - `.clean-agent/settings.json`
- feature flags
  - `/flags`
- 运行时 settings
  - `/settings`

相关文件：

- `src/agent/PermissionGate.ts`
- `src/services/governance/PermissionPolicyService.ts`
- `src/services/governance/HookControlService.ts`
- `src/settings/SettingsStore.ts`
- `src/flags/FeatureFlags.ts`
- `src/hooks/HookRegistry.ts`

## 8. Memory 与经验系统

### Memory

已实现：

- Memory 持久化目录
- memory summary
- memory search
  - `/memory search <query>`
- dream/清理
  - `/memory dream`

相关文件：

- `src/memory/MemoryManager.ts`

### Experience

已实现：

- Experience store
- transfer decision
- repair engine
- transfer engine
- 已接入主 Agent 执行链
  - 用户输入时会先尝试做经验匹配
  - 命中后会把 transfer prompt 注入当前对话
  - 执行结束后会写回 outcome 和 repair 结果
- delegate / replay agent 也会带上同一套 experienceManager
- 当前 transfer decision 查看
  - `/experience`
  - `/experience decision`

这部分已经不只是“存储骨架”，而是已经接进了 Agent、delegate agent、replay agent 的实际运行链路。

相关文件：

- `src/experience/ExperienceManager.ts`
- `src/experience/ExperienceStore.ts`
- `src/experience/TransferEngine.ts`
- `src/experience/RepairEngine.ts`

## 9. Skills、Profiles、Output Styles

已实现：

- 技能目录加载
  - `.clean-agent/skills`
- skill manifest 支持两种形式
  - `skill.json`
  - `skill.md` / `*.skill.md` + YAML frontmatter
- frontmatter skill 支持：
  - `include` 组合多个说明片段
  - `parameters` 参数替换
  - `body` 作为 skill 说明上下文注入
- skills 搜索
  - `/skills-search`
- skills 列表
  - `/skills`
- agent profiles 加载
  - `.clean-agent/agents`
- profiles 列表
  - `/agents`
- output styles 加载
  - `.clean-agent/output-styles`
- output style 列表与切换
  - `/output-style`

相关文件：

- `src/skills/SkillLoader.ts`
- `src/skills/SkillCatalog.ts`
- `src/agents/AgentProfileLoader.ts`
- `src/outputStyles/OutputStyleLoader.ts`

### Skill 泛化能力如何体现

当前项目里，skill 的泛化能力主要体现在以下几个方面：

- 动态加载而不是写死
  - skill 从 `.clean-agent/skills` 目录扫描加载
  - 因此同一套 skill 可以跨不同 session、不同任务、不同项目目录复用

- skill 可以同时携带工具和命令
  - 一个 skill 不只是“说明文档”
  - 还可以注册自己的 tools 和 slash commands
  - 这意味着 skill 可以把一整类任务能力打包复用，而不是只服务某一个固定场景

- skill body 可作为可迁移上下文
  - Markdown/frontmatter skill 支持 `body`
  - `body` 可通过 `include` 拼装，可通过 `parameters` 替换
  - 这让 skill 可以在保持结构不变的前提下适配不同项目、不同参数和不同任务上下文

- skill 接入统一 runtime
  - 加载后的 skill 会进入统一的工具系统、命令系统和 agent runtime
  - 主 agent、delegate agent、team/coordinator 流程都可以复用这些能力

- skill 可与 experience 系统形成泛化闭环
  - 当前 experience 系统已经接入主 Agent / delegate / replay 链路
  - 方向上可以把“哪些 skill/tool 组合对某类任务有效”沉淀为跨任务经验
  - 这部分已经有基础，但还在持续增强中

### 当前 skill 泛化能力的边界

目前已经具备“可复用、可组合、可迁移”的基础，但还没有完全做到强自动泛化：

- 已经做到的
  - 跨任务复用 skill 包
  - skill body 组合与参数化
  - skill 工具/命令统一接入 runtime

- 还在继续增强的
  - 更强的 skill 自动选择
  - 更强的 skill 自动编排
  - 把 experience 系统里沉淀的经验更深地反馈到 skill 选择与执行链里

## 10. 团队协作与任务编排

已实现：

- TeamManager
- Mailbox
- TaskBoard
- coordinator / worker 模式
- team 状态与任务命令
  - `/team`
  - `/team-member`
  - `/team-tasks`
  - `/team-add-task`
  - `/team-claim`
  - `/team-complete`
  - `/team-inbox`
  - `/team-message`
- coordinator 工作流
  - `/coordinator status`
  - `/coordinator plan <goal>`
  - `/coordinator assign`
  - `/coordinator run <worker>`
  - `/coordinator auto-run <worker>`
- proactive scheduler
  - `/proactive`

相关文件：

- `src/team/TeamManager.ts`
- `src/team/Mailbox.ts`
- `src/team/TaskBoard.ts`
- `src/coordinator/Coordinator.ts`
- `src/proactive/ProactiveScheduler.ts`
- `src/commands/teamCommands.ts`

## 11. 后台任务与独立任务框架

已实现：

- Shell 后台任务
  - `/tasks`
  - `/task <id>`
  - `/stop-task <id>`
- Local task framework
  - `/task-runs`
  - `/task-run <prompt>`
- Local agent task runner
  - `src/tasks/LocalAgentTask.ts`

相关文件：

- `src/agent/TaskManager.ts`
- `src/tasks/TaskFramework.ts`
- `src/tasks/LocalAgentTask.ts`

## 12. Assistant 与交互辅助

已实现：

- assistant session status
  - `/assistant`
- suggested next step
  - `/assistant next`
- 历史消息查看
  - `/history`
- 当前 session id
  - `/session`
- help 命令
  - `/help`

相关文件：

- `src/assistant/AssistantSession.ts`
- `src/commands/builtins.ts`

## 13. MCP 支持

项目中已包含：

- `McpClient`
- `McpManager`
- `createMcpCommands(...)`

已挂载的命令：

- `/mcp-connect <name> <command> [args...]`
- `/mcp-disconnect <name>`
- `/mcp-list`

说明：

- MCP 基础结构和 CLI 命令已经接入
- 连接成功后会把 MCP server 暴露出来的工具注册进当前 runtime
- 实际能力仍取决于外部 MCP server 配置与可用性

相关文件：

- `src/mcp/McpClient.ts`
- `src/mcp/McpManager.ts`
- `src/commands/mcpCommands.ts`

## 14. 当前命令面概览

当前已经挂到 CLI 的命令包括：

- `/session`
- `/history`
- `/sessions`
- `/tasks`
- `/task`
- `/stop-task`
- `/export`
- `/compact`
- `/doctor`
- `/resume`
- `/logs`
- `/worktree`
- `/env`
- `/version`
- `/summary`
- `/persist`
- `/snapshots`
- `/session-info`
- `/session-search`
- `/replay`
- `/mcp-connect`
- `/mcp-disconnect`
- `/mcp-list`
- `/provider`
- `/permissions`
- `/hooks-control`
- `/plan-mode`
- `/tool-search`
- `/agents`
- `/settings`
- `/output-style`
- `/decompose`
- `/flags`
- `/memory`
- `/experience`
- `/skills`
- `/hooks`
- `/assistant`
- `/bridge`
- `/services`
- `/skills-search`
- `/team`
- `/team-member`
- `/team-tasks`
- `/team-add-task`
- `/team-claim`
- `/team-complete`
- `/team-inbox`
- `/team-message`
- `/coordinator`
- `/proactive`
- `/task-runs`
- `/task-run`
- `/cost`
- `/help`

## 15. 当前已知边界

目前已经有较完整的 runtime 骨架，但还存在这些边界：

- heuristic model 仍然比较弱，很多复杂任务需要接真实 provider
- `replay run` 机制已经可用，但输出质量取决于当前 model
- MCP、skills、experience 这些层已经接入运行时，但深度和稳健性还可以继续增强
- 后台任务目前是本地 shell 任务，不是完整 daemon/worker service
- UI 目前是 terminal-first，不包含图形界面

## 16. 推荐作为下一阶段继续补的方向

- 更强的 real-model provider 路径
- 更完整的 daemon/background service 管理
- 更强的 experience transfer 接入主 Agent 决策链
- 更细粒度的权限与审批策略
- 更完整的 MCP 生态接入
- 更稳定的多 agent 协作执行链
