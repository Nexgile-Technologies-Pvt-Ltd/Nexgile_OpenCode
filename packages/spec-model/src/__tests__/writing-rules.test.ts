/**
 * SSK-2: the three writing-rules skills. The generated module must be the folder as it is now
 * (`bun packages/spec-model/scripts/writing-rules.ts` writes it); each file is a skill whose front matter the Skills
 * tab reads without an issue; and each one stays consistent with what it describes: the requirements rules name every
 * heading of our requirements and bug report templates and every EARS pattern as `ears.ts` writes it, the design
 * rules every heading of the design layouts, and the work item rules the layout of `tasks.md`.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync } from 'node:fs';
import { generatedWritingRules, GENERATED_PATH, WRITING_RULES_DIR, writingRulesFolderFiles } from '../../scripts/writing-rules.ts';
import { BUGFIX_SECTIONS, buildBugfixDesignTemplate } from '../bugfix.ts';
import { EARS_PATTERNS, parseEarsStatement, parseRequirementsMd } from '../ears.ts';
import { buildDesignTemplate } from '../flows.ts';
import { isProjectDocName } from '../project-docs.ts';
import { MAX_SKILL_BYTES, MAX_SKILL_DESCRIPTION_CHARS, readSkillFrontMatter, skillIssues } from '../skills.ts';
import { buildStarterDocument } from '../starter-documents.ts';
import { frontMatterOfMarkdown } from '../steering/front-matter-rules.ts';
import { isWritingRulesSource, WRITING_RULES, WRITING_RULES_SOURCES, writingRulesOf } from '../skills/writing-rules.ts';

const rules = (source: string) => writingRulesOf(source)!.markdown;
const headingsOf = (markdown: string) => markdown.split('\n').filter((l) => /^#{1,4} /.test(l)).map((l) => l.replace(/^#+ /, ''));

describe('the writing-rules folder', () => {
  it('the generated module is the folder as it is now', async () => {
    expect(await Bun.file(GENERATED_PATH).text()).toBe(generatedWritingRules());
  });

  it('holds one Markdown file per source and nothing else', () => {
    expect(readdirSync(WRITING_RULES_DIR).sort()).toEqual(['design.md', 'requirements.md', 'work-items.md']);
    expect(writingRulesFolderFiles().map((f) => `writing-rules/${f.file.replace(/\.md$/, '')}`).sort()).toEqual([...WRITING_RULES_SOURCES].sort());
  });
});

describe('WRITING_RULES', () => {
  it('names, titles and categories', () => {
    expect(WRITING_RULES.map((s) => [s.source, s.name, s.title, s.category])).toEqual([
      ['writing-rules/requirements', 'requirements-writing-rules', 'Requirements writing rules', 'requirements'],
      ['writing-rules/design', 'design-writing-rules', 'Design writing rules', 'design'],
      ['writing-rules/work-items', 'work-item-writing-rules', 'Work item writing rules', 'work_items'],
    ]);
  });

  it('each is a skill the Skills tab reads without an issue, well inside the limits', () => {
    for (const skill of WRITING_RULES) {
      const fm = readSkillFrontMatter(skill.markdown);
      expect(skillIssues(fm)).toEqual([]);
      expect(fm.problem).toBeNull();
      expect(fm.name).toBe(skill.name);
      expect(isProjectDocName(skill.name)).toBe(true);
      expect([...fm.description!].length).toBeLessThanOrEqual(MAX_SKILL_DESCRIPTION_CHARS);
      // the description says when to read the skill: the agent decides from it
      expect(fm.description).toMatch(/^How this project writes .+\. Read it before .+\.$/);
      // front matter with the keys the app reads, nothing else (SSK-2.2: rules ties each to its own kind)
      expect(frontMatterOfMarkdown(skill.markdown)!.split('\n').map((l) => l.split(':')[0])).toEqual(['name', 'description', 'category', 'rules']);
      expect(new TextEncoder().encode(skill.markdown).length).toBeLessThan(MAX_SKILL_BYTES / 16);
      // plain text: no control characters, no tags the agent's prompt uses to mark data
      expect(skill.markdown).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f]/);
      expect(skill.markdown).not.toMatch(/<\/?untrusted/i);
      expect(skill.markdown.endsWith('\n')).toBe(true);
      // each says it is the project's own copy, editable and renamable but not deletable
      expect(skill.markdown).toContain('This skill can be renamed and edited, but not deleted.');
      // and ends with the checks to run before finishing
      expect(headingsOf(skill.markdown).at(-1)).toBe('Before you finish');
    }
  });

  it('isWritingRulesSource and writingRulesOf know the three sources only', () => {
    for (const source of WRITING_RULES_SOURCES) expect(isWritingRulesSource(source)).toBe(true);
    for (const other of [null, undefined, '', 'writing-rules/', 'writing-rules/tests', 'builtin/plan', 'WRITING-RULES/design']) {
      expect(isWritingRulesSource(other)).toBe(false);
      expect(writingRulesOf(other)).toBeUndefined();
    }
  });
});

describe('the requirements writing rules', () => {
  const text = rules('writing-rules/requirements');

  it('name every heading of the requirements template', () => {
    const template = buildStarterDocument('requirements', 'Sign in', undefined);
    for (const heading of headingsOf(template)) {
      const expected = heading.replace('Sign in', '<feature>').replace(/^Requirement 1: .*/, 'Requirement N: <title>');
      expect(text).toContain(expected);
    }
    expect(text).toContain('**User Story:** As a <role>, I want <capability>, so that <benefit>');
  });

  it('name every EARS pattern as ears.ts writes it', () => {
    for (const pattern of EARS_PATTERNS) expect(text).toContain(`| ${pattern.name} | ${pattern.template} |`);
  });

  it("name every section of a bug report, and the good example is a criterion", () => {
    for (const section of BUGFIX_SECTIONS) expect(text).toContain(section.heading);
    expect(text).toContain('Steps to Reproduce');
    const good = /`(IF .+ SHALL .+)`/.exec(text)![1]!;
    expect(parseEarsStatement(good)?.pattern).toBe('unwanted');
  });
});

// #1736: criteria keep their numbers (docs/specs/editing.md), so a list can begin at 4 or have a gap. The agent took that for a
// mistake and cited them by their place.
describe('the number of a criterion', () => {
  it('is the written one for the app', () => {
    const list = ['### Requirement 3: Enter the price', '', '#### Acceptance Criteria', '', '4. THE shop SHALL show a price.', '7. THE shop SHALL keep it.'];
    const [requirement] = parseRequirementsMd(['# Requirements Document: Price', '', '## Requirements', '', ...list, ''].join('\n')).requirements;
    expect(requirement!.criteria.map((c) => c.id)).toEqual(['3.4', '3.7']);
  });

  it('is the written one in each of the rules, and nobody closes a gap', () => {
    for (const source of WRITING_RULES_SOURCES) expect(rules(source)).toMatch(/number (?:as it is )?written in front of (?:it|the criterion),? (?:not|never) its place in the list/);
    expect(rules('writing-rules/requirements')).toContain('a criterion that is there keeps its number');
    expect(rules('writing-rules/requirements')).not.toContain('when you renumber');
    expect(rules('writing-rules/design')).toContain('A list with a gap, or one that begins at 4, is as it should be');
  });
});

describe('the design writing rules', () => {
  const text = rules('writing-rules/design');

  it('name every heading of the design, high-level, low-level and fix design layouts', () => {
    const layouts = [
      buildStarterDocument('design', 'Sign in', undefined),
      buildDesignTemplate('Sign in', 'high-level'),
      buildDesignTemplate('Sign in', 'low-level'),
      buildBugfixDesignTemplate('Sign in'),
    ];
    for (const layout of layouts) {
      const sections = headingsOf(layout).slice(1);
      expect(sections.length).toBeGreaterThan(3);
      for (const heading of sections) expect(text).toContain(heading);
    }
  });

  it('ask for traceability to criterion ids', () => {
    expect(text).toContain('Cite criteria by their ids');
  });
});

describe('the work item writing rules', () => {
  const text = rules('writing-rules/work-items');

  it('name the layout of tasks.md', () => {
    for (const part of ['# Implementation Plan', '- [ ] N. <title>', '- [ ] N.M <title>', '_Requirements: 1.1, 2.3_', '_Depends: N_', '- [ ]*']) expect(text).toContain(part);
  });

  it("name a work item's three description parts and its size", () => {
    for (const part of ['**Purpose:**', '**Acceptance:**', '**Out of scope:**', '## Size']) expect(text).toContain(part);
  });
});
