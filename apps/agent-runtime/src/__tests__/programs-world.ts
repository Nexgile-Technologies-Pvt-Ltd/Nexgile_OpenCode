/** A Runtime that calls other programs on this machine (OPN-2): its settings, a receiver with a certificate of its own authority, and a package whose run asks a person. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

export const FOLLOWS = '/api/v1/areas/finance/events'
export const STARTS = (id = 'returns') => `/api/v1/areas/finance/workflows/${id}/runs`

/** `returns` is over at once, `tells` is too and brings out what it was given, and `asks` waits for an answer first. */
export const WORKFLOWS: Record<string, string> = {
  ...workflow(),
  ...Object.fromEntries(Object.entries(workflow({ id: 'tells' })).map(([path, text]) => [path, text.replace('deadline: 1d', 'output: { told: "${input.note}" }\ndeadline: 1d')])),
  ...Object.fromEntries(Object.entries(workflow({ id: 'asks' })).map(([path, text]) => [path, text.replace('steps:\n', `steps:
  - { id: sure, title: Is it sure?, kind: ask, to: role:finance-lead, question: "Take back \${input.order}?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h }
`)])),
}

export interface CallingWorld {
  t: TestInstallation
  receiver: Receiver
  /** The settings as text, for a program that is a process of its own. */
  text: string
}

export async function callingWorld(change: (text: string) => string = (text) => text): Promise<CallingWorld> {
  const { ca, server } = await testCertificates()
  const receiver = new Receiver(server)
  let text = ''
  const t = await createInstallation((sound) => (text = change(`${withFeatures('programs')(sound)}network: { insideHosts: [localhost], certificates: [./ca.pem] }\n`)))
  await writeFile(join(t.folder, 'ca.pem'), ca)
  return { t, receiver, get text() { return text } }
}

/** An administrator adds the receiver, or allows its host for the start of a run. Gives the secret. */
export async function calls(program: Program, receiver: Receiver, { path = 'agents', asHost = false, ...more }: { path?: string; asHost?: boolean; events?: string[]; workflows?: string[] | null; withOutput?: boolean } = {}): Promise<{ id: string; secret: string }> {
  const actor = { kind: 'person' as const, id: (await addPerson(program, 'Ada', { finance: ['administrator'] })).id }
  const { webhooks } = program.runtime.programs
  const by = { secret: null, reason: 'For a test', actor }
  const added = asHost
    ? await webhooks.allowHost('finance', { host: receiver.host, ...by })
    : await webhooks.add('finance', { address: receiver.address(path), events: ['run.done', 'run.failed', 'run.waits', 'approval.decided'], workflows: null, withOutput: false, ...more, ...by })
  if (added.kind !== 'done') throw new Error(added.message)
  return { id: added.id, secret: added.secret! }
}
