/**
 * What changed in the documents on which the company map rests, as one person may see it (DRF-3): for each entry that they may see, that its document is another one now; the name of the document,
 * the sentence and what stands there now only for who may open it. Read from what the last look kept (`look.ts`); no document is read here.
 */
import type { OrgTx } from '@nexgile/db'
import type { SourceChange } from '@nexgile/agent-ontology/evidence'
import { COMPANY_MAP_PAPER_CHANGE_LIMITS as L, type CompanyMapPaperChange, type CompanyMapPaperChanges } from '@nexgile/platform-client'
import { openSources, type Viewer } from '../../access.ts'
import { nameOf } from '../../needs.ts'
import { type Watched, watchedOf, type WatchState } from '../../watch/store.ts'
import { type Hit, mayAnswer, seenRows, shortDigest, WORST } from '../../watch/view.ts'
import { codeOf, fileOfSource, isPaperSource, placeOfSentence, sentencesFrom, WHOLE } from './judge.ts'
import { paperNames } from './look.ts'

export interface PaperGroup { id: string; change: SourceChange; state: WatchState; until: Date | null; foundAt: Date; rows: Watched[] }
export interface SeenPaper { fileId: string; groups: PaperGroup[]; view: CompanyMapPaperChanges }

/** Several entries that rest on one sentence have one change. */
function groupsOf(rows: readonly Watched[]): PaperGroup[] {
  const groups = new Map<string, PaperGroup>()
  for (const row of rows) {
    const { state, until, foundAt, changes } = row.finding!
    for (const change of changes) {
      const id = shortDigest([change.code, change.place, change.is, state === 'back'])
      const known = groups.get(id)
      if (!known) { groups.set(id, { id, change, state, until, foundAt, rows: [row] }); continue }
      known.rows.push(row)
      if (WORST.indexOf(state) < WORST.indexOf(known.state)) Object.assign(known, { state, until })
      if (foundAt < known.foundAt) known.foundAt = foundAt
    }
  }
  return [...groups.values()].sort((a, b) => WORST.indexOf(a.state) - WORST.indexOf(b.state) || (a.id < b.id ? -1 : 1))
}

const worstOf = (groups: readonly PaperGroup[]): number => Math.min(...groups.map(({ state }) => WORST.indexOf(state)))
const nameOfPaper = (fileId: string): string => shortDigest(['paper', fileId])

/** `of`: only this document, by the name that it has here. */
export async function seenPapers(tx: OrgTx, viewer: Viewer, of?: string): Promise<{ papers: SeenPaper[]; hits: Map<string, Hit>; total: number }> {
  const found = (await watchedOf(tx, null, { isFound: true })).filter(({ source }) => isPaperSource(source) && (of === undefined || nameOfPaper(fileOfSource(source)) === of))
  if (found.length === 0) return { papers: [], hits: new Map(), total: 0 }
  const { hits, rows, hitBy } = await seenRows(tx, viewer, await openSources(tx, viewer), found)
  const all = [...Map.groupBy(rows, ({ source }) => source)].map(([source, own]) => ({ fileId: fileOfSource(source), groups: groupsOf(own) })).sort((a, b) => worstOf(a.groups) - worstOf(b.groups) || (a.fileId < b.fileId ? -1 : 1))
  const names = await paperNames(tx, all.map(({ fileId }) => fileId), viewer.userId)
  const papers: SeenPaper[] = []
  for (const { fileId, groups } of all.slice(0, L.papers)) {
    const name = names.get(fileId) ?? null
    const changes: CompanyMapPaperChange[] = []
    for (const { id, change, state, until, rows: of_ } of groups.slice(0, L.changes)) {
      const code = codeOf(change)
      changes.push({
        id, code, was: name === null ? null : await sentenceOf(change, hits.get(nameOf(of_[0]!.key))!, fileId), is: name === null ? null : change.is, state, until: until?.toISOString() ?? null, hits: hitBy(of_),
        // who cannot read what stands there now cannot say that the entry is right all the same. Of a document that is gone there is nothing to read
        answers: !mayAnswer(viewer) || (name === null && change.place !== WHOLE) ? [] : [state === 'back' ? 'again' : 'right'],
      })
    }
    papers.push({
      fileId, groups,
      view: {
        paper: nameOfPaper(fileId), file: name === null ? null : fileId, name, foundAt: new Date(Math.min(...groups.map(({ foundAt }) => foundAt.getTime()))).toISOString(), changes, total: groups.length,
        mark: shortDigest(groups.map(({ id, state, rows: of_ }) => [id, state, of_.map(({ key, digest }) => [nameOf(key), digest]).sort()])),
      },
    })
  }
  return { papers, hits, total: all.length }
}

async function sentenceOf({ place }: SourceChange, { text }: Hit, fileId: string): Promise<string | null> {
  if (place === WHOLE) return null
  for (const sentence of sentencesFrom(text, fileId)) if ((await placeOfSentence(sentence)) === place) return sentence
  return null
}
