import { describe, expect, it } from 'bun:test';
import {
  EARS_PATTERNS,
  buildRequirementsTemplate,
  isEarsStatement,
  isStrictEars,
  lintEarsRequirements,
  parseEarsStatement,
  parseRequirementsMd,
  renderEars,
} from '../ears.ts';

describe('parseEarsStatement', () => {
  it('reads every pattern', () => {
    expect(parseEarsStatement('THE system SHALL hash passwords')?.pattern).toBe('ubiquitous');
    const ev = parseEarsStatement('WHEN the user submits the form THEN THE system SHALL validate the email');
    expect(ev).toMatchObject({ pattern: 'event', trigger: 'the user submits the form', system: 'THE system', response: 'validate the email' });
    expect(parseEarsStatement('WHEN the user submits the form, the system SHALL save it')).toMatchObject({ pattern: 'event', system: 'the system' });
    expect(parseEarsStatement('WHILE uploading THE system SHALL show progress')).toMatchObject({ pattern: 'state', state: 'uploading' });
    expect(parseEarsStatement('IF the token expired THEN THE system SHALL NOT accept the request')).toMatchObject({ pattern: 'unwanted', negative: true, response: 'accept the request' });
    expect(parseEarsStatement('WHERE 2FA is enabled THE system SHALL ask for a code')).toMatchObject({ pattern: 'optional', feature: '2FA is enabled' });
    expect(parseEarsStatement('WHILE offline WHEN the user saves THEN THE app SHALL queue the change')).toMatchObject({ pattern: 'complex', state: 'offline', trigger: 'the user saves' });
  });

  it('a THE in capitals names the system, also where a comma of the clause stands in a list (#1111)', () => {
    expect(parseEarsStatement('WHILE an exception has the status "Waiting", "Refused" or "Cancelled" THE Change calendar SHALL NOT allow a deployment')).toMatchObject({
      pattern: 'state',
      state: 'an exception has the status "Waiting", "Refused" or "Cancelled"',
      system: 'THE Change calendar',
      negative: true,
    });
    expect(parseEarsStatement('WHEN a clerk, a manager or a guest signs in THE front desk of the hotel SHALL greet them')).toMatchObject({ trigger: 'a clerk, a manager or a guest signs in', system: 'THE front desk of the hotel' });
    // a longer name without any comma was no EARS at all
    expect(parseEarsStatement('WHILE the shop is open THE online order service SHALL take orders')).toMatchObject({ state: 'the shop is open', system: 'THE online order service' });
    // the comma before the system goes on naming it, and a THE inside a message or a system's own name does not
    expect(parseEarsStatement('WHEN the reader taps THE button, the app SHALL save')).toMatchObject({ trigger: 'the reader taps THE button', system: 'the app' });
    expect(parseEarsStatement('WHEN the shop closes, THE keeper of THE keys SHALL lock it')).toMatchObject({ trigger: 'the shop closes', system: 'THE keeper of THE keys' });
    expect(parseEarsStatement('WHEN the page says "Press THE button", the app SHALL wait')).toMatchObject({ system: 'the app' });
  });

  it('rejects prose', () => {
    expect(isEarsStatement('The page should load fast')).toBe(false);
    expect(isEarsStatement('Users can sign in with Google')).toBe(false);
    expect(isEarsStatement('It is important that when the user clicks the system shall respond quickly and well')).toBe(false);
  });

  it('keeps lower-case keywords inside a clause', () => {
    expect(parseEarsStatement('WHEN the user saves if offline THEN THE app SHALL queue it')).toMatchObject({ pattern: 'event', trigger: 'the user saves if offline' });
  });

  it('the words of a message or a button in quotation marks are no keywords, and stay in the clause', () => {
    const text = 'WHEN the assistant sends "I do not know. Shall I call the desk, if you like?" and the reader answers yes THEN THE assistant SHALL call the desk';
    const read = parseEarsStatement(text)!;
    expect(read).toMatchObject({ pattern: 'event', system: 'THE assistant', response: 'call the desk' });
    expect(read.trigger).toBe('the assistant sends "I do not know. Shall I call the desk, if you like?" and the reader answers yes');
    expect(isStrictEars(text)).toBe(true);
    expect(parseEarsStatement('IF the reader answers no to “Shall I, or WHEN, call?” THEN THE assistant SHALL go on')).toMatchObject({ pattern: 'unwanted', response: 'go on' });
    expect(parseEarsStatement('WHEN the reader presses `Save, then close`, the app SHALL save')).toMatchObject({ trigger: 'the reader presses `Save, then close`', system: 'the app' });
    expect(parseEarsStatement('The page says "Shall we?"')).toBeNull();
  });

  it('strict form wants capital keywords', () => {
    expect(isStrictEars('WHEN x happens THEN THE system SHALL do y')).toBe(true);
    expect(isStrictEars('when x happens, the system shall do y')).toBe(false);
  });
});

describe('templates', () => {
  it('leaves out the words of the pattern that a person writes again', () => {
    const parts = { trigger: 'When the code is typed,', condition: 'if the code matches no order', system: 'The night shop app', response: 'shall say "no order"' };
    expect(renderEars('event', parts)).toBe('WHEN the code is typed THEN THE night shop app SHALL say "no order"');
    expect(renderEars('unwanted', parts)).toBe('IF the code matches no order THEN THE night shop app SHALL say "no order"');
    // only whole words: "Theatre" does not start with "the", and the words inside a part stay
    expect(renderEars('ubiquitous', { system: 'theatre app', response: 'show when the doors open' })).toBe('THE theatre app SHALL show when the doors open');
    expect(renderEars('event', { trigger: 'wenn der Code getippt wird,', system: 'die App', response: 'den Auftrag zeigen' }, 'de')).toBe('WENN der Code getippt wird, MUSS die App den Auftrag zeigen');
  });

  it('renders a pattern and every template parses as EARS', () => {
    expect(renderEars('event', { trigger: 'a file is dropped', system: 'uploader', response: 'start the upload' })).toBe(
      'WHEN a file is dropped THEN THE uploader SHALL start the upload',
    );
    for (const p of EARS_PATTERNS) {
      expect(parseEarsStatement(p.example)?.pattern).toBe(p.id);
    }
  });

  it('builds a requirements.md that parses back', () => {
    const md = buildRequirementsTemplate({
      featureName: 'Sign-in',
      introduction: 'Email sign-in.',
      requirements: [
        {
          title: 'Sign in',
          userStory: { role: 'user', want: 'to sign in', benefit: 'I see my data' },
          criteria: ['WHEN the user submits valid credentials THEN THE system SHALL open the dashboard', 'IF the password is wrong THEN THE system SHALL show an error'],
        },
      ],
    });
    const parsed = parseRequirementsMd(md);
    expect(parsed.title).toBe('Requirements Document: Sign-in');
    expect(parsed.introduction).toBe('Email sign-in.');
    expect(parsed.requirements).toHaveLength(1);
    expect(parsed.requirements[0]!.userStory).toBe('As a user, I want to sign in, so that I see my data');
    expect(parsed.requirements[0]!.criteria.map((c) => c.id)).toEqual(['1.1', '1.2']);
    expect(lintEarsRequirements(parsed)).toEqual([]);
  });
});

describe('lintEarsRequirements', () => {
  it('flags non-EARS and lower-case criteria', () => {
    const parsed = parseRequirementsMd(`# Requirements

### Requirement 1: Upload

**User Story:** As a user, I want uploads, so that I can share

#### Acceptance Criteria

1. The upload should be fast
2. when a file is dropped, the system shall upload it
3. WHEN a file is dropped THEN THE system SHALL upload it
`);
    const issues = lintEarsRequirements(parsed);
    expect(issues.map((i) => [i.criterionId, i.severity])).toEqual([
      ['1.1', 'error'],
      ['1.2', 'warning'],
    ]);
    expect(issues[0]!.message).toContain('"should"');
  });

  it('says what is wrong without the name of the form, which nobody knows who writes for the first time (QAL-1)', () => {
    const issues = lintEarsRequirements(parseRequirementsMd('# Requirements\n\n## Requirement 1: Cards\n\n### Acceptance Criteria\n\n1. The upload is fast\n2. The upload should be fast\n'));
    expect(issues.map((i) => i.message)).toEqual([
      'Criterion 1.1 is not written as a rule that can be tested; use e.g. "WHEN <trigger> THEN THE system SHALL <response>".',
      'Criterion 1.2 uses "should" instead of SHALL; rewrite it, e.g. "WHEN <trigger> THEN THE system SHALL <response>".',
    ]);
  });
});

describe('a criterion of several lines', () => {
  it('a line break inside it (Shift and Enter writes it as a backslash) is no part of its words', () => {
    const doc = '# Requirements\n\n## Requirement 1: Cards\n\n### Acceptance Criteria\n\n1. WHEN a card is used\\\n   THE SYSTEM SHALL say so.\n';
    const [criterion] = parseRequirementsMd(doc).requirements[0]!.criteria;
    expect(criterion!.text).toBe('WHEN a card is used THE SYSTEM SHALL say so.');
    expect(criterion!.ears).toMatchObject({ pattern: 'event', trigger: 'a card is used' });
  });
});
