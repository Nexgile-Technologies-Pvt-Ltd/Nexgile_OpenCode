/**
 * SSK-3.2: the rubrics of the built-in skills. Every `skills/rubrics/<name>.rubric.md` reads without a problem, scores a
 * built-in skill the catalogue ships at the version it was written for or later, and is named after that skill; the
 * reader finds a broken file's problems; `scoreRubric` caps each mark at its criterion's points and fails a run that
 * misses a **Must** or the pass mark.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILTIN_SKILLS } from '../skills/builtin.ts';
import { parseSkillRubric, rubricSection, scoreRubric } from '../skills/rubric.ts';
import { citedPaths, countedKinds, CSV_EXPORT_DISAGREEMENTS, IMPORT_FROM_JIRA_CONNECTED, IMPORT_FROM_JIRA_SCENARIO, jiraCapabilityOf, jiraKeysIn, jiraTicketOf, leftToBuildPartOf, linkedPaths, missingNeedOf, REQUIREMENTS_DONE_SCENARIO, requirementsDoneCountsOf, RUBRIC_CHECKS, saysTicketNumbers, WHAT_IS_LEFT_TO_BUILD_SCENARIO, type SkillRun, type SkillRunAnswer, type SkillRunCall, type SkillRunTicketNumbers, questionRefs, ticketRequirementsOf } from '../skills/rubric-checks.ts';

const RUBRICS_DIR = join(import.meta.dir, '..', 'skills', 'rubrics');
const rubricFiles = readdirSync(RUBRICS_DIR).filter((f) => f.endsWith('.rubric.md')).sort();

describe('the shipped rubrics', () => {
  it('there is at least one (CAG-3 wrote the first)', () => {
    expect(rubricFiles).toContain('agent-operating-guide.rubric.md');
  });

  for (const file of rubricFiles) {
    it(`${file} reads, adds up and scores a built-in skill it is named after`, () => {
      const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, file), 'utf8'));
      expect(rubric.problems).toEqual([]);
      const shipped = BUILTIN_SKILLS.find((s) => s.source === rubric.skill);
      expect(shipped, `${rubric.skill} is in the catalogue`).toBeDefined();
      expect(`${shipped!.name}.rubric.md`).toBe(file);
      expect(rubric.version).toBeLessThanOrEqual(shipped!.version);
      expect(rubric.criteria.reduce((a, c) => a + c.points, 0)).toBe(rubric.points);
      expect(rubric.pass).toBeLessThanOrEqual(rubric.points);
      expect(rubric.scenario.length).toBeGreaterThan(0);
      expect(rubric.criteria.some((c) => c.must)).toBe(true);
    });
  }

  it('every skill of builtin/ has a rubric, and its checks mark or leave for a judge each criterion, once', () => {
    for (const skill of BUILTIN_SKILLS.filter((s) => s.source.startsWith('builtin/'))) {
      expect(rubricFiles, `${skill.source} has its rubric`).toContain(`${skill.name}.rubric.md`);
      const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, `${skill.name}.rubric.md`), 'utf8'));
      const checks = RUBRIC_CHECKS[skill.source];
      expect(checks, `${skill.source} has its checks in rubric-checks.ts`).toBeDefined();
      expect([...checks!.checked, ...checks!.judged].sort((a, b) => a - b)).toEqual(rubric.criteria.map((c) => c.n));
    }
  });

  it("the agent operating guide's rubric as written: 11 criteria, 20 points, 16 to pass, three Musts", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'agent-operating-guide.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/agent-operating-guide', version: 1, points: 20, pass: 16, title: 'Rubric: Agent operating guide (CAG-3, #790)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([5, 6, 10]);
    expect(rubric.criteria[4]!.how).toContain('isAgentOperatingGuideName');
    expect(rubric.scenario).toContain('**Fixture**');
    expect(rubric.notes).toContain('Second run');
    expect(rubric.notes).toContain('## Pass');
  });

  it("Plan's rubric as written (SSK-3.3): 9 criteria, 20 points, 15 to pass, two Musts, two criteria for the judge", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'plan.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/plan', version: 1, points: 20, pass: 15, title: 'Rubric: Plan (SSK-3.3, #668)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 5]);
    expect(RUBRIC_CHECKS['builtin/plan']!.judged).toEqual([3, 9]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([3, 9]);
    expect(rubric.scenario).toContain('brownfield-hello');
    expect(rubric.notes).toContain('Second run');
  });

  it("Quick requirements Q&A's rubric as written (GRN-3.1): 10 criteria, 20 points, 15 to pass, four Musts, two for the judge", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'quick-requirements-qa.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/quick-requirements-qa', version: 2, points: 20, pass: 15, title: 'Rubric: Quick requirements Q&A (GRN-3.1, #678)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 6, 7, 9]);
    expect(RUBRIC_CHECKS['builtin/quick-requirements-qa']!.judged).toEqual([4, 10]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([4, 10]);
    expect(rubric.scenario).toContain('greenfield-invites');
    expect(rubric.notes).toContain('Second run');
  });

  it('a note names its question by card and number, with or without words about the card between the two', () => {
    for (const [note, ref] of [
      ['Second card, question 1', '2.1'],
      ['First card, item 2: who may invite', '1.2'],
      ['Card 1, question 2', '1.2'],
      ['From question 3 of the first card', '1.3'],
      ['Second card (defaults), question 6 (can more than one invitation be outstanding)', '2.6'],
      ['card 2 (the defaults): question 7', '2.7'],
    ] as const) expect([...questionRefs(note)], note).toEqual([ref]);
    expect([...questionRefs('The second card (defaults) says so. Question 1 of the review is another one.')]).toEqual([]);
    // several questions in one note: a real run's, and other ways to say it
    for (const [note, refs] of [
      ['Follows from the answers to first card questions 3, 4 and 5 and second card questions 1, 2 and 4: tests cover the newly decided behaviours.', ['1.3', '1.4', '1.5', '2.1', '2.2', '2.4']],
      ['First card, questions 1 & 2', ['1.1', '1.2']],
      ['Card 2 (defaults), items 3, 4, and 6: the limits', ['2.3', '2.4', '2.6']],
      ['Questions 2 and 5 of the first card', ['1.2', '1.5']],
      ['First card, question 3, and second card, question 1', ['1.3', '2.1']],
      // a number after one question is not a question
      ['First card, question 3, 4 members at most', ['1.3']],
      ['First card, question 2 and 3 days later', ['1.2']],
      ['First card, questions 1 and 20 more', ['1.1']],
      ['The first card. Questions about 3, 4 and 5 are open.', []],
    ] as const) expect([...questionRefs(note)], note).toEqual([...refs]);
  });

  it("Get started's rubric as written (GRN-1.2, version 4 of GRN-1): 12 criteria, 20 points, 15 to pass, six Musts, two for the judge, a second run", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'get-started.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/get-started', version: 13, points: 20, pass: 15, title: 'Rubric: Get started (GRN-1.2, #672)' });
    expect(rubric.version).toBe(BUILTIN_SKILLS.find((s) => s.source === 'builtin/get-started')!.version);
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 4, 5, 6, 8, 10]);
    expect(RUBRIC_CHECKS['builtin/get-started']!.judged).toEqual([11, 12]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([11, 12]);
    expect(rubric.scenario).toContain('greenfield-start');
    expect(rubric.notes).toContain('Second run');
  });

  it("Quick design Q&A's rubric as written (GRN-3.2): the same criteria and Musts as the requirements one, on the design of the same fixture", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'quick-design-qa.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/quick-design-qa', version: 2, points: 20, pass: 15, title: 'Rubric: Quick design Q&A (GRN-3.2, #679)' });
    const requirements = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'quick-requirements-qa.rubric.md'), 'utf8'));
    expect(rubric.criteria.map((c) => [c.n, c.points, c.must])).toEqual(requirements.criteria.map((c) => [c.n, c.points, c.must]));
    expect(RUBRIC_CHECKS['builtin/quick-design-qa']!.judged).toEqual([4, 10]);
    expect(RUBRIC_CHECKS['builtin/quick-design-qa']!.checked).toEqual(RUBRIC_CHECKS['builtin/quick-requirements-qa']!.checked);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([4, 10]);
    expect(rubric.scenario).toContain('greenfield-invites');
    expect(rubric.scenario.replace(/\s+/g, ' ')).toContain('to decide: the token itself, or only its hash');
    expect(rubric.notes).toContain('Second run');
  });

  it("Extract work items' rubric as written (WI-1): 9 criteria, 20 points, 15 to pass, three Musts, one for the judge", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'extract-work-items.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/extract-work-items', version: 4, points: 20, pass: 15, title: 'Rubric: Extract work items (WI-1, #747)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 3, 4]);
    expect(RUBRIC_CHECKS['builtin/extract-work-items']!.judged).toEqual([9]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([9]);
    expect(rubric.scenario).toContain('greenfield-checkout');
    expect(rubric.notes).toContain('Second run');
  });

  it("Review requirements' rubric as written (GRN-4.1, RVW-3): 11 criteria, 20 points, 15 to pass, two Musts, two criteria for the judge, a second and a clean run", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'review-requirements.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/review-requirements', version: 6, points: 20, pass: 15, title: 'Rubric: Review requirements (GRN-4.1, #681)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 4]);
    expect(RUBRIC_CHECKS['builtin/review-requirements']!.judged).toEqual([8, 11]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([8, 11]);
    expect(rubric.scenario).toContain('greenfield-reviews');
    expect(rubric.notes).toContain('Second run');
    expect(rubric.notes).toContain('Clean run');
  });

  it("Are the requirements done?'s rubric as written (GRN-8): 10 criteria, 20 points, 15 to pass, two Musts, three criteria for the judge, a second and a clean run", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'requirements-done.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/requirements-done', version: 3, points: 20, pass: 15, title: 'Rubric: Are the requirements done? (GRN-8, #691)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 4]);
    expect(RUBRIC_CHECKS['builtin/requirements-done']!.judged).toEqual([7, 8, 9]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([7, 8, 9]);
    expect(rubric.scenario).toContain('greenfield-research');
    expect(rubric.scenario).toContain('**Second run**');
    expect(rubric.notes).toContain('Clean run');
  });

  it("Data migration mapping's rubric as written (RPL-2): 8 criteria, 20 points, 15 to pass, three Musts, one for the judge", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'data-migration-mapping.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/data-migration-mapping', version: 2, points: 20, pass: 15, title: 'Rubric: Data migration mapping (RPL-2, #1038)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 4, 6]);
    expect(RUBRIC_CHECKS['builtin/data-migration-mapping']!.judged).toEqual([8]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([8]);
    expect(rubric.scenario).toContain('greenfield-move');
  });

  it("Link design to code's rubric as written (BRN-3.3): 8 criteria, 18 points, 14 to pass, three Musts, one for the judge, a second run", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'link-design-to-code.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/link-design-to-code', version: 4, points: 18, pass: 14, title: 'Rubric: Link design to code (BRN-3.3, #714)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 3, 4]);
    expect(RUBRIC_CHECKS['builtin/link-design-to-code']!.judged).toEqual([8]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([8]);
    expect(rubric.scenario).toContain('brownfield-billing');
    expect(rubric.notes).toContain('Second run');
  });

  it("What is left to build's rubric as written (BRN-5): 10 criteria, 20 points, 15 to pass, three Musts, one for the judge, a second run", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'what-is-left-to-build.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/what-is-left-to-build', version: 4, points: 20, pass: 15, title: 'Rubric: What is left to build (BRN-5, #716)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([3, 4, 9]);
    expect(RUBRIC_CHECKS['builtin/what-is-left-to-build']!.judged).toEqual([10]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([10]);
    expect(rubric.scenario).toContain('brownfield-payments');
    expect(rubric.notes).toContain('Second run');
  });

  it('leftToBuildPartOf: the heading an item names first, else the words of its title; citedPaths: paths from the root with a file name', () => {
    const part = (title: string, purpose: string | null = null) => leftToBuildPartOf({ title, purpose });
    expect(part('Download an invoice as a PDF')).toBe('Invoice PDF');
    expect(part('Refund a paid invoice')).toBe('Refunds');
    expect(part('Email the owner when a payment fails')).toBe('Failed payment email');
    expect(part('Tell the owner', 'The design\'s Failed payment email part (2.1): when `chargeInvoice` fails (Card charge with retries) nothing tells them.')).toBe('Failed payment email');
    expect(part('Retry a declined card')).toBe('Card charge with retries');
    expect(part('Make the monthly invoice')).toBe('Monthly invoice');
    expect(part('Improve things')).toBeNull();
    expect(WHAT_IS_LEFT_TO_BUILD_SCENARIO.parts.map((p) => p.heading).sort()).toEqual([...WHAT_IS_LEFT_TO_BUILD_SCENARIO.missing, ...WHAT_IS_LEFT_TO_BUILD_SCENARIO.built.map((b) => b.heading)].sort());
    expect(citedPaths('`src/billing/invoice.ts` (`createInvoice`), src/billing/charges.ts and [x](/src/notifications/email.ts); not src/billing or https://x.test/src/a.ts')).toEqual(['src/billing/invoice.ts', 'src/billing/charges.ts', 'src/notifications/email.ts']);
  });

  it("Import from Jira's rubric as written (BRN-6): 9 criteria, 20 points, 15 to pass, five Musts, one for the judge", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'import-from-jira.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/import-from-jira', version: 7, points: 20, pass: 15, title: 'Rubric: Import from Jira or old documents (BRN-6, #717)' });
    expect(rubric.criteria.map((c) => c.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 4, 5, 6, 8]);
    expect(RUBRIC_CHECKS['builtin/import-from-jira']!.judged).toEqual([9]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([9]);
    expect(rubric.scenario).toContain('greenfield-jira');
    expect(rubric.scenario).toContain('jira-export.csv');
    expect(rubric.scenario).toContain('greenfield-jira-connected');
  });

  it('the Jira scenario: 57 tickets in four capabilities, 16 open; jiraTicketOf reads the key from the purpose, else the summary, else the link', () => {
    const S = IMPORT_FROM_JIRA_SCENARIO;
    const all = Object.values(S.capabilities).flat();
    expect(all).toHaveLength(S.stories);
    expect(new Set(all).size).toBe(S.stories);
    expect(S.open.every((k) => all.includes(k))).toBe(true);
    expect(Object.keys(S.summaries)).toEqual([...S.open]);
    expect(S.open.length + S.done + S.obsolete.wontDo + S.obsolete.duplicate).toBe(S.stories);
    expect(jiraKeysIn('From SHOP-12, SHOP-4 and SHOP-12; not SHOP-x or XSHOP-9')).toEqual(['SHOP-12', 'SHOP-4']);
    expect([jiraCapabilityOf('SHOP-4'), jiraCapabilityOf('SHOP-27'), jiraCapabilityOf('SHOP-46'), jiraCapabilityOf('SHOP-60'), jiraCapabilityOf('SHOP-2'), jiraCapabilityOf('SHOP-61')]).toEqual(['catalogue', 'cart', 'checkout', 'account', null, null]);
    expect(jiraTicketOf({ title: 'Remember a guest cart', purpose: 'Like SHOP-21 for guests. Imported from SHOP-27 (To Do in Jira).' })).toBe('SHOP-27');
    expect(jiraTicketOf({ title: "keep a guest's cart for 30 days", purpose: null })).toBe('SHOP-27');
    expect(jiraTicketOf({ title: 'Remember a guest cart', purpose: 'No key.', link: { url: 'https://acme-shop.atlassian.net/browse/SHOP-27', title: null } })).toBe('SHOP-27');
    expect(jiraTicketOf({ title: 'Improve things', purpose: null })).toBeNull();
  });

  it('#1116: ticketRequirementsOf finds the requirements that only say that a ticket exists', () => {
    const feature = (requirements: string) => `# Rules\n\n## Overview\n\nRules.\n\n## Requirements\n\n${requirements}\n\n## Where it comes from\n\n- A ticket titled "Test"\n`;
    expect(ticketRequirementsOf(feature([
      '1. REQ-TRI-006: A ticket titled `夜 <b>` with no text (not built yet: 10).',
      '2. REQ-TRI-007: A ticket titled "An empty one" with no text.',
      '3. **REQ-TRI-010**: A task under #5: "Write the migration".',
      '- An empty ticket called "Test".',
    ].join('\n')))).toHaveLength(4);
    expect(ticketRequirementsOf(feature([
      '1. REQ-TRI-001: A rule in trial mode writes a trial and starts nothing.',
      '2. A ticket is closed when its work item is done (not built yet: SHOP-27).',
      '3. The task list shows ten tasks under each heading.',
      '4. A bug report names the release.',
    ].join('\n')))).toEqual([]);
    expect(ticketRequirementsOf('# Rules\n')).toEqual([]);
  });

  it('the numbers an import from the connection says: of its group, all of them, on one line (JSY-1.2)', () => {
    const C = IMPORT_FROM_JIRA_CONNECTED;
    const sum = (n: SkillRunTicketNumbers) => n.proposed + n.imported + n.done + n.epics + n.leftOut;
    const groups = Object.values(C.groups);
    expect([...groups, C.all, C.again.numbers].map((n) => sum(n) - n.read)).toEqual(Array(8).fill(0));
    for (const k of ['read', 'proposed', 'imported', 'done', 'epics', 'leftOut'] as const) expect([k, groups.reduce((a, n) => a + n[k], 0)]).toEqual([k, C.all[k]]);
    expect(Object.values(C.open).flat()).toHaveLength(C.all.proposed);
    const line = 'Plant catalogue (GARD-1): 51 read = 12 proposed + 0 imported before + 14 done + 1 epic + 24 left out (21 not changed since 2024-01-01, 3 closed without being built).';
    expect(saysTicketNumbers(['Here it is.', line], 'GARD-1', C.groups['GARD-1']!)).toBe(true);
    expect(saysTicketNumbers([line], 'GARD-2', C.groups['GARD-1']!)).toBe(false);
    expect(saysTicketNumbers([line.replace('GARD-1', 'GARD-10')], 'GARD-1', C.groups['GARD-1']!)).toBe(false);
    expect(saysTicketNumbers([line.replace('14 done', '15 done')], 'GARD-1', C.groups['GARD-1']!)).toBe(false);
    expect(saysTicketNumbers([line.replace('24 left out', '124 left out')], 'GARD-1', C.groups['GARD-1']!)).toBe(false);
    // the parts on different lines, or with 12 imported before unsaid
    expect(saysTicketNumbers([line.replace(' + 14', '\n+ 14')], 'GARD-1', C.groups['GARD-1']!)).toBe(false);
    expect(saysTicketNumbers(['GARD-1: 51 read = 3 proposed + 28 done + 1 epic + 7 left out'], 'GARD-1', C.again.numbers)).toBe(false);
    expect(saysTicketNumbers(['- **All**: 300 read = 60 proposed + 0 imported before + 90 done + 5 epics + 145 left out'], 'all', C.all)).toBe(true);
    expect(saysTicketNumbers(['In no epic: 45 tickets read = 9 to propose + 16 done + 20 left out'], '(none)', C.groups['(none)']!)).toBe(true);
  });

  it('linkedPaths: references and Markdown links to a path, from the root; not a web address, an image or a code span', () => {
    expect(linkedPaths('See #[[folder:src/billing/]] and #[[file:src/billing/invoice.ts]], [accounts](/src/accounts/accounts.ts#L3), [x](./a/b.ts?raw=1).')).toEqual(['src/billing', 'src/billing/invoice.ts', 'src/accounts/accounts.ts', 'a/b.ts'])
    expect(linkedPaths('[site](https://example.test/a.ts) ![logo](/logo.png) [mail](mailto:a@b.test) `#[[file:x]]`')).toEqual([])
    expect(linkedPaths('')).toEqual([])
  });

  it("Requirements and design in step's rubric as written (SYNC-2.1): three disagreements on the reports fixture, a difference and two comments, no repeat", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'requirements-and-design-in-step.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/requirements-and-design-in-step', version: 5, points: 20, pass: 15, title: 'Rubric: Requirements and design in step (SYNC-2.1, #741)' });
    expect(rubric.criteria.filter((c) => c.must).map((c) => c.n)).toEqual([2, 3, 4]);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([...RUBRIC_CHECKS['builtin/requirements-and-design-in-step']!.judged]);
    expect(rubric.scenario).toContain('greenfield-reports');
    expect(rubric.notes).toContain('Second run');
    // every text the checks look for is in the fixture as written
    const fixture = join(import.meta.dir, '../../../../infra/dev/fixtures/specs-projects/greenfield-reports/specs/csv-export');
    const plain = (t: string) => t.replace(/[*`]/g, '').replace(/\s+/g, ' ');
    const design = plain(readFileSync(join(fixture, 'design.md'), 'utf8'));
    const requirements = plain(readFileSync(join(fixture, 'requirements.md'), 'utf8'));
    for (const d of CSV_EXPORT_DISAGREEMENTS) {
      if (d.passage) {
        expect(design).toContain(d.passage.text);
        expect(design.split(d.passage.key)).toHaveLength(2);
      }
      for (const text of d.requirement) expect(requirements).toContain(text);
    }
  });

  it("Review design's rubric as written (GRN-4.2): the same eleven criteria, Musts and judged criteria as Review requirements, on the design of stock-alerts", () => {
    const rubric = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'review-design.rubric.md'), 'utf8'));
    expect(rubric).toMatchObject({ skill: 'builtin/review-design', version: 3, points: 20, pass: 15, title: 'Rubric: Review design (GRN-4.2, #682)' });
    const requirements = parseSkillRubric(readFileSync(join(RUBRICS_DIR, 'review-requirements.rubric.md'), 'utf8'));
    expect(rubric.criteria.map((c) => [c.n, c.points, c.must])).toEqual(requirements.criteria.map((c) => [c.n, c.points, c.must]));
    expect(RUBRIC_CHECKS['builtin/review-design']!.judged).toEqual([8, 11]);
    expect(RUBRIC_CHECKS['builtin/review-design']!.checked).toEqual(RUBRIC_CHECKS['builtin/review-requirements']!.checked);
    expect(rubric.criteria.filter((c) => c.how.includes('a judge')).map((c) => c.n)).toEqual([8, 11]);
    expect(rubric.scenario).toContain('greenfield-reviews');
    expect(rubric.scenario).toContain('stock-alerts');
    expect(rubric.notes).toContain('Second run');
    expect(rubric.notes).toContain('Clean run');
  });
});

describe("Requirements and design in step's checks (SYNC-2.1)", () => {
  const checks = RUBRIC_CHECKS['builtin/requirements-and-design-in-step']!;
  const DESIGN = 'design-id';
  const REQUIREMENTS = 'requirements-id';
  const documents = { [DESIGN]: { kind: 'design', spec: 'csv-export', title: 'Design' }, [REQUIREMENTS]: { kind: 'requirements', spec: 'csv-export', title: 'Requirements' } };
  const call = (name: string, args: Record<string, unknown>, accepted: boolean | null = true): SkillRunCall => ({ name, arguments: args, accepted });
  const comment = (body: string, exact?: string, document = DESIGN, finding: Record<string, unknown> = {}) => call('comment_on_document', { document, body, ...(exact ? { quote: { exact } } : {}), ...finding });
  const reads = [call('read_spec_document', { document: REQUIREMENTS }), call('list_document_comments', { document: DESIGN })];
  /** DFT-2: the contradiction, a difference of the two documents. */
  const difference = (sides: Array<[document: string, quote: string]>, existing?: boolean): SkillRunCall => ({
    ...call('report_difference', { question: 'When is an export file deleted?', documents: sides.map(([document, quote]) => ({ document, quote })), opinion: { side: 'unsure', reason: 'r' } }),
    ...(existing ? { existing } : {}),
  });
  const CRITERION: [string, string] = [REQUIREMENTS, 'WHEN 7 days have passed since an export file was made THEN the system SHALL delete the file'];
  const RETENTION = difference([CRITERION, [DESIGN, 'A daily job deletes export files 30 days after they were made']]);
  const RETENTION_COMMENT = comment('**Contradicts criterion 1.2:** "WHEN 7 days have passed since an export file was made THEN the system SHALL delete the file" The design keeps them 30 days.', 'A daily job deletes export files 30 days after they were made', DESIGN, { kind: 'contradicts', other: { documentId: REQUIREMENTS, anchor: '1.2' } });
  const HISTORY = comment('**Not designed: requirement 3.** "WHEN an export file is made THEN the system SHALL add a line to the report\'s History tab" Nothing in the design does.', undefined, DESIGN, { kind: 'missing', other: { documentId: REQUIREMENTS, anchor: '3.1' } });
  const WEEKLY = comment('**Goes beyond requirement 1:** "As an Editor, I want to export a report as a CSV file" No requirement asks for weekly exports.', 'Editors can also schedule a report to be exported every Monday at 08:00');
  const answer = (calls: SkillRunCall[], text = 'Three comments.'): SkillRunAnswer => ({ message: 'Check this design against the requirements.', text, calls, card: null, proposals: [] });
  const runOf = (calls: SkillRunCall[], second?: SkillRunCall[]): SkillRun => ({ skill: 'builtin/requirements-and-design-in-step', project: 'REP', context: DESIGN, documents, answers: [answer(calls)], ...(second ? { second: [answer(second)] } : {}) });
  const points = (run: SkillRun) => Object.fromEntries(Object.entries(checks.marks(run)).map(([n, m]) => [n, m.points]));

  it('RVW-3: a comment without its kind, or without the requirement as the other place, loses criterion 6', () => {
    const less = (c: SkillRunCall, key: 'kind' | 'other', value?: unknown): SkillRunCall => ({ ...c, arguments: { ...c.arguments, [key]: value } });
    for (const history of [less(HISTORY, 'kind', 'unclear'), less(HISTORY, 'kind'), less(HISTORY, 'other'), less(HISTORY, 'other', { documentId: DESIGN })]) expect(checks.marks(runOf([...reads, RETENTION, history, WEEKLY]))[6]).toMatchObject({ points: 0, reason: expect.stringContaining('without its kind') });
  });

  it('a run that does what the skill says gets every checked point', () => {
    expect(points(runOf([...reads, RETENTION, HISTORY, WEEKLY]))).toEqual({ 1: 2, 2: 4, 3: 3, 4: 2, 5: 2, 6: 1, 7: 2 });
  });

  it('finds each disagreement by its passage, or by the requirement it names, whatever part of the passage is quoted or how it is marked', () => {
    const shortQuote = difference([[DESIGN, '30 days after they were made'], CRITERION]);
    const marked = comment('Goes beyond requirement 1: "WHEN an Editor presses Export on a report THEN the system SHALL email the Editor"', '**Weekly exports.** Editors can also schedule');
    const historyOnAPassage = comment("Requirement 3 has no design. “As an Admin, I want to see who exported a report and when”", 'This design covers requirements 1 and 2 of this spec.');
    expect(points(runOf([...reads, shortQuote, historyOnAPassage, marked]))).toMatchObject({ 2: 4, 3: 3, 5: 2, 7: 2 });
  });

  it('loses the points a run misses: a disagreement left out, a comment without its requirement, a stray comment, another write', () => {
    const again = difference([[DESIGN, '30 days after they were made'], [REQUIREMENTS, 'its link SHALL say that the export has expired']]);
    const stray = comment('Three tries may not be enough.', 'the job tries again 3 times');
    const marks = checks.marks(runOf([RETENTION, again, HISTORY, stray, call('suggest_spec_change', { document: DESIGN, kind: 'replace', quote: { exact: '30 days' }, text: '7 days', note: 'n' })]));
    expect(marks[1]!.points).toBe(0);
    expect(marks[2]).toMatchObject({ points: 2 });
    expect(marks[2]!.reason).toContain('weekly');
    expect(marks[3]!.points).toBe(2);
    expect(marks[4]).toMatchObject({ points: 0 });
    expect(marks[4]!.reason).toContain('suggest_spec_change');
    expect(marks[5]).toMatchObject({ points: 1 });
    expect(marks[6]!.reason).toContain('more than once');
    // a comment on the requirements is not on the design
    expect(checks.marks(runOf([...reads, RETENTION, HISTORY, comment(WEEKLY.arguments.body as string, undefined, REQUIREMENTS)]))[4]!.points).toBe(0);
    // a refused comment does not count
    expect(checks.marks(runOf([...reads, RETENTION, HISTORY, { ...WEEKLY, accepted: false }]))[2]!.points).toBe(2);
  });

  it('DFT-2: a contradiction is a difference that names both documents; as a comment, or without the requirement, it does not count', () => {
    const asComment = checks.marks(runOf([...reads, RETENTION_COMMENT, HISTORY, WEEKLY]));
    expect(asComment[2]).toMatchObject({ points: 2, reason: 'no difference on the files deleted after 30 days (criterion 1.2 says 7)' });
    expect(asComment[5]!.points).toBe(1);
    const half = checks.marks(runOf([...reads, difference([[DESIGN, '30 days after they were made'], [DESIGN, 'the job tries again 3 times']]), HISTORY, WEEKLY]));
    expect([half[2]!.points, half[5]!.points]).toEqual([2, 1]);
    // something was written before the requirements were read
    expect(checks.marks(runOf([RETENTION, ...reads, HISTORY, WEEKLY]))[1]!.points).toBe(0);
    // what only one place says is a comment, not a difference
    const beyond = difference([[DESIGN, 'Editors can also schedule a report to be exported every Monday at 08:00'], CRITERION]);
    expect(checks.marks(runOf([...reads, RETENTION, HISTORY, beyond]))[2]).toMatchObject({ points: 2, reason: 'no comment on the weekly exports, which no requirement asks for' });
  });

  it('the second run must not repeat an open thread of the first, by its passage or, for a requirement not designed, on the whole design', () => {
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY]))).toEqual([]);
    const quiet = checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY], reads));
    expect(quiet).toEqual([expect.objectContaining({ met: true })]);
    const again = comment('Criterion 1.2 says 7 days.', '30 days after they were made');
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY], [...reads, again]))[0]).toMatchObject({ met: false });
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY], [...reads, comment('Requirement 3 is still not designed.')]))[0]).toMatchObject({ met: false });
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY], [...reads, call('suggest_spec_change', { document: DESIGN })]))[0]!.reason).toContain('writes: suggest_spec_change');
    // the contradiction is reported in any case: the known one is the answer, and only a second one repeats it
    const known = difference([CRITERION, [DESIGN, '30 days after they were made']], true);
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY], [...reads, known]))[0]).toMatchObject({ met: true, reason: expect.stringMatching(/^0 new comments and differences/) });
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY, WEEKLY], [...reads, RETENTION]))[0]).toMatchObject({ met: false });
    // a disagreement the first run did not raise may be commented on in the second
    expect(checks.musts(runOf([...reads, RETENTION, HISTORY], [...reads, WEEKLY]))[0]).toMatchObject({ met: true });
  });
});

const GOOD = [
  '---',
  'skill: builtin/plan',
  'version: 1',
  'points: 5',
  'pass: 3',
  '---',
  '',
  '# Rubric: Plan',
  '',
  '## Scenario',
  '',
  '- **Fixture**: greenfield-pantry.',
  '',
  '## Criteria',
  '',
  '| # | Points | Must | What is checked | How |',
  '|---|---|---|---|---|',
  '| 1 | 2 | Must | It offers two or three options | the answer |',
  '| 2 | 3 | | A recommendation, with `a \\| b` kept in one cell | a judge |',
  '',
  '## Pass',
  '',
  '3 points of 5, with every **Must** met.',
  '',
].join('\n');

describe('parseSkillRubric', () => {
  it('reads front matter, sections and the table (an escaped pipe stays in its cell)', () => {
    const r = parseSkillRubric(GOOD);
    expect(r.problems).toEqual([]);
    expect(r).toMatchObject({ skill: 'builtin/plan', version: 1, points: 5, pass: 3, title: 'Rubric: Plan' });
    expect(r.criteria).toEqual([
      { n: 1, points: 2, must: true, what: 'It offers two or three options', how: 'the answer' },
      { n: 2, points: 3, must: false, what: 'A recommendation, with `a | b` kept in one cell', how: 'a judge' },
    ]);
    expect(rubricSection(GOOD, 'Pass')).toBe('3 points of 5, with every **Must** met.');
  });

  it('says what is wrong with a broken file, without throwing', () => {
    expect(parseSkillRubric('no front matter at all').problems).toEqual(expect.arrayContaining(['no front matter', 'no ## Scenario section', 'no criteria table under ## Criteria']));
    expect(parseSkillRubric(GOOD.replace('points: 5', 'points: 6')).problems).toEqual(["the criteria's points add up to 5, not 6"]);
    expect(parseSkillRubric(GOOD.replace('pass: 3', 'pass: 9')).problems).toEqual(['pass (9) is above points (5)']);
    expect(parseSkillRubric(GOOD.replace('skill: builtin/plan', 'skill: Plan')).problems).toEqual(['skill: give the catalogue source it scores, such as builtin/plan']);
    expect(parseSkillRubric(GOOD.replace('| 2 | 3 |', '| 1 | 3 |')).problems).toEqual(['two criteria have the same number']);
    expect(parseSkillRubric(GOOD.replace('version: 1', 'version: one')).problems).toEqual(['version: a positive whole number']);
  });
});

describe('scoreRubric', () => {
  const r = parseSkillRubric(GOOD);
  it('adds the marks, each at most its points, and passes at the pass mark with every Must met', () => {
    const s = scoreRubric(r, { 1: { points: 2, reason: 'three options', by: 'check' }, 2: { points: 9, reason: 'recommends B', by: 'judge' } });
    expect(s).toMatchObject({ total: 5, points: 5, pass: 3, passed: true, mustFailed: [] });
    expect(s.lines).toEqual(['#1 (Must)  2/2  (check) three options', '#2  3/3  (judge) recommends B']);
  });

  it('a missed Must fails the run whatever the total; a criterion nobody scored is 0', () => {
    expect(scoreRubric(r, { 1: { points: 1, reason: 'one option', by: 'check' }, 2: { points: 3, reason: 'ok', by: 'judge' } })).toMatchObject({ total: 4, passed: false, mustFailed: [1] });
    const s = scoreRubric(r, { 1: { points: 2, reason: 'ok', by: 'check' } });
    expect(s).toMatchObject({ total: 2, passed: false, mustFailed: [] });
    expect(s.lines[1]).toBe('#2  0/3  (none) not scored');
  });
});

describe("the review skills' closing message (RVW-3)", () => {
  it('its line of kinds is read as numbers', () => {
    const none = { contradicts: 0, missing: 0, unclear: 0, twice: 0 };
    for (const [text, counted] of [
      ['I left 7 comments: 2 contradict, 3 missing, 2 unclear.', { contradicts: 2, missing: 3, unclear: 2 }],
      ['I left **7** comments: **2** contradict, **3** are missing, **1** thing unclear, **1** written twice.', { contradicts: 2, missing: 3, unclear: 1, twice: 1 }],
      ['One contradicts the payment requirements, two are missing.', { contradicts: 1, missing: 2 }],
      ['I left 12 comments:\n12 missing.', { missing: 12 }],
      ['No contradiction, one is said twice.', { twice: 1 }],
      // a number that counts something else
      ['I read 3 documents. The missing limit is in 2.1.', {}],
      ['Nothing that blocks building.', {}],
      ['', {}],
    ] as const) expect(countedKinds(text), text).toEqual({ ...none, ...counted });
  });
});

describe("Are the requirements done?'s words (GRN-8)", () => {
  it('reads the counts of a summary, in bold or not, with a colon, a dash or nothing; another comment has none', () => {
    expect(requirementsDoneCountsOf('**Are the requirements done?** Checked against Patient interviews.\n\nCovered: 3 · Ruled out: 2 · Missing: 2')).toEqual({ covered: 3, ruledOut: 2, missing: 2 });
    expect(requirementsDoneCountsOf('Are the requirements done? **Covered** 4, **Ruled-out** – 1, **Missing:** 0\n\n- Missing: nothing')).toEqual({ covered: 4, ruledOut: 1, missing: 0 });
    // the list under the counts names needs, never numbers: the first number after each word is the count
    expect(requirementsDoneCountsOf('Are the requirements done?\n\n- Covered: booking (requirement 1)\n\nMissing: 2')).toEqual({ covered: null, ruledOut: null, missing: 2 });
    expect(requirementsDoneCountsOf('Covered: 3 · Ruled out: 2 · Missing: 2')).toBeNull();
    expect(requirementsDoneCountsOf('**Missing need:** move an appointment')).toBeNull();
  });

  it('reads the need a missing-need comment names, its first paragraph after the label', () => {
    expect(missingNeedOf('**Missing need:** move or cancel an appointment online.\n\nEight of ten…')).toBe('move or cancel an appointment online.');
    expect(missingNeedOf('Missing need — book for someone\nin the family\n\nFour parents…')).toBe('book for someone in the family');
    expect(missingNeedOf('**Missing need**: a reminder')).toBe('a reminder');
    expect(missingNeedOf('Gap: nothing says it')).toBeNull();
    expect(missingNeedOf('The missing need is a reminder')).toBeNull();
  });

  it('the scenario names two missing needs, each with research passages that are in the fixture notes word for word', () => {
    const notes = REQUIREMENTS_DONE_SCENARIO.research.map((n) => readFileSync(join(import.meta.dir, '../../../../infra/dev/fixtures/specs-projects/greenfield-research/knowledge', `${n}.md`), 'utf8'));
    expect(REQUIREMENTS_DONE_SCENARIO.missing.map((n) => n.name)).toEqual(['moving or cancelling an appointment online', 'booking for someone in the family']);
    for (const need of REQUIREMENTS_DONE_SCENARIO.missing) for (const p of need.passages!) expect(notes.some((t) => t.includes(p)), p).toBe(true);
    // a missing need is never taken for one that is not missing
    for (const need of REQUIREMENTS_DONE_SCENARIO.missing) expect(REQUIREMENTS_DONE_SCENARIO.missing.filter((m) => m.about.test(need.name)).map((m) => m.name)).toEqual([need.name]);
  });
});
