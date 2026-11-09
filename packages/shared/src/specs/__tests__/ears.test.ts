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

  it('rejects prose', () => {
    expect(isEarsStatement('The page should load fast')).toBe(false);
    expect(isEarsStatement('Users can sign in with Google')).toBe(false);
    expect(isEarsStatement('It is important that when the user clicks the system shall respond quickly and well')).toBe(false);
  });

  it('keeps lower-case keywords inside a clause', () => {
    expect(parseEarsStatement('WHEN the user saves if offline THEN THE app SHALL queue it')).toMatchObject({ pattern: 'event', trigger: 'the user saves if offline' });
  });

  it('strict form wants capital keywords', () => {
    expect(isStrictEars('WHEN x happens THEN THE system SHALL do y')).toBe(true);
    expect(isStrictEars('when x happens, the system shall do y')).toBe(false);
  });
});

describe('templates', () => {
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
});

describe('EARS in specs', () => {
  it('new feature specs start from the EARS template and the agent prompt teaches EARS', async () => {
    const { mkdtempSync, readFileSync, rmSync } = await import('fs');
    const { tmpdir } = await import('os');
    const { join } = await import('path');
    const { createSpec } = await import('../storage.ts');
    const { getSpecAgentPrompt } = await import('../spec-agent-prompt.ts');
    const root = mkdtempSync(join(tmpdir(), 'ears-spec-'));
    try {
      const spec = createSpec(root, 'Dark mode', 'feature', { description: 'A dark theme.' });
      const md = readFileSync(join(spec.path, 'requirements.md'), 'utf-8');
      const parsed = parseRequirementsMd(md);
      expect(parsed.introduction).toBe('A dark theme.');
      expect(parsed.requirements[0]!.criteria.map((c) => c.text)).toEqual([
        'WHEN <trigger> THEN THE <system> SHALL <response>',
        'IF <unwanted condition> THEN THE <system> SHALL <response>',
        'WHILE <state> THE <system> SHALL <response>',
      ]);
      expect(parsed.requirements[0]!.criteria.every((c) => c.ears)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const prompt = getSpecAgentPrompt({ specsDir: '/p/.nexgile/specs' });
    for (const p of EARS_PATTERNS) expect(prompt).toContain(p.template);
  });

  it('the #spec context flags criteria that are not EARS', async () => {
    const { formatSpecContext } = await import('../mentions.ts');
    const ctx = formatSpecContext({
      name: 'x',
      type: 'feature',
      path: '/p/x',
      docs: [{ kind: 'requirements', fileName: 'requirements.md', path: '/p/x/requirements.md', exists: true }],
      updatedAt: 0,
      taskProgress: { done: 0, total: 0 },
      contents: { requirements: '### Requirement 1: A\n\n#### Acceptance Criteria\n\n1. It should be fast\n' },
    });
    expect(ctx).toContain('<ears_check issues="1">');
    expect(ctx).toContain('Criterion 1.1 uses "should"');
  });
});
