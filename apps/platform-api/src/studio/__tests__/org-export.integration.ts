/**
 * What an organisation has made in Studio, as files in its export (`../org-export.ts`): each of them is taken by the program for which it is, and what
 * is not there has its reason. The whole way, from the button to another organisation, is in `leaving.integration.ts`. Run by `bun run test:platform studio/__tests__/org-export`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkPackage } from '@nexgile/agent-spec/check'
import { skillsIn } from '@nexgile/agent-spec/skills'
import { StudioJudge, StudioProject, StudioSkill, type StudioFileInput } from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { DELAYS, POINTS } from '../decision-tables/__tests__/tables-world.ts'
import { studioFilesPart } from '../org-export.ts'
import { releasesWorld, type ReleasesWorld } from '../releases/__tests__/releases-world.ts'
import { closePackageReading } from '../reading/index.ts'

setDefaultTimeout(60_000)

const BILLS = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1/bills')
const bills = (): StudioFileInput[] =>
  readdirSync(BILLS, { recursive: true, withFileTypes: true }).filter((item) => item.isFile()).map((item) => join(item.parentPath, item.name))
    .map((path) => ({ path: path.slice(BILLS.length + 1).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') }))

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let org: string
beforeAll(async () => {
  r = await releasesWorld('orgexport')
  ;({ A } = r.m.c.members)
  org = r.m.c.orgA.id
})
// a person may change 60 things in a minute
beforeEach(() => {
  r.m.w.clock.now += 61_000
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

interface Listed {
  id: string
  title: string
  branch?: string
  version: number
  file: string | null
  why?: string
  releases: Array<{ version: string; state: string; forTests: boolean; file: string | null; signedWith: string | null }>
  testSets: Array<{ title: string; cases: number; file: string }>
}
interface Made {
  files: Map<string, Uint8Array>
  counts: Record<string, number>
  notes: Record<string, string>
  projects: Listed[]
}
/** What the part writes for this person, with names that an archive takes. */
async function made(who = A.owner, { most, signal = new AbortController().signal, orgId = org }: { most?: number; signal?: AbortSignal; orgId?: string } = {}): Promise<Made> {
  const files = new Map<string, Uint8Array>()
  const [counts, notes]: [Record<string, number>, Record<string, string>] = [{}, {}]
  const add = (path: string, bytes: Uint8Array) => {
    if (files.has(path)) throw new Error(`${path} is there twice`)
    if (!/^(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}\/)*[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$/.test(path)) throw new Error(`no archive takes ${path}`)
    files.set(path, bytes)
  }
  const archive = {
    addBytes: add,
    addText: (path: string, text: string) => add(path, new TextEncoder().encode(text)),
    addRedactedJson: (path: string, value: unknown) => add(path, new TextEncoder().encode(JSON.stringify(value))),
    addStream: async (path: string, stream: ReadableStream<Uint8Array>) => add(path, new Uint8Array(await new Response(stream).arrayBuffer())),
  }
  const ctx = { db: r.m.w.t.db, orgId, userId: who.userId, archive, signal, count: (name: string, n: number) => (counts[name] = n), note: (name: string, text: string) => (notes[name] = text) }
  await studioFilesPart(ctx as unknown as ExportPartContext, most)
  const list = files.get('studio/projects.json')
  return { files, counts, notes, projects: list ? (JSON.parse(strFromU8(list)) as { projects: Listed[] }).projects : [] }
}
const of = ({ projects }: Made, id: string): Listed => projects.find((one) => one.id === id)!
const base = () => `/api/v1/orgs/${org}/studio`
async function ok(who: Person, method: string, rest: string, body?: object, status = 200): Promise<any> {
  const answer = await r.m.w.call(who, method, `${base()}${rest}`, body)
  expect([method, rest, answer.status, answer.text.slice(0, 600)]).toEqual([method, rest, status, expect.any(String)])
  return answer.body
}
const project = async (title: string, files: StudioFileInput[] = bills()): Promise<string> => StudioProject.parse(await ok(A.editor, 'POST', '/projects', { title, files }, 201)).id

test('an organisation that has made nothing has no such folder', async () => {
  const { files, counts, notes } = await made(r.m.c.members.B.owner, { orgId: r.m.c.orgB.id })
  expect([[...files.keys()], counts, notes]).toEqual([[], {}, {}])
})

describe('a project', () => {
  test('its file is the one of "Save as a file", to the byte, with the notes on the picture', async () => {
    const id = await project('Bills')
    await r.m.save(id, [{ path: 'notes/who-pays.yaml', content: 'id: who-pays\nabout: { workflow: bills }\ntext: Who pays this?\nby: Ada\nat: 2026-12-01T10:00:00Z\n' }])
    const one = of(await made(), id)
    expect(one).toMatchObject({ title: 'Bills', version: 2, file: 'projects/Bills/bills-1.0.0-v2.zip', releases: [], testSets: [] })
    const saved = await r.m.w.fetch(`http://localhost:8080${base()}/projects/${id}/versions/2/download?as=zip`, { headers: { cookie: A.viewer.cookie } as never })
    expect(saved.status).toBe(200)
    const { files } = await made()
    expect(Buffer.from(files.get(`studio/${one.file}`)!).equals(Buffer.from(await saved.arrayBuffer()))).toBe(true)
    expect(Object.keys(unzipSync(files.get(`studio/${one.file}`)!))).toContain('notes/who-pays.yaml')
  })

  test('each has a folder of its own, whatever it is called and on every system', async () => {
    const titles = ['Größe & Maß', 'GROSSE MAß', 'Счета', '請求書', '..', 'a/b\\c', 'x'.repeat(200), 'x'.repeat(199)]
    const ids: string[] = []
    for (const title of titles) ids.push(await project(title))
    const all = await made()
    const folders = ids.map((id) => of(all, id).file!.split('/')[1]!)
    expect(new Set(folders.map((name) => name.toLowerCase())).size).toBe(titles.length)
    expect(folders[0]).toBe('Gro_e_Ma')
    for (const name of folders) expect([name, name.length <= 65, /^[A-Za-z0-9]/.test(name) && !name.endsWith('.')]).toEqual([name, true, true])
    // the title stands beside it as people know it
    expect(ids.map((id) => of(all, id).title)).toEqual(titles)
  })

  test('one with something like a key in it has no file, and the list says where the key stands', async () => {
    const id = await project('With a key')
    await r.m.w.t.admin`update studio_files set content = content || ${`\n# ${'AKIA'}${'IOSFODNN7'}${'ABCDEFG'}\n`} where project_id = ${id} and path = 'agent-package.yaml'`
    const all = await made()
    expect(of(all, id)).toMatchObject({ file: null, why: expect.stringMatching(/looks like a key or a password in agent-package\.yaml, line \d+\. Take it out/) })
    expect(all.notes.studioProjects).toMatch(/^projects of Studio without a file: 1\./)
    expect([...all.files.keys()].filter((path) => path.startsWith('studio/projects/With_a_key'))).toEqual([])
    await r.m.w.t.admin`delete from studio_projects where id = ${id}`
  })

  test('one in the bin is not there, and one that only some people may open is there for these alone', async () => {
    const [gone, shut] = [await project('In the bin'), await project('For a few')]
    await ok(A.editor, 'DELETE', `/projects/${gone}`, undefined, 204)
    await ok(A.editor, 'PUT', `/projects/${shut}/access`, { access: 'people', was: 'everyone', reason: 'Salaries' })
    const [forOwner, forEditor] = [await made(A.admin), await made(A.editor)]
    expect([of(forOwner, gone), of(forOwner, shut), of(forEditor, gone), of(forEditor, shut)?.title]).toEqual([undefined!, undefined!, undefined!, 'For a few'])
    expect([...forOwner.files.keys()].filter((path) => /bin|few/i.test(path))).toEqual([])
  })

  test('a branch stands below its project', async () => {
    const id = await project('With branches')
    for (const name of ['new-rule', 'New/Rule', 'weiß']) {
      const answer = await r.m.w.call(A.editor, 'POST', `${base()}/projects/${id}/branches`, { name })
      expect([name, answer.status, answer.text.slice(0, 300)]).toEqual([name, 201, expect.any(String)])
    }
    const branches = (await made()).projects.filter(({ file }) => file?.startsWith('projects/With_branches/branches/'))
    expect(branches.map(({ file }) => file).sort()).toEqual(['projects/With_branches/branches/New_Rule/bills-1.0.0-v1.zip', 'projects/With_branches/branches/new-rule/bills-1.0.0-v1.zip', 'projects/With_branches/branches/wei/bills-1.0.0-v1.zip'])
    expect(branches.map(({ branch }) => branch).sort()).toEqual(['New/Rule', 'new-rule', 'weiß'].sort())
  })
})

describe('signed releases', () => {
  test('each is there as it was signed, also one that was taken back. When all are too many, the newest of each project goes first', async () => {
    await r.haveKey()
    const id = await r.ready()
    const first = (await r.ask(id)).id
    await r.approve(id, first)
    await r.sign(id, first)
    r.m.w.clock.now += 61_000
    await r.number(id, '1.1.0')
    await r.addReport(id)
    const second = (await r.ask(id)).id
    await r.approve(id, second)
    await r.sign(id, second)
    await ok(await r.fresh(A.owner), 'POST', `/projects/${id}/releases/${first}/take-back`, { words: 'It paid twice' })

    const all = await made()
    const { releases } = of(all, id)
    expect(releases.map(({ version, state, file }) => [version, state, file?.split('/').at(-1)])).toEqual([['1.0.0', 'taken_back', 'refund-1.0.0.release.tar.gz'], ['1.1.0', 'published', 'refund-1.1.0.release.tar.gz']])
    for (const [at, release] of [first, second].entries()) expect(Buffer.from(all.files.get(`studio/${releases[at]!.file}`)!).equals(Buffer.from(await r.file(id, release)))).toBe(true)
    expect(strFromU8(all.files.get(`studio/${releases[0]!.signedWith}`)!)).toStartWith('-----BEGIN PUBLIC KEY-----')
    expect(all.counts.studioReleases).toBe(2)
    expect(all.notes).not.toHaveProperty('studioReleases')

    const less = await made(A.owner, { most: all.files.get(`studio/${releases[1]!.file}`)!.length })
    expect(of(less, id).releases.map(({ version, file }) => [version, file !== null])).toEqual([['1.0.0', false], ['1.1.0', true]])
    expect([less.counts.studioReleases, less.notes.studioReleases]).toEqual([1, expect.stringMatching(/too large: 1\. Each is on the page of its release$/)])
  })
})

describe('the library', () => {
  test('a skill is a zip that Studio takes in again. One that nobody has looked at yet stays out', async () => {
    const files = [
      { path: 'SKILL.md', content: '---\nname: claim-letters\ndescription: How a letter about a claim is written.\n---\n\nSee [the words](references/words.md).\n' },
      { path: 'references/words.md', content: 'Never say "unfortunately".\r\n' },
    ]
    const { skill } = StudioSkill.parse(await ok(A.editor, 'POST', '/skills', { title: 'Claim letters', name: 'claim-letters', given: { kind: 'zip', name: 'claim-letters.zip', files } }, 201))
    const waits = await ok(A.editor, 'POST', '/skills', { title: 'With a program', name: 'with-a-program', given: { kind: 'hand', files: [{ path: 'SKILL.md', content: files[0]!.content.replaceAll('claim-letters', 'with-a-program').replace('references/words.md', 'scripts/day.py') }, { path: 'scripts/day.py', content: 'print(1)\n' }] } }, 201)
    await ok(A.admin, 'POST', `/skills/${skill.id}/versions/1/decide`, { decision: 'approve' })
    expect(StudioSkill.parse(waits).skill).toMatchObject({ version: null, waiting: 1 })
    const all = await made()
    expect([...all.files.keys()].filter((path) => path.startsWith('studio/library/skills/'))).toEqual(['studio/library/skills/claim-letters.zip'])
    const found = skillsIn('claim-letters.zip', all.files.get('studio/library/skills/claim-letters.zip')!)
    if (!found.ok) throw new Error(found.why)
    expect(found.skills.map(({ name, mistakes }) => [name, mistakes])).toEqual([['claim-letters', []]])
    expect(Object.fromEntries([...found.skills[0]!.files].map(([path, bytes]) => [path, strFromU8(bytes)]))).toEqual(Object.fromEntries(files.map(({ path, content }) => [path, content])))
  })

  test('a judge with its program and a decision table stand at their place in a package, and the check finds nothing wrong there', async () => {
    const from = await project('Judged')
    const version = async (id: string) => StudioProject.parse(await ok(A.editor, 'GET', `/projects/${id}`)).version
    const { judge } = StudioJudge.parse(await ok(A.editor, 'POST', `/projects/${from}/judges/propose`, { name: 'sums', base: await version(from), was: null, note: '' }))
    expect([...(await made()).files.keys()].filter((path) => path.startsWith('studio/library/judges/'))).toEqual([])
    await ok(A.admin, 'POST', `/judges/${judge.id}/versions/1/decide`, { decision: 'approve', reason: '' })
    const delays = await project('Delays', DELAYS)
    const { table } = (await ok(A.editor, 'POST', '/decision-tables', { projectId: delays, rule: POINTS, base: 1 }, 201)) as { table: { id: string } }
    await ok(A.admin, 'POST', `/decision-tables/${table.id}/versions/1/decide`, { decision: 'approve' })

    const all = await made()
    const library = [...all.files].filter(([path]) => path.startsWith('studio/library/') && !path.includes('/skills/')).map(([path, bytes]) => [path.slice('studio/library/'.length), bytes] as const)
    expect(library.map(([path]) => path)).toEqual(['judges/sums.yaml', 'scripts/sums.py', `ontology/rules/${POINTS}.yaml`])
    expect(all.counts.studioLibrary).toBe(3)
    for (const [where, added] of [[bills(), library.slice(0, 2)], [DELAYS, library.slice(2)]] as const) {
      const files = new Map([...where.map(({ path, content }) => [path, new TextEncoder().encode(content)] as const), ...added])
      expect(checkPackage(files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
    }
  })
})

test('a job that another worker has taken over writes nothing more', async () => {
  const stop = new AbortController()
  stop.abort()
  await expect(made(A.owner, { signal: stop.signal })).rejects.toThrow('taken over')
})
