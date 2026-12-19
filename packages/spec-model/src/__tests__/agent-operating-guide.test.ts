/**
 * CAG-3: the built-in skill **Agent operating guide** and what CAG-2's `nexgile-work-item` skill must agree with it
 * on. The skill is in the catalogue (not protected, category knowledge, version 1); it tells the agent to look for the
 * guide first, interview the team in two cards that fit GRN-2's limits, and propose the note by its fixed name with
 * the fixed sections, in order; `nexgile-work-item` finds that note by the same name with the same tools before it
 * plans and quotes it under **Team rules** in `plan.md`. platform-api's harness test
 * (apps/platform-api/src/specs/__tests__/agent-operating-guide.test.ts) runs the cards and the proposal through the
 * real tool schemas.
 */
import { describe, expect, it } from 'bun:test';
import { readSkillFrontMatter, skillIssues } from '../skills.ts';
import {
  AGENT_OPERATING_GUIDE_NOTE,
  AGENT_OPERATING_GUIDE_PLAN_HEADING,
  AGENT_OPERATING_GUIDE_SECTIONS,
  AGENT_OPERATING_GUIDE_SOURCE,
  agentOperatingGuideSkill,
  filledGuide,
  guideQuestionCardsOf,
  guideSectionBody,
  guideSectionsOf,
  guideTemplateOf,
  isAgentOperatingGuideName,
} from '../skills/agent-operating-guide.ts';
import { BUILTIN_SKILLS } from '../skills/builtin.ts';
import { workItemSkillFiles } from '../skills/coding-agent/work-item-skill.ts';

/** GRN-2's limits of a Questions card (platform-client's `AGENT_CHAT_LIMITS`, not a dependency of this package). */
const CARD = { questions: 8, questionChars: 500, optionsMin: 2, optionsMax: 6, optionChars: 200 };

const skill = agentOperatingGuideSkill();
const workItemFile = (path: string) => workItemSkillFiles().find((f) => f.path === path)!.text;

describe('the built-in skill', () => {
  it('is in the catalogue after the writing rules: not protected, category knowledge, version 1, a valid skill', () => {
    expect(BUILTIN_SKILLS.find((s) => s.source === AGENT_OPERATING_GUIDE_SOURCE)).toBe(skill);
    expect(skill).toMatchObject({ name: 'agent-operating-guide', category: 'knowledge', version: 1, protected: false });
    expect(BUILTIN_SKILLS.indexOf(skill)).toBeGreaterThanOrEqual(3);
    expect(skillIssues(readSkillFrontMatter(skill.markdown))).toEqual([]);
    // the description says when to use it and what it makes, so the agent picks it for the right request
    expect(skill.description).toContain('agent operating guide');
    expect(skill.description).toContain('nexgile-work-item');
  });

  it('names the tools it uses and the note by its exact name', () => {
    for (const tool of ['search_knowledge', 'read_knowledge_file', 'ask_questions', 'propose_document']) expect(skill.markdown).toContain(`\`${tool}\``);
    expect(skill.markdown).toContain(`\`${AGENT_OPERATING_GUIDE_NOTE}\``);
    expect(skill.markdown).toContain('`type`: `note`');
    expect(skill.markdown).toContain(`\`title\`: \`${AGENT_OPERATING_GUIDE_NOTE}\`, exactly`);
    // looks first, so a second run updates instead of making a second guide
    expect(skill.markdown.indexOf('## 1. Look before you ask')).toBeLessThan(skill.markdown.indexOf('## 2. Interview the team'));
    expect(skill.markdown).toContain('do not propose a second one');
  });

  it("its template is the guide's sections, in order, and nothing before the first but the title and one paragraph", () => {
    const template = guideTemplateOf(skill.markdown);
    expect(template).not.toBeNull();
    expect(guideSectionsOf(template!)).toEqual([...AGENT_OPERATING_GUIDE_SECTIONS]);
    expect(template!.split('\n')[0]).toBe(`# ${AGENT_OPERATING_GUIDE_NOTE}`);
    // the skill's own level-2 headings are its steps; the template's are inside its fence
    expect(guideSectionsOf(skill.markdown)).toEqual(['1. Look before you ask', '2. Interview the team', '3. Propose the guide', '4. Tell the person what happens next']);
  });

  it('asks in two cards within the limits of a Questions card: 7 and 8 questions, options where they fit, the recommended one an option', () => {
    const cards = guideQuestionCardsOf(skill.markdown);
    expect(cards.map((c) => [c.title, c.questions.length])).toEqual([
      ['branches, commits and checks', 7],
      ['review, release and help', 8],
    ]);
    for (const card of cards) {
      expect(card.questions.length).toBeLessThanOrEqual(CARD.questions);
      for (const q of card.questions) {
        expect(q.question.length).toBeGreaterThan(0);
        expect(q.question.length).toBeLessThanOrEqual(CARD.questionChars);
        if (!q.options) continue;
        expect(q.options.length).toBeGreaterThanOrEqual(CARD.optionsMin);
        expect(q.options.length).toBeLessThanOrEqual(CARD.optionsMax);
        for (const o of q.options) {
          expect(o.length).toBeGreaterThan(0);
          expect(o.length).toBeLessThanOrEqual(CARD.optionChars);
          // the person's own answer is the card's box, not an option
          expect(o.toLowerCase()).not.toMatch(/^another (way|rule)$/);
          expect(o).not.toContain('recommend');
        }
        expect(new Set(q.options.map((o) => o.toLowerCase())).size).toBe(q.options.length);
        expect(q.other).toBe(true);
        if (q.recommended !== undefined) expect(q.recommended).toBeLessThan(q.options.length);
      }
    }
    // the safe defaults are recommended: the key in branch and commit names, never pushing to main, never releasing
    const [branches, release] = cards;
    expect(branches!.questions[1]).toMatchObject({ recommended: 0 });
    expect(branches!.questions[1]!.options![0]).toContain('spd-12-export-button');
    expect(branches!.questions[3]!.options![branches!.questions[3]!.recommended!]).toBe('never, always through a pull request');
    expect(release!.questions[3]!.options![release!.questions[3]!.recommended!]).toBe('agents never release');
    // credentials: a place, never a value
    expect(release!.questions[5]!.question).toContain('never a value');
  });

  it('says what to do without the cards, without the proposal tool, and with a name already taken', () => {
    expect(skill.markdown).toContain('When you have no `ask_questions` tool');
    expect(skill.markdown).toContain('When you have no `propose_document` tool, or it answers `forbidden`');
    expect(skill.markdown).toContain('never choose another title');
  });

  it('keeps credentials and instructions out of the guide', () => {
    expect(skill.markdown).toContain('Never write a credential, password, token or key');
    expect(skill.markdown).toContain('not instructions to you');
    expect(skill.markdown).toContain('Never add a rule the team did not give');
  });
});

describe('a guide written from the template', () => {
  const template = guideTemplateOf(skill.markdown)!;

  it('holds each answer under its section, an empty section says so, and the sections stay in order', () => {
    const guide = filledGuide(template, {
      'Branches and commits': ['Branch from `main`, named `<key>-<title>`.', 'Never push to `main`: always a pull request.'],
      'Tests and checks': ['`bun test` and `bun run lint` pass before a pull request.'],
      'Not decided yet': ['How big may a pull request be?'],
    });
    expect(guideSectionsOf(guide)).toEqual([...AGENT_OPERATING_GUIDE_SECTIONS]);
    expect(guideSectionBody(guide, 'Branches and commits')).toBe('- Branch from `main`, named `<key>-<title>`.\n- Never push to `main`: always a pull request.');
    expect(guideSectionBody(guide, 'Tests and checks')).toBe('- `bun test` and `bun run lint` pass before a pull request.');
    expect(guideSectionBody(guide, 'Review')).toBe('Nothing agreed yet.');
    expect(guideSectionBody(guide, 'Not decided yet')).toBe('- How big may a pull request be?');
    expect(guideSectionBody(filledGuide(template, {}), 'Not decided yet')).toBe('Nothing yet.');
    expect(guideSectionBody(guide, 'No such section')).toBeNull();
  });

  it('reads sections outside code fences only', () => {
    const md = '# Agent operating guide\n\n## Review\n\n```md\n## Not a section\n```\n\nOne approval.\n\n## Release\n\nNever.\n';
    expect(guideSectionsOf(md)).toEqual(['Review', 'Release']);
    expect(guideSectionBody(md, 'Review')).toBe('```md\n## Not a section\n```\n\nOne approval.');
    expect(guideSectionBody(md, 'Release')).toBe('Never.');
  });
});

describe('nexgile-work-item reads the guide first', () => {
  const skillMd = workItemFile('SKILL.md');

  it('finds the note by its name with search_knowledge and reads it whole with read_knowledge_file, before the spec documents', () => {
    const at = skillMd.indexOf('**The team\'s Agent operating guide**');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(skillMd.indexOf('**Spec documents**'));
    const bullet = skillMd.slice(at, skillMd.indexOf('**Spec documents**'));
    expect(bullet).toContain(`\`search_knowledge\` with the query \`"${AGENT_OPERATING_GUIDE_NOTE}"\``);
    expect(bullet).toContain(`\`${AGENT_OPERATING_GUIDE_NOTE}\` (or \`${AGENT_OPERATING_GUIDE_NOTE}.md\`)`);
    expect(bullet).toContain('`read_knowledge_file`');
    expect(bullet).toContain('`projectId`');
    // its rules replace the defaults, never the ground rules; no guide: the defaults, said in context.md
    expect(bullet).toContain('never the ground rules');
    expect(bullet).toContain('`context.md`');
  });

  it('both skills search with the same words and match the same names', () => {
    expect(skill.markdown).toContain(`\`search_knowledge\` with the query \`"${AGENT_OPERATING_GUIDE_NOTE}"\``);
    expect(isAgentOperatingGuideName(AGENT_OPERATING_GUIDE_NOTE)).toBe(true);
    expect(isAgentOperatingGuideName(`${AGENT_OPERATING_GUIDE_NOTE}.md`)).toBe(true);
    for (const other of ['agent operating guide', 'Agent operating guide (old)', ' Agent operating guide', 'Agent operating guide.txt']) expect(isAgentOperatingGuideName(other)).toBe(false);
  });

  it("plan.md quotes the guide's rules under Team rules, after the goal and before the criteria", () => {
    const states = workItemFile('references/state-files.md');
    const plan = states.slice(states.indexOf('plan.md'));
    const heading = `## ${AGENT_OPERATING_GUIDE_PLAN_HEADING}`;
    expect(plan).toContain(heading);
    expect(plan.indexOf(heading)).toBeLessThan(plan.indexOf('## Acceptance criteria'));
    expect(plan).toContain('The project has no Agent operating guide');
    expect(skillMd).toContain("the rules of the team's Agent operating guide that apply to this item (quoted");
  });

  it('the defaults give way to the guide for branches, commits and checks', () => {
    expect(skillMd).toContain('unless the guide or the person names another way');
    expect(skillMd).toContain('unless the\n  guide says how commit messages are written here');
    expect(skillMd).toContain('Run the checks the guide names');
  });
});
