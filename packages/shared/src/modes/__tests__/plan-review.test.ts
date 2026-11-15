import { describe, expect, it } from 'bun:test';
import {
  cleanPlanReview,
  formatPlanCommentsForModel,
  formatPlanFeedbackEcho,
  normalizePlanExcerpt,
  planImplementText,
  planKeepPlanningText,
  planNewSessionMessage,
} from '../plan-review.ts';

// The answers to a plan_exit plan read as the Coding Agent's plan review reads them
describe('plan review (MSH-02)', () => {
  it('reduces a selection to one line and caps it at 280 characters', () => {
    expect(normalizePlanExcerpt('  Step 1:\n\n  add   tests ')).toBe('Step 1: add tests');
    const long = normalizePlanExcerpt('x'.repeat(400));
    expect(long).toHaveLength(280);
    expect(long.endsWith('…')).toBe(true);
  });

  it('keeps well-formed comments only, and an excerpt alone', () => {
    expect(cleanPlanReview({
      feedback: '  Fine  ',
      comments: [{ quote: 'a', comment: ' b ' }, { quote: 'only a quote', comment: '' }, { quote: '', comment: '' }, null, 'x', { quote: 3 }],
    })).toEqual({ feedback: 'Fine', comments: [{ quote: 'a', comment: 'b' }, { quote: 'only a quote', comment: '' }] });
    expect(cleanPlanReview(undefined)).toEqual({ feedback: '', comments: [] });
  });

  it('formats the comments for the model, each under its excerpt', () => {
    expect(formatPlanCommentsForModel([{ quote: 'Step 2', comment: 'Split it' }, { quote: '', comment: 'More tests' }, { quote: 'Step 4', comment: '' }])).toBe(
      '<plan_comments>\n1. On "Step 2":\n<user_message>\nSplit it\n</user_message>\n\n2. On the plan:\n<user_message>\nMore tests\n</user_message>\n\n3. On "Step 4":\n</plan_comments>',
    );
    expect(formatPlanCommentsForModel([])).toBe('');
  });

  it('tells the agent to implement, or to revise, with the user words after', () => {
    const review = { feedback: 'Keep it small', comments: [{ quote: 'Step 2', comment: 'Split it' }] };
    expect(planImplementText('plans/a.md', { feedback: '', comments: [] })).toBe('Plan saved at plans/a.md. You are now in Code mode. Implement the plan in that file.');
    expect(planKeepPlanningText('plans/a.md', review)).toContain(
      'Plan saved at plans/a.md. Revise that file as the user asks below. Do not implement yet. When the revised plan is saved, call plan_exit again.'
    );
    expect(planKeepPlanningText('plans/a.md', review)).toContain(
      '<user_message>\nKeep it small\n</user_message>'
      + '\n\n<plan_comments>\n1. On "Step 2":\n<user_message>\nSplit it\n</user_message>\n</plan_comments>',
    );
    expect(planKeepPlanningText('plans/a.md', { feedback: '', comments: [] })).toContain('did not say what to change');
  });

  it('scopes shortening to the selected passage and preserves selections beyond the display limit', () => {
    const quote = 'A detailed requirement. '.repeat(30).trim();
    const review = cleanPlanReview({ feedback: '', comments: [{ quote, comment: 'Make it shorter' }] });
    expect(review.comments[0]!.quote).toBe(quote);
    const prompt = planKeepPlanningText('plans/a.md', review);
    expect(prompt).toContain(`On "${quote}":`);
    expect(prompt).toContain('only to its quoted passage');
    expect(prompt).toContain('Preserve all unrelated sections and their detail');
    expect(prompt).toContain('ask for clarification');
    expect(planKeepPlanningText('plans/a.md', { feedback: 'Shorten the entire plan', comments: [] }))
      .not.toContain('only to its quoted passage');
  });

  it('starts a new session from a reference to the plan, then the review', () => {
    expect(planNewSessionMessage('/p/plan.md')).toBe('Plan file: /p/plan.md\nRead this file first and treat it as the source of truth for implementation.');
    expect(planNewSessionMessage('/p/plan.md', { feedback: 'Do tests first', comments: [{ quote: 'Step 1', comment: 'Skip' }] })).toBe(
      'Plan file: /p/plan.md\nRead this file first and treat it as the source of truth for implementation.\n\nDo tests first\n\n<plan_comments>\n1. On "Step 1":\nSkip\n</plan_comments>',
    );
  });

  it('echoes the words for the chat', () => {
    expect(formatPlanFeedbackEcho({ feedback: 'Fine', comments: [{ quote: 'Step 1', comment: 'Skip' }, { quote: '', comment: 'More' }] })).toBe('Fine\n\n> Step 1\nSkip\n\nMore');
  });
});
