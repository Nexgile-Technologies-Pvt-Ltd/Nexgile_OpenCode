/**
 * QAL-2: a push changed the lines of code that a source of a text names, and somebody answered a difference about them so that the text and
 * these lines go together from now on. That is what "Still right" asks (docs/specs/sources.md), so nobody is asked again:
 *
 * - **It is not a difference**: both sides are fine as they are.
 * - **The text is wrong**, and it has ended because the text says what the lines say.
 *
 * Only where the lines of the difference are all that the push changed below the source: of the rest nobody said anything.
 */
import type { OrgTx } from '@nexgile/db'
import { REQUIREMENT_SOURCE_LIMITS } from '@nexgile/platform-client'
import { diffLines } from '@nexgile/shared/artifacts/version-diff'
import { ApiError } from '../../http/errors.ts'
import { confirmLinesByAnswer, mayConfirmSources } from '../../specs/requirement-sources.ts'
import { DIFFERENCES_OF_SOURCE } from '../../specs/source-changes/known-differences.ts'
import { codeChangesShown } from '../../specs/source-changes/switch.ts'
import type { SpecsChangeActor } from '../../specs/store.ts'
import type { DifferencesEnv } from './env.ts'
import { actionsOf } from './rights.ts'
import type { DifferenceRow } from './store.ts'

type Lines = { from: number; to: number }

/** Whether all that is new in `now`, which begins at the line `first` of its file, lies in these lines, and each line that was taken out has one in its place. */
export function changedOnlyIn(before: string, now: string, first: number, places: readonly Lines[]): boolean {
  const lines = diffLines(before, now)
  let no = first
  let [added, takenOut] = [0, 0]
  let differs = false
  for (const [i, line] of lines.entries()) {
    const isBlank = line.text.trim() === ''
    if (line.kind === 'removed' && !isBlank) takenOut += 1
    if (line.kind === 'added' && !isBlank) {
      if (!places.some((p) => p.from <= no && no <= p.to)) return false
      added += 1
    }
    if (line.kind !== 'removed') no += 1
    // the end of what changed at one place
    if (line.kind !== 'same' && lines[i + 1]?.kind !== 'added' && lines[i + 1]?.kind !== 'removed') {
      if (takenOut > added) return false
      differs ||= added > 0
      added = takenOut = 0
    }
  }
  return differs
}

/** Takes the lines of now for the sources that this answer is about, in the name of who gave it. Answers how many. */
export async function stillRightByAnswer(tx: OrgTx, env: Pick<DifferencesEnv, 'events' | 'now'>, actor: SpecsChangeActor, row: Pick<DifferenceRow, 'id' | 'projectId' | 'beforeMerge'>, reason: string | null): Promise<number> {
  if (row.beforeMerge || !codeChangesShown(tx.orgId)) return 0
  const sources = await tx.named('drift.differences.sources_of')<{ id: string; documentId: string; locked: boolean; changedAt: Date; before: string | null; now: string; first: number; places: Lines[] }>`
    select r.id, r.document_id as "documentId", d.lock = 'approved' as locked, kc.changed_at as "changedAt", kc.lines as before, kc.now_lines as now, kc.now_line_from as first,
      jsonb_agg(jsonb_build_object('from', k.line_from, 'to', k.line_to)) as places
    from requirement_sources r join requirement_source_code kc on kc.org_id = r.org_id and kc.source_id = r.id
      join spec_documents d on d.org_id = r.org_id and d.id = r.document_id and d.deleted_at is null and d.retired_at is null
      cross join lateral (${DIFFERENCES_OF_SOURCE(tx)} and kd.id = ${row.id}) k
    where r.org_id = ${tx.orgId} and r.document_id in (select x.document_id from drift_difference_places x where x.org_id = ${tx.orgId} and x.difference_id = ${row.id}) and kc.state = 'changed' and kc.changed_at is not null and kc.now_lines is not null
      and r.activated_at is not null and r.removed_at is null and r.anchor_gone_at is null
    group by r.id, r.document_id, d.lock, kc.changed_at, kc.lines, kc.now_lines, kc.now_line_from order by r.id`
  const about = sources.filter((s) => s.before !== null && changedOnlyIn(s.before, s.now, s.first, s.places))
  if (about.length === 0) return 0
  const may = await actionsOf(tx, { userId: actor.userId, source: 'person' }, row.projectId).catch((err: unknown) => (err instanceof ApiError ? null : Promise.reject(err)))
  if (!may) return 0
  const actions = new Set([...may.actions].map((a) => `specs.${a}`))
  const note = reason === null ? null : [...reason].slice(0, REQUIREMENT_SOURCE_LIMITS.confirmNoteChars).join('')
  let taken = 0
  for (const s of about) if (mayConfirmSources({ actions, locked: s.locked }) && (await confirmLinesByAnswer(tx, env, actor, s.documentId, s.id, s.changedAt, note))) taken += 1
  return taken
}
