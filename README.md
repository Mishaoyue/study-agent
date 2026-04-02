# STUDY Agent

`clean-agent` is a clean-room starter project for rebuilding a terminal-first AI agent without copying the reverse-engineered code in this repository.

## Goals

- Keep the architecture close to a modern agent runtime.
- Avoid reusing proprietary implementation details.
- Provide a small, understandable codebase that we can extend safely.

## Current Features

- Interactive terminal REPL
- Session persistence to `.clean-agent/sessions`
- Runtime snapshot persistence to `.clean-agent/snapshots`
- Tool registry
- Permission gate
- Multi-step tool execution loop
- Built-in tools:
  - `bash`
  - `background_bash`
  - `read_file`
  - `write_file`
  - `tasks_list`
  - `task_get`
  - `task_stop`
  - `todo_write`
  - `delegate`
- Pluggable model interface
- Local heuristic model for offline use
- OpenAI-compatible model adapter via environment variables

## Quick Start

```bash
cd clean-agent
npm install
npm run build
npm start
```

## Real Model Mode

You can switch from the heuristic model to an OpenAI-compatible endpoint.

```bash
export CLEAN_AGENT_MODEL=openai
export OPENAI_API_KEY=your_key
export OPENAI_MODEL=gpt-4.1-mini
npm start
```

Optional overrides:

- `OPENAI_BASE_URL`
- `OPENAI_MODEL`

## Example Prompts

- `help`
- `list files in this repo`
- `show package.json`
- `run pwd`
- `write tmp-demo.txt hello from the agent`
- `summarize the package.json file`
- `background npm test`
- `tasks`
- `task <id>`
- `stop task <id>`
- `plan scaffold api; add auth; write tests`
- `delegate summarize package.json and explain the scripts`

## Session Controls

- `npm start -- --resume-latest`
- `npm start -- --session <session-id>`
- `npm start -- --resume <session-id>`
- `/session`
- `/history`
- `/sessions`
- `/tasks`
- `/task <id>`
- `/stop-task <id>`
- `/env`
- `/version`
- `/summary`
- `/persist [name]`
- `/snapshots [list|show <name>]`
- `/session-info [session-id]`
- `/session-search <query>`
- `/replay clone <session-id> [target]`
- `/replay run <session-id> <prompt>`
- `/logs tail [count]`

## Architecture

- `src/index.ts`: process entrypoint
- `src/cli.ts`: REPL
- `src/agent/Agent.ts`: conversation loop
- `src/agent/ToolRegistry.ts`: tool registration and execution
- `src/agent/PermissionGate.ts`: allow/deny policy
- `src/agent/SessionStore.ts`: transcript persistence
- `src/agent/TaskManager.ts`: background task lifecycle
- `src/model/ModelClient.ts`: model interface
- `src/model/HeuristicModelClient.ts`: local placeholder model
- `src/model/OpenAICompatibleModelClient.ts`: real API adapter
- `src/model/createModelClient.ts`: model selection
- `src/tools/*`: built-in tools

## Next Steps

- Add richer subagent coordination
- Add richer permission scopes
- Add streaming output
- Add persistent live task reattachment across restarts
# ai-gent
