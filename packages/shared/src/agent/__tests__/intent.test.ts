import { describe, expect, it } from 'bun:test';
import { detectMessageIntent, isConfidentQuestion, INTENT_QUESTION_MIN_CONFIDENCE } from '../intent.ts';

const QUESTIONS = [
  'What does this function do?',
  'why is the build failing',
  'How do I add a new route?',
  "What's the difference between add and remove in this API?",
  'Is this thread-safe?',
  'Does the parser handle unicode?',
  'Should we use Postgres or SQLite here?',
  'Do you know where the config is loaded?',
  'Explain the auth flow.',
  'Can you explain how the session manager works?',
  'Could you tell me why the test fails?',
  'Summarize this document',
  'Show me where the retry logic lives',
  'Walk me through the build pipeline',
  'Help me understand this error',
  'I want to understand how caching works',
  "I'm curious how the scheduler picks the next task",
  'Hi! Quick question: where are the logs stored?',
  'Check whether the API returns 404 for missing users',
  'Review my changes in `src/app.ts`',
  'Is there a way to run only one test?',
  'Which file defines the theme colors?',
  'Any idea why the tray icon is missing on Linux?',
  'Thanks. What about the Windows build?',
  'Compare these two approaches',
  'Can you see the attached screenshot?',
];

const ACTIONS = [
  'Fix the failing test',
  'please add a --verbose flag to the CLI',
  'Can you rename getUser to fetchUser?',
  'Could you update the README with the new install steps?',
  'Run the tests and tell me what fails',
  'Explain the bug and then fix it',
  'What does this do? Fix it if it is wrong.',
  'go ahead',
  'Yes, do it',
  'Make the sidebar collapsible',
  'I want you to refactor the payment module',
  "Let's migrate the database to the new schema",
  'Help me write a migration script',
  'Create a new branch and commit these changes',
  'Delete the old logs',
  'Send the report to the team',
  'Why don\'t you add a cache in front of it?',
  'Review the PR and fix the comments',
  'The tests are failing, fix them',
  'Can you handle the login bug?',
  'Deploy to staging',
  'Do the migration now',
];

const UNCLEAR = [
  '',
  'The build is failing on CI.',
  'I think it is the parser.',
  '/compact',
  'ok',
];

describe('detectMessageIntent', () => {
  for (const message of QUESTIONS) {
    it(`reads a question: ${JSON.stringify(message)}`, () => {
      const result = detectMessageIntent(message);
      expect(result.intent).toBe('question');
      expect(isConfidentQuestion(result)).toBe(true);
    });
  }

  for (const message of ACTIONS) {
    it(`reads an action: ${JSON.stringify(message)}`, () => {
      expect(detectMessageIntent(message).intent).toBe('action');
    });
  }

  for (const message of UNCLEAR) {
    it(`leaves unclear: ${JSON.stringify(message)}`, () => {
      const result = detectMessageIntent(message);
      expect(result.intent).toBe('unclear');
      expect(isConfidentQuestion(result)).toBe(false);
    });
  }

  it('ignores words inside code blocks, quotes and links', () => {
    expect(detectMessageIntent('Why does this fail?\n```\nrm -rf build && fix it\n```').intent).toBe('question');
    expect(detectMessageIntent('> delete the old logs\nWhat did they mean by this?').intent).toBe('question');
  });

  it('treats a bare question mark as a weak question that changes nothing', () => {
    const result = detectMessageIntent('the parser, again?');
    expect(result.intent).toBe('question');
    expect(result.confidence).toBeLessThan(INTENT_QUESTION_MIN_CONFIDENCE);
    expect(isConfidentQuestion(result)).toBe(false);
  });

  it('handles curly apostrophes', () => {
    expect(detectMessageIntent('What’s wrong with this query?').intent).toBe('question');
    expect(detectMessageIntent('Let’s add a retry').intent).toBe('action');
  });
});
