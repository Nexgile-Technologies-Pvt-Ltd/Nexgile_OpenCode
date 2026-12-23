/** REG-1.2: a decision document written from a decided open point. */
import { describe, expect, it } from 'bun:test';
import { decidedDocMarkdown, isDecisionHeading, type DecidedQuestion } from '../decided-doc.ts';
import { decisionFieldsOf, newDesignDocMarkdown } from '../project-docs.ts';

const asked: DecidedQuestion = { key: 'OP-12', question: null, note: 'The payment job depends on it.', decision: '14 days hold.', reason: 'The policy is newer.', byName: 'Eddie Editor' };
const start = (options = {}) => newDesignDocMarkdown('decision', 'How long may a refund take?', { today: '2026-12-23', ...options });

describe('decidedDocMarkdown (REG-1.2)', () => {
  it('fills the built-in text: context, decision with its reason and who took it, and the status; the rest waits for a person', () => {
    const md = decidedDocMarkdown(start(), asked);
    expect(md).toBe(
      [
        '---', 'inclusion: manual', 'kind: system-design', 'scope: decision', '---', '',
        '# How long may a refund take?', '',
        '_One decision: what was decided, why, and what follows from it._', '',
        '## Context', '', 'The payment job depends on it.', '', 'What each source says is in the open point OP-12.', '',
        '## Decision', '', '14 days hold.', '', 'Reason: The policy is newer.', '', 'Decided by Eddie Editor.', '',
        '## Consequences', '', '_What becomes easier or harder because of it, and what has to happen next._', '',
        '## Status', '', 'Accepted', '',
        '## Date', '', '2026-12-23', '',
      ].join('\n'),
    );
    expect(decisionFieldsOf(md)).toEqual({ status: 'Accepted', date: '2026-12-23' });
  });

  it('without a note, a reason or a name: only what there is', () => {
    const md = decidedDocMarkdown(start(), { ...asked, question: 'The whole question?', note: null, reason: null, byName: null });
    expect(md).toContain('## Context\n\nThe whole question?\n\nWhat each source says');
    expect(md).toContain('## Decision\n\n14 days hold.\n\n## Consequences');
  });

  it('in German and French, under the headings of that language', () => {
    const de = decidedDocMarkdown(start({ language: 'de' }), asked, 'de');
    expect(de).toContain('## Kontext\n\nThe payment job depends on it.\n\nWas jede Quelle dazu sagt, steht im offenen Punkt OP-12.');
    expect(de).toContain('## Entscheidung\n\n14 days hold.\n\nGrund: The policy is newer.\n\nEntschieden von Eddie Editor.');
    expect(de.match(/^## /gm)).toHaveLength(5);
    expect(decisionFieldsOf(de)).toEqual({ status: 'Angenommen', date: '2026-12-23' });
    const fr = decidedDocMarkdown(start({ language: 'fr' }), asked, 'fr');
    expect([fr.includes('## Décision\n\n14 days hold.'), decisionFieldsOf(fr).status, fr.match(/^## /gm)!.length]).toEqual([true, 'Acceptée', 5]);
  });

  it("the project's own template keeps what the team wrote; a section it does not have comes at the end; a heading in code is none", () => {
    const own = '# {{title}}\r\n\r\n## Decision\r\n\r\nWrite one sentence.\r\n\r\n```\r\n## Context\r\n```\r\n\r\n## Status\r\n\r\nDraft\r\n\r\n### Owner\r\n\r\nAsk Ops.\r\n';
    const md = decidedDocMarkdown(start({ projectTemplate: own }), asked);
    expect(md).toContain('## Decision\n\n14 days hold.\n\nReason: The policy is newer.\n\nDecided by Eddie Editor.\n\nWrite one sentence.');
    expect(md).toContain('```\n## Context\n```');
    expect(md).toContain('## Status\n\nAccepted\n\n### Owner\n\nAsk Ops.\n');
    expect(md).not.toContain('Draft');
    expect(md.trimEnd().endsWith('## Context\n\nThe payment job depends on it.\n\nWhat each source says is in the open point OP-12.')).toBe(true);
    expect(decidedDocMarkdown('', asked)).toContain('## Decision\n\n14 days hold.');
  });

  it('what a person typed stays text: no heading, quote, fence, rule, table or tag comes of it, and no two lines run together', () => {
    const md = decidedDocMarkdown(start(), { ...asked, decision: '# 14 days\n> and\r\n```\n---\n| a |\n<b>bold</b>\n\n\n- first\n- second\n==\n#1 of three\n退款 🎁' });
    expect(md).toContain('## Decision\n\n\\# 14 days\n\n\\> and\n\n\\```\n\n\\---\n\n\\| a |\n\n\\<b>bold\\</b>\n\n- first\n\n- second\n\n\\==\n\n#1 of three\n\n退款 🎁\n\nReason:');
    expect(md.match(/^## /gm)).toHaveLength(5);
  });

  it('knows the heading the decision stands under', () => {
    expect(['Decision', ' décision ', 'ENTSCHEIDUNG', 'Decisions', 'Context'].map(isDecisionHeading)).toEqual([true, true, true, false, false]);
  });
});
