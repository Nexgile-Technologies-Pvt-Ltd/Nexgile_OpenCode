/**
 * Signatures in the files that people read (SGN-11; 21 CFR 11.50), against PostgreSQL: a downloaded text and version, several
 * documents in one file, a zip, the parts of a Word file or a PDF, a published page and a release. The files that a program
 * reads, and those of a repository, are byte for byte the text that was signed. Run by `bun run test:platform` with
 * TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import type { DocFileJob } from '../../../doc-files/content.ts'
import { collectFile } from '../../doc-files/collect.ts'
import { translator } from '../../doc-files/words.ts'
import { approvedPhases } from '../../publishing/store.ts'
import { ContentFolder } from '../../publishing/content.ts'
import { listRepository } from '../../repo-sync/import.ts'
import { withSignatures } from '../print.ts'
import { localMoment } from '../record.ts'
import { errorOf, signaturesWorld, TEXT, type SignaturesWorld, type Spec } from './world.ts'

setDefaultTimeout(60_000)

let x: SignaturesWorld
let P: SignaturesWorld['P']
beforeAll(async () => {
  x = await signaturesWorld('sgf')
  P = x.P
}, 120_000)
afterAll(async () => {
  await x?.close()
}, 60_000)

const sum = (text: string | Uint8Array) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
/** The answer to `path` with its bytes. */
async function file(path: string, init: RequestInit = {}) {
  const res = await x.w.app().fetch(`http://localhost:8080/api/v1/orgs/${x.A}${path}`, { ...init, headers: { cookie: P.viewer.cookie, ...(init.headers as Record<string, string>) } })
  const bytes = new Uint8Array(await res.arrayBuffer())
  return { status: res.status, headers: res.headers, bytes, text: strFromU8(bytes) }
}
const unzip = async (path: string) => Object.fromEntries(Object.entries(unzipSync((await file(path)).bytes)).map(([name, bytes]) => [name, strFromU8(bytes)]))
const change = (spec: Spec, markdown: string) => x.w.t.admin`update spec_documents set markdown = ${markdown}, markdown_sha256 = ${sum(markdown)}, revision = revision + 1 where id = ${spec.docs.requirements!}`

const VARIANTS = [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'FR', name: 'France' }] }]
const FOR_COUNTRIES = `${TEXT}\n### Requirement 1: Cheques\n\n_Variants: FR_\n\nThe shop takes cheques.\n`

/** Kim's name as a table of Markdown has it, and what stands beside it. */
const KIM = 'Kim &#124; “Kimmy” Example'
const kimIn = (text: string) => text.replaceAll('\\|', '&#124;')
/** The moment of a signature, as it is printed: by the clock where they signed. */
const PRINTED = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \+05:30 \(Asia\/Kolkata\)/

describe('a text that somebody signed', () => {
  test('its download says who, when and what for; the text for programs stays as it is', async () => {
    const spec = await x.aSpec()
    const doc = spec.docs.requirements!
    const before = await file(`/documents/${doc}/markdown?download=1`)
    expect([before.text, before.headers.get('etag')]).toEqual([TEXT, `"${sum(TEXT)}"`])
    await x.signed(P.kim, spec, { note: 'The secret note' })

    const plain = await file(`/documents/${doc}/markdown`)
    expect([plain.text, plain.headers.get('etag')]).toEqual([TEXT, `"${sum(TEXT)}"`])

    const signed = await file(`/documents/${doc}/markdown?download=1`)
    expect(signed.text.startsWith(`${TEXT.trimEnd()}\n\n---\n\n## Signatures\n`)).toBe(true)
    const line = kimIn(signed.text).split('\n').find((l) => l.includes('Kimmy'))!
    expect(line).toContain(KIM)
    expect(line).toContain('| Approver |')
    expect(line).toMatch(PRINTED)
    expect(line).toContain(sum(TEXT))
    expect(signed.text).not.toContain('The secret note')
    expect(signed.text).not.toContain('changed since')
    // another file than before, also for a browser that kept the old one
    expect(signed.headers.get('etag')).toBe(`"${sum(signed.text)}"`)
    expect((await file(`/documents/${doc}/markdown?download=1`, { headers: { 'if-none-match': before.headers.get('etag')! } })).status).toBe(200)

    // the text goes on: the download has the new text, and says that the signature is of an earlier one
    await change(spec, `${TEXT}\nOne more line.\n`)
    const later = await file(`/documents/${doc}/markdown?download=1`)
    expect(later.text).toContain('One more line.')
    expect(later.text).toContain(translator()('specs.signatures.file.changed'))
  })

  test('the version that was signed says it for good; an approval withdrawn since says that', async () => {
    const spec = await x.aSpec({ blockOnOpenComments: false })
    await x.signed(P.kim, spec)
    const [version] = (await x.w.t.admin`select version_id as id from approval_signatures where spec_id = ${spec.id}`) as Array<{ id: string }>
    const path = `/document-versions/${version!.id}/download`
    const signed = await file(path)
    expect(signed.text.startsWith(TEXT.trimEnd())).toBe(true)
    expect(kimIn(signed.text)).toContain(KIM)
    expect(signed.text).not.toContain('withdrawn')
    await x.w.t.admin`update spec_phase_approvals set withdrawn_at = ${new Date(x.w.clock.now)}, withdraw_reason = 'withdrawn', withdrawn_by = user_id where spec_id = ${spec.id}`
    // the day on the clock of the signature: from 18:30 on, in UTC, it is the next one there
    expect((await file(path)).text).toContain(localMoment(new Date(x.w.clock.now), 'Asia/Kolkata')!.slice(0, 10))
    // the document's own download says who stands behind the text now: nobody
    expect((await file(`/documents/${spec.docs.requirements!}/markdown?download=1`)).text).toBe(TEXT)
  })

  test('one file of several documents has each signature below its text', async () => {
    const [one, two] = [await x.aSpec(), await x.aSpec()]
    await x.signed(P.ed, one)
    const all = await file(`/spec-projects/${x.projectId}/download/combined?module=specs&specIds=${one.id},${two.id}`)
    expect(all.status).toBe(200)
    expect(all.text.split('Signatures').length - 1).toBeGreaterThanOrEqual(1)
    expect(all.text.match(/Ed Editor/g)).toHaveLength(1)
  })

  test('a file for one variant shows its text, and says that all of it was signed (SCP-10)', async () => {
    const saved = await x.w.call(P.owner, 'PUT', `/api/v1/orgs/${x.A}/spec-projects/${x.projectId}/variants`, { version: 0, dimensions: VARIANTS })
    expect(errorOf(saved)).toEqual([200])
    const spec = await x.aSpec()
    const doc = spec.docs.requirements!
    await change(spec, FOR_COUNTRIES)
    await x.signed(P.kim, spec)
    const files = [`/documents/${doc}/markdown?download=1&variant=DE`, `/spec-projects/${x.projectId}/download/combined?module=specs&specIds=${spec.id}&variant=DE`]
    for (const path of files) {
      const { status, text } = await file(path)
      expect([path, status]).toEqual([path, 200])
      expect(text).toContain('The shop takes cards.')
      expect(text).not.toContain('The shop takes cheques.')
      expect(kimIn(text)).toContain(KIM)
      expect(text).toContain(sum(FOR_COUNTRIES))
      expect(text).toContain('This file shows the text for Germany.')
      expect(text).not.toContain('changed since')
    }
    // the same address without the variant has all of it
    const whole = await file(`/documents/${doc}/markdown?download=1`)
    expect(whole.text).toContain('The shop takes cheques.')
    expect(whole.text).not.toContain('This file shows')
    // and the text for programs is that of the variant, without a word about signatures
    const plain = await file(`/documents/${doc}/markdown?variant=DE`)
    expect(plain.text).not.toContain('Signatures')
    expect(plain.headers.get('etag')).toBe(`"${sum(plain.text)}"`)
  })
})

describe('the files of a folder', () => {
  test('signatures.md stands beside documents that are byte for byte what was signed', async () => {
    const spec = await x.aSpec()
    const before = await unzip(`/specs/${spec.id}/archive.zip`)
    expect(Object.keys(before).some((name) => name.endsWith('signatures.md'))).toBe(false)
    await x.signed(P.kim, spec)
    const after = await unzip(`/specs/${spec.id}/archive.zip`)
    const name = Object.keys(after).find((n) => n.endsWith(`${spec.slug}/signatures.md`))!
    expect(name).toBeDefined()
    const requirements = name.replace('signatures.md', 'requirements.md')
    expect(after[requirements]).toBe(before[requirements]!)
    expect(after[name]).toContain(sum(after[requirements]!))
    expect(after[name]).toContain('`requirements.md`')
    expect(kimIn(after[name]!)).toContain(KIM)
    expect(after[name]).toMatch(PRINTED)
    // what was withdrawn is still in it: a file that is once in a repository does not become wrong
    await x.w.t.admin`update spec_phase_approvals set withdrawn_at = ${new Date(x.w.clock.now)}, withdraw_reason = 'withdrawn', withdrawn_by = user_id where spec_id = ${spec.id}`
    expect(kimIn((await unzip(`/specs/${spec.id}/archive.zip`))[name]!)).toContain(KIM)

    // and an import does not read it: nobody approves by writing a file
    const blob = (path: string) => ({ path, type: 'blob' as const, mode: '100644', sha: 'a'.repeat(40), size: 10 })
    const listed = listRepository([blob(requirements), blob(name)] as never, { specsRoot: name.slice(0, name.indexOf(`/${spec.slug}/`)), steeringRoot: '.nexgile/steering' })
    expect([...listed.specs.keys()]).toEqual([spec.slug])
    expect(JSON.stringify([[...listed.specs.values()].map((s) => (s instanceof Map ? [...s] : s)), listed.refused])).not.toContain('signatures.md')
  })

  test('a release has them in its CONTENTS.md and release.json', async () => {
    const spec = await x.aSpec()
    const { result } = await x.signed(P.kim, spec)
    const release = await x.w.call(P.owner, 'POST', `/api/v1/orgs/${x.A}/spec-projects/${x.projectId}/releases`, { name: `Release ${spec.slug}`, kind: 'baseline', scope: { type: 'specs', specIds: [spec.id] } })
    expect(errorOf(release)).toEqual([201])
    expect(errorOf(await x.w.call(P.owner, 'POST', `/api/v1/orgs/${x.A}/spec-releases/${release.body.release.id}/freeze`, { version: 1 }))).toEqual([200])
    // whatever they are called later, and whatever is written later
    await x.w.t.admin`update users set display_name = 'Kim Newname' where id = ${P.kim.userId}`
    await change(spec, `${TEXT}\nLater.\n`)
    try {
      const files = await unzip(`/spec-releases/${release.body.release.id}/export.zip`)
      const contents = files['CONTENTS.md']!
      expect(contents).toContain('## Signatures')
      const section = contents.slice(contents.indexOf('## Signatures')).split('\n## ')[1] ?? contents.slice(contents.indexOf('## Signatures'))
      expect(kimIn(section)).toContain(KIM)
      expect(section).toContain('| Approver |')
      expect(section).toMatch(PRINTED)
      expect(contents).not.toContain('Kim Newname')
      const path = Object.keys(files).find((n) => n.endsWith('requirements.md'))!
      expect(files[path]).toBe(TEXT)
      expect(section).toContain(sum(files[path]!))
      const json = JSON.parse(files['release.json']!) as { approvals: Array<{ person: string; signature?: Record<string, unknown> }> }
      expect(json.approvals).toHaveLength(1)
      expect(json.approvals[0]!.signature).toMatchObject({ meaning: 'Approver', method: 'account', sha256: sum(TEXT) })
      const shown = await x.w.call(P.viewer, 'GET', `/api/v1/orgs/${x.A}/spec-releases/${release.body.release.id}/contents`)
      expect(shown.body.approvals[0].signature).toMatchObject({ id: result.signatureId, meaning: 'Approver', timeZone: 'Asia/Kolkata' })
      expect(shown.body.approvals[0].name).toBe('Kim | “Kimmy” Example')
    } finally {
      await x.w.t.admin`update users set display_name = 'Kim | “Kimmy” Example' where id = ${P.kim.userId}`
    }
  })
})

describe('Word files, PDFs and published pages', () => {
  const inFolder = async <T>(run: (folder: string) => Promise<T>): Promise<T> => {
    const folder = await mkdtemp(join(tmpdir(), 'signed-'))
    try {
      return await run(folder)
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }
  const env = () => ({ db: x.w.t.db, objects: { read: async () => { throw new Error('no picture here') } } as never, check: x.env.check!, publicUrl: 'https://app.example.test', now: () => x.w.clock.now, personScope: async () => null, decisions: () => true })

  test('a Word file and a PDF end with the signatures, whatever else was asked for', async () => {
    const spec = await x.aSpec()
    await x.signed(P.kim, spec)
    const headOf = (of: Record<string, unknown>) =>
      inFolder(async (folder) => {
        await collectFile(env(), x.A, P.viewer.userId, x.projectId, { format: 'pdf', include: [], of, timeZone: 'UTC' } as never, folder, translator())
        return (JSON.parse(await readFile(join(folder, 'job.json'), 'utf8')) as DocFileJob).head
      })
    const one = await headOf({ documentId: spec.docs.requirements! })
    expect(one.appendices.map((a) => a.title)).toEqual(['Signatures'])
    const [group] = one.appendices[0]!.groups
    expect(group!.rows).toHaveLength(1)
    expect(group!.rows[0]!.slice(0, 2)).toEqual(['Kim | “Kimmy” Example', 'Approver'])
    expect(group!.rows[0]![2]).toMatch(PRINTED)
    expect(group!.rows[0]![3]).toContain(sum(TEXT))
    expect((await headOf({ documentId: spec.docs.design! })).appendices).toEqual([])
    const all = await headOf({ specId: spec.id })
    expect(all.appendices[0]!.groups.map((g) => g.title)).toEqual([expect.stringContaining('Requirements')])
  })

  test('a published page has them below the approved text', async () => {
    const spec = await x.aSpec()
    await x.signed(P.kim, spec)
    const [phase] = await x.w.t.db.withOrg(x.A, (tx) => approvedPhases(tx, spec.id), { userId: P.owner.userId })
    expect(phase!.markdown).toBe(TEXT)
    const written = await inFolder(async (folder) => {
      const subject = { project: { id: x.projectId, orgSlug: 'acme', key: 'S', name: 'Signed work' }, spec: { id: spec.id, slug: spec.slug, title: 'x' }, phases: [phase!], timeZone: 'UTC' }
      const name = await new ContentFolder(env() as never, x.A, folder, subject as never).write(phase!, { byPhase: new Map(), pages: new Map(), documents: new Map() } as never, () => null)
      return JSON.parse(await readFile(join(folder, name), 'utf8')) as { text: { markdown: string } }
    })
    expect(written.text.markdown).toBe(withSignatures(TEXT, phase!.signatures, translator()))
    expect(kimIn(written.text.markdown)).toContain(KIM)
  })

  test('a published page and an old version name everybody who signed their text, also after a withdrawal, and hold no HTML', async () => {
    const spec = await x.aSpec({ required: 2 })
    await x.signed(P.kim, spec)
    await x.signed(P.ed, spec)
    expect(errorOf(await x.w.call(P.owner, 'POST', x.path(spec, '/phases/requirements/reopen'), { reason: 'More' }))).toEqual([200])
    const [phase] = await x.w.t.db.withOrg(x.A, (tx) => approvedPhases(tx, spec.id), { userId: P.owner.userId })
    expect(phase!.approvals).toBe(2)
    expect(phase!.signatures!.map((s) => [s.printedName, s.withdrawnAt !== null])).toEqual([['Kim | “Kimmy” Example', true], ['Ed Editor', true]])
    const download = await x.w.call(P.viewer, 'GET', `/api/v1/orgs/${x.A}/document-versions/${phase!.versionId}/download`)
    for (const text of [withSignatures(TEXT, phase!.signatures, translator()), download.text]) {
      expect(kimIn(text)).toContain(KIM)
      expect(text.split('\n').find((l) => l.startsWith('| Ed Editor'))).toMatch(/SHA-256 [0-9a-f]{64} · The approval was withdrawn on /)
      expect(text).not.toContain('<br>')
    }
  })
})
