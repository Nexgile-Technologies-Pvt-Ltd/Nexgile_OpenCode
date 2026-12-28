/** Pages that nobody had to recognise. */
import { getRun, type Store } from '../../store/index.ts'
import { addTestRun } from '../../store/testing/index.ts'
import type { KeptPage, OwnerOfFile } from '../index.ts'

/** `[640.00?] | EUR`: a bar begins a new cell, and a question mark says that a word is not sure. */
export const pageOf = (...lines: string[]): KeptPage => ({
  width: 1000, height: 1400, angle: 0, certainty: 90,
  lines: lines.map((line, y) => line.split(' | ').map((cell) => cell.split(' ').map((word, x) => ({ text: word.replace(/\?$/, ''), x: x * 100, y: y * 40, w: 90, h: 30, certainty: word.endsWith('?') ? 40 : 95, isSure: !word.endsWith('?') })))),
})

export const KEYS = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

/** A run with its case, to which a file can belong. */
export async function newOwner(store: Store, areaId = 'finance'): Promise<OwnerOfFile> {
  const runId = await addTestRun(store, areaId)
  const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'test')
  return { areaId, runId, caseId: run!.caseId }
}
