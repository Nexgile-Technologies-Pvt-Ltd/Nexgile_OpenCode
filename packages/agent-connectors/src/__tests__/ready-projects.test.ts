/** The projects of the app store that work with systems of the catalogue: what they ask for and what they take from it is what the systems have. `ready.test.ts` of @nexgile/agent-spec checks everything else of them. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import { filesOfReady, READY_IDS, summariesOfReady } from '@nexgile/agent-spec/app-store'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { ALL_FACTS, APPS } from '../all/index.ts'

const summaries = await summariesOfReady()
const WITH_SYSTEMS = READY_IDS.filter((id) => summaries[id].needs.connections.some(({ kind }) => kind === 'app'))

test('there are four, with one to four systems', () => {
  expect(WITH_SYSTEMS).toEqual(['answer-comments', 'prepare-visit', 'plan-sprint', 'set-up-project'])
})

describe.each(WITH_SYSTEMS)('%s', (id) => {
  test('the check finds nothing, not even a warning', async () => {
    const { ok, findings } = checkPackage(await filesOfReady(id), { cedar, apps: ALL_FACTS, most: Infinity })
    expect(findings).toEqual([])
    expect(ok).toBeTrue()
  })

  test('each entry has the newest version of its action, and each connection the name of its system', async () => {
    const read = readPackage(await filesOfReady(id))
    if (!read.ok) throw new Error('the package is not read')
    const { connections, reads, actions } = read.package.model
    for (const [name, { app, title }] of Object.entries(connections!.connections)) expect([name, title]).toEqual([app!, APPS[app!]!.name])
    for (const { connection, call } of [...Object.values(reads), ...Object.values(actions)]) {
      const { action, version } = call as { action: string; version: string }
      expect([action, version]).toEqual([action, APPS[connection]!.actions[action]!.version])
    }
  })
})
