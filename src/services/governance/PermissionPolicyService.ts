import type { PermissionGate, PermissionPolicy } from "../../agent/PermissionGate.js";
import type { SettingsStore } from "../../settings/SettingsStore.js";

export class PermissionPolicyService {
  private readonly gate: PermissionGate;
  private readonly settingsStore: SettingsStore;

  constructor(input: {
    gate: PermissionGate;
    settingsStore: SettingsStore;
  }) {
    this.gate = input.gate;
    this.settingsStore = input.settingsStore;
  }

  getPolicy(): PermissionPolicy {
    return this.gate.getPolicy();
  }

  async setPolicy(policy: PermissionPolicy): Promise<void> {
    this.gate.setPolicy(policy);
    await this.settingsStore.set("permissionPolicy", policy);
  }

  formatSummary(): string {
    return this.gate.formatSummary();
  }
}
