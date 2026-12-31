/**
 * The channels of the suggestions while somebody types (SHW-7): whose question it is, what a question may hold, and the settings. The roles and rights of the
 * channels are in the cloud's table, which the runner's guard goes by (`channel-coverage.test.ts`, `packages/protocol`).
 *
 * `@nexgile/shared/config` finds its folder when it is loaded, so the settings run in a process with a folder of their own.
 */
import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { HANDLED_CHANNELS } from '../code-completion'

const HANDLERS = pathToFileURL(join(import.meta.dir, '..', 'code-completion.ts')).href

/** Runs `body` with `call(principal, channel, ...args)`, which answers `[result]` or the words of the refusal, and `asked`, what reached the service. */
function run(body: string): { out: unknown[]; config: Record<string, unknown> } {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-typing-rpc-'))
  try {
    writeFileSync(join(dir, 'config.json'), JSON.stringify({
      workspaces: [], activeWorkspaceId: null, activeSessionId: null,
      llmConnections: [{ slug: 'mine', name: 'Mine', providerType: 'pi_compat', authType: 'none', createdAt: 1, models: ['small'] }],
    }))
    const script = `
      import { cleanupCodeCompletionForClient, registerCodeCompletionHandlers } from '${HANDLERS}'
      const handlers = new Map(), asked = [], gone = []
      registerCodeCompletionHandlers({ handle: (channel, fn) => { handlers.set(channel, fn) } }, {
        suggest: async (client, person, request) => (asked.push([client, person, request]), { text: 'x' }),
        state: person => ({ person }), forget: client => { gone.push(client) }, stop() {},
      })
      const call = async (principal, channel, ...args) => {
        try { return [await handlers.get(channel)({ clientId: 'tab', principal }, ...args)] } catch (error) { return error.message }
      }
      const out = []
      ${body}
      console.log('OUT' + JSON.stringify(out))
      process.exit(0)
    `
    const { stdout, stderr } = Bun.spawnSync([process.execPath, '-e', script], { cwd: import.meta.dir, env: { ...process.env, NEXGILE_CONFIG_DIR: dir, HOME: dir } })
    const line = stdout.toString().split('\n').find(one => one.startsWith('OUT'))
    if (!line) throw new Error(stderr.toString())
    return { out: JSON.parse(line.slice(3)), config: JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const QUESTION = { path: '/w/a.ts', languageId: 'typescript', before: 'const a = ', after: '', line: 1, column: 11, open: ['/w/b.ts'] }

test('a question counts for whoever is signed in, and a wrong one is refused with the name of its field', () => {
  const wrong = [{}, { ...QUESTION, path: '' }, { ...QUESTION, before: 5 }, { ...QUESTION, after: 'x'.repeat(100_001) }, { ...QUESTION, line: 0 }, { ...QUESTION, column: 1.5 }, { ...QUESTION, open: 'b' }, { ...QUESTION, open: [7] }, { ...QUESTION, root: 3 }, { ...QUESTION, languageId: null }]
  const { out } = run(`
    out.push(await call({ sub: 'mia', kind: 'person' }, 'workbench:completeCode', { ...${JSON.stringify(QUESTION)}, more: 'unknown' }))
    out.push(await call(undefined, 'workbench:completeCode', ${JSON.stringify(QUESTION)}))
    out.push(await call({ sub: 'token', kind: 'service' }, 'workbench:completeCode', ${JSON.stringify(QUESTION)}))
    out.push(asked)
    for (const one of ${JSON.stringify(wrong)}) out.push(await call({ sub: 'mia', kind: 'person' }, 'workbench:completeCode', one))
    out.push(await call({ sub: 'mia', kind: 'person' }, 'workbench:completeCode'))
    out.push(asked.length)
    cleanupCodeCompletionForClient('tab')
    out.push(gone)
  `)
  expect(out).toEqual([
    [{ text: 'x' }], [{ text: 'x' }], [{ text: 'x' }],
    [['tab', 'mia', QUESTION], ['tab', null, QUESTION], ['tab', null, QUESTION]],
    ...['path', 'path', 'before', 'after', 'line', 'column', 'open', 'open', 'root', 'languageId', 'path'].map(field => `Invalid question for a suggestion: ${field}`),
    3, ['tab'],
  ])
})

test('the settings take what fits and say what does not; nothing half is saved', () => {
  const { out, config } = run(`
    const set = changes => call({ sub: 'olivia', kind: 'person' }, 'settings:setCodeCompletion', changes)
    out.push(await call({ sub: 'victor', kind: 'person' }, 'settings:getCodeCompletion'))
    out.push(await set({ isOn: false, dayUsd: 2.505, inComments: false, chosen: { connection: 'mine', model: 'small', more: 1 }, other: 1 }))
    for (const one of [null, [], 'on', { isOn: 'yes' }, { inComments: 1 }, { dayUsd: 0 }, { dayUsd: 51 }, { dayUsd: '2' }, { chosen: 'small' }, { chosen: { connection: 'mine', model: '' } }, { isOn: true, chosen: { connection: 'gone', model: 'small' } }]) out.push(await set(one))
  `)
  expect(out.slice(0, 2)).toEqual([[{ person: 'victor' }], [{ person: 'olivia' }]])
  expect(out.slice(2).map(one => String(one).replace('Invalid setting for suggestions: ', ''))).toEqual([
    'nothing to change', 'nothing to change', 'nothing to change', 'isOn', 'inComments', ...Array(3).fill('dayUsd must be from 0.01 to 50'), 'chosen', 'chosen', 'there is no such connection',
  ])
  expect(config.codeCompletion).toEqual({ isOn: false, dayUsd: 2.51, inComments: false, connection: 'mine', model: 'small' })
  expect(run(`out.push(await call(undefined, 'settings:setCodeCompletion', { chosen: null, isOn: true }))`).config.codeCompletion).toEqual({ isOn: true })
})

test('who may only read asks no model and changes no setting', () => {
  expect(HANDLED_CHANNELS.map(channel => [channel, CLOUD_CHANNELS[channel].minRole, CLOUD_CHANNELS[channel].rights])).toEqual([
    ['workbench:completeCode', 'editor', ['cowork.files.change', 'cowork.threads.start']],
    ['settings:getCodeCompletion', 'viewer', undefined],
    ['settings:setCodeCompletion', 'owner', ['cowork.settings']],
  ])
})
