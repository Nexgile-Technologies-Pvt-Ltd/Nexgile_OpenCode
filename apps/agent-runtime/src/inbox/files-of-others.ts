/**
 * A file that a step or an agent has made can hold what was read with the own access of a person (docs/agents/person-access.md). Then it is for this person and for auditors, as the
 * read itself is. Whoever decides about an action of the run reads whose access it was, and opens such a file only when the action gets it (#2100).
 */
import { eventOfFile } from '@nexgile/agent-runtime/files'
import { type AreaTx, type FileRow, getFiles, placesOfMadeFiles } from '@nexgile/agent-runtime/store'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { firstLooks, othersReadsOf, type Reader } from '../runs/others-data.ts'
import type { Runtime } from '../runtime.ts'
import type { FileBehind } from './begun-with.ts'

export interface MadePlace {
  runId: string
  /** Its place in the run. */
  number: number
}

/** Where the record says that each of these files was made. Until its own run says so, it counts as one that rests on all that the run has seen. */
export async function placesOf(tx: AreaTx, files: ReadonlyArray<Pick<FileRow, 'id' | 'runId' | 'caseId'>>): Promise<Map<string, MadePlace[]>> {
  const found = await placesOfMadeFiles(tx, files.map(({ id, caseId }) => ({ id, caseId: caseId! })))
  return new Map(files.map(({ id, runId }) => {
    const places = found.get(id) ?? []
    return [id, places.some((place) => place.runId === runId) ? places : [...places, { runId: runId!, number: Number.MAX_SAFE_INTEGER }]]
  }))
}

/** Those of these files that rest on what was read for somebody else. A file with which a run began is none of them. */
export async function madeOfOthers(runtime: Runtime, area: string, reader: Reader, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const made = await runtime.store.inArea(area, async (tx) => {
    const files = [...(await getFiles(tx, ids)).values()].filter(({ step, runId, caseId }) => step !== null && runId !== null && caseId !== null)
    const places = await placesOf(tx, files)
    const look = await firstLooks(tx, [...new Set([...places.values()].flat().map(({ runId }) => runId))], reader)
    return { files: files.map((file) => ({ file, places: places.get(file.id)! })), look }
  }, 'inbox.files_of_others')
  const known = new Map<string, ReturnType<typeof othersReadsOf>>()
  const othersOf = (runId: string) => known.get(runId) ?? known.set(runId, othersReadsOf(runtime, area, runId, reader, made.look(runId))).get(runId)!
  const found = new Set<string>()
  // a run that has written the same without them shows it to whoever sees the values of that one
  for (const { file, places } of made.files) if ((await Promise.all(places.map(async ({ runId, number }) => (await othersOf(runId)).isIn(eventOfFile(file), number)))).every(Boolean)) found.add(file.id)
  return found
}

/** The name of a file is written with the same data as its text, so only its ending is left: `….csv`. */
const withoutWords = (name: string): string => `…${/\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0] ?? ''}`

/** The files behind an approval, as this person may open them. `isAsked`: they decide about it. */
export async function asOpenTo(runtime: Runtime, area: string, reader: Reader, files: readonly FileBehind[], input: JsonObject, isAsked: boolean): Promise<FileBehind[]> {
  const written = JSON.stringify(input)
  const closed = await madeOfOthers(runtime, area, reader, files.flatMap(({ id, madeBy }) => (madeBy === null || written.includes(id) ? [] : [id])))
  // who is asked reads what a step has decrypted, where the area says so (docs/agents/protect.md)
  const readsOpened = isAsked && runtime.areaSettings.of(area, 'content').shownToPeople.includes('opened')
  return files.map((file) => (closed.has(file.id) ? { ...file, name: withoutWords(file.name), values: 'other_person' } : file.values === 'opened' && readsOpened ? { ...file, values: 'shown' } : file))
}
