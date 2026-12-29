/**
 * SSK-3.1: the catalogue of built-in skills. The generated module is current; every file of `builtin/` is a valid
 * skill named after its file with a positive version; the catalogue starts with the three writing rules (protected),
 * holds each source and name once, and gives a copy's text without the `version` line; `newerVersionOf` offers only a
 * higher version than both the copy's and the kept one.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BUILTIN_DIR, BUILTIN_GENERATED_PATH, builtinFolderFiles, generatedBuiltinSkills } from '../../scripts/builtin-skills.ts';
import { readSkillFrontMatter, skillIssues } from '../skills.ts';
import { BUILTIN_SKILLS, builtinCatalogue, builtinSkillOf, catalogueFileProblem, newerVersionOf, SKILL_SOURCE_PATTERN } from '../skills/builtin.ts';
import { copyTextOf, shippedVersionOf } from '../skills/builtin-text.ts';
import { frontMatterOfMarkdown } from '../steering/front-matter-rules.ts';
import { WRITING_RULES } from '../skills/writing-rules.ts';

const plan = (version: string | null, extra = '') =>
  `---\nname: plan\ndescription: "Use when the team asks for a plan of the next phase."\ncategory: work_items\n${version === null ? '' : `version: ${version}\n`}${extra}---\n\n# Plan\n\nSteps.\n`;

describe('the catalogue', () => {
  it('builtin.generated.ts is the folder as it is', () => {
    expect(readFileSync(BUILTIN_GENERATED_PATH, 'utf8')).toBe(generatedBuiltinSkills());
    for (const f of builtinFolderFiles(BUILTIN_DIR)) expect({ file: f.file, problem: catalogueFileProblem(f) }).toEqual({ file: f.file, problem: null });
  });

  it('starts with the three writing rules, protected, and holds each source and name once', () => {
    expect(BUILTIN_SKILLS.slice(0, 3).map((s) => [s.source, s.name, s.protected])).toEqual(WRITING_RULES.map((w) => [w.source, w.name, true]));
    expect(BUILTIN_SKILLS.filter((s) => !s.protected).every((s) => s.source.startsWith('builtin/'))).toBe(true);
    expect(new Set(BUILTIN_SKILLS.map((s) => s.source)).size).toBe(BUILTIN_SKILLS.length);
    expect(new Set(BUILTIN_SKILLS.map((s) => s.name)).size).toBe(BUILTIN_SKILLS.length);
    for (const s of BUILTIN_SKILLS) {
      expect(SKILL_SOURCE_PATTERN.test(s.source)).toBe(true);
      expect(Number.isInteger(s.version) && s.version >= 1).toBe(true);
      expect(s.description.length).toBeGreaterThan(0);
      // a copy's text: the keys a skill has (SSK-2.2: rules for the writing rules), no version
      expect(frontMatterOfMarkdown(s.markdown)!.split('\n').map((l) => l.split(':')[0])).toEqual(s.protected ? ['name', 'description', 'category', 'rules'] : ['name', 'description', 'category']);
      expect(skillIssues(readSkillFrontMatter(s.markdown))).toEqual([]);
      expect(builtinSkillOf(s.source)).toBe(s);
    }
    expect(builtinSkillOf('builtin/no-such-skill')).toBeUndefined();
    expect(builtinSkillOf(null)).toBeUndefined();
  });

  it('a catalogue of other files: sorted by file, sources builtin/<name>, not protected', () => {
    const files = [{ file: 'zeta.md', text: plan('3').replace(/plan/g, 'zeta').replace('# Plan', '# Zeta') }, { file: 'plan.md', text: plan('2') }];
    const c = builtinCatalogue(files);
    expect(c.slice(3).map((s) => [s.source, s.name, s.title, s.version, s.protected, s.category])).toEqual([
      ['builtin/plan', 'plan', 'Plan', 2, false, 'work_items'],
      ['builtin/zeta', 'zeta', 'Zeta', 3, false, 'work_items'],
    ]);
    expect(c[3]!.markdown).toBe(plan(null));
    expect(builtinSkillOf('builtin/plan', c)).toBe(c[3]);
  });

  it('reverse engineering: the options of its first card speak to the person who reads them, each with its name, which the run is asked for later', () => {
    const card = builtinSkillOf('builtin/reverse-engineering')!.markdown.split('its three options')[1]!.split("Then save `{ step: 'mode'")[0]!;
    // the name stands inside the words: a model that was given it in front of them left it out, and "Autonomous" was nowhere on the card
    const options = [...card.matchAll(/^- "(\w+): (.+)"(?: \(the recommended one\))?$/gm)];
    expect(options.map((o) => o[1])).toEqual(['Cooperative', 'Autonomous', 'Prototype']);
    for (const [, , words] of options) {
      expect(words).not.toMatch(/\byou (?:show|settle|write|would)\b|the person/i);
    }
  });

  it('reverse engineering: what a rule says of code that nothing uses stands in the language of the documents', () => {
    const says = builtinSkillOf('builtin/reverse-engineering')!.markdown.split('**Code that nothing seems to use.**')[1]!.split('\n')[0]!;
    // the words are given for English only: before, a Chinese rule ended with this English sentence
    expect(says).toMatch(/in the language of the documents[^"]*\(in English with the words "; nothing in the code uses it, and whether it still runs is not known"\)/);
  });

  it('reverse engineering: a limit is worked out to the day, not taken from how it sounds', () => {
    const says = builtinSkillOf('builtin/reverse-engineering')!.markdown.split('**The code behind each rule.**')[1]!.split('\n')[0]!;
    expect(says).toContain('Work out what holds exactly at the limit');
    expect(says).toContain('Say from which day to which day the code counts');
  });

  it('data migration mapping: the new tables may stand in the code the person names, and an empty template is no reason to stop', () => {
    const skill = builtinSkillOf('builtin/data-migration-mapping')!.markdown;
    const stop = skill.split('\n').find((l) => l.includes('say so and stop'))!;
    // before, it stopped whenever the design listed no tables, also when the person had named the folder of the code
    expect(stop).toContain('neither the design nor the person says what the new tables are');
    expect(skill).toContain('A document that is still the empty template settles nothing. It is no reason to stop');
    expect(skill.split('**The new side comes from the design.**')[1]!.split('\n')[0]).toContain('take them from there: read the entities');
  });

  it('refuses a file that is not a usable skill, saying why', () => {
    const cases: Array<[string, string, RegExp]> = [
      ['plan.md', plan(null), /no `version`/],
      ['plan.md', plan('0'), /no `version`/],
      ['plan.md', plan('1.5'), /no `version`/],
      ['plan.md', plan('-1'), /no `version`/],
      ['plan.md', plan('two'), /no `version`/],
      ['Plan.md', plan('1'), /file name/],
      ['plan.txt', plan('1'), /file name/],
      ['other.md', plan('1'), /`name` is not the file name/],
      ['plan.md', plan('1').replace('category: work_items', 'category: cooking'), /category/],
      ['plan.md', plan('1').replace(/description: .*\n/, ''), /description_required/],
      ['plan.md', plan('1').replace(/\n/g, '\r\n'), /CR line ends/],
      ['plan.md', `${plan('1')}${'x'.repeat(600_000)}`, /larger/],
    ];
    for (const [file, text, why] of cases) expect({ file, problem: catalogueFileProblem({ file, text }) ?? '' }).toEqual({ file, problem: expect.stringMatching(why) });
    expect(() => builtinCatalogue([{ file: 'plan.md', text: plan(null) }])).toThrow(/builtin\/plan.md/);
  });
});

describe('versions', () => {
  it('shippedVersionOf reads a positive integer of the front matter only; copyTextOf drops that line and nothing else', () => {
    expect(shippedVersionOf(plan('12'))).toBe(12);
    expect(shippedVersionOf(plan(null))).toBeNull();
    expect(shippedVersionOf('# No front matter\n\nversion: 3\n')).toBeNull();
    expect(copyTextOf(plan('12'))).toBe(plan(null));
    expect(copyTextOf(plan(null))).toBe(plan(null));
    // a `version:` in the body stays
    const body = `${plan('2')}\nversion: 9\n`;
    expect(copyTextOf(body)).toBe(`${plan(null)}\nversion: 9\n`);
  });

  it('newerVersionOf: only a shipped version above the copy\'s and the kept one', () => {
    const s = { ...BUILTIN_SKILLS[0]!, version: 3 };
    expect(newerVersionOf(s, 3, null)).toBeNull();
    expect(newerVersionOf(s, 2, null)).toBe(3);
    // a copy made before versions is version 1
    expect(newerVersionOf(s, null, null)).toBe(3);
    expect(newerVersionOf({ ...s, version: 1 }, null, null)).toBeNull();
    // Keep mine hides it until the next version
    expect(newerVersionOf(s, 2, 3)).toBeNull();
    expect(newerVersionOf({ ...s, version: 4 }, 2, 3)).toBe(4);
    // a source this release no longer ships
    expect(newerVersionOf(undefined, 1, null)).toBeNull();
  });
});
