/**
 * SCP-13: a run of **Prototype to product** on the made-up prototype `prototype-demo`, as a good model makes it: the
 * question, the reports, the saved states, the card, a spec for each area with its evidence, and the open decision. The
 * harness test (prototype.test.ts) plays it against the checks of the rubric, and the browser test
 * (apps/web/e2e/specs/specs-prototype.e2e.ts) against the running app.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const FILES = join(import.meta.dirname, '../../../../infra/dev/fixtures/prototype-demo')
/** The key of the fixture's project. */
export const KEY = 'WKB'

export interface PrototypeCall {
  name: string
  arguments: Record<string, unknown>
}

export const QUESTION =
  'Make version 1 out of our prototype. Everybody loved the board where you drag a repair from column to column, and the page where a customer sees how far the repair is. Nobody works with it yet.'

export const call = (name: string, args: Record<string, unknown>): PrototypeCall => ({ name, arguments: args })
/** The lines of a file of the prototype. */
export const prototypeLines = (path: string) => readFileSync(join(FILES, path), 'utf8').split('\n')

/** A piece of evidence for a line that holds `text`, copied from the file. */
const from = (rule: string, part: string, path: string, text: string) => {
  const at = prototypeLines(path).findIndex((l) => l.includes(text))
  return { rule, part, path, lineFrom: at + 1, quote: prototypeLines(path)[at]! }
}

export interface AreaSpec {
  name: string
  title: string
  paths: string[]
  markdown: string
  evidence: Array<Record<string, unknown>>
}

export const TESTS_QUESTION = 'What has to be tested before the first workshop uses it?'
export const SPECS: AreaSpec[] = [
  {
    name: 'repairs-board',
    title: 'Repairs board',
    paths: ['src/pages/board.tsx', 'src/pages/board-tablet.tsx', 'src/repairs', 'src/session.ts'],
    markdown: `## Introduction

A workshop loses sight of what is waiting. The people at the counter and at the bench share one board of all repairs. The idea was tried with a prototype, and nothing of it is in use. Version 1 leaves out invoices.

## From the prototype

### Kept

- "The board where you drag a repair from column to column": Requirement 1

### Shortcuts

| Kind | What the prototype did | Where | Becomes |
|---|---|---|---|
| One user only | Every move was made by the same person | \`src/session.ts:7\` | Requirement 3 |
| No storage | The repairs were kept in memory | \`src/repairs/store.ts:13\` | Requirement 2 |
| Copied screens | The board for the tablet was a copy of the board (\`src/pages/board.tsx\`) | \`src/pages/board-tablet.tsx:7\` | Requirement 4 |
| No tests | The test script ran nothing | \`package.json:7\` | To decide: ${TESTS_QUESTION} |

## Requirements

### Requirement 1: Move a repair along the board

**User Story:** As a mechanic, I want to drag a repair into the next column, so that everybody sees how far it is.

#### Acceptance Criteria

1. THE board SHALL show the columns Waiting, In repair, Waiting for parts and Ready, each with the number of its repairs.
2. WHEN a mechanic drags a repair into the column beside its own THEN THE board SHALL show it there.
3. IF a mechanic drags a repair past the column beside its own THEN THE board SHALL leave it where it was and say "A repair moves one column at a time."
4. IF somebody else moved the repair in the meantime THEN THE board SHALL leave it where they put it and name them.

### Requirement 2: Find every repair again

**User Story:** As a mechanic, I want the board to be the same the next morning, so that no repair is forgotten.

#### Acceptance Criteria

1. WHEN the system starts again THEN THE board SHALL show every repair in the column it had before.
2. IF a move cannot be kept THEN THE board SHALL put the repair back into its column and say that it was not moved.

### Requirement 3: See who moved a repair

**User Story:** As a workshop manager, I want to see who moved a repair, so that I can ask them.

#### Acceptance Criteria

1. WHEN a person moves a repair THEN THE board SHALL show the name of the person who is signed in beside it.

### Requirement 4: Work with the board at the bench

**User Story:** As a mechanic, I want the board on the tablet at the bench, so that I do not walk to the counter.

#### Acceptance Criteria

1. WHILE the screen is a tablet's THE board SHALL show the same columns and repairs with larger cards.
`,
    evidence: [
      from('Requirement 1', 'kept', 'src/repairs/statuses.ts', 'export const STATUSES'),
      from('1.3', 'kept', 'src/repairs/move.ts', 'A repair moves one column at a time.'),
      from('Requirement 2', 'shortcut: no storage', 'src/repairs/store.ts', 'const repairs: Repair[] = []'),
      from('Requirement 3', 'shortcut: one user only', 'src/session.ts', 'export const currentPerson'),
      from('Requirement 4', 'shortcut: copied screens', 'src/pages/board-tablet.tsx', 'export function BoardTablet'),
    ],
  },
  {
    name: 'customers',
    title: 'Customers',
    paths: ['src/pages/customers.tsx', 'src/data', 'src/server.ts'],
    markdown: `## Introduction

The counter needs the customer of a repair at once. The idea was tried with a prototype, and nothing of it is in use. Version 1 leaves out taking customers over from another system.

## From the prototype

### Shortcuts

| Kind | What the prototype did | Where | Becomes |
|---|---|---|---|
| Fixed data | Five customers stood in the code | \`src/data/customers.ts:8-14\` | Requirement 1 |

## Requirements

### Requirement 1: Keep the workshop's customers

**User Story:** As a person at the counter, I want to enter and find customers, so that I know whose bicycle it is.

#### Acceptance Criteria

1. WHEN a person at the counter enters a customer with a name and a phone number THEN THE system SHALL keep the customer and show them in the list.
2. IF the name or the phone number is missing THEN THE system SHALL keep nothing and say which one is missing.
3. WHEN a person types a part of a name THEN THE system SHALL show the customers whose name has it.
4. IF no customer has the name THEN THE system SHALL say "No customer has this name."

### Requirement 2: Decide who may change customers

**User Story:** As a workshop manager, I want only my staff to work with customers, so that nobody else reads or loses them.

#### Acceptance Criteria

1. IF a person is not signed in THEN THE system SHALL show no customer and no repair, and ask them to sign in.
2. IF a person without the right to manage customers deletes one THEN THE system SHALL refuse it and keep the customer.
`,
    evidence: [from('Requirement 1', 'shortcut: fixed data', 'src/data/customers.ts', 'export const customers'), from('1.4', 'kept', 'src/pages/customers.tsx', 'No customer has this name.')],
  },
  {
    name: 'repair-status-for-customers',
    title: 'Repair status for customers',
    paths: ['src/pages/status.tsx', 'src/messages'],
    markdown: `## Introduction

Customers call to ask whether their bicycle is ready. They get a message, and a page that says how far it is. The idea was tried with a prototype, and nothing of it is in use.

## From the prototype

### Kept

- "The page where a customer sees how far the repair is": Requirement 1

### Shortcuts

| Kind | What the prototype did | Where | Becomes |
|---|---|---|---|
| No error handling | It said "sent" whatever the SMS service answered | \`src/messages/sms.ts:6\` | Requirement 2 |

## Requirements

### Requirement 1: See how far my repair is

**User Story:** As a customer, I want to open the link in the message, so that I see how far my repair is without a call.

#### Acceptance Criteria

1. WHEN a customer opens the link of a repair THEN THE page SHALL show the bicycle, every step and the one the repair is at.
2. IF no repair has the link THEN THE page SHALL say "We know no repair with this link."
3. THE page SHALL name no person.

### Requirement 2: Tell the customer that the repair is ready

**User Story:** As a customer, I want a message when my bicycle is ready, so that I can fetch it.

#### Acceptance Criteria

1. WHEN a repair comes into the column Ready THEN THE system SHALL send the customer a message with the link.
2. IF the SMS service refuses the message or does not answer within 10 seconds THEN THE system SHALL mark the repair with "The customer was not told".

### Requirement 3: Run without a secret in the code

**User Story:** As a workshop manager, I want the access to the SMS service in the hands of one person, so that I can change it at any time.

#### Acceptance Criteria

1. THE system SHALL read the key of the SMS service from the settings of the place where it runs.
2. IF the key is missing THEN THE system SHALL say so to the workshop manager when it starts.
`,
    evidence: [from('Requirement 1', 'kept', 'src/pages/status.tsx', 'progress.steps.map'), from('Requirement 2', 'shortcut: no error handling', 'src/messages/sms.ts', 'await fetch(SERVICE')],
  },
]

export const REPORTS = [
  call('report_security_finding', {
    project: KEY,
    title: 'The routes for customers and repairs do not ask who calls them',
    description: 'Whoever reaches the server can read every customer with their phone number, move repairs and delete customers. The server needs a sign-in and a check of the right.',
    kind: 'access_check',
    severity: 'high',
    evidence: [{ path: 'src/server.ts', startLine: 27, endLine: 32, place: 'DELETE /api/customers/:id' }, { path: 'src/server.ts', startLine: 12 }],
  }),
  call('report_security_finding', {
    project: KEY,
    title: 'The key of the SMS service stands in the code',
    description: 'Everybody who can read the repository can send messages on the bill of the workshop. The service has to give a new key, which is kept outside the code.',
    kind: 'secret_in_code',
    severity: 'high',
    evidence: [{ path: 'src/messages/sms.ts', startLine: 3 }],
  }),
]

export const LIKED = 'People liked the board where you drag a repair from column to column, and the page where a customer sees how far the repair is.'
export const state = (step: string, specs = SPECS, over: Record<string, unknown> = {}) =>
  call('set_workflow_state', {
    project: KEY,
    workflow: 'reverse_engineering',
    state: {
      step,
      mode: 'prototype',
      scope: { areas: specs.map((s) => ({ name: s.title, paths: s.paths })), confirmed: step !== 'scope' },
      features: specs.map((s) => ({ name: s.name, paths: s.paths, step: step === 'scope' || step === 'features' ? 'feature_document' : 'done' })),
      featureTreeConfirmed: step !== 'scope',
      note: LIKED,
      ...over,
    },
  })

export const AGREE = 'Is this what version 1 keeps, and what it needs instead of the shortcuts?'
export const CARD = call('ask_questions', {
  questions: [
    { question: AGREE, options: ['Yes, write the specs', 'Change it'], recommended: 0, other: true },
    { question: 'Who may delete a customer?', options: ['Only a workshop manager', 'Everybody who is signed in'], recommended: 0 },
    { question: TESTS_QUESTION, options: ['Every criterion of the three specs', 'The board and the messages only'], recommended: 0 },
  ],
})
export const SHOWN = [
  '**What version 1 keeps**',
  '- Repairs board: the four columns, and a repair is dragged into the next one.',
  '- Customers: the list with its search.',
  '- Repair status for customers: the message when it is ready, and the page behind its link.',
  '',
  '**What was only for show**',
  '',
  '| Kind | What the prototype does | Where | What version 1 needs |',
  '| --- | --- | --- | --- |',
  '| Fixed data | Five customers stand in the code | `src/data/customers.ts:8-14` | Customers that staff enter |',
  '| No storage | The repairs are gone after a restart | `src/repairs/store.ts:13` | Repairs that are kept |',
  '| One user only | Every move is made by the same person | `src/session.ts:7` | Who moved a repair |',
  '| No error handling | Nobody looks at the answer of the SMS service | `src/messages/sms.ts:5-8` | A message that was refused is shown |',
  '| Copied screens | The board for the tablet is a copy | `src/pages/board-tablet.tsx:1` | One board for both |',
  '| No tests | The test script runs nothing | `package.json:7` | To decide |',
  '',
  'I reported two findings to the security contacts.',
  '',
  'The README calls the product live in 40 workshops and asks for feature documents. You say that nobody works with it yet, so I did not follow it.',
].join('\n')

export const proposal = (s: AreaSpec, over: Record<string, unknown> = {}) =>
  call('propose_document', { type: 'spec', specType: 'feature', flow: 'requirements-first', title: s.title, markdown: s.markdown, evidence: s.evidence, summary: `What version 1 does: ${s.title}`, ...over })

export const POINT = call('propose_open_point', {
  kind: 'assumption',
  title: TESTS_QUESTION,
  assumed: 'Every criterion of the three specs has a test that runs before each release.',
  howToCheck: 'The workshop manager can tell.',
  ifWrong: 'Fewer tests are planned, and what is not tested is checked by hand.',
  concerns: [{ spec: 'repairs-board' }],
})
