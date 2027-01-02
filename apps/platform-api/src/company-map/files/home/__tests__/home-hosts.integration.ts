/** The same life of the home of a company map on every Git host beside GitHub (USE-9): all of it as a pull request, a change there, one on the page, its merge, its squash, and that somebody closes it. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { OTHER_HOSTS, type OtherHost } from '../../../../../test/helpers/other-hosts.ts'
import { lookSoon } from '../jobs.ts'
import { putHome } from '../store.ts'
import { smallMap } from '../../__tests__/files-world.ts'
import { homeWorld, withoutRemarks, type HomeWorld } from './home-world.ts'

setDefaultTimeout(120_000)
let h: HomeWorld
beforeAll(async () => {
  h = await homeWorld('homehosts')
  await smallMap(h)
  h.env.isHostOn = () => true
}, 180_000)
afterAll(() => h?.end(), 60_000)

const CLIENT = 'ontology/words/client.yaml'
const FOLDER = 'company/map'
const branch = 'nexgile/company-map'

for (const [name, start] of Object.entries(OTHER_HOSTS)) {
  describe(name, () => {
    let under: OtherHost
    const repositoryId = Bun.randomUUIDv7()
    beforeAll(async () => {
      under = await start()
      const provider = name.startsWith('Bitbucket') ? 'bitbucket' : name === 'GitLab' ? 'gitlab' : 'azure_devops'
      await h.w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${repositoryId}, ${h.A}, ${h.installation}, ${provider}, ${repositoryId}, ${`${under.h.ref.owner}/${under.h.ref.name}`}, 'main', true, 'https://git.test/x', 'https://git.test/x.git', now())`
      h.env.host = () => under.h.host
    }, 120_000)
    afterAll(async () => { await under?.h.stop() })

    const files = (ref = 'main'): Record<string, string> => {
      const { git } = under.h
      const commit = git.commitOf(ref)
      return commit === null ? {} : Object.fromEntries((git.tree(commit, true) ?? []).filter(({ path, type }) => type === 'blob' && path.startsWith(`${FOLDER}/`)).map(({ path, sha }) => [path.slice(FOLDER.length + 1), git.blob(sha).toString('utf8')]))
    }
    const look = async () => {
      h.w.clock.now += 10_000
      await h.inA((tx) => lookSoon(h.env, tx))
      await h.work()
      const [home] = (await h.w.t.admin`select problem, request from company_map_homes where org_id = ${h.A}`) as unknown as Array<{ problem: unknown; request: { number: number; state: string; branch: string } }>
      expect(home!.problem).toBeNull()
      return home!.request
    }
    const words = (ref?: string) => /^description: (.*)$/m.exec(files(ref)[CLIENT] ?? '')?.[1]

    test('the map goes there, changes of both sides come and go, and nothing is merged by itself', async () => {
      const { git } = under.h
      await h.inA((tx) => putHome(tx, { repositoryId, branch: 'main', folder: FOLDER }, h.admin.userId, new Date(h.w.clock.now)))
      const first = await look()
      expect(first).toMatchObject({ state: 'open', branch })
      expect(files(branch)).toEqual(await h.out())
      expect(files()).toEqual({})
      expect(await under.h.pullRequest(first.number)).toMatchObject({ base: 'main', head: branch, title: 'Company map: what people approved', body: expect.stringContaining('`number/turnover`') })
      expect(await look()).toEqual(first)
      await under.merge(first.number)
      expect(await look()).toMatchObject({ number: first.number, state: 'merged' })
      expect(files()).toEqual(await h.out())

      // somebody pushes, and somebody approves something else
      git.write('main', { [`${FOLDER}/${CLIENT}`]: files()[CLIENT]!.replace(/^description: .*$/m, `description: From ${name}.`) })
      await look()
      const { proposals, revision } = await h.entry('word/client')
      expect(proposals).toHaveLength(1)
      await h.approved('thing/customer', { description: `The page, beside ${name}.` })
      const second = await look()
      expect([second.state, words(branch), files(branch)['ontology/things/customer.yaml']]).toEqual(['open', `From ${name}.`, expect.stringContaining(`The page, beside ${name}.`)])
      // no to the one: the same pull request brings it back
      await h.decide('word/client', { decision: 'turn_down', proposal: proposals[0]!.digest, revision, note: '' }, h.admin)
      expect(await look()).toMatchObject({ number: second.number, state: 'open' })
      expect(withoutRemarks(files(branch))).toEqual(withoutRemarks(await h.out()))
      await under.merge(second.number, true)
      expect(await look()).toMatchObject({ number: second.number, state: 'merged' })
      expect(files()).toEqual(await h.out())
      expect(git.commitOf(branch)).toBeNull()
    })

    test('a file that goes, and a pull request that somebody closes', async () => {
      const { revision } = await h.entry('word/client')
      await h.decide('word/client', { decision: 'take_out', revision }, h.admin)
      const one = await look()
      expect(files(branch)[CLIENT]).toBeUndefined()
      await under.close(one.number)
      expect(await look()).toMatchObject({ number: one.number, state: 'closed' })
      expect((await look()).state).toBe('closed')
      // it comes back, so there is nothing to say any more
      await h.decide('word/client', { decision: 'bring_back', revision: ((await h.w.t.admin`select revision::int as n from company_map_entries where org_id = ${h.A} and entry_id = 'client'`) as unknown as Array<{ n: number }>)[0]!.n }, h.admin)
      await h.approve('word/client', h.owner)
      await h.approved('thing/customer', { description: `The page again, beside ${name}.` })
      const two = await look()
      expect([two.state, two.number > one.number, two.branch]).toEqual(['open', true, branch])
      expect(files(branch)[CLIENT]).toBe(files()[CLIENT]!)
      await under.merge(two.number)
      await look()
    })
  })
}
