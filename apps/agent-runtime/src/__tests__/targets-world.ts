/**
 * The example "targets", whose tables came as files with it, and which people may ask about CSV, Excel and JSON files of their own (DAT-6). Its model is made up and
 * follows a script (`helpdesk.ts`). No database and no secret is behind it.
 */
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import type { AreaFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { figuresClock } from './figures-world.ts'
import { HelpdeskWorld, type Says, Talker } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { withFeatures } from './test-program.ts'

export const TARGETS = { package: 'targets', agent: 'targets' }
export const targetsClock = () => figuresClock()

/** What the model says to a question: the query, and with its answer in hand a sentence. */
export const asksTargets = (query: string, says = 'Here it is [source 1].') => ({ answers }: { answers: string[] }): Says => (answers.length === 0 ? { tool: 'ask-targets', input: { query } } : says)

export class TargetsWorld {
  /** Its model, and what it has heard. */
  readonly desk = new HelpdeskWorld()

  settingsFor = (...features: AreaFeature[]) => (text: string): string => {
    const model = '{ connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } }'
    return `${withFeatures(...features)(text)}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${this.desk.origin}/v1", key: none }\n  areas:\n    finance: { main: ${model} }\n    sales: { main: ${model} }\nnetwork: { noProxy: [127.0.0.1] }\n`
  }
  settings = this.settingsFor('chat', 'questions', 'files')

  stop(): Promise<void> {
    return this.desk.stop()
  }
}

/** A release has to have a test. Nobody runs this one here. */
const TEST = `id: knows-the-target
title: Somebody asks for the target of Germany
agent: targets
person: { account: mia, roles: [role:finance-lead] }
input: {}
expect: { state: done }
`

export async function targetsIn(program: Program, areaId = 'finance', change: NonNullable<Parameters<typeof installedRelease>[1]> = {}): Promise<string> {
  const { releases, identities, clock } = program.runtime
  const now = clock.now().getTime()
  const releaseId = await installedRelease(program, { files: exampleFiles('targets'), tested: { madeAt: new Date(now - 3_600_000) }, ...change, add: { 'tests/knows-the-target.yaml': TEST, ...change.add } }, areaId)
  const result = await releases.activate({ areaId, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  const sponsor = await addPerson(program, `Sponsor of ${areaId}`, { [areaId]: ['builder'] }, { endsAt: new Date(now + 30 * 86_400_000) })
  const given = await identities.put(areaId, { kind: 'agent', package: TARGETS.package, id: TARGETS.agent, sponsor: sponsor.id, until: new Date(now + 30 * 86_400_000).toISOString().slice(0, 10), connections: {} }, { kind: 'person', id: 'test' })
  if (given.kind === 'refused') throw new Error(given.message)
  return releaseId
}

export async function targetsAsker(program: () => Program, name: string, roles: string[], area = 'finance'): Promise<Talker> {
  const endsAt = new Date(program().runtime.clock.now().getTime() + 30 * 86_400_000)
  return new Talker(program, await addPerson(program(), name, { [area]: roles }, { endsAt }), area, TARGETS)
}

/** Hands in a file, and gives its number as soon as it can be sent. */
export async function handIn(program: () => Program, { who }: Pick<Talker, 'who'>, bytes: string | Uint8Array, name: string, area = 'finance'): Promise<string> {
  const { status, body } = await call(program(), who, 'POST', `/api/v1/areas/${area}/files?name=${encodeURIComponent(name)}`, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }))
  if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.id
}
