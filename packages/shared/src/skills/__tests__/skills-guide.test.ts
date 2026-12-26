/**
 * The skills guide the agent reads before it writes a skill (`resources/docs/skills.md`). It named one folder, the
 * workspace's, so "a skill for this project" was kept out of the project's repository; and it promised two front matter
 * keys that nothing acts on, so the agent wrote `alwaysAllow: ["Bash"]` into a skill of its own.
 */
import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import matter from 'gray-matter';
import { PROJECT_AGENT_SKILLS_DIR, PROJECT_NEXGILE_SKILLS_DIR, loadSkill } from '../storage.ts';
import { readSkillPaths } from '../skill-paths.ts';

const guide = readFileSync(join(import.meta.dir, '../../../../agent-resources/resources/docs/skills.md'), 'utf8').replaceAll('\r\n', '\n');
/** The examples of a whole SKILL.md: fenced blocks that begin with front matter. */
const examples = [...guide.matchAll(/```(?:yaml|markdown)\n(---\n[\s\S]*?)```/g)].map(match => match[1]!);

describe('the skills guide', () => {
  it('names the folder of each level the loader reads, the project first', () => {
    for (const folder of [`{project folder}/${PROJECT_NEXGILE_SKILLS_DIR}/{slug}/`, `{project folder}/${PROJECT_AGENT_SKILLS_DIR}/`, '{workspace folder}/skills/{slug}/', '~/.nexgile-opencode/skills/{slug}/']) {
      expect(guide).toContain(folder);
    }
    expect(guide).toContain('mkdir -p .nexgile/skills/my-skill');
  });

  it('shows examples that load, with no key that has no effect', () => {
    expect(examples.length).toBeGreaterThanOrEqual(4);
    const workspace = mkdtempSync(join(tmpdir(), 'skills-guide-'));
    try {
      examples.forEach((example, i) => {
        const folder = join(workspace, 'skills', `example-${i}`);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'SKILL.md'), example);
        expect(loadSkill(workspace, `example-${i}`)?.metadata.description).toBeTruthy();
        const { data } = matter(example);
        expect(Object.keys(data)).not.toContain('alwaysAllow');
        expect(Object.keys(data)).not.toContain('globs');
        expect(readSkillPaths(data.paths).problem).toBeUndefined();
      });
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});
