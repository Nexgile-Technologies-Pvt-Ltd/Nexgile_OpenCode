/**
 * A program of its own for `network.test.ts`: it opens the network as the Runtime does at its start, calls one model of
 * each kind once, and prints what came back. It is a process of its own because `openNetwork` changes the whole process.
 */
import { readFile } from 'node:fs/promises'
import type { Clock } from '../../contracts/index.ts'
import { modelAt } from '../../models/__tests__/setup.ts'
import { createModelClient, localSecrets, readModelSettings } from '../../models/index.ts'
import { networkSettings, openNetwork } from '../index.ts'

const input = JSON.parse(await Bun.stdin.text()) as { network: unknown; connections: Record<string, unknown> }
const reading = readModelSettings({
  connections: input.connections,
  areas: { finance: Object.fromEntries(Object.keys(input.connections).map(id => [id, { connection: id, model: modelAt(id, 'made-up-main') }])) },
})
if (!reading.ok) throw new Error(JSON.stringify(reading.problems))

const secrets = localSecrets()
const network = await openNetwork({ settings: networkSettings.parse(input.network), secret: place => secrets.read(place), readFile: path => readFile(path, 'utf8') })
const clock: Clock = { now: () => new Date(), waitUntil: async () => {} }
const client = createModelClient({
  settings: () => reading.settings,
  secrets,
  network,
  reserveTested: async () => false,
  stops: { covering: async () => null },
  tell: async () => {},
  clock,
})
const answers: Record<string, unknown> = {}
for (const role of Object.keys(input.connections)) {
  answers[role] = await client.call({
    areaId: 'finance',
    releaseDigest: 'sha256:made-up',
    role,
    instructions: 'Answer in one word.',
    messages: [{ role: 'user', text: 'Hello' }],
    tools: [],
    maxOutputTokens: 100,
  })
}
console.log(JSON.stringify(answers))
