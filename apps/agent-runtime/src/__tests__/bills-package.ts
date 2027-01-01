/** The example package `bills`, whose judges are programs (EVA-5), and a model that reads its bills. A bill says what the model answers, so that a test can plant a mistake. */
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { Script } from '../package-tests/__tests__/scripted-model.ts'

export const BILLS = resolve(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/bills')

/** What it reads in the two bills of the package, as they stand there. */
export const READ: Readonly<Record<string, JsonObject>> = {
  'INV-0001': { number: 'INV-0001', ordered: '2026-03-02', delivered: '2026-03-05', lines: [{ text: 'Lamp', amount: '120.00' }, { text: 'Bulb', amount: '4.50' }], total: '124.50' },
  'INV-0002': { number: 'INV-0002', ordered: '2026-03-03', lines: [{ text: 'Chair', amount: '200.00' }, { text: 'Discount', amount: '-20.00' }], total: '180.00' },
}
/** Reads each bill as `all` has it, by the number that stands in it first. */
export const readsBills = (all: Readonly<Record<string, JsonObject>> = READ): Script => ({ input }) => ({ says: all[/INV-\d+/.exec(String(input.bill))![0]]! })

/** A copy of the package. `files`: these are other ones, or null for none. `tests`: only these of its tests. */
export function writeBills(folder: string, { files = {}, tests }: { files?: Record<string, string | null>; tests?: readonly string[] } = {}): string {
  cpSync(BILLS, folder, { recursive: true })
  if (tests) for (const name of readdirSync(join(folder, 'tests'))) if (!tests.includes(name.replace('.yaml', ''))) rmSync(join(folder, 'tests', name))
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    if (text === null) rmSync(join(folder, path), { recursive: true })
    else writeFileSync(join(folder, path), text)
  }
  return folder
}
