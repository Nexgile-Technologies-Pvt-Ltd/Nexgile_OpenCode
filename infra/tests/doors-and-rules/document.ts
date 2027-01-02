/**
 * Writes docs/security/doors-and-rules.md from the table (LST-3, #2403): `bun infra/tests/doors-and-rules/document.ts`. `scripts/__tests__/doors-and-rules.test.ts`
 * fails when somebody changed the one without the other.
 */
import { join, resolve } from 'node:path'
import { DOOR_IDS, DOORS, DOORS_TO_COME, type Field, FIELDS, NO_COLUMN, type Recorded, RULE_IDS, RULES, RULES_TO_COME } from './table.ts'

export const DOCUMENT = 'docs/security/doors-and-rules.md'

const linkTo = (issue: number): string => `[#${issue}](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/${issue})`
const anchorOf = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
const inCell = (text: string): string => text.replaceAll('|', '\\|')
const row = (cells: readonly string[]): string => `| ${cells.map(inCell).join(' | ')} |`
const table = (head: readonly string[], rows: ReadonlyArray<readonly string[]>): string => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n')

const SIGN = { tried: '✓', walked: '✓ walk', never: 'n/a' } as const
export const stateOf = (field: Field): keyof typeof SIGN => (!('says' in field) ? 'never' : field.at === 'stack' ? 'walked' : 'tried')

const inRecord = (record: Recorded): string => ('row' in record ? `\`${record.row.replace(' ', '\`, ')}` : record.nobody)

export function documentOf(): string {
  const fields = RULE_IDS.flatMap((rule) => DOOR_IDS.map((door) => ({ rule, door, field: FIELDS[rule][door] })))
  const count = (state: keyof typeof SIGN): number => fields.filter(({ field }) => stateOf(field) === state).length
  const reasons = new Map<string, { places: string[]; agreed: string | null }>()
  for (const { rule, door, field } of fields) {
    if (!('cannot' in field)) continue
    const known = reasons.get(field.cannot) ?? { places: [], agreed: field.agreed }
    known.places.push(`${RULES[rule].title}, ${DOORS[door].title}`)
    reasons.set(field.cannot, known)
  }
  return `# Forbidden things, through each door

<!-- Written by infra/tests/doors-and-rules/document.ts. Change infra/tests/doors-and-rules/table.ts, then run it. -->

A company forbids something once, and there are many ways to ask for it: the page, the API, a chat program, a comment, an alarm. A rule is worth what it holds at the
weakest of them. This table has a column for each way in where a person, or a program for a person, can have an agent begin work or can touch a workspace, and a
row for each thing that a company can forbid. **Each field with a tick is a test**: while the rule is loose the door opens; while it is tight the door refuses, and says
the reason of this rule and no other, and the [audit log](../cloud/audit-log.md) of the organisation names whoever was refused; once it is loose again the door opens
again. Each is tried twice, with rules that an administrator set on the pages and with
rules that a program set with the [API for settings](../cloud/settings-api.md).

${table(['Forbidden', ...DOOR_IDS.map((door) => DOORS[door].title)], RULE_IDS.map((rule) => [`[${RULES[rule].title}](#${anchorOf(RULES[rule].title)})`, ...DOOR_IDS.map((door) => SIGN[stateOf(FIELDS[rule][door])])]))}

✓ tried by a test of the platform, ${count('tried')} fields · ✓ walk: tried in workspaces that run, ${count('walked')} · n/a cannot happen, ${count('never')}, with the reason [below](#what-cannot-happen)

Run the tests of the platform with \`TEST_DATABASE_URL=… bun run test:platform doors-and-rules\`. \`SHOW_KNOCKS=1\` prints what each door said.

The corners of the table have a test of their own at the door for programs, [\`doors-and-rules-corners.integration.ts\`](../../apps/platform-api/test/doors-and-rules-corners.integration.ts):
a rule that changes in the second in which it is asked, a second copy of the platform that heard of no change, a person with two roles and three groups, and the
person who set the rules.

An organisation that is halted has no row, because no company sets that: an operator suspended it, or [its own key](doors-of-cowork.md#an-organisations-own-key) does not open
its data any more. The same tests try both at each door of the platform: nothing begins while it is halted, and the door opens again afterwards.

## The long walk

What needs a workspace that runs is tried by [\`strict-company.e2e.ts\`](../../apps/web/e2e/walks/strict-company.e2e.ts): a made-up company with a person for each
rule, real workspaces, and a made-up model that does whatever it is told. Everybody tries their thing at the same time while every rule is loose, then while
every rule is tight, then with one rule loose and the others tight, while that rule comes back, while the platform is away, and after it is back. The rules are set three
times: as a page sets them, with the [API for settings](../cloud/settings-api.md), and with clicks on the pages. Some fields are tried once more by somebody in the workspace of another person, and by
the administrator who set the rules. At the end it opens the audit log as an administrator, and writes a page (\`walk.html\`) with this table, every fault, and who was refused what.

It needs the [local stack](../cloud/local-stack.md) with a runner image of today and takes about an hour with all rules, so it does not run with every push. The workflow \`cowork-walks.yml\` runs it every night, in three parts at the same time:

\`\`\`sh
NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --web=dist --detach --gitlab=fake
(cd apps/web && bun run test:walk strict-company)
\`\`\`

\`WALK_RULES=merge,budget\` takes some rules only, \`WALK_DOORS=page,terminal\` some doors, \`WALK_WAYS=pages\` one way of setting them, and \`WALK_HAND=0\` leaves the clicks out (\`WALK_HAND=only\` does nothing else).
All rules together have six workspaces at work at the same time. A machine with 16 GB takes them in two halves, and \`bun infra/tests/doors-and-rules/page.ts <walk.json>… > walk.html\` puts what each run left into one page.

## A new door, a new rule

\`scripts/__tests__/doors-and-rules.test.ts\` runs with every push. It fails when

- [the list of doors](doors-of-cowork.md) has a section that is no column here and has no reason in \`NO_COLUMN\`;
- a thread can begin through a door that has no column (\`COWORK_THREAD_DOORS\`, \`RULE_DOORS\`);
- there is a new right in a workspace (\`COWORK_RIGHTS\`), a new kind of rule in a set (\`RULE_KINDS\`) or a new kind of setting (\`SETTINGS_KIND_NAMES\`) that no row names;
- a field is missing, or the reason of a field that cannot happen.

Then: add the column to \`DOORS\` or the row to \`RULES\` in \`infra/tests/doors-and-rules/table.ts\`, fill its fields, write how one knocks at the new door
(\`apps/platform-api/test/doors-and-rules/doors.ts\`, and \`KNOCKS\` of the long walk where a workspace has to run) or how a company sets the new rule (\`infra/tests/doors-and-rules/rules.ts\`), and run
\`bun infra/tests/doors-and-rules/document.ts\`. A reason why something cannot happen needs a second person who agrees with it.

These are being built and get their fields when they are there: ${[...DOORS_TO_COME, ...RULES_TO_COME].map(({ title, issue }) => `${title} (${linkTo(issue)})`).join(', ')}.

## The doors

${table(['Door', 'Who asks for what', 'The right it takes', 'In the list of doors'], DOOR_IDS.map((id) => {
  const { title, asks, right, sections } = DOORS[id]
  return [title, asks, `\`${right}\``, sections.map((section) => `[${section}](doors-of-cowork.md#${anchorOf(section)})`).join(', ')]
}))}

Ways in without a column, because nothing that a company forbids can be had there:

${Object.entries(NO_COLUMN).map(([section, why]) => `- [${section}](doors-of-cowork.md#${anchorOf(section)}): ${why}`).join('\n')}

## The rules

${RULE_IDS.map((id) => {
  const { title, what, set } = RULES[id]
  const said = DOOR_IDS.flatMap((door) => {
    const field = FIELDS[id][door]
    return 'says' in field ? [[DOORS[door].title, `\`${field.says}\``, inRecord(field.record)]] : []
  })
  return `### ${title}

${what} ${set.length > 0 ? `In the API for settings: ${set.map((kind) => `\`${kind}\``).join(', ')}.` : 'Set on the page of the workspace; the API for settings has no such setting.'}

${table(['Door', 'What it says', 'In the audit log'], said)}`
}).join('\n\n')}

## What cannot happen

${table(['Fields', 'Why', 'Agreed by'], [...reasons].map(([why, { places, agreed }]) => [places.join('; '), why, agreed ?? 'nobody yet']))}
`
}

if (import.meta.main) await Bun.write(join(resolve(import.meta.dir, '../../..'), DOCUMENT), documentOf())
