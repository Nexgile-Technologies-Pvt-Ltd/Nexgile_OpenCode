/**
 * NXT-1: what the list is made from: the words of a meeting, the report of a finished run, a decision, or the question of a person
 * (docs/specs/outside-actions.md), in pieces that keep their place, so that each entry says where the words stand that it rests on.
 */
import type { OrgTx } from '@nexgile/db'
import { openPointKey, workItemKey, type OutsideListFrom } from '@nexgile/platform-client'
import { cut } from '@nexgile/spec-model/meeting-points'
import { OUTSIDE_ACTIONS, type OutsideMaterial } from '@nexgile/spec-model/outside-actions'
import { visibleLine } from '@nexgile/spec-model/outside-text'
import { wordStems } from '../../feedback/verdict-candidates.ts'
import { knowledgeFileSections } from '../../knowledge/text.ts'
import { meetingPassages, saidAt } from '../meetings/passages.ts'
import { keepsSpeakerNames } from '../speaker-names.ts'
import type { ListRow, SourceThere } from './store.ts'

export interface Material {
  name: string
  passages: OutsideMaterial[]
  /** False when a part of it has no room. */
  isWhole: boolean
  source(passage: number, quote: string): SourceThere
}

/** The pieces that say most of what is looked for, in their order, as many as there is room for. */
export function bestPieces<T extends { text: string }>(pieces: readonly T[], words: ReadonlySet<string>, room: number): T[] {
  if (pieces.reduce((n, p) => n + p.text.length, 0) <= room) return [...pieces]
  const scored = pieces.map((p, i) => ({ i, n: [...wordStems(p.text)].filter((s) => words.has(s)).length / Math.sqrt(1 + p.text.length / 400) })).sort((a, b) => b.n - a.n || a.i - b.i)
  const kept = new Set<number>()
  let left = room
  for (const { i } of scored) {
    const size = pieces[i]!.text.length
    if (size > left && kept.size > 0) continue
    kept.add(i)
    left -= size
    if (left <= 0) break
  }
  return pieces.filter((_, i) => kept.has(i))
}

const piece = (heading: string | null, text: string): OutsideMaterial => ({ text, headings: heading === null ? [] : [{ depth: 2, text: heading }], headingPath: heading === null ? [] : [heading] })

/** Comments on the work item of a run that are read, the last ones. */
const COMMENTS = 40

/** Decisions that were found in the meeting already: of a long one the pieces that have them come first. */
async function decidedThere(tx: OrgTx, projectId: string, fileId: string): Promise<string> {
  const rows = await tx.named('specs.outside_actions.decided')<{ quote: string }>`select quote from spec_meeting_points where org_id = ${tx.orgId} and project_id = ${projectId} and file_id = ${fileId} and state <> 'dropped' order by position limit 200`
  return rows.map((r) => r.quote).join('\n')
}

/** Null when it is not there any more, or has no words. The caller checked that the person may read it. */
export async function materialOf(tx: OrgTx, list: Pick<ListRow, 'from' | 'projectId' | 'fileId' | 'runId' | 'pointId' | 'ask' | 'title'>): Promise<Material | null> {
  const room = OUTSIDE_ACTIONS.materialChars
  switch (list.from) {
    case 'meeting': {
      const text = await meetingPassages(tx, list.fileId!)
      if (!text || text.passages.length === 0) return null
      const [file] = await tx.named('specs.outside_actions.file')<{ name: string }>`select name from knowledge_files where org_id = ${tx.orgId} and id = ${list.fileId} and status <> 'deleted'`
      if (!file) return null
      const passages = bestPieces(text.passages, wordStems(await decidedThere(tx, list.projectId, list.fileId!)), room)
      const isNamed = await keepsSpeakerNames(tx, list.projectId)
      return {
        name: file.name,
        passages,
        isWhole: passages.length === text.passages.length,
        source(passage, quote) {
          const heading = passages[passage]?.headingPath.at(-1) ?? null
          const at = saidAt(text.passages, text.passages.indexOf(passages[passage]!), quote)
          return { from: 'meeting', name: visibleLine(file.name).slice(0, 300), second: at?.second ?? null, heading: at || !isNamed ? null : heading, fileId: list.fileId }
        },
      }
    }
    case 'run': {
      const [run] = await tx.named('specs.outside_actions.run')<{ key: string; number: number; title: string; purpose: string; prUrl: string | null }>`
        select p.key, w.number, w.title, w.purpose, r.pr_url as "prUrl" from work_item_runs r join work_items w on w.org_id = r.org_id and w.id = r.work_item_id join spec_projects p on p.org_id = r.org_id and p.id = r.project_id
        where r.org_id = ${tx.orgId} and r.project_id = ${list.projectId} and r.id = ${list.runId}`
      if (!run) return null
      const steps = await tx.named('specs.outside_actions.run_steps')<{ step: string; summary: string }>`select step, summary from work_item_run_steps where org_id = ${tx.orgId} and run_id = ${list.runId} and summary is not null order by round, started_at nulls last, step`
      const changes = await tx.named('specs.outside_actions.run_changes')<{ text: string }>`select text from work_item_run_changes where org_id = ${tx.orgId} and run_id = ${list.runId} order by round`
      const comments = (await tx.named('specs.outside_actions.run_comments')<{ body: string }>`
        select c.body from work_item_comments c join work_item_runs r on r.org_id = c.org_id and r.work_item_id = c.item_id
        where c.org_id = ${tx.orgId} and r.id = ${list.runId} and c.created_at >= r.created_at and c.source = 'person' order by c.created_at desc, c.id desc limit ${COMMENTS + 1}`).reverse()
      const hasMore = comments.length > COMMENTS
      if (hasMore) comments.shift()
      const key = workItemKey(run.key, run.number)
      const all = [
        piece('What was built', [run.title, run.purpose].filter((t) => t.trim() !== '').join('\n\n')),
        ...(steps.length > 0 ? [piece('What the agent says about its steps', steps.map((s) => `${s.step}: ${s.summary}`).join('\n'))] : []),
        ...changes.map((c) => piece('What a person asked for after they tried it', c.text)),
        ...(comments.length > 0 ? [piece(hasMore ? `The last ${COMMENTS} comments on the work item since then` : 'Comments on the work item since then', comments.map((c) => c.body).join('\n\n'))] : []),
        ...(run.prUrl ? [piece('Pull request', run.prUrl)] : []),
      ].filter((p) => p.text.trim() !== '')
      const passages = bestPieces(all, wordStems(run.title), room)
      return { name: `${key} ${run.title}`, passages, isWhole: !hasMore && passages.length === all.length, source: (passage) => ({ from: 'run', name: `${key} ${visibleLine(run.title)}`.slice(0, 300), heading: passages[passage]?.headingPath.at(-1) ?? null }) }
    }
    case 'decision': {
      const [point] = await tx.named('specs.outside_actions.point')<{ number: number; title: string; note: string | null; decision: string | null; reason: string | null }>`
        select number, title, note, decision, reason from open_points where org_id = ${tx.orgId} and project_id = ${list.projectId} and id = ${list.pointId} and decided_at is not null`
      if (!point) return null
      const passages = [piece('What had to be decided', [point.title, point.note].filter(Boolean).join('\n\n')), ...(point.decision ? [piece('Decided', point.decision)] : []), ...(point.reason ? [piece('Why', point.reason)] : [])]
      const name = `${openPointKey(point.number)} ${visibleLine(point.title)}`.slice(0, 300)
      return { name, passages, isWhole: true, source: (passage) => ({ from: 'decision', name, heading: passages[passage]?.headingPath.at(-1) ?? null }) }
    }
    case 'question': {
      const passages = [piece(null, list.ask!)]
      return { name: 'A question', passages, isWhole: true, source: () => ({ from: 'question', name: cut(visibleLine(list.ask!), 200) }) }
    }
  }
}

export const FROM_TITLE: Readonly<Record<OutsideListFrom, string>> = { meeting: 'What follows from this meeting', run: 'What follows from this run', decision: 'What follows from this decision', question: 'What follows' }

/** The pieces of a page's copy that share most with the material. */
export async function pagePieces(tx: OrgTx, fileId: string, words: ReadonlySet<string>, room: number): Promise<string | null> {
  const text = await knowledgeFileSections(tx, fileId)
  if (!text) return null
  return bestPieces(text.sections.filter((s) => s.text.trim() !== ''), words, room).map((s) => [...s.headings.map((h) => `${'#'.repeat(Math.min(6, Math.max(1, h.depth)))} ${h.text}`), s.text].join('\n\n')).join('\n\n')
}
