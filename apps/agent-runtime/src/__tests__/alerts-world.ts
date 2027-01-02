/** A Runtime with alerts (OBS-4): its settings, a receiver with a certificate of its own authority, and facts that a test writes itself. */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import type { Program } from '../program.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

export const SECRET = `whsec_${Buffer.from('a secret of the tests, long enough').toString('base64')}`
const LATER = '2030-01-01T00:00:00Z'

export interface AlertsInstallation {
  t: TestInstallation
  receiver: Receiver
  /** The settings as text, for a program that is a process of its own. */
  text: string
}

/** `sales` has the alerts and few other parts. */
export async function alertsInstallation(change: (text: string) => string = (text) => text): Promise<AlertsInstallation> {
  const { ca, server } = await testCertificates()
  const receiver = new Receiver(server)
  let text = ''
  const t = await createInstallation((sound) => (text = change(`${sound
    .replace('    name: Finance\n', '    name: Finance\n    features: [alerts, budgets, connections, quality, settings]\n')
    .replace('    name: Sales\n', '    name: Sales\n    features: [alerts, settings]\n')}network: { insideHosts: [localhost], certificates: [./ca.pem] }\n`)))
  await writeFile(join(t.folder, 'ca.pem'), ca)
  return { t, receiver, get text() { return text } }
}

/** Before `endRuns`: the release of the runs. */
export const releaseForRuns = (program: Program, area = 'finance') => addTestRelease(program.runtime.store, area)

let runs = 0
/** Runs of a workflow that ended a moment ago, in this state. */
export async function endRuns({ owner }: Pick<TestInstallation, 'owner'>, state: 'done' | 'failed', count: number, workflow = 'refund', area = 'finance'): Promise<void> {
  const ids = JSON.stringify(Array.from({ length: count }, () => `made-up-${process.pid}-${++runs}`))
  await owner`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select ${area}, r, 'refunds', ${workflow}, r, r, ${LATER}, now() from jsonb_array_elements_text(${ids}::text::jsonb) r`
  await owner`insert into runs (area_id, id, case_id, release_id, package, workflow, state, started_by_kind, started_by, is_test, created_at, ended_at)
    select ${area}, r, r, ${`${area}-refunds-1.0.0`}, 'refunds', ${workflow}, ${state}, 'api', 'key', false, now() - interval '1 minute', now() from jsonb_array_elements_text(${ids}::text::jsonb) r`
}
/** As if there had never been a run. */
export async function forgetRuns({ owner }: Pick<TestInstallation, 'owner'>, area = 'finance'): Promise<void> {
  for (const table of ['run_facts', 'runs', 'cases']) await owner.unsafe(`delete from ${table} where area_id = $1`, [area])
}

/** The emails in the folder of the settings, whole. */
export async function mailsOf({ folder }: TestInstallation): Promise<string[]> {
  const path = join(folder, 'mail')
  // one that is being written has another name until it is whole
  const names = (await readdir(path).catch(() => [])).filter((name) => !name.endsWith('.part'))
  return await Promise.all(names.toSorted().map(async (name) => (await readFile(join(path, name), 'utf8')).replaceAll('=\r\n', '')))
}
