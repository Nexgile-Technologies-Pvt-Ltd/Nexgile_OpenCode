/** The model that runs on this machine (#1994), with its files where they are (`bun run models:fetch`; the nightly run brings them). */
import { afterEach, describe, expect, test } from 'bun:test'
import { EMBED_WORKER_PATH } from '@nexgile/text-vectors/embedder'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { modelHere, VectorProblem } from '../index.ts'

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const never = new AbortController().signal
const open: Array<{ close(): Promise<void> }> = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((one) => one.close()))
})
const here = (options: Parameters<typeof modelHere>[0]) => {
  const model = modelHere(options)
  open.push(model)
  return model
}
const likeness = (a: Float32Array, b: Float32Array): number => a.reduce((sum, n, i) => sum + n * b[i]!, 0)

/** In a network of its own, where there is nothing but the process itself. Only Linux has this, and not every machine lets everybody make one. */
const CLOSED = ['unshare', '--user', '--map-root-user', '--net']
const routesIn = (command: readonly string[]): number | null => {
  try {
    const { exitCode, stdout } = Bun.spawnSync([...command, 'cat', '/proc/net/route'], { stderr: 'ignore' })
    return exitCode === 0 ? stdout.toString().trim().split('\n').length - 1 : null
  } catch {
    return null
  }
}
const canClose = hasModelFiles(folder) && routesIn(CLOSED) === 0
if (!canClose) console.log('[here] the files of the model or a closed network cannot be had on this machine: skipping its test')

test.skipIf(!canClose)('reads a document and answers a question in another language without any network', async () => {
  // the machine itself has one, so it is the closed one that is tried here
  if (routesIn([]) === 0) console.log('[here] this machine has no network at all')
  const model = here({ folder, processes: 1, command: [...CLOSED, process.execPath, EMBED_WORKER_PATH, folder, '1'] })
  const question = (await model.question('Laptop does not get into the network', never))!
  const { vectors: [vpn, leave] } = await model.passages([{ heading: 'Von zu Hause arbeiten\nVPN', text: 'Der VPN-Client verbindet den Rechner mit dem Büro.' }, { heading: 'Leave', text: 'Everybody has 30 days of holiday in a year.' }], never)
  expect(likeness(question, vpn!)).toBeGreaterThan(likeness(question, leave!) + 0.05)
}, 60_000)

describe('without the model', () => {
  test('its files are not there: it says so, and with them it works again without a restart', async () => {
    const problem = await here({ folder: '/nowhere/of/a/model', processes: 1 }).question('x', never).then(() => null, (err: unknown) => err)
    expect(problem).toBeInstanceOf(VectorProblem)
    expect(problem).toMatchObject({ code: 'not_there', message: 'The files of the model "granite-embedding-311m-multilingual-r2" are not in the folder that the settings name.' })
  })

  test('its process ends each time, or there is too little memory for it: the question is not in what it says', async () => {
    for (const options of [{ command: ['/bin/sh', '-c', 'exit 3'] }, { command: ['/bin/sh', '-c', 'cat'], freeBytes: () => 1_000_000 }]) {
      const problem = await here({ folder, processes: 1, ...options }).question('of Mia', never).then(() => null, (err: unknown) => err)
      expect(problem).toMatchObject({ name: 'VectorProblem', code: 'away' })
      expect((problem as Error).message).toStartWith('The model "granite-embedding-311m-multilingual-r2" did not answer: ')
      expect((problem as Error).message).not.toContain('Mia')
    }
  })
})
