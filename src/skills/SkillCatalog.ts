import type { LoadedSkill } from "./SkillLoader.js";

export class SkillCatalog {
  private readonly skills: LoadedSkill[];

  constructor(skills: LoadedSkill[]) {
    this.skills = skills;
  }

  search(query: string): LoadedSkill[] {
    const lower = query.toLowerCase();
    return this.skills.filter(skill =>
      skill.name.toLowerCase().includes(lower) ||
      skill.description.toLowerCase().includes(lower)
    );
  }

  formatSummary(query?: string): string {
    const skills = query ? this.search(query) : this.skills;
    if (skills.length === 0) {
      return query
        ? `No skills matched "${query}".`
        : "No skills loaded.";
    }

    return [
      "Skill Catalog",
      ...skills.map(skill =>
        `  ${skill.name} v${skill.version} - ${skill.description} (${skill.tools.length} tools, ${skill.commands.length} commands)`
      )
    ].join("\n");
  }
}
