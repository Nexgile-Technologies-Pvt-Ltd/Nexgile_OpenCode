/**
 * SRC-1.2: the two scripts of docs/specs/knowledge-sources.md, taken from the page and run as printed against
 * platform-api on a port of this machine: a folder of 23 documents with names that a shell or an address could break is
 * sent, a second run sends nothing, and a third one follows a changed, a removed and a returned document. Both scripts
 * see the same documents as the same files. Documents that were deleted for legal reasons (SRC-19) stay away, and the rest is
 * sent, also when a whole request of them is left out. A refused token and an empty folder end a run with an error and change nothing.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { BASE, orgsWorld, twoOrgs, type OrgsWorld } from '../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { createProject, DEFAULT_SPECS_LIMITS } from '../../specs/store.ts'
import { lockKnowledge } from '../files.ts'
import { removeFile } from '../removal/remove.ts'

setDefaultTimeout(120_000)

const GUIDE = resolve(import.meta.dir, '../../../../../docs/specs/knowledge-sources.md')
/** What the shell script needs; a machine without them runs the TypeScript one only. */
const HAS_SHELL = process.platform === 'linux' && ['bash', 'curl', 'jq'].every((tool) => Bun.which(tool) !== null)

let w: OrgsWorld
let server: ReturnType<typeof Bun.serve>
let dir: string
let env: Record<string, string>
let orgId: string

/** The code block under the heading that names `file`, as a reader copies it. */
function printed(file: string): string {
  const text = readFileSync(GUIDE, 'utf8').replace(/\r\n/g, '\n')
  const under = text.slice(text.indexOf(`: \`${file}\``))
  const block = under.match(/\n```(?:ts|bash)\n([\s\S]*?)\n```\n/)
  if (!block) throw new Error(`the guide has no block for ${file}`)
  return `${block[1]}\n`
}

beforeAll(async () => {
  w = await orgsWorld()
  const c = await twoOrgs(w, 'kguide')
  orgId = c.orgA.id
  const owner = c.members.A.owner
  const at = new Date(w.clock.now)
  const made = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const project = await createProject(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: owner.userId, source: 'person' }, { name: 'Guide', key: 'GDE', description: 'SRC-1', visibility: 'private' })
      const { token } = await insertToken(tx, { kind: 'personal', userId: owner.userId, name: 'guide', scopes: ['knowledge:write'], serviceRole: null, createdBy: owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) })
      return { projectId: project.id, token }
    },
    { userId: owner.userId },
  )
  // The world's app on a real port. Its addresses name BASE, so an answer's upload addresses are turned to this port.
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      const body = req.method === 'GET' ? null : await req.arrayBuffer()
      const res = await w.fetch(`${BASE}${url.pathname}${url.search}`, { method: req.method, headers: req.headers, ...(body?.byteLength ? { body } : {}) })
      if (!res.headers.get('content-type')?.includes('json')) return res
      return new Response((await res.text()).replaceAll(BASE, url.origin), { status: res.status, headers: { 'content-type': 'application/json' } })
    },
  })
  dir = mkdtempSync(join(tmpdir(), 'knowledge-guide-'))
  for (const file of ['push-folder.ts', 'push-folder.sh']) writeFileSync(join(dir, file), printed(file))
  mkdirSync(join(dir, 'empty'))
  env = {
    PATH: process.env.PATH ?? '',
    HOME: dir,
    NEXGILE_URL: `http://127.0.0.1:${server.port}`,
    NEXGILE_TOKEN: made.token,
    NEXGILE_ORG: orgId,
    NEXGILE_PROJECT: made.projectId,
    DOCUMENTS_URL: 'https://docs.example.test/handbook/',
    NO_PROXY: '*',
    no_proxy: '*',
  }
}, 120_000)

afterAll(async () => {
  await server?.stop(true)
  if (dir) rmSync(dir, { recursive: true, force: true })
  await w?.close()
})

type Script = 'push-folder.ts' | 'push-folder.sh'

async function run(script: Script, folder: string, extra: Record<string, string> = {}): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn([script.endsWith('.ts') ? process.execPath : 'bash', join(dir, script), folder], { cwd: dir, env: { ...env, ...extra }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, out: out.trim(), err }
}

const HARD = ['Über uns/2026/日本 [draft] {1,2} $HOME \'q\'.md', 'Über uns/ta&b=#%.csv', 'a/b/c/d/e/f/deep.txt']

/** 23 documents (two requests), one file of a type that is not taken, and an empty one: a request with it would be refused. */
function documents(name: string): string {
  const folder = join(dir, name)
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  for (let i = 1; i <= 20; i++) write(`page ${i}.md`, `# Page ${i}\n`)
  for (const path of HARD) write(path, `text of ${path}\n`)
  write('setup.exe', 'not a document')
  write('blank.md', '')
  return folder
}

const rows = (source: string) =>
  w.t.admin`select f.external_id as id, f.source_url as url, f.source_state as state, f.current_version as version, o.state as object
    from knowledge_files f join knowledge_sources s on s.id = f.source_id join knowledge_versions v on v.file_id = f.id and v.version = f.current_version join objects o on o.id = v.object_id
    where s.org_id = ${orgId} and s.name = ${source} order by f.external_id` as unknown as Promise<Array<{ id: string; url: string; state: string; version: number; object: string }>>

describe('the scripts of the guide, as printed', () => {
  for (const script of ['push-folder.ts', 'push-folder.sh'] as const) {
    test.skipIf(script === 'push-folder.sh' && !HAS_SHELL)(`${script}: sends a folder, then nothing, then what changed; what is gone is withdrawn and comes back`, async () => {
      const folder = documents(`folder-of-${script}`)
      const source = { SOURCE_NAME: `Folder of ${script}` }
      const lines: string[] = []
      const night = async () => {
        const ran = await run(script, folder, source)
        expect([ran.code, ran.err]).toEqual([0, ''])
        lines.push(ran.out)
      }
      await night()
      const files = await rows(source.SOURCE_NAME)
      expect(files).toHaveLength(23)
      expect(files.every((f) => f.state === 'current' && f.object !== 'pending')).toBe(true)
      for (const id of HARD) expect(decodeURIComponent(new URL(files.find((f) => f.id === id)!.url).pathname)).toBe(`/handbook/${id}`)
      await night()
      appendFileSync(join(folder, 'page 3.md'), 'More.\n')
      rmSync(join(folder, 'page 4.md'))
      await night()
      expect((await rows(source.SOURCE_NAME)).filter((f) => f.state === 'withdrawn' || f.version > 1).map((f) => [f.id, f.state, f.version])).toEqual([['page 3.md', 'current', 2], ['page 4.md', 'withdrawn', 1]])
      writeFileSync(join(folder, 'page 4.md'), '# Page 4\n')
      await night()
      // a document that is back is current with the push already, so its line is like that of any other night
      expect(lines).toEqual([
        '23 documents: 23 sent, 0 unchanged, 0 no longer there',
        '23 documents: 0 sent, 23 unchanged, 0 no longer there',
        '22 documents: 1 sent, 21 unchanged, 1 no longer there',
        '23 documents: 0 sent, 23 unchanged, 0 no longer there',
      ])
      // the other script sees the same documents as the same files
      const other = script === 'push-folder.ts' ? 'push-folder.sh' : 'push-folder.ts'
      if (HAS_SHELL) expect((await run(other, folder, source)).out).toBe(lines[1]!)
    })

    test.skipIf(script === 'push-folder.sh' && !HAS_SHELL)(`${script}: what was deleted for legal reasons stays away, and the rest is sent`, async () => {
      const folder = documents(`legal-${script}`)
      const source = { SOURCE_NAME: `Legal ${script}` }
      expect((await run(script, folder, source)).code).toBe(0)
      // one of the first request, and all three of the second
      const gone = ['page 3.md', 'page 9.md', HARD[0]!, HARD[1]!]
      const files = await w.t.admin`select f.id, f.external_id as external from knowledge_files f join knowledge_sources s on s.id = f.source_id where s.org_id = ${orgId} and s.name = ${source.SOURCE_NAME}` as unknown as Array<{ id: string; external: string }>
      await w.t.db.withOrg(orgId, async (tx) => {
        await lockKnowledge(tx)
        for (const id of gone) await removeFile(tx, { audit: w.deps.auditSink }, { userId: null }, files.find((f) => f.external === id)!.id, { reason: 'legal' }, new Date(w.clock.now))
      })
      appendFileSync(join(folder, 'page 1.md'), 'More.\n')
      const next = await run(script, folder, source)
      expect([next.code, next.err, next.out]).toEqual([0, '', '23 documents: 1 sent, 18 unchanged, 0 no longer there, 4 deleted here for legal reasons'])
      expect((await rows(source.SOURCE_NAME)).map((f) => f.id).filter((id) => gone.includes(id))).toEqual([])
      expect(await rows(source.SOURCE_NAME)).toHaveLength(19)
    })

    test.skipIf(script === 'push-folder.sh' && !HAS_SHELL)(`${script}: a refused token and an empty folder end it with an error, and nothing is marked`, async () => {
      const refused = await run(script, documents(`refused-${script}`), { NEXGILE_TOKEN: 'ngp_wrong', SOURCE_NAME: `Refused ${script}` })
      expect(refused.code).not.toBe(0)
      expect(refused.err).toContain('401')
      expect(refused.err).not.toContain('ngp_wrong')
      const empty = await run(script, join(dir, 'empty'), { SOURCE_NAME: `Empty ${script}` })
      expect(empty.code).not.toBe(0)
      expect(empty.err).toContain('nothing was changed')
      expect((await w.t.admin`select id from knowledge_sources where org_id = ${orgId} and name in (${`Refused ${script}`}, ${`Empty ${script}`})`) as unknown[]).toEqual([])
    })
  }
})
