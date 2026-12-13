import { tool } from "ai";
import { z } from "zod";
import { readSkillBody, type Skill } from "../skills/index.ts";

export function createLoadSkillTool(skills: readonly Skill[]) {
  return tool({
    description:
      "Load the full instructions of an available skill by name. Call this when the task matches a skill's description.",
    inputSchema: z.object({
      name: z.string().min(1).describe("Name of the skill to load"),
    }),
    execute: async ({ name }) => {
      const skill = skills.find((s) => s.name === name);
      if (!skill) {
        return {
          error: `Unknown skill "${name}". Available: ${skills.map((s) => s.name).join(", ") || "none"}`,
        };
      }
      const content = await readSkillBody(skill);
      if (content === null) {
        return { error: `Failed to read skill "${name}"` };
      }
      return { name: skill.name, directory: skill.directory, content };
    },
  });
}
