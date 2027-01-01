/**
 * DPH-4: the part "In full depth" of a skill that Nexgile ships: gone while the switch `specs.full_depth` is off, there while it is on, also
 * for a project whose copy is older than the part, and always above what the team wrote below the shipped text.
 */
import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { skillInstructionsOf } from '../skills.ts';
import { builtinSkillOf, BUILTIN_SKILLS } from '../skills/builtin.ts';
import { fullDepthPartOf, skillTextInForce, withoutFullDepthPart } from '../skills/full-depth.ts';
import { houseRulesOf } from '../skills/house-rules.ts';

const REQUIREMENTS = 'writing-rules/requirements';
const RECOVERY = 'builtin/reverse-engineering';
/** EAS-2: how it asks, one question at a time. */
const GET_STARTED = 'builtin/get-started';
const textOf = (source: string) => skillInstructionsOf(builtinSkillOf(source)!.markdown);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const RULE = '- Every criterion ends with a full stop.';

describe('the part for requirements in full depth', () => {
  it('is in the two skills that write requirements and in the one that asks before it, and in no other', () => {
    expect(BUILTIN_SKILLS.filter((s) => fullDepthPartOf(skillInstructionsOf(s.markdown)) !== null).map((s) => s.source).sort()).toEqual([GET_STARTED, RECOVERY, REQUIREMENTS]);
  });

  it('leaves the text of before, byte for byte, while the switch is off', () => {
    // the texts of version 6, 44 and 14, which had no such part. A new version of the rules for everybody changes these on purpose
    expect(sha(skillTextInForce(textOf(REQUIREMENTS), textOf(REQUIREMENTS), false))).toBe('283cee2ccf4a5946715d52460552564d4f987c1910b276b48f9af5f6eb2e6f4c');
    expect(sha(skillTextInForce(textOf(RECOVERY), textOf(RECOVERY), false))).toBe('f58429ceaaa72e697744b2676f385a4abcbd54a5b34dafe17e628ba50f286618');
    expect(sha(skillTextInForce(textOf(GET_STARTED), textOf(GET_STARTED), false))).toBe('c06b7698143527cbd97618d317e4a048cff2d89955fee8f8171c531073796e21');
    // and every other skill as it is, with the switch or without
    for (const s of BUILTIN_SKILLS.filter((k) => ![REQUIREMENTS, RECOVERY, GET_STARTED].includes(k.source))) {
      const text = skillInstructionsOf(s.markdown);
      for (const isOn of [true, false]) expect(skillTextInForce(text, text, isOn)).toBe(text);
    }
  });

  it('is the text as the project has it while the switch is on, also when the team changed the part', () => {
    const own = textOf(REQUIREMENTS).replace('Eight to fifteen criteria are usual', 'Six to ten criteria are usual');
    expect(own).not.toBe(textOf(REQUIREMENTS));
    expect(skillTextInForce(own, textOf(REQUIREMENTS), true)).toBe(own);
    expect(skillTextInForce(own, textOf(REQUIREMENTS), false)).toBe(withoutFullDepthPart(textOf(REQUIREMENTS)));
  });

  it('says what a list of cases is for, what to do with an open question, and what the page of a feature is like, in a few words', () => {
    const part = fullDepthPartOf(textOf(REQUIREMENTS))!;
    for (const words of ["the project's list of cases", 'open question', 'two or three possible answers', 'names its source', 'A number has its unit, a time its limit', '`## Requirements`', 'only a person asks for the new form', 'keep it short', 'Write a long page in parts', 'named as concluded, with why', 'its limits, rights and errors are its criteria, not requirements of their own']) expect(part).toContain(words);
    // it comes with every answer that writes requirements, beside the list of cases: together about 1,500 tokens
    expect(part.length).toBeLessThan(1_800);
  });
});

describe('a copy that is older than the part', () => {
  const old = withoutFullDepthPart(textOf(REQUIREMENTS));

  it('gets it where the shipped text has it: a copy that nobody changed reads like the newest version', () => {
    for (const source of [REQUIREMENTS, RECOVERY, GET_STARTED]) {
      const before = withoutFullDepthPart(textOf(source));
      expect(before).not.toContain('In full depth');
      expect(skillTextInForce(before, textOf(source), true).trimEnd()).toBe(textOf(source).trimEnd());
      expect(skillTextInForce(before, textOf(source), false)).toBe(before);
    }
  });

  it('gets it below the shipped text that it keeps when the heading that follows it there is gone', () => {
    const own = old.replace('## Before you finish', '## At the end');
    expect(own).not.toBe(old);
    const read = skillTextInForce(own, textOf(REQUIREMENTS), true);
    expect(read).toBe(`${own.trimEnd()}\n\n${fullDepthPartOf(textOf(REQUIREMENTS))}\n`);
    // the same heading in a block of code is no place for it
    const quoted = `${own.trimEnd()}\n\n\`\`\`\n## Before you finish\n\`\`\`\n`;
    expect(skillTextInForce(quoted, textOf(REQUIREMENTS), true)).not.toContain('```\n\n## In full depth');
  });

  it('gets it above what the team wrote, which goes before it', () => {
    for (const heading of ['## House rules\n\n', '']) {
      const own = `${old.trimEnd()}\n\n${heading}${RULE}\n`;
      const read = skillTextInForce(own, textOf(REQUIREMENTS), true);
      expect(read.indexOf('## In full depth')).toBeLessThan(read.indexOf(RULE));
      expect(read.endsWith(`${heading}${RULE}\n`)).toBe(true);
      expect(read.split('## In full depth')).toHaveLength(2);
      expect(houseRulesOf(read, textOf(REQUIREMENTS))).toBe(`${heading}${RULE}`);
    }
  });

  it('gets it first where it keeps nothing of the shipped text', () => {
    const read = skillTextInForce(`${RULE}\n`, textOf(REQUIREMENTS), true);
    expect(read.startsWith('## In full depth')).toBe(true);
    expect(read.endsWith(`${RULE}\n`)).toBe(true);
  });
});

describe("a team's own skill", () => {
  it('stays as it is, with a heading of that name too', () => {
    const own = `# Ours\n\n${RULE}\n\n## In full depth\n\nTen criteria.\n\n### More\n\nThe limits.\n\n## After\n\nThe end.\n`;
    for (const isOn of [true, false]) expect(skillTextInForce(own, null, isOn)).toBe(own);
  });
});

describe('where the part begins and ends', () => {
  it('is its heading and the next one of the same level or above', () => {
    const own = `# Ours\n\n${RULE}\n\n## In full depth\n\nTen criteria.\n\n### More\n\nThe limits.\n\n## After\n\nThe end.\n`;
    expect(fullDepthPartOf(own)).toBe('## In full depth\n\nTen criteria.\n\n### More\n\nThe limits.');
    expect(withoutFullDepthPart(own)).toBe(`# Ours\n\n${RULE}\n\n## After\n\nThe end.\n`);
  });

  it('keeps a heading of that name in a block of code, and a text that is only mentioned', () => {
    const own = `# Ours\n\n\`\`\`\n## In full depth\n\`\`\`\n\nWrite in full depth.\n`;
    expect(withoutFullDepthPart(own)).toBe(own);
    expect(fullDepthPartOf(own)).toBeNull();
  });

  it('is read with the line ends that an import brought', () => {
    const own = `# Ours\r\n\r\n## In full depth ##\r\n\r\nTen criteria.\r\n\r\n# Next\r\n\r\nMore.\r\n`;
    expect(withoutFullDepthPart(own)).toBe('# Ours\n\n# Next\n\nMore.\n');
    expect(withoutFullDepthPart('## In full depth\n\nTen criteria.\n')).toBe('');
  });
});
