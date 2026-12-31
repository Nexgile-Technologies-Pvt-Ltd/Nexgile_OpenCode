/**
 * SOU-4: what an agent finds that the decisions of a made-up meeting need besides, as the platform keeps it after its answer (`putFound` of
 * `meeting.ts` is the same for the decisions themselves). What makes it from an answer is tested in
 * `specs/meetings/__tests__/cases.integration.ts`.
 */
import { literal, systemSql } from './chat-turns.ts'
import type { MeetingShop } from './meeting.ts'

export interface MadeUpNeeds {
  /** The decision, by its `short`. */
  of: string
  criteria?: ReadonlyArray<{ kind?: 'add' | 'change' | 'remove'; page?: string; at?: string; was?: string; text: string; quote: string; second: number | null; speaker?: string }>
  questions?: ReadonlyArray<{ text: string; answers: ReadonlyArray<{ answer: string; text: string }>; own?: string }>
}

/** For the weekly meeting of the shop. */
export const WEEKLY_NEEDS: readonly MadeUpNeeds[] = [
  {
    of: 'the higher number is kept',
    criteria: [
      { kind: 'change', page: 'Basket merge', at: '2.1', was: 'WHEN a price has changed since the item was added THE SYSTEM SHALL say so beside the item', text: 'WHEN a price or a number has changed since the item was added THE SYSTEM SHALL say so beside the item', quote: 'No, people would pay for two.', second: 92, speaker: 'Olivia' },
      { text: 'IF both baskets have the same number of an item THEN THE SYSTEM SHALL keep that number', quote: 'Take the higher number.', second: 92, speaker: 'Olivia' },
    ],
    questions: [
      {
        text: 'What happens when the higher number is more than what is in stock?',
        answers: [
          { answer: 'As many as there are', text: 'IF the higher number is more than what is in stock THEN THE SYSTEM SHALL keep as many as there are' },
          { answer: 'The whole number', text: 'IF the higher number is more than what is in stock THEN THE SYSTEM SHALL keep the whole number' },
        ],
      },
    ],
  },
  { of: 'an item no longer sold stays, greyed out', criteria: [{ text: 'WHEN an item is greyed out THE SYSTEM SHALL leave it out of the sum', quote: 'Do not count it.', second: 124, speaker: 'Olivia' }] },
  {
    of: 'a failed merge is tried again',
    questions: [
      {
        text: 'How often is a failed merge tried again?',
        answers: [
          { answer: 'Once', text: 'IF the second try of a merge fails THEN THE SYSTEM SHALL keep the basket of the account' },
          { answer: 'Three times', text: 'IF the fourth try of a merge fails THEN THE SYSTEM SHALL keep the basket of the account' },
        ],
        own: 'IF a merge fails THEN THE SYSTEM SHALL try it again {answer}',
      },
    ],
  },
]

const text = (value: string | null | undefined) => (value == null ? 'null' : literal(value))

/** Every decision that needs criteria was gone through; `needs` says what was found. */
export async function putNeeds({ params: { orgId, projectId }, pages }: Pick<MeetingShop, 'params' | 'pages'>, fileId: string, needs: readonly MadeUpNeeds[] = WEEKLY_NEEDS): Promise<void> {
  const here = `org_id = ${literal(orgId)} and project_id = ${literal(projectId)} and file_id = ${literal(fileId)}`
  const from = (of: string) => `from spec_meeting_points p where p.org_id = ${literal(orgId)} and p.project_id = ${literal(projectId)} and p.file_id = ${literal(fileId)} and p.decision_id is null and p.short = ${literal(of)}`
  await systemSql([
    `update spec_meeting_points set cases_at = now(), cases_problem = null, cases_job_id = null where ${here} and decision_id is null and kind in ('change', 'add', 'remove', 'page', 'against')`,
    ...needs.flatMap(({ of, criteria = [], questions = [] }) => [
      ...criteria.map(
        (c, i) => `insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, document_id, at, title, folder, was, text, short, quote, heading, second, speaker, decision_id)
         select gen_random_uuid(), p.org_id, p.project_id, p.reading_id, p.file_id, 0, ${i + 1}, ${literal(c.kind ?? 'add')}, ${text(c.page && pages[c.page]!.documentId)}, ${text(c.at)}, null, '{}', ${text(c.was)}, ${literal(c.text)}, p.short, ${literal(c.quote)}, null, ${c.second ?? 'null'}, ${text(c.speaker)}, p.id ${from(of)}`,
      ),
      ...questions.map(
        (q, i) => `insert into spec_meeting_questions (id, org_id, project_id, reading_id, file_id, decision_id, position, text, answers, own)
         select gen_random_uuid(), p.org_id, p.project_id, p.reading_id, p.file_id, p.id, ${i + 1}, ${literal(q.text)}, ${literal(JSON.stringify(q.answers))}::jsonb, ${text(q.own)} ${from(of)}`,
      ),
    ]),
  ])
}

/** Every decision that needs criteria stands as if an agent stopped there; `code` null: as if nobody had asked one. */
export const putCases = ({ params: { orgId, projectId } }: Pick<MeetingShop, 'params'>, fileId: string, problem: { code: string; reason: string | null } | null): Promise<string> =>
  systemSql([
    `update spec_meeting_points set cases_at = null, cases_job_id = null, cases_problem = ${problem ? `${literal(JSON.stringify(problem))}::jsonb` : 'null'}
     where org_id = ${literal(orgId)} and project_id = ${literal(projectId)} and file_id = ${literal(fileId)} and decision_id is null and kind in ('change', 'add', 'remove', 'page', 'against')`,
  ])

/** So many more decisions for the page of the merged basket, each with so many criteria. */
export const putMany = ({ params: { orgId, projectId }, pages }: Pick<MeetingShop, 'params' | 'pages'>, fileId: string, decisions: number, criteria: number): Promise<string> =>
  systemSql([
    `with made as (
       insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, document_id, at, folder, text, short, quote, second, speaker, cases_at)
       select gen_random_uuid(), r.org_id, r.project_id, r.id, r.file_id, 0, 100 + n, 'add', ${literal(pages['Basket merge']!.documentId)}, '1', '{}', 'WHEN case ' || n || ' comes THE SYSTEM SHALL say what happens then', 'case ' || n, 'Do not count it.', 124, 'Olivia', now()
       from spec_meeting_readings r, generate_series(1, ${decisions}) n where r.org_id = ${literal(orgId)} and r.project_id = ${literal(projectId)} and r.file_id = ${literal(fileId)} returning *)
     insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, folder, text, short, quote, second, speaker, decision_id)
     select gen_random_uuid(), org_id, project_id, reading_id, file_id, 0, n, 'add', '{}', 'IF ' || n || ' of them come in ' || short || ' THEN THE SYSTEM SHALL tell the person who asked for it', short, quote, 124, speaker, id
     from made, generate_series(1, ${criteria}) n`,
  ])
