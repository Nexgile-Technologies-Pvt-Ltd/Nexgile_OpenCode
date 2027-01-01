/**
 * SSK-1 step 2: project skills of the Specs agent. The categories, the starter Markdown, the front matter reader (only
 * name, description and category; lenient on text that is not YAML; never reading what is too large), what would not
 * work, names from file names and titles, the repository layout, and the front matter an upload or export writes.
 */
import { describe, expect, it } from 'bun:test';
import { runSpecChecks } from '../checks.ts';
import { MAX_PROJECT_DOC_BYTES } from '../project-docs.ts';
import {
  DEFAULT_SKILL_CATEGORY,
  isSkillCategory,
  isSkillUploadFileName,
  MAX_SKILL_BYTES,
  MAX_SKILL_DESCRIPTION_CHARS,
  MAX_SKILLS_PER_PROJECT,
  newSkillMarkdown,
  readSkillFrontMatter,
  SKILL_CATEGORIES,
  SKILL_ISSUES,
  skillFileNames,
  skillFilePath,
  skillTextOfFile,
  SkillFrontMatterInvalid,
  skillIssues,
  skillNameFrom,
  skillNameOfPath,
  skillTitleFromFileName,
  skillTitleOf,
  skillExportText,
  setSkillFrontMatterModel,
  setSkillFrontMatterName,
  skillFrontMatterText,
  skillInstructionsOf,
  withSkillFrontMatter,
} from '../skills.ts';
import { parseSteeringContent } from '../steering/front-matter.ts';

describe('categories and limits', () => {
  it('has the seven categories of the story, general first', () => {
    expect([...SKILL_CATEGORIES]).toEqual(['general', 'knowledge', 'requirements', 'design', 'work_items', 'feedback', 'tests']);
    expect(DEFAULT_SKILL_CATEGORY).toBe('general');
    expect(isSkillCategory('design')).toBe(true);
    expect(isSkillCategory('Design')).toBe(false);
    expect(isSkillCategory(undefined)).toBe(false);
  });

  it('has the limits of the story: 1,024 description characters, 200 skills, the 256 KB of a steering file', () => {
    expect(MAX_SKILL_DESCRIPTION_CHARS).toBe(1024);
    expect(MAX_SKILLS_PER_PROJECT).toBe(200);
    expect(MAX_SKILL_BYTES).toBe(MAX_PROJECT_DOC_BYTES);
    expect([...SKILL_ISSUES]).toEqual(['description_required', 'description_too_long', 'category_unknown', 'front_matter_invalid', 'rules_unknown']);
  });
});

describe('the starter Markdown', () => {
  const md = newSkillMarkdown({ name: 'write-api-errors', description: 'How we word "API errors":\nread it first.', category: 'design' }, '  Write   API errors ');

  it('starts with front matter of name, description (one line, quoted) and category, then the title and three sections', () => {
    expect(md.split('\n').slice(0, 7)).toEqual(['---', 'name: write-api-errors', 'description: "How we word \\"API errors\\": read it first."', 'category: design', '---', '', '# Write API errors']);
    expect([...md.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(['When to use it', 'Instructions', 'Example']);
  });

  it('reads back as written, and as a SKILL.md the desktop reads (name and description)', () => {
    expect(readSkillFrontMatter(md)).toEqual({ name: 'write-api-errors', description: 'How we word "API errors": read it first.', category: 'design', rules: null, problem: null });
    const steering = parseSteeringContent(md);
    expect({ name: steering.name, description: steering.description, warning: steering.warning }).toEqual({ name: 'write-api-errors', description: 'How we word "API errors": read it first.', warning: undefined });
    expect(skillIssues(readSkillFrontMatter(md))).toEqual([]);
  });

  it('names an untitled skill Untitled, and an empty description is written but reported', () => {
    const empty = newSkillMarkdown({ name: 'x', description: '', category: 'general' }, '   ');
    expect(empty).toContain('\n# Untitled\n');
    expect(empty).toContain('description: ""');
    expect(skillIssues(readSkillFrontMatter(empty))).toEqual(['description_required']);
  });
});

describe('the front matter reader', () => {
  it('reads no front matter as general, without a description', () => {
    expect(readSkillFrontMatter('# Just text\n')).toEqual({ name: null, description: null, category: 'general', rules: null, problem: null });
  });

  it('keeps unknown keys out, and reads an unknown category as general and says so', () => {
    const fm = readSkillFrontMatter('---\nname: a\ndescription: d\ncategory: Design\ninclusion: always\nowner: [x]\n---\nBody\n');
    expect(fm).toEqual({ name: 'a', description: 'd', category: 'general', unknownCategory: 'Design', rules: null, problem: null });
    expect(Object.keys(fm).sort()).toEqual(['category', 'description', 'name', 'problem', 'rules', 'unknownCategory']);
    expect(skillIssues(fm)).toEqual(['category_unknown']);
  });

  it('reads front matter that is not YAML leniently, as the desktop does, and says it is invalid', () => {
    const fm = readSkillFrontMatter('---\nname: globs\ndescription: For **/*.ts files\ncategory: tests\nfileMatchPattern: **/*.ts\n---\n');
    expect(fm).toEqual({ name: 'globs', description: 'For **/*.ts files', category: 'tests', rules: null, problem: 'invalid' });
    expect(skillIssues(fm)).toEqual(['front_matter_invalid']);
  });

  it('does not read front matter over 16 KB, and an alias bomb is too complex', () => {
    const big = readSkillFrontMatter(`---\ndescription: ${'a'.repeat(17_000)}\n---\n`);
    expect({ problem: big.problem, description: big.description }).toEqual({ problem: 'too_large', description: null });
    const bomb = ['a: &a [x, x, x, x, x, x, x, x, x, x]', 'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]', 'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]', 'description: d'].join('\n');
    expect(readSkillFrontMatter(`---\n${bomb}\n---\n`).problem).toBe('too_complex');
  });

  it('reports a description over 1,024 characters, counted in characters', () => {
    const ok = readSkillFrontMatter(`---\ndescription: "${'é'.repeat(1024)}"\n---\n`);
    expect(skillIssues(ok)).toEqual([]);
    const long = readSkillFrontMatter(`---\ndescription: "${'é'.repeat(1025)}"\n---\n`);
    expect(skillIssues(long)).toEqual(['description_too_long']);
  });
});

describe('names, titles and paths', () => {
  it.each([
    ['Write API errors.md', 'write-api-errors'],
    ['triage_feedback.TXT', 'triage-feedback'],
    ['  Café crème  .md', 'cafe-creme'],
    ['Maße der Räume.md', 'masse-der-raume'],
    ['2026 Plan.markdown', '2026-plan'],
    [`${'long-'.repeat(20)}.md`, 'long-'.repeat(13).slice(0, 64).replace(/-+$/, '')],
  ])('%s is named %s', (file, name) => {
    expect(skillNameFrom(file)).toBe(name);
  });

  it('has no name for a file of nothing but signs', () => {
    expect(skillNameFrom('---.md')).toBeNull();
    expect(skillNameFrom('日本語.md')).toBeNull();
  });

  it('takes an uploaded file name without its extension as the title', () => {
    expect(skillTitleFromFileName('Write_API   errors.md')).toBe('Write API errors');
    expect(skillTitleFromFileName('write-api-errors.md')).toBe('Write api errors');
    expect(skillTitleFromFileName('über-regeln.txt')).toBe('Über regeln');
    expect(skillTitleFromFileName('.md')).toBe('Untitled');
    expect(skillTitleFromFileName(`${'x'.repeat(300)}.txt`)).toHaveLength(200);
  });

  it('takes .md and .txt files only', () => {
    expect(['a.md', 'B.MD', 'c.txt'].map(isSkillUploadFileName)).toEqual([true, true, true]);
    expect(['a.pdf', 'md', 'a.md.exe', '.md'].map(isSkillUploadFileName)).toEqual([false, false, false, false]);
  });

  it('finds the front matter of an uploaded file below empty lines and between long dashes', () => {
    const good = '---\nname: price-check\ndescription: "Checks prices"\nrules:\n- design.write\n# ours\n---\n\nBody — with a dash.\n';
    expect(readSkillFrontMatter(good).name).toBe('price-check');
    for (const changed of [`\n${good}`, `\uFEFF \n\n${good}`, good.replaceAll('---', '—'), good.replaceAll('---', '–––'), good.replaceAll('---', '—-'), good.replace('"Checks prices"', '“Checks prices”').replace('---', '—')]) expect(skillTextOfFile(changed)).toBe(good);
    expect(skillTextOfFile(`\n${good}`.replaceAll('\n', '\r\n'))).toBe(good.replaceAll('\n', '\r\n'));
    // everything else stays as it is, letter by letter
    for (const text of [good, `\uFEFF${good}`, '', '\n\n', '\n# Prices\n\n---\nmore\n---\n', '—\nA quote, as it was said.\n—\n', '\n---\nname: one that never ends\n', `\n---\n${'a: b\n'.repeat(200)}name: x\n---\n`, '---\nname: “x”\n---\n', '\n---\ntitle: x\n---\n']) expect(skillTextOfFile(text)).toBe(text);
  });

  it('tells the name a file had before it was saved twice', () => {
    const names = (file: string) => Object.values(skillFileNames(file));
    expect(names('SKILL.md')).toEqual(['SKILL.md', 'SKILL.md']);
    expect(names('SKILL (1).md.txt')).toEqual(['SKILL (1).md', 'SKILL.md']);
    expect(names('a - Kopie (2).txt')).toEqual(['a - Kopie (2).txt', 'a.txt']);
    expect(names('step 2.md')).toEqual(['step 2.md', 'step.md']);
    for (const same of ['.md', '.md.txt', '(1).md', 'notes', 'photocopy.md', 'v1.2.md', '2026.md']) expect(names(same)[1]).toBe(same);
  });

  it('exports to .nexgile/skills/<name>/SKILL.md, and reads only such paths back', () => {
    expect(skillFilePath('write-api-errors')).toBe('.nexgile/skills/write-api-errors/SKILL.md');
    expect(skillNameOfPath('.nexgile/skills/write-api-errors/SKILL.md')).toBe('write-api-errors');
    expect(skillNameOfPath('.nexgile/skills/write-api-errors/notes.md')).toBeNull();
    expect(skillNameOfPath('.nexgile/skills/a/b/SKILL.md')).toBeNull();
    expect(skillNameOfPath('.nexgile/skills/Bad Name/SKILL.md')).toBeNull();
    expect(skillNameOfPath('.nexgile/steering/x/SKILL.md')).toBeNull();
  });
});

describe('the front matter of an upload or an export', () => {
  const fields = { name: 'triage', description: 'Given', category: 'feedback' as const };

  it('adds front matter to a file without any, the body as it was', () => {
    expect(withSkillFrontMatter('# Triage\n\nSteps.\n', fields)).toBe('---\nname: triage\ndescription: "Given"\ncategory: feedback\n---\n\n# Triage\n\nSteps.\n');
  });

  it("keeps the file's own description, category, other keys and comments when asked, and always writes the name", () => {
    const out = withSkillFrontMatter('---\n# ours\nname: old-name\ndescription: Our own words\ncategory: tests\nlicense: MIT\n---\nBody\n', fields, { description: true, category: true });
    expect(out).toBe('---\n# ours\nname: triage\ndescription: Our own words\ncategory: tests\nlicense: MIT\n---\n\nBody\n');
    expect(readSkillFrontMatter(out)).toMatchObject({ name: 'triage', description: 'Our own words', category: 'tests' });
  });

  it("replaces the file's values when not asked to keep them, and an unknown category always", () => {
    const out = withSkillFrontMatter('---\ndescription: Old\ncategory: nonsense\n---\nBody\n', fields, { description: false, category: true });
    expect(readSkillFrontMatter(out)).toEqual({ name: 'triage', description: 'Given', category: 'feedback', rules: null, problem: null });
  });

  it('refuses front matter that is not YAML rather than lose its keys', () => {
    expect(() => withSkillFrontMatter('---\nfileMatchPattern: **/*.ts\n---\nBody\n', fields)).toThrow(SkillFrontMatterInvalid);
    expect(() => withSkillFrontMatter('---\n- a list\n---\nBody\n', fields)).toThrow(SkillFrontMatterInvalid);
  });
});

describe('the checks of a skill', () => {
  it('say what would not work in its front matter, by its own codes, on line 1', () => {
    const result = runSpecChecks([{ kind: 'skill', markdown: '---\ncategory: whatever\n---\n# Skill\n' }]);
    expect(result.findings.filter((f) => f.source === 'frontMatter').map((f) => [f.code, f.messageKey, f.line, f.severity])).toEqual([
      ['SKILL_CATEGORY_UNKNOWN', 'specs.skills.checks.categoryUnknown', 1, 'warning'],
      ['SKILL_DESCRIPTION_MISSING', 'specs.skills.checks.descriptionRequired', 1, 'warning'],
    ]);
    expect(result.frontMatter).toEqual([]);
  });

  it('find nothing in a new skill', () => {
    const md = newSkillMarkdown({ name: 'plan', description: 'Plan a change before making it.', category: 'general' }, 'Plan');
    expect(runSpecChecks([{ kind: 'skill', markdown: md }]).findings.filter((f) => f.source === 'frontMatter')).toEqual([]);
  });
});

describe('the title of an uploaded skill', () => {
  it('its first level-one heading, else its file name', () => {
    expect(skillTitleOf('---\nname: x\ndescription: "# not this"\n---\n\n# Write API errors\n\nText', 'write-api-errors.md')).toBe('Write API errors');
    expect(skillTitleOf('Intro\n\n## Not this\n\n# Closing title #\n', 'f.md')).toBe('Closing title');
    expect(skillTitleOf('# 日本語のスキル 🚀\n', 'skill.md')).toBe('日本語のスキル 🚀');
    // none, only a level-two heading, a heading inside a code fence, an empty or over-long heading: the file name
    expect(skillTitleOf('Just text', 'review_checklist.txt')).toBe('Review checklist');
    expect(skillTitleOf('## Sub\n', 'triage.md')).toBe('Triage');
    expect(skillTitleOf('```\n# in code\n```\n# After\n', 'triage.md')).toBe('Triage');
    expect(skillTitleOf('#   \n', 'triage.md')).toBe('Triage');
    expect(skillTitleOf(`# ${'x'.repeat(201)}\n`, 'triage.md')).toBe('Triage');
    expect(skillTitleOf('#hashtag\n', 'triage.md')).toBe('Triage');
  });
});

describe('the exported text of a skill', () => {
  it('sets the front matter name to the skill name and keeps everything else as written', () => {
    const md = '---\n# who owns it\nname: "old-name"\ndescription: Use it.\ncategory: design\nlicense: MIT\n---\n\n# Title\n\nBody.\n';
    expect(skillExportText(md, 'write-api-errors')).toBe('---\n# who owns it\nname: "write-api-errors"\ndescription: Use it.\ncategory: design\nlicense: MIT\n---\n\n# Title\n\nBody.\n');
  });
  it('returns text whose name is right byte for byte, so an unchanged skill exports the same blob', () => {
    const md = '---\nname: write-api-errors\ndescription:   "Use it."   # spaced\ncategory: design\n---\n\n# Title\r\n';
    expect(skillExportText(md, 'write-api-errors')).toBe(md);
  });
  it('adds front matter with the name to text without one, and adds the name to front matter without it', () => {
    expect(skillExportText('# Title\n\nBody.\n', 'triage')).toBe('---\nname: triage\n---\n\n# Title\n\nBody.\n');
    expect(skillExportText('---\ndescription: Use it.\n---\n\n# T\n', 'triage')).toBe('---\ndescription: Use it.\nname: triage\n---\n\n# T\n');
  });
  it('leaves front matter that is not YAML or too complex as it is', () => {
    const broken = '---\nname: [unclosed\n---\n\n# T\n';
    expect(skillExportText(broken, 'triage')).toBe(broken);
    const lines = ['name: x', 'a0: &a0 [x, x, x, x, x, x, x, x, x, x]'];
    for (let i = 1; i < 10; i++) lines.push(`a${i}: &a${i} [${Array(10).fill(`*a${i - 1}`).join(', ')}]`);
    const bomb = `---\n${lines.join('\n')}\n---\n\n# T\n`;
    expect(skillExportText(bomb, 'triage')).toBe(bomb);
  });
  it('round-trips with the reader: the exported name is the folder name', () => {
    const out = skillExportText(newSkillMarkdown({ name: 'old', description: 'Use it.', category: 'tests' }, 'T'), 'new-name');
    expect(readSkillFrontMatter(out)).toMatchObject({ name: 'new-name', description: 'Use it.', category: 'tests', problem: null });
  });
});

describe('the Skill tab writes the skill name back', () => {
  it('sets the name line and keeps the rest; refuses front matter it cannot edit', () => {
    expect(setSkillFrontMatterName('# owner: web\nname: old\ndescription: Use it.\ncategory: tests', 'new-name')).toBe('# owner: web\nname: new-name\ndescription: Use it.\ncategory: tests');
    expect(setSkillFrontMatterName('description: Use it.', 'x')).toBe('description: Use it.\nname: x');
    expect(() => setSkillFrontMatterName('name: [unclosed', 'x')).toThrow(SkillFrontMatterInvalid);
  });
});

describe('the Skill tab replaces front matter it cannot edit', () => {
  it('writes the three keys from what could be read leniently; the result reads back with no problem', () => {
    const broken = '---\nname: old\ndescription: Use it for 4xx: "quoted" text.\ncategory: design\nowner: [unclosed\n---\n\n# Errors\n';
    const fm = readSkillFrontMatter(broken);
    expect(fm.problem).toBe('invalid');
    const raw = skillFrontMatterText({ name: 'write-api-errors', description: fm.description ?? '', category: fm.category });
    expect(raw).not.toContain('owner');
    const fixed = readSkillFrontMatter(`---\n${raw}\n---\n\n# Errors\n`);
    expect(fixed).toMatchObject({ name: 'write-api-errors', description: fm.description, category: 'design', problem: null });
    expect(skillIssues(fixed)).toEqual([]);
  });
});

describe('how hard the work of a skill is (CWK-7)', () => {
  const read = (line: string) => readSkillFrontMatter(`---\nname: x\ndescription: Use it.\n${line}\n---\n\n# X\n`);

  it('reads Strong and Quick; no line, another word and front matter that cannot be read say nothing', () => {
    expect(read('model_word: strong').model).toBe('strong');
    expect(read('model_word: "Quick"').model).toBe('quick');
    for (const line of ['owner: web', 'model_word: recommended', 'model_word: claude-opus-4-8', 'model_word:', 'model_word: [strong]', 'model_word: strong\nowner: [unclosed']) {
      expect(read(line).model).toBeUndefined();
    }
  });

  it('leaves the key that names a model in other tools alone', () => {
    expect(read('model: strong').model).toBeUndefined();
    expect(setSkillFrontMatterModel('name: x\nmodel: some-model', 'strong')).toBe('name: x\nmodel: some-model\nmodel_word: strong');
  });

  it('writes the line, changes it, and takes it away; everything else stays as it is', () => {
    const raw = '# owner: web\nname: x\ndescription: Use it.\nrules: [design.write]';
    const strong = setSkillFrontMatterModel(raw, 'strong');
    expect(strong).toBe(`${raw}\nmodel_word: strong`);
    expect(setSkillFrontMatterModel(strong, 'quick')).toBe(`${raw}\nmodel_word: quick`);
    expect(setSkillFrontMatterModel(strong, null)).toBe(raw);
    expect(setSkillFrontMatterModel(raw, null)).toBe(raw);
    expect(setSkillFrontMatterModel(null, 'quick')).toBe('model_word: quick');
    expect(() => setSkillFrontMatterModel('name: [unclosed', 'quick')).toThrow(SkillFrontMatterInvalid);
  });
});

describe('skillInstructionsOf (AGT-3)', () => {
  it('is the text the agent follows: without the front matter, trimmed', () => {
    expect(skillInstructionsOf('---\nname: x\ndescription: "Use it"\ncategory: design\n---\n\n# Do it\n\nStep one.\n\n')).toBe('# Do it\n\nStep one.');
    expect(skillInstructionsOf('# No front matter\n')).toBe('# No front matter');
    expect(skillInstructionsOf('\ufeff---\nname: x\n---\nBody')).toBe('Body');
    expect(skillInstructionsOf('---\nname: x\n---\n')).toBe('');
    expect(skillInstructionsOf('')).toBe('');
  });
});
