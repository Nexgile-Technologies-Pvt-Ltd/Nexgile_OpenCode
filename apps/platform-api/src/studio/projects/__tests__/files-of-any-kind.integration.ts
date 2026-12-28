/**
 * A file of a skill can be of any kind (LIB-2): Studio keeps its bytes and says their size and their digest, and what is no file of
 * bytes is refused. Run by `bun run test:platform studio/projects/__tests__/files-of-any-kind`.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { bytesOfWords, NOT_A_TEXT, wordsOf } from '@nexgile/agent-spec/files'
import { STUDIO_PROJECT_LIMITS as L, StudioComparison, StudioPackage, StudioProject, type StudioFileInput } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let projects = ''
beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'anykind')
  projects = `/api/v1/orgs/${c.orgA.id}/studio/projects`
}, 120_000)
beforeEach(() => { w.clock.now += 61_000 })
afterAll(async () => {
  closePackageReading()
  await w?.close()
}, 60_000)

const TEXT = { path: 'skills/letters/SKILL.md', content: '---\nname: letters\ndescription: How we write to customers.\n---\n\nBe kind.\n' }
const PAPER = 'skills/letters/assets/paper.png'
const digest = (bytes: Uint8Array): string => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
const begin = (files: StudioFileInput[]) => w.call(c.members.A.editor, 'POST', projects, { title: 'Letters', files })
async function project(files: StudioFileInput[]): Promise<string> {
  const made = await begin(files)
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  return StudioProject.parse(made.body).id
}
const save = (id: string, base: number, files: StudioFileInput[]) => w.call(c.members.A.editor, 'POST', `${projects}/${id}/versions`, { base, files, deleted: [], message: '' })
const files = async (id: string, version: number) => StudioPackage.parse((await w.call(c.members.A.viewer, 'GET', `${projects}/${id}/versions/${version}/package`)).body).files

test('every byte comes back, with the size and the digest of the bytes', async () => {
  const all = Uint8Array.from({ length: 256 }, (_, sign) => sign)
  const samples: Record<string, Uint8Array> = {
    [PAPER]: all,
    'skills/letters/assets/empty.bin': new Uint8Array(),
    'skills/letters/assets/one.bin': Uint8Array.from([0]),
    'skills/letters/references/marked.txt': new TextEncoder().encode(`${NOT_A_TEXT}this is only a text about the mark`),
    'skills/letters/references/strange.md': new TextEncoder().encode('\uFEFF# Prüfen 🧾\r\n\u2028end'),
    'skills/letters/references/list.csv': new TextEncoder().encode('day,words\r\nmonday,"a, b"\r\n'),
  }
  const id = await project([TEXT, ...Object.entries(samples).map(([path, bytes]) => ({ path, content: wordsOf(bytes) }))])
  const kept = await files(id, 1)
  expect(kept.map(({ path }) => path).sort()).toEqual([TEXT.path, ...Object.keys(samples)].sort())
  const rows = await w.t.admin<Array<{ path: string; sizeBytes: number; sha256: string }>>`select path, size_bytes as "sizeBytes", sha256 from studio_files where project_id = ${id}`
  for (const [path, bytes] of Object.entries(samples)) {
    expect([path, bytesOfWords(kept.find((file) => file.path === path)!.content)]).toEqual([path, bytes])
    expect(rows.find((row) => row.path === path)).toMatchObject({ sizeBytes: bytes.byteLength, sha256: digest(bytes) })
  }
})

test('one MB of bytes is kept, and one byte more is refused', async () => {
  const bytes = new Uint8Array(L.fileBytes).fill(255)
  const id = await project([TEXT, { path: PAPER, content: wordsOf(bytes) }])
  expect(digest(bytesOfWords((await files(id, 1)).find(({ path }) => path === PAPER)!.content))).toBe(digest(bytes))
  const more = await save(id, 1, [{ path: PAPER, content: wordsOf(new Uint8Array(L.fileBytes + 1).fill(255)) }])
  expect([more.status, more.text]).toEqual([400, expect.stringContaining(PAPER)])
  // the limit of a text is the same: the longer words of the database are for bytes only
  const text = await save(id, 1, [{ path: 'skills/letters/references/long.md', content: 'a'.repeat(L.fileBytes + 1) }])
  expect(text.status).toBe(400)
})

test('words that say they are bytes and are none are refused', async () => {
  for (const words of ['%%%', 'QUI!', 'QUJ=', 'QUI=\n', ' QUJD', 'QUJD QUJD', 'Q', 'QUJ==', '=']) {
    const made = await begin([TEXT, { path: PAPER, content: NOT_A_TEXT + words }])
    expect([words, made.status, made.text]).toEqual([words, 400, expect.stringContaining('not_text')])
  }
})

test('a program can send the bytes of every file: a text is kept as a text, and read as one', async () => {
  const sent = (text: string): string => NOT_A_TEXT + Buffer.from(text).toString('base64')
  const id = await project([{ ...TEXT, content: sent(TEXT.content) }, { path: 'skills/letters/references/tone.md', content: sent('Be kind. 🧾') }])
  expect(Object.fromEntries((await files(id, 1)).map(({ path, content }) => [path, content]))).toEqual({ [TEXT.path]: TEXT.content, 'skills/letters/references/tone.md': 'Be kind. 🧾' })
  const broken = await save(id, 1, [{ path: 'agents/reader.yaml', content: sent('id: [') }])
  expect([broken.status, broken.text]).toEqual([400, expect.stringContaining('not_readable')])
})

test('two versions of a picture are compared as bytes, and a picture outside a skill is no file of a package', async () => {
  const id = await project([TEXT, { path: PAPER, content: wordsOf(Uint8Array.from([255, 1])) }])
  expect((await save(id, 1, [{ path: PAPER, content: wordsOf(Uint8Array.from([255, 2])) }])).status).toBe(200)
  const compared = await w.call(c.members.A.viewer, 'GET', `${projects}/${id}/compare?from=1&to=2`)
  expect([compared.status, compared.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  expect(StudioComparison.parse(compared.body).changes).toMatchObject([{ key: 'skill_file', kind: 'changed', before: { bytes: 2 }, after: { bytes: 2 } }])
  expect((await save(id, 2, [{ path: 'assets/paper.png', content: wordsOf(Uint8Array.from([255])) }])).status).toBe(400)
})
