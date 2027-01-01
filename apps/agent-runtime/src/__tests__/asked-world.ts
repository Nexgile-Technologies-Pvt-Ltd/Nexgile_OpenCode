/** A Runtime that agents of other platforms ask (OPN-4): at its true address, with a package that ends at once, asks, waits and fails. */
import { addOffer, changeOffer, getOffer, setOfferCallers, setServed } from '@nexgile/agent-runtime/store'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import { type FakeApps, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import type { Program, ProgramOptions } from '../program.ts'
import type { Off } from './all-parts.ts'
import { addKey, addPerson, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { activate } from './orders.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

export const asking = (id: string, change: (text: string) => string = (text) => text, key = '${run.id}'): Record<string, string> =>
  Object.fromEntries(Object.entries(workflow({ id, key, triggers: '- { id: by-hand, kind: manual, open_to: [role:shop-floor] }\n  - { id: from-shop, kind: api }' })).map(([path, text]) => [path, change(text)]))
const SURE = '  - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, question: "Take back ${input.order}?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h }\n'

/** `thanks` and `refuses`: over at once, with a sentence. `returns`: one case for each order. `tells`: over at once, with its note as the result. `asks`: somebody answers first. `inner`: the question comes in a run that its step has started. */
export const ASKED: Record<string, string> = {
  ...asking('returns', undefined, '${input.order}'),
  ...asking('tells', (text) => text.replace('deadline: 1d', 'output: { told: "${input.note}", order: "${input.order}" }\ndeadline: 1d')),
  ...asking('asks', (text) => text.replace('steps:\n', `steps:\n${SURE}`).replace('deadline: 1d', 'output: { why: "${steps.sure.output.note}" }\ndeadline: 1d')),
  ...asking('waits', (text) => text.replace('steps:\n', 'steps:\n  - { id: rest, title: A rest, kind: wait, for: 1h }\n')),
  ...asking('thanks', (text) => text.replace('result: taken }', 'result: taken, message: "We took back ${input.order}." }')),
  ...asking('refuses', (text) => text.replace('result: taken }', 'result: refused, state: failed, message: "We do not take back ${input.order}." }')),
  ...asking('inner', (text) => text.replace('steps:\n', 'steps:\n  - { id: ask, title: Ask somebody, kind: workflow, workflow: asks, with: { order: "${input.order}" } }\n')),
}

export interface AskedWorld {
  t: TestInstallation
  program: Program
  /** Another one with the same database and the same address, for whatever has to come through the database. It works on no run: a process has one engine. */
  start(options?: ProgramOptions, change?: (text: string) => string, off?: Off): Promise<Program>
  apps: FakeApps
  /** `…/a2a/finance/tells` */
  at(address: string): string
  cardAt(address: string): string
  /** Where the platform wants to be called back, with a certificate. */
  platformHost: string
  /** A command of the made-up platform. */
  other(command: string, input: Record<string, unknown>): Promise<any>
  drop(): Promise<void>
}

export async function askedWorld(change: (text: string) => string = (text) => text, files = ASKED, features: Parameters<typeof withFeatures> = ['a2a', 'files'], tls?: { cert: string; key: string }, off?: Off): Promise<AskedWorld> {
  const port = await freePort()
  const t = await createInstallation((sound) => change(withFeatures(...features)(sound).replace(/^address: .*\n/m, `address: http://127.0.0.1:${port}/agents\n`).replace(/^listen: .*\n/m, `listen: 127.0.0.1:${port}\n`)), undefined, { off })
  const program = await t.start({ fetch: undefined })
  await activate(program, files)
  // calls back go to a certificate alone: with one, the platform is at https://localhost
  const front = tls && Bun.serve({ port: 0, hostname: '127.0.0.1', tls, fetch: async (request) => {
    const { pathname, search } = new URL(request.url)
    return await fetch(`${apps.url}${pathname}${search}`, { method: request.method, headers: request.headers, body: await request.arrayBuffer() })
  } })
  const apps = await startFakeApps({ port: 0, ...(front && { origin: `https://localhost:${front.port}` }) })
  const at = (address: string): string => `http://127.0.0.1:${port}/agents/a2a/finance/${address}`
  return {
    t, program, apps, at,
    start: (options = {}, other = (text) => text, off) => t.start({ fetch: undefined, parts: () => [], ...options }, t.settings((text) => other(text.replace(/^listen: .*\n/m, 'listen: 127.0.0.1:0\n')), off)),
    cardAt: (address) => `${at(address)}/.well-known/agent-card.json`,
    other: (command, input) => apps.do('a2a', command, input),
    platformHost: `localhost:${front?.port}`,
    async drop() {
      await Promise.all([apps.stop(), front?.stop(true)])
      await t.drop()
    },
  }
}

/** Switches the area and these workflows on, for these keys, as an administrator does it. */
export async function serve(program: Program, names: readonly string[], keys: readonly TestCaller[], { area = 'finance', isOn = true } = {}): Promise<void> {
  const at = new Date()
  const by = (await addPerson(program, 'Ada', { [area]: ['administrator'] })).id
  await program.runtime.store.inArea(area, async (tx) => {
    await setServed(tx, { isOn: true, seen: 0, by, at })
    for (const name of names) {
      if (await getOffer(tx, { address: name })) await changeOffer(tx, name, { isOn, by, at })
      else await addOffer(tx, { address: name, kind: 'workflow', package: 'orders', name, isOn, by, at })
      await setOfferCallers(tx, name, keys.map(({ id }) => id))
    }
  })
}

export const callerKey = (program: Program, area = 'finance'): Promise<TestCaller> => addKey(program, area, 'caller')
export const tokenOf = ({ headers }: TestCaller): string => headers.authorization!.replace('Bearer ', '')
