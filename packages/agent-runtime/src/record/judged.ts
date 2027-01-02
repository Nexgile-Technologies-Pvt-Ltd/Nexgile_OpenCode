/**
 * What a judge or a person has written about a run (QUA-2), about a call in it (EVA-3), or in a round that somebody asked for (EVA-4), or what came of it when people looked at it again (#2215), for whoever has to find or to give out what the Runtime holds of a person. It stands in
 * no event of the run, and it can name somebody: a judge says what it did not like, and a person writes one line beside the thumb.
 */
import { openWords } from '../quality/reasons.ts'
import { listJudgedRuns, listMarks, listRechecksOfRun, listSaidBeside, type RecheckOutcome, type Store } from '../store/index.ts'

export type Opinion = { at: Date; /** Null: nothing was written, or nobody can read it any more. */ text: string | null; isLost: boolean } & ({ by: 'judge'; agent: string; judge: string; title: string; result: number | null; most: number; /** It is about one call of a tool, or about the whole conversation. */ about?: 'call' | 'conversation'; round?: string } | { by: 'person'; personId: string; isGood: boolean } | { by: 'recheck'; /** Whoever said it. */ personId: string; recheck: string; outcome: RecheckOutcome })

/** What was said of this run: first by judges, then by people, and then by whoever looked at it again. */
export async function opinionsOf(store: Pick<Store, 'inArea' | 'objects'>, place: { areaId: string; runId: string }, caseKey: Uint8Array | null): Promise<Opinion[]> {
  const { areaId, runId } = place
  const { judged, beside, marks, again } = await store.inArea(areaId, async (tx) => ({ judged: await listJudgedRuns(tx, { runId }), beside: await listSaidBeside(tx, runId), marks: await listMarks(tx, [runId]), again: await listRechecksOfRun(tx, runId, new Date(0)) }), 'record.opinions')
  const read = async (writer: Parameters<typeof openWords>[2], bytes: Uint8Array | null) => {
    const text = await openWords(store.objects, place, writer, caseKey, bytes)
    return { text, isLost: bytes !== null && text === null }
  }
  return Promise.all([
    ...judged.flatMap(({ agent, scores }) => scores.map(async ({ judge, title, result, most, reason, at }) => ({ by: 'judge' as const, agent, judge, title, result, most, at, ...(await read({ agent, judge }, reason)) }))),
    ...beside.map(async ({ piece, about, round, agent, judge, title, result, most, reason, at }) => ({
      by: 'judge' as const, agent, judge, title, result, most, at, ...(about !== null ? { about: about === 'talk' ? ('conversation' as const) : about } : {}), ...(round !== null ? { round } : {}),
      ...(await read(round !== null ? { round, agent, judge } : { piece: piece!, judge }, reason)),
    })),
    ...marks.map(async ({ personId, isGood, why, at }) => ({ by: 'person' as const, personId, isGood, at, ...(await read({ person: personId }, why)) })),
    ...again.flatMap(({ recheck, state, decidedBy, decidedAt, note }) => (decidedBy === null ? [] : [(async () => ({ by: 'recheck' as const, personId: decidedBy, recheck, outcome: state as RecheckOutcome, at: decidedAt!, ...(await read({ recheck }, note)) }))()])),
  ])
}
