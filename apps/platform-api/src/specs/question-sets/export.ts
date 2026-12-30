/**
 * SCP-6, QAL-4: what a person answered to the questions that somebody asked them, in their personal export: the part `question_answers`
 * writes `question-answers.json`, each answer with the question it is to. Also of the organisations whose guest they are or were: whoever is
 * asked from outside is a member of none. The organisation's export has every person's (privacy/export-plan-tables.ts).
 *
 * The columns it carries are `EXPORTED_COLUMNS.personal.question_asks`, `.question_set_questions` and `.question_sets`
 * (privacy/export-tables.ts), held equal to the data inventory by privacy/__tests__/export.test.ts. When an account is deleted, the answers
 * stay with the questions, without the person.
 */
import { registerExportPart, type ExportPartContext } from '../../privacy/index.ts'

export const QUESTION_ANSWERS_EXPORT_PART = 'question_answers'

interface AnswerRow {
  id: string
  org_id: string
  project_id: string
  set_id: string
  title: string
  body: string
  state: string
  chosen: string[]
  other: string | null
  number: number | null
  unit: string | null
  words: string | null
  note: string | null
  passed_to: string | null
  passed_to_user: string | null
  answered_at: Date | null
  created_at: Date
}

/** The part: every question the person was asked, with what they said, organisation by organisation, oldest first. */
export async function questionAnswersPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('specs.question_sets.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m where m.user_id = ${ctx.userId}
      union select g.org_id from org_guests g where g.user_id = ${ctx.userId}
      order by org_id`,
    { name: 'specs.question_sets.export_orgs' },
  )
  const rows: AnswerRow[] = []
  for (const { org_id } of orgs) {
    rows.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('specs.question_sets.export_mine')<AnswerRow>`
          select a.id, a.org_id, s.project_id, a.set_id, s.title, q.body, a.state,
            (select coalesce(json_agg(q.options[c.i + 1] order by c.i), '[]'::json) from unnest(a.chosen) as c (i)) as chosen,
            a.other, a.number::float8 as number, q.unit, a.words, a.note, a.passed_to, a.passed_to_user, a.answered_at, a.created_at
          from question_asks a
          join organizations o on o.id = a.org_id and o.deleted_at is null
          join question_set_people p on p.org_id = a.org_id and p.id = a.person_id
          join question_sets s on s.org_id = a.org_id and s.id = a.set_id
          join question_set_questions q on q.org_id = a.org_id and q.id = a.question_id
          where a.org_id = ${tx.orgId} and p.user_id = ${ctx.userId}
          order by a.created_at, q.position, a.id`,
        { name: 'specs.question_sets.export', userId: ctx.userId },
      )),
    )
  }
  ctx.archive.addRedactedJson(
    'question-answers.json',
    rows.map((a) => ({
      id: a.id,
      orgId: a.org_id,
      projectId: a.project_id,
      setId: a.set_id,
      title: a.title,
      question: a.body,
      state: a.state,
      chosen: a.chosen,
      other: a.other,
      number: a.number,
      unit: a.unit,
      words: a.words,
      note: a.note,
      passedTo: a.passed_to,
      passedToUserId: a.passed_to_user,
      askedAt: new Date(a.created_at).toISOString(),
      answeredAt: a.answered_at ? new Date(a.answered_at).toISOString() : null,
    })),
  )
  ctx.count('question_answers', rows.length)
}

let registered = false

/** Adds the part to every personal export; once per process (main.ts, at startup of the worker role). */
export function registerQuestionAnswersExportPart(): void {
  if (registered) return
  registerExportPart('personal', QUESTION_ANSWERS_EXPORT_PART, questionAnswersPart)
  registered = true
}
