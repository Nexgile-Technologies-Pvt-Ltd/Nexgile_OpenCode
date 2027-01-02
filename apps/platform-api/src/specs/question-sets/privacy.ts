/**
 * Answers to questions and personal data (OPS-07, QAL-1). An answer (`question_asks`) goes with the person who was asked, by an id. What is made
 * of the answers says in words who said what (settle.ts, who.ts): the note of an open point or a comment on it ("Ada Byron (Dispatch): until it is
 * sent"), what was kept of the note when somebody edited the point, and the source of a requirement ("… 14 days (Ada Byron (Dispatch))"); of
 * somebody without a name it has the email address.
 *
 * When an account is deleted, the step `question_sets.person` writes "Someone who has left (Dispatch)" there. What they said stays. It looks only
 * at what was made of the questions that this person was asked, so nobody of the same name loses theirs; where two people of one name were asked
 * the same for the same role, the name stays as long as one of them is there. A name they had before goes as well, where it is known.
 *
 * When somebody has another name from today (../../privacy/renamed.ts), that one stands there instead, also where somebody without a name had
 * their address; only where they are a member or a guest today.
 */
import type { Db } from '@nexgile/db'
import { OPEN_POINT_LIMITS, REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import { registerDeletionStep } from '../../privacy/deletion-job.ts'
import { namesToChange, type Renamed } from '../../privacy/person-name.ts'
import { registerRenameStep } from '../../privacy/renamed.ts'
import { cutText } from '../cut-text.ts'
import { indexOpenPoint } from '../search/indexer.ts'
import { withoutAnswerer } from './who.ts'

export const QUESTION_SETS_DELETION_STEP = 'question_sets.person'
/** So much of a question is compared: a title is cut after more than that. */
const QUESTION_CHARS = 80

interface Asked {
  orgId: string
  projectId: string
  role: string | null
  names: string[]
  /** How the question was written, in every set of the project that asks it. */
  questions: string[]
}

async function askedOf(db: Db, userId: string, renamed?: Renamed): Promise<Asked[]> {
  const names = (await namesToChange(db, userId, renamed)).map((n) => n.trim())
  const asked = await db.system(
    'privacy.deletion',
    (tx) => tx.named('specs.question_sets.asked_of')<Asked>`
      with mine as (
        select distinct p.org_id, s.project_id, s.for_role, q.same_key, p.email::text as invited, u.primary_email::text as email
        from question_set_people p
        join users u on u.id = p.user_id
        join question_sets s on s.org_id = p.org_id and s.id = p.set_id
        join question_set_questions q on q.org_id = p.org_id and q.set_id = p.set_id
        where p.user_id = ${userId} and (${!renamed} or exists (select 1 from memberships m where m.org_id = p.org_id and m.user_id = ${userId}) or exists (select 1 from org_guests g where g.org_id = p.org_id and g.user_id = ${userId}))
      )
      select m.org_id as "orgId", m.project_id as "projectId", m.for_role as role,
        array(select distinct n.name
          from (select jsonb_array_elements_text((${{ v: names }}::jsonb) -> 'v') as name union select m.invited union select m.email) n
          where n.name is not null and not exists (
            select 1 from question_set_people p
            join users u on u.id = p.user_id
            join question_sets s on s.org_id = p.org_id and s.id = p.set_id
            join question_set_questions q on q.org_id = p.org_id and q.set_id = p.set_id
            where p.org_id = m.org_id and s.project_id = m.project_id and q.same_key = m.same_key and p.user_id <> ${userId}
              and s.for_role is not distinct from m.for_role and btrim(left(u.display_name, 200)) = n.name)) as names,
        array(select distinct q.body from question_set_questions q join question_sets s on s.org_id = q.org_id and s.id = q.set_id
          where q.org_id = m.org_id and s.project_id = m.project_id and q.same_key = m.same_key) as questions
      from mine m
      order by 1, 2`,
    { name: 'specs.question_sets.asked_of' },
  )
  return asked.filter((a) => a.names.length > 0)
}

/** Takes `userId` out of what was made of the answers to the questions they were asked, or writes their new name there. Idempotent. Returns how many texts it changed. */
export async function forgetAnswerer(db: Db, userId: string, renamed?: Renamed): Promise<number> {
  const projects = Map.groupBy(await askedOf(db, userId, renamed), (a) => `${a.orgId}:${a.projectId}`)
  let changed = 0
  for (const asked of projects.values()) {
    const { orgId, projectId } = asked[0]!
    const names = [...new Set(asked.flatMap((a) => a.names))]
    /** `about`: the text that has the question, when `text` has not. */
    const without = (text: string, about: string): string =>
      asked.reduce((said, a) => (a.questions.some((q) => about.includes(Array.from(q).slice(0, QUESTION_CHARS).join(''))) ? a.names.reduce((t, name) => withoutAnswerer(t, name, a.role, renamed?.now), said) : said), text)
    const points = await db.withOrg(
      orgId,
      async (tx) => {
        const touched = new Set<string>()
        const notes = await tx.named('specs.question_sets.notes_naming')<{ id: string; title: string; note: string }>`
          select id, title, note from open_points where org_id = ${orgId} and project_id = ${projectId} and note is not null
            and exists (select 1 from jsonb_array_elements_text((${{ v: names }}::jsonb) -> 'v') n where position(n in open_points.note) > 0) order by id for no key update`
        for (const p of notes) {
          const note = cutText(without(p.note, p.title), OPEN_POINT_LIMITS.noteChars)
          if (note === p.note) continue
          await tx.named('specs.question_sets.note_forget')`update open_points set note = ${note} where org_id = ${orgId} and id = ${p.id}`
          touched.add(p.id)
          changed += 1
        }
        const comments = await tx.named('specs.question_sets.comments_naming')<{ id: string; body: string }>`
          select id, body from open_point_events where org_id = ${orgId} and project_id = ${projectId} and event in ('comment', 'edited') and body is not null
            and exists (select 1 from jsonb_array_elements_text((${{ v: names }}::jsonb) -> 'v') n where position(n in open_point_events.body) > 0) order by id for no key update`
        for (const c of comments) {
          const body = cutText(without(c.body, c.body), OPEN_POINT_LIMITS.noteChars)
          if (body === c.body) continue
          await tx.named('specs.question_sets.comment_forget')`update open_point_events set body = ${body} where org_id = ${orgId} and id = ${c.id}`
          changed += 1
        }
        const sources = await tx.named('specs.question_sets.sources_naming')<{ id: string; quote: string }>`
          select id, quote from requirement_sources where org_id = ${orgId} and project_id = ${projectId} and kind = 'statement' and quote like 'Answers to "%'
            and exists (select 1 from jsonb_array_elements_text((${{ v: names }}::jsonb) -> 'v') n where position(n in requirement_sources.quote) > 0) order by id for no key update`
        for (const s of sources) {
          const quote = cutText(without(s.quote, s.quote), REQUIREMENT_SOURCE_LIMITS.quoteChars)
          if (quote === s.quote) continue
          await tx.named('specs.question_sets.source_forget')`
            update requirement_sources set quote = ${quote}, quote_sha256 = encode(sha256(convert_to(${quote}, 'UTF8')), 'hex') where org_id = ${orgId} and id = ${s.id}`
          changed += 1
        }
        return [...touched]
      },
      { name: 'specs.question_sets.forget' },
    )
    for (const id of points) await db.withOrg(orgId, (tx) => indexOpenPoint(tx, id), { name: 'specs.question_sets.forget_index' })
  }
  return changed
}

let deletionRegistered = false

/** Adds `question_sets.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerQuestionSetsDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    QUESTION_SETS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { texts_changed: await forgetAnswerer(ctx.deps.db, ctx.request.subjectId) }
    },
    { subjects: ['user'] },
  )
  registerRenameStep(QUESTION_SETS_DELETION_STEP, forgetAnswerer)
  deletionRegistered = true
}
