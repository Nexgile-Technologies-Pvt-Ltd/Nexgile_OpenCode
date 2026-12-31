/**
 * DPH-6: a page of requirements whose cases an agent went through, as rows of the database: the words of the drawing `docs/depth/DPH-6.webp`. The agent
 * that goes through them has tests of its own, and here a page is wanted whose cases are known.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { casedRequirementsOf } from '@nexgile/spec-model/cased-requirements'
import { REQUIREMENT_CASE_IDS, type RequirementCaseId } from '@nexgile/spec-model/requirement-cases'
import { literal, systemSql } from './chat-turns.ts'
import type { SpecsTeam } from './specs-fixtures.ts'

/** The numbers of the criteria that answer it; why it is open; or what a person said. */
export type SeededCase = readonly string[] | { state: 'missing' } | { state: 'question'; reason: string } | { state: 'not_needed'; reason: string }
export type SeededCases = Readonly<Record<string, Partial<Record<RequirementCaseId, SeededCase>>>>

export const RETRY = 'REQ-PAY-003'
/** Three requirements: PAY-003 of the drawing, one with four open cases, and one that nobody looked at. */
export const PAYMENT_TEXT = `# Failed payment retry

A customer whose card is refused can pay again without filling the basket a second time.

## Requirements

### REQ-PAY-003: Try the payment again

**User Story:** As a customer, I want to try again with the same or another card, so that I do not lose my order.

#### Acceptance Criteria

1. WHEN the bank refuses a card, THE shop SHALL keep the order for 30 minutes and offer **Try again** and **Use another card**.
2. WHEN the second try succeeds, THE shop SHALL charge the customer once, also when the first answer arrives late.
3. IF the third try fails, THEN THE shop SHALL stop, say why in plain words, and send a link that works for 24 hours.
4. IF the payment service does not answer within 10 seconds, THEN THE shop SHALL wait and ask again after 1, 5 and 15 minutes.
5. WHERE the customer has no right to see this order, THE shop SHALL answer as if it did not exist.
6. WHEN two tabs pay the same order, THE shop SHALL start only one payment.

### REQ-PAY-004: Pay with the link of the letter

**User Story:** As a customer, I want to pay later from the letter, so that I need not search for my order.

#### Acceptance Criteria

1. WHEN a customer opens the link, THE shop SHALL show the order with what is left to pay.
2. IF the link is older than 24 hours, THEN THE shop SHALL say so and offer a new one.

### REQ-PAY-005: Tell the partner

**User Story:** As a partner, I want to hear of a payment that failed, so that I do not send the parcel.

#### Acceptance Criteria

1. WHEN the last try fails, THE shop SHALL tell the partner within one minute.
2. WHEN the partner is told, THE shop SHALL record who was told and when.

## Notes

The bank answers within a second on most days.
`
const PAYMENT_CASES: SeededCases = {
  [RETRY]: {
    normal_way: ['003.1', '003.2'],
    other_ways: ['003.1'],
    nothing_yet: ['003.4'],
    wrong_input: ['003.3'],
    limits: { state: 'question', reason: 'no source says what counts as the third try' },
    no_right: ['003.5'],
    two_at_once: ['003.6'],
    outside_fails: ['003.4'],
    done_twice: ['003.2'],
    taken_back: { state: 'missing' },
    fields_buttons: ['003.1'],
    recorded_told: ['003.3'],
    dates_languages: { state: 'not_needed', reason: 'no date is shown.' },
  },
  'REQ-PAY-004': Object.fromEntries(REQUIREMENT_CASE_IDS.map((id, i): [string, SeededCase] => [id, i < 7 ? ['004.1'] : i < 9 ? ['004.1', '004.2'] : { state: 'missing' }])),
}
export const PAYMENT = { title: 'Failed payment retry', name: 'failed-payment-retry', letters: 'PAY', markdown: PAYMENT_TEXT, cases: PAYMENT_CASES }

export interface CasedPage {
  title: string
  name: string
  letters?: string
  markdown: string
  cases?: SeededCases
}

/** Makes the page; the answer is its id. What is counted on it is counted by whoever reads it next. */
export async function putCasedPage(team: Pick<SpecsTeam, 'orgId' | 'owner'>, project: Pick<SpecProjectDetail, 'id'>, { title, name, letters, markdown, cases = {} }: CasedPage): Promise<string> {
  const id = randomUUID()
  const [org, projectId, owner, page] = [team.orgId, project.id, team.owner.userId, id].map(literal)
  const rows = casedRequirementsOf(markdown, 'feature').flatMap((requirement) =>
    Object.entries(cases[requirement.anchor] ?? {}).map(([caseId, said]) => {
      const is = 'state' in said! ? said : { state: 'answered' as const }
      const by = Array.isArray(said) ? requirement.criteria.filter((c) => said.some((number) => c.anchor.endsWith(number))).map(({ anchor, text }) => ({ anchor, text })) : []
      const isPerson = is.state === 'not_needed'
      return `(gen_random_uuid(), ${org}, ${projectId}, ${page}, ${literal(requirement.anchor)}, ${literal(requirement.title)}, ${literal(caseId)}, ${literal(is.state)}, ${literal(JSON.stringify(by))}::jsonb, ${literal('reason' in is ? is.reason : '')}, ${isPerson ? `'person'` : `'agent'`}, ${isPerson ? owner : 'null'}, now() - interval '2 hours', now())`
    }),
  )
  const sha = createHash('sha256').update(markdown).digest('hex')
  await systemSql([`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, position, revision, facts_revision, is_written, criterion_ids, id_letters) values (${page}, ${org}, ${projectId}, 'feature', ${literal(name)}, ${literal(title)}, ${literal(markdown)}, ${literal(sha)}, ${Buffer.byteLength(markdown)}, 'a0m', 1, 1, true, '{}', ${letters ? literal(letters) : 'null'})`])
  // a statement stays shorter than what a command line may hold
  for (let i = 0; i < rows.length; i += 200) await systemSql([`insert into requirement_case_states (id, org_id, project_id, document_id, anchor, anchor_text, case_id, state, criteria, reason, source, decided_by, decided_at, created_at) values ${rows.slice(i, i + 200).join(', ')}`])
  return id
}

/** So many requirements with six criteria each; every fifth has two open cases, the last ten were not looked at. */
export function manyRequirements(count: number): CasedPage {
  const number = (i: number) => String(i + 1).padStart(3, '0')
  return {
    title: 'A long page',
    name: 'a-long-page',
    letters: 'LNG',
    markdown: `# A long page\n\nIt has ${count} requirements.\n\n## Requirements\n\n${Array.from({ length: count }, (_, i) => `### REQ-LNG-${number(i)}: Part ${i + 1}\n\n**User Story:** As a customer, I want part ${i + 1}, so that I get what I need.\n\n#### Acceptance Criteria\n\n${Array.from({ length: 6 }, (_, n) => `${n + 1}. WHEN a customer does step ${n + 1} of part ${i + 1}, THE SYSTEM SHALL answer within ${n + 1} seconds.`).join('\n')}\n`).join('\n')}`,
    cases: Object.fromEntries(Array.from({ length: Math.max(0, count - 10) }, (_, i): [string, Partial<Record<RequirementCaseId, SeededCase>>] => [`REQ-LNG-${number(i)}`, Object.fromEntries(REQUIREMENT_CASE_IDS.map((id, n) => [id, i % 5 === 0 && n < 2 ? { state: 'missing' as const } : [`${number(i)}.${(n % 6) + 1}`]]))])),
  }
}
