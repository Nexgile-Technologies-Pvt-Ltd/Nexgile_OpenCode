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
  '1) List the alerts of last night. 2) How many had web-01?',
  '- why does it fail?\n- where are the logs?',
  'What does clamp(value, 1) return?',
  'Point me to the file that reads the rules',
  'Point out the risks of this change',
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
  // An order in a list, among questions (#1116)
  '1) List the alerts of last night. 2) How many had web-01? 3) Close alert 3. Then list them again.',
  'Which alerts are open?\n- close alert 3',
  'What is open?\n* [ ] delete the old logs',
  'what is open? a) explain the oldest (b) close it',
  '1) list the alerts 2) close alert 3',
  'Point runbooks to that folder, remove system',
  'Explain the bug, close alert 3',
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

  describe('"use the X tool to <verb>" is read by the verb after "to"', () => {
    it('reads tool instructions as actions', () => {
      expect(detectMessageIntent('Use the Bash tool to run: echo TOOL_VALIDATION_OK')).toMatchObject({ intent: 'action', signal: 'use_to_action' });
      expect(detectMessageIntent('Use the source_test tool to test the stitch-mcp source. Report the result.').intent).toBe('action');
      expect(detectMessageIntent('call the deploy script to publish the docs').intent).toBe('action');
    });

    it('reads a shell command with a heredoc whose text has an info verb as an action', () => {
      // The CLI validation step that writes a skill: the SKILL.md text says "Check the … temperature"
      const message = [
        'Use the Bash tool to run this exact command:',
        'mkdir -p "/tmp/ws/.nexgile/skills/x" && cat > "/tmp/ws/.nexgile/skills/x/SKILL.md" << \'SKILLEOF\'',
        '---',
        'name: "CLI Validate Skill"',
        '---',
        'This skill does two things:',
        '1. Check the current water temperature of Lake Balaton (search the web or estimate based on the season)',
        '2. Use the Cat Facts source to get a random cat fact',
        'SKILLEOF',
      ].join('\n');
      expect(detectMessageIntent(message).intent).toBe('action');
    });

    it('keeps a tool used to read or list as a question, and an unknown verb as no signal', () => {
      expect(detectMessageIntent('Use the list_sessions tool to list all sessions.')).toMatchObject({ intent: 'question', signal: 'use_to_info' });
      expect(detectMessageIntent('Use the get_session_info tool to get info about the current session.').intent).toBe('unclear');
    });
  });

  it('handles curly apostrophes', () => {
    expect(detectMessageIntent('What’s wrong with this query?').intent).toBe('question');
    expect(detectMessageIntent('Let’s add a retry').intent).toBe('action');
  });

  describe('QA 2026-11-10 (F4): action requests read as questions', () => {
    const REVIEW_BATCH = [
      'Review comments on `C:\\NexgileQA\\project\\README.md` (2 comments):',
      '',
      '1. On this passage:',
      '',
      '> Hello world',
      '',
      '   QA comment: please change this heading to Hello QA',
      '',
      '2. On this passage:',
      '',
      '> Why this?',
      '',
      '   Is this sentence needed?',
      '',
      'Please address these comments by editing the file.',
    ].join('\n');

    it('reads a Markdown Review comment batch as an action', () => {
      expect(detectMessageIntent(REVIEW_BATCH).intent).toBe('action');
    });

    it('knows "address" as an action verb', () => {
      expect(detectMessageIntent('Address the review comments').intent).toBe('action');
      expect(detectMessageIntent('Please address these comments by editing the file.').intent).toBe('action');
    });

    it('reads the words after a label and colon as the instruction', () => {
      expect(detectMessageIntent('QA comment: please change the title').intent).toBe('action');
      expect(detectMessageIntent('Review comments on foo.md: please fix the typo.').intent).toBe('action');
      expect(detectMessageIntent('Quick question: how do I add a flag?').intent).toBe('question');
      expect(detectMessageIntent('Delete C:\\NexgileQA\\notes.md').intent).toBe('action'); // no split at a drive colon
    });

    it('does not end a sentence at a dot inside a file name', () => {
      expect(detectMessageIntent('In the project folder, create qa-report.xlsx with two rows. Tell me which tool command you used.').intent).toBe('action');
      expect(detectMessageIntent('Using the Excel tools, create qa-report.xlsx. Tell me which tool command you used.').intent).toBe('action');
      expect(detectMessageIntent('Why does qa-report.xlsx have two sheets?').intent).toBe('question');
    });

    it('reads the instruction after a lead-in phrase', () => {
      expect(detectMessageIntent('When you are done, run the tests').intent).toBe('action');
      expect(detectMessageIntent('For the README, add an install section').intent).toBe('action');
      expect(detectMessageIntent('In this file, why does the loop never end?').intent).toBe('question');
      expect(detectMessageIntent('If I run the build twice, what happens?').intent).toBe('question');
    });

    it('still reads review requests that only ask for information as questions', () => {
      expect(detectMessageIntent('Review the code and tell me what is wrong').intent).toBe('question');
    });
  });
});
