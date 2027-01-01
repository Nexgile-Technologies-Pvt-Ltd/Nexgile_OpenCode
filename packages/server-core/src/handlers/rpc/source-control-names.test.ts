/** PRQ-6 and PRQ-7: a commit of the Source Control panel gets the name and the signature that hold in a cloud workspace. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { registerSourceControlHandlers } from './source-control'

describe('the Source Control panel in a cloud workspace', () => {
  let dir: string
  const handlers = new Map<string, (ctx: object, ...args: unknown[]) => Promise<unknown>>()
  let asked: string[] = []
  let host: object | null = null
  const as = (name: string) => ({ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: `${name}@acme.test`, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: `${name}@acme.test` })
  const olivia = { principal: { kind: 'person', sub: 'olivia' } }

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'panel-'))
    execFileSync('git', ['init', '-q', dir])
    for (const [name, value] of [['user.name', 'app'], ['user.email', 'app@acme.test']]) execFileSync('git', ['config', name!, value!], { cwd: dir })
    const deps = { sessionManager: { get personGitHost() { return host } } }
    registerSourceControlHandlers({ handle: (channel: string, handler: never) => handlers.set(channel, handler) } as never, deps as never)
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  let count = 0
  const commit = async (ctx: object) => {
    asked = []
    writeFileSync(join(dir, `${++count}`), 'x')
    execFileSync('git', ['add', '.'], { cwd: dir })
    await handlers.get(RPC_CHANNELS.sourceControl.COMMIT)!(ctx, dir, 'Fix the total')
    return execFileSync('git', ['log', '-1', '--format=%cn'], { cwd: dir, encoding: 'utf8' }).trim()
  }

  it('is of whoever pressed the button, else of the app itself with what signs its commits; on a computer nothing is asked', async () => {
    host = { handsOf: async (id: string) => { asked.push(`hands ${id}`); return as(id) }, ownEnv: async (env: NodeJS.ProcessEnv) => { asked.push(`own ${env.PATH === process.env.PATH}`); return as('signer') } }
    expect(await commit(olivia)).toBe('olivia')
    expect(asked).toEqual(['hands olivia'])
    expect(await commit({})).toBe('signer')
    expect(asked).toEqual(['own true'])
    host = null
    expect(await commit(olivia)).toBe('app')
  })
})
