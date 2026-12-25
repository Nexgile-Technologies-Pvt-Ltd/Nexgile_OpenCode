/**
 * STU-11: the same life of a project on every Git host that Specs supports: versions as commits, a push as a version, both joined, a
 * deleted file, a protected history, and a pull request from its first commit to the merge. Each host is its fake with a real repository.
 * Run by `bun run test:platform studio-git` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, gitlabUnderTest, type HostUnderTest } from '../../../../test/helpers/host-clients.ts'
import { gitWorld, hostWith, type GitWorld } from './git-world.ts'

setDefaultTimeout(120_000)
let g: GitWorld
beforeAll(async () => {
  g = await gitWorld('stu11h')
}, 180_000)
afterAll(() => g?.close(), 60_000)

interface Under {
  h: HostUnderTest
  merge(number: number, squash?: boolean): void | Promise<void>
  close(number: number): void | Promise<void>
}
const HOSTS: Record<string, () => Promise<Under>> = {
  GitLab: async () => {
    const h = await gitlabUnderTest()
    return { h, merge: h.merge, close: h.close }
  },
  'Azure DevOps': async () => {
    const h = await azureUnderTest()
    return { h, merge: (number, squash = false) => void expect(h.repository.complete(number, { squash })).toBe(true), close: (number) => h.repository.abandon(number) }
  },
  'Bitbucket Cloud': async () => {
    const h = await bitbucketUnderTest()
    return { h, merge: (number, squash = false) => void expect(h.repository.merge(number, { squash })).toBe(true), close: (number) => h.repository.decline(number) }
  },
  'Bitbucket Data Center': async () => {
    const h = await bitbucketServerUnderTest()
    return { h, merge: (number, squash = false) => void expect(h.repository.merge(number, { squash })).toBe(true), close: (number) => h.repository.decline(number) }
  },
}
const file = (path: string, content: string): StudioFileInput => ({ path, content })
const flow = (read: string, pay: string): string => `# How it is paid\nid: pay\nsteps:\n  - id: read\n    title: ${read}\n    kind: agent\n  - id: pay\n    title: ${pay}\n    kind: agent\n`
const FLOW = 'workflows/pay.yaml'

for (const [name, start] of Object.entries(HOSTS)) {
  describe(name, () => {
    const provider = name.startsWith('Bitbucket') ? 'bitbucket' : name === 'GitLab' ? 'gitlab' : 'azure_devops'
    let under: Under
    let repositoryId = ''
    let before: GitWorld['env']['host']
    beforeAll(async () => {
      under = await start()
      repositoryId = Bun.randomUUIDv7()
      const [installation] = (await g.w.t.admin`select installation_id as id from repositories where id = ${g.repositoryId}`) as Array<{ id: string }>
      await g.w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${repositoryId}, ${g.A}, ${installation!.id}, ${provider}, ${repositoryId}, ${`${under.h.ref.owner}/${under.h.ref.name}`}, 'main', true, 'https://git.test/x', 'https://git.test/x.git', now())`
      before = g.env.host
      g.env.host = () => under.h.host
    }, 120_000)
    afterAll(async () => {
      g.env.host = before
      await under?.h.stop()
    })
    const look = async (id: string) => {
      // a person asks for a look a few times a minute at most
      g.w.clock.now += 10_000
      expect((await g.w.call(g.c.members.A.editor, 'POST', `/api/v1/orgs/${g.A}/studio/projects/${id}/git/look`)).status).toBe(200)
      await g.work()
      return g.connection(id)
    }
    const inGit = (folder: string, ref = 'main'): Record<string, string> => {
      const { git } = under.h
      return Object.fromEntries((git.tree(git.commitOf(ref)!, true) ?? []).filter(({ path, type }) => type === 'blob' && path.startsWith(`${folder}/`)).map(({ path, sha }) => [path.slice(folder.length + 1), git.blob(sha).toString('utf8')]))
    }
    const files = ({ '.gitattributes': _, ...rest }: Record<string, string>) => rest

    test('versions are commits, pushes are versions, and changes of both are joined', async () => {
      const { git } = under.h
      const id = await g.project([file(FLOW, flow('Read it', 'Pay it')), file('agents/gone.yaml', 'id: gone\n')])
      git.write('main', { 'agents/readme.md': '# Beside\n' })
      const first = git.head('main')!
      expect((await g.connect(id, { repositoryId, folder: 'agents/pay' })).status).toBe(200)
      await g.work()
      await g.save(id, [file('policies/umlaut.cedar', '// äöü 发票\n')], { deleted: ['agents/gone.yaml'], message: 'Two at once' })
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 2, problem: null, toldOfPushes: false })
      expect(git.history('main', git.count(first, 'main')).map(({ message }) => message.split('\n')[0])).toEqual(['Two at once', 'Version 1'])
      expect(files(inGit('agents/pay'))).toEqual(await g.files(id))

      const commit = git.write('main', { [`agents/pay/${FLOW}`]: flow('Read it', 'Book it'), 'agents/pay/agents/new.yaml': 'id: new\n' }, { message: 'By hand', author: { name: 'Robin Repository', email: 'robin@git.test' } })!
      await look(id)
      expect((await g.versions(id))[0]).toMatchObject({ version: 3, madeBy: 'git', message: 'By hand', author: null })
      expect((await g.connection(id)).commits[0]).toMatchObject({ version: 3, read: { commit, author: 'Robin Repository' } })
      expect(git.head('main')).toBe(commit)

      git.write('main', { [`agents/pay/${FLOW}`]: flow('Read it', 'Pay it now') })
      await g.save(id, [file(FLOW, flow('Read the letter', 'Book it'))])
      await g.work()
      expect((await g.files(id))[FLOW]).toBe(flow('Read the letter', 'Pay it now'))
      expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 5 })
      expect(files(inGit('agents/pay'))).toEqual(await g.files(id))
      expect(git.tree(git.commitOf('main')!, true)!.some(({ path }) => path === 'agents/readme.md')).toBe(true)

      // a forced push is seen here too
      git.setRef('refs/heads/main', git.write('elsewhere', { 'agents/pay/agents/new.yaml': 'id: other\n' }, { parent: first })!, git.head('main'))
      expect((await look(id)).problem).toMatchObject({ code: 'history_rewritten' })
      await g.decide(id, { take: 'studio' })
      await g.work()
      expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 5 })
      expect(files(inGit('agents/pay'))).toEqual(await g.files(id))
    })

    test('a pull request gets the versions, and its merge, its squash and its end are seen', async () => {
      const { git } = under.h
      const id = await g.project([file(FLOW, flow('Read it', 'Pay it'))], 'By request')
      await g.connect(id, { repositoryId, folder: 'by-request', mode: 'pull_request' })
      await g.work()
      await g.save(id, [file(FLOW, flow('Read it', 'Book it'))], { message: 'Book it' })
      await g.work()
      const one = (await g.connection(id)).request!
      expect(one).toMatchObject({ version: 2, open: true })
      expect(await under.h.pullRequest(one.number)).toMatchObject({ base: 'main', title: 'By request: version 1', body: expect.stringContaining('Versions 1 to 2 of') })
      await under.merge(one.number)
      await look(id)
      expect(await g.connection(id)).toMatchObject({ state: 'in_step', version: 2, request: null })
      expect(files(inGit('by-request'))).toEqual(await g.files(id))

      await g.save(id, [file(FLOW, flow('Read the letter', 'Book it'))])
      await g.save(id, [file(FLOW, flow('Read the letters', 'Book it'))])
      await g.work()
      const two = (await g.connection(id)).request!
      await under.merge(two.number, true)
      expect(await look(id)).toMatchObject({ state: 'in_step', version: 4, request: null })

      await g.save(id, [file(FLOW, flow('Read them all', 'Book it'))])
      await g.work()
      const three = (await g.connection(id)).request!
      await under.close(three.number)
      expect(await look(id)).toMatchObject({ state: 'stopped', version: 4, problem: { code: 'request_closed' } })
      await g.decide(id, { take: 'studio' })
      await g.work()
      expect((await g.connection(id)).request!.number).toBeGreaterThan(three.number)
      expect(git.head('main')).not.toBeNull()
    })

    test('what somebody saves at the moment of the merge stays, and so does what Studio took back from Git', async () => {
      const id = await g.project([file(FLOW, flow('Read it', 'Pay it'))], 'At the merge')
      await g.connect(id, { repositoryId, folder: 'at-the-merge', mode: 'pull_request' })
      await g.work()
      const request = async () => (await g.connection(id)).request!
      const one = await request()
      // the job has looked at the request already, and writes the next version to its branch when somebody merges it
      await g.save(id, [file(FLOW, flow('Read the letter', 'Pay it'))], { message: 'Just after the merge' })
      let isMerged = false
      g.env.host = () => hostWith(under.h.host, async (when, name) => {
        if (when !== 'before' || name !== 'createCommit' || isMerged) return
        isMerged = true
        await under.merge(one.number)
      })
      await g.work()
      g.env.host = () => under.h.host
      expect([isMerged, files(inGit('at-the-merge'))[FLOW]]).toEqual([true, flow('Read it', 'Pay it')])
      await look(id)
      expect([(await g.versions(id)).length, (await g.files(id))[FLOW]]).toEqual([2, flow('Read the letter', 'Pay it')])
      const two = await request()
      expect([two.number > one.number, two.version]).toEqual([true, 2])

      // Git changes the other step, Studio gets it and takes it back: then the branch of the request says what it said when it began
      under.h.git.write('main', { [`at-the-merge/${FLOW}`]: flow('Read it', 'Book it') })
      await look(id)
      expect((await g.files(id))[FLOW]).toBe(flow('Read the letter', 'Book it'))
      await g.save(id, [file(FLOW, flow('Read the letter', 'Pay it'))], { message: 'Not booked' })
      await g.work()
      await under.merge((await request()).number)
      expect(files(inGit('at-the-merge'))[FLOW]).toBe(flow('Read the letter', 'Book it'))
      await look(id)
      expect([(await g.versions(id)).length, (await g.files(id))[FLOW]]).toEqual([4, flow('Read the letter', 'Pay it')])
      const three = await request()
      expect([three.number > two.number, three.version]).toEqual([true, 4])
      await under.merge(three.number)
      expect(await look(id)).toMatchObject({ state: 'in_step', version: 4, request: null })
      expect(files(inGit('at-the-merge'))).toEqual(await g.files(id))
    })
  })
}
