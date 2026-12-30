/**
 * The open Git hosts of the local stack (BLD-7, #2206): what they start with, the commands that change it over HTTP, and that the server runs alone, on
 * 127.0.0.1, without the network. What they answer is tested with the platform's own code in `apps/platform-api/src/studio/skills/from/__tests__/`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { DEV_OPEN_GIT, FAKE_OPEN_GIT_PORT, parseArgs, startFakeOpenGit, type DevOpenGit } from '../fake-open-git.ts'

const ROOT = join(import.meta.dir, '..', '..', '..')
let made: DevOpenGit
beforeAll(async () => { made = await startFakeOpenGit({ port: 0 }) })
afterAll(async () => {
  await made.server.stop()
  made.repositories.clean()
})

const own = async (path: string, body?: object): Promise<{ status: number; body: any }> => {
  const answer = await fetch(`${made.server.url}${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  return { status: answer.status, body: await answer.json() }
}
/** The refs that Git itself is told at an address. */
async function refs(address: string): Promise<{ status: number; text: string }> {
  const answer = await made.server.ask(`${address}.git/info/refs?service=git-upload-pack`)
  return { status: answer.status, text: await answer.text() }
}

describe('what it starts with', () => {
  it('says the addresses, and Git reads the open ones', async () => {
    const { body } = await own('/_dev')
    expect(body).toMatchObject({ addresses: DEV_OPEN_GIT, hosts: ['github.com', 'gitlab.com', 'git.northwind.test'] })
    expect(Object.keys(body.commands)).toEqual(['repository', 'commit', 'tag', 'fail'].map((c) => `POST /_dev/${c}`))
    const skills = await refs(DEV_OPEN_GIT.skills)
    expect(skills.status).toBe(200)
    for (const ref of ['refs/heads/main', 'refs/heads/next/2027', 'refs/tags/v1.0.0']) expect(skills.text).toContain(ref)
    expect((await refs(DEV_OPEN_GIT.office)).status).toBe(200)
    expect((await refs(DEV_OPEN_GIT.closed)).status).toBe(401)
    expect((await refs('https://github.com/northwind/no-such')).status).toBe(401)
  })
})

describe('commands', () => {
  const address = 'https://github.com/one/skills'
  it('a repository of a test: commits, a branch, a tag that moves, a new name, closed, gone', async () => {
    const first = await own('/_dev/repository', { address, files: { 'a/SKILL.md': 'one\n' } })
    expect(first.body).toEqual({ address, branches: { main: expect.any(String) } })
    const { body: second } = await own('/_dev/commit', { address, files: { 'a/SKILL.md': 'two\n' } })
    expect(second).toEqual({ branch: 'main', commit: expect.any(String) })
    const { body: side } = await own('/_dev/commit', { address, branch: 'feature/a', files: { 'b/SKILL.md': 'three\n' } })
    const { git } = made.repositories.find('github.com', 'one/skills')!
    expect(git.isAncestor(second.commit, side.commit)).toBe(true)
    expect((await own('/_dev/tag', { address, tag: 'v1', commit: first.body.branches.main })).body.commit).toBe(first.body.branches.main)
    expect((await own('/_dev/tag', { address, tag: 'v1' })).body.commit).toBe(second.commit)
    expect(git.tags().map(({ name, commit }) => [name, commit])).toEqual([['v1', second.commit]])

    expect((await own('/_dev/repository', { address, rename: 'two/skills' })).body.address).toBe('https://github.com/two/skills')
    expect((await refs(address)).text).toContain(second.commit)
    const page = await made.server.ask(address)
    expect([page.status, page.headers.get('location')]).toEqual([301, 'https://github.com/two/skills'])
    await own('/_dev/repository', { address, private: true })
    expect((await refs(address)).status).toBe(401)
    await own('/_dev/repository', { address, remove: true })
    expect((await own('/_dev/commit', { address, files: { a: 'x' } })).body.error).toBe(`a repository at ${address} is missing`)
  })

  it('orders a failure, and takes it back', async () => {
    await own('/_dev/fail', { match: { host: 'github.com' }, fault: { kind: 'status', status: 429 } })
    expect((await refs(DEV_OPEN_GIT.skills)).status).toBe(429)
    expect((await refs(DEV_OPEN_GIT.office)).status).toBe(200)
    await own('/_dev/fail', { clear: true })
    expect((await refs(DEV_OPEN_GIT.skills)).status).toBe(200)
  })

  it('says what is wrong with a command', async () => {
    for (const [body, error] of [[{}, 'address is missing'], [{ address: 'nonsense' }, 'address is no address'], [{ address: 'https://github.com/one' }, 'an owner and a repository'], [{ address: 'https://bitbucket.org/one/two' }, 'only github.com, gitlab.com']] as const) {
      const answer = await own('/_dev/repository', body)
      expect([answer.status, answer.body.error]).toEqual([400, expect.stringContaining(error)])
    }
  })
})

describe('the program', () => {
  it('takes its port from the argument, the variable or the usual one', () => {
    expect([parseArgs([], {}), parseArgs([], { NEXGILE_DEV_OPEN_GIT_PORT: '5000' }), parseArgs(['--port', '6000'], { NEXGILE_DEV_OPEN_GIT_PORT: '5000' })]).toEqual([{ port: FAKE_OPEN_GIT_PORT }, { port: 5000 }, { port: 6000 }])
    expect(() => parseArgs(['--loud'], {})).toThrow('unknown option --loud')
  })

  it('refuses to start in staging and production', async () => {
    for (const NEXGILE_ENV of ['staging', 'production']) {
      const child = Bun.spawn([process.execPath, 'infra/dev/fake-open-git.ts', '--port', '0'], { cwd: ROOT, env: { ...process.env, NEXGILE_ENV }, stdout: 'pipe', stderr: 'pipe' })
      expect(await child.exited).toBe(1)
      expect(await new Response(child.stderr).text()).toContain(NEXGILE_ENV)
    }
  })
})
