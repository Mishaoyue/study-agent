import type { ToolDefinition } from "../types.js";

export const configTool: ToolDefinition = {
  name: "config",
  description:
    "Read or update runtime settings. Parameters: action ('get'|'set'), key, value.",
  inputSchema: {
    required: ["action", "key"]
  },
  async execute(input, context) {
    const action = String(input.action ?? "").trim();
    const key = String(input.key ?? "").trim();
    const value = input.value === undefined ? undefined : String(input.value);
    const settingsStore = (context as Record<string, unknown>).settingsStore as
      | {
          getAll(): Record<string, unknown>;
          get(key: string): unknown;
          set(key: string, value: unknown): Promise<void>;
        }
      | undefined;

    if (!settingsStore) {
      return { ok: false, content: "Settings store is not available in this runtime." };
    }

    if (action === "get") {
      if (key === "*") {
        return { ok: true, content: JSON.stringify(settingsStore.getAll(), null, 2) };
      }
      return { ok: true, content: `${key}=${String(settingsStore.get(key) ?? "")}` };
    }

    if (action === "set") {
      await settingsStore.set(key, value);
      return { ok: true, content: `Updated ${key}.` };
    }

    return { ok: false, content: "Invalid action. Use 'get' or 'set'." };
  }
};
