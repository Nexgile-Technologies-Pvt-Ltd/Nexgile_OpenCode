/**
 * From a file to the text of a document of a package (#1765), with the real converter: what is taken, what is refused, and that nothing is
 * kept. Run by `bun run test:platform documents-read.integration` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import { STUDIO_DOCUMENT_LIMITS as L, STUDIO_DOCUMENT_TYPES, STUDIO_OFFICE_TYPES, StudioReadDocument } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { emlFile } from '@nexgile/file-readers/testing/message-file'
import { pdfFile } from '@nexgile/file-readers/testing/pdf-file'
import { assistantWorld, type AssistantWorld } from '../../assistant/__tests__/assistant-world.ts'

setDefaultTimeout(60_000)
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, '../../../../../../packages/file-readers/src/__tests__/fixtures', name)))

let world: AssistantWorld
let editor: Person
let project: string
beforeAll(async () => {
  world = await assistantWorld('docsread')
  ;({ editor } = world.c.members.A)
  project = await world.project([])
}, 120_000)
afterAll(() => world?.close())

async function read(name: string, bytes: string | Uint8Array, { who = editor, of = project, orgId = world.A, contentType = STUDIO_DOCUMENT_TYPES[name.split('.').at(-1) as keyof typeof STUDIO_DOCUMENT_TYPES] as string } = {}) {
  const url = `${BASE}/api/v1/orgs/${orgId}/studio/projects/${of}/documents/read?name=${encodeURIComponent(name)}`
  const answer = await world.app.fetch(url, { method: 'POST', headers: { ...authHeaders(who, new URL(BASE).origin), 'content-type': contentType }, body: Buffer.from(bytes as Uint8Array) })
  const text = await answer.text()
  return { status: answer.status, text, body: JSON.parse(text) }
}
const taken = async (...args: Parameters<typeof read>) => {
  const { status, body, text } = await read(...args)
  expect([status, text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioReadDocument.parse(body)
}
const refused = async (...args: Parameters<typeof read>) => {
  const { status, body } = await read(...args)
  return [status, body.error.code, body.error.details?.reason ?? body.error.details?.limit]
}

describe('what is taken', () => {
  test('a PDF, with the number of each page as the place of its text', async () => {
    const pages = Array.from({ length: 3 }, (_, n) => ({ width: 1_000, height: 1_600, lines: [`Desk ${n + 1} approves shipments of type ${n + 1}.`] }))
    const document = await taken('yard.pdf', pdfFile(pages))
    expect(document).toMatchObject({ name: 'yard.pdf', pages: 3, scanned: 0, unseen: 0 })
    const { parts } = partsOfDocument({ body: document.text })
    expect(parts.find(({ text }) => text.includes('type 3'))!.place).toMatch(/Page 3|page 3/)
  })
  test('a PDF with scanned pages says how many of them have no text', async () => {
    expect(await taken('half.pdf', fixture('one-line-10-pages.pdf'))).toMatchObject({ pages: 10, scanned: 9 })
  })
  test('Word, German in an old encoding, a web page without its scripts, Markdown and text', async () => {
    expect((await taken('answer times.docx', fixture('word-changes.docx'))).pages).toBeNull()
    expect((await taken('Rückgabe.txt', fixture('returns-windows-1252.txt'))).text).toContain('zurückgibt')
    const page = await taken('page.html', '<html><head><script>steal()</script></head><body><h1>Returns</h1><p>Within 30 days.</p></body></html>')
    expect(page).toMatchObject({ title: 'Returns', pages: null })
    expect(page.text).not.toContain('steal')
    expect(await taken('C:\\papers\\returns.md', '# Returns\r\n\r\nWithin 30 days.', { contentType: 'text/markdown' })).toEqual({ name: 'returns.md', title: 'Returns', text: '# Returns\n\nWithin 30 days.\n', pages: null, scanned: 0, unseen: 0 })
  })
  test('hidden signs are taken out and counted', async () => {
    expect(await taken('letter.txt', 'Re\u200Bturns are\u202E refused.')).toMatchObject({ text: 'Returns are refused.\n', unseen: 2 })
  })
  test('2 million characters, and one more', async () => {
    const most = `${'Returns are refused. '.repeat(Math.floor(L.chars / 21))}`.padEnd(L.chars - 1, 'x')
    expect((await taken('long.txt', most)).text.length).toBeGreaterThan(L.chars - 100)
    expect((await refused('longer.txt', `${most}${'x'.repeat(100)}`))[0]).toBe(422)
  })
})

describe('files of an office and emails, where the flag is on (FIL-3)', () => {
  const FLAG = 'studio.gaps.fil'
  const turned = async <T>(isOn: boolean, work: () => Promise<T>): Promise<T> => {
    await world.w.t.admin`delete from feature_flags where key = ${FLAG}`
    await world.w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${FLAG}, ${{ enabled: isOn, ...(isOn && { percent: 100 }) }}::jsonb, now(), 'test')`
    await world.app.deps.flags.refresh()
    return work()
  }
  const office = (name: string, bytes: Uint8Array | string) => [name, bytes, { contentType: STUDIO_OFFICE_TYPES[name.split('.').at(-1) as keyof typeof STUDIO_OFFICE_TYPES] }] as const

  test('a workbook, slides, a table and an email become documents, and the page hears what is hidden in them', async () => {
    await turned(true, async () => {
      const sheet = await taken(...office('fees.xlsx', fixture('excel-hidden.xlsx')))
      expect(sheet.notes).toEqual(expect.arrayContaining([{ code: 'hidden_sheets', count: expect.any(Number) }]))
      expect(partsOfDocument({ body: sheet.text }).parts.length).toBeGreaterThan(0)
      expect(await taken(...office('slides.pptx', fixture('slides-notes.pptx')))).toMatchObject({ pages: null, text: expect.stringContaining('Terms by country') })
      const plain = await taken(...office('prices.csv', 'city,price\nBerlin,140\n'))
      expect(plain.text).toContain('| Berlin | 140 |')
      expect(plain.notes).toBeUndefined()
      expect((await taken(...office('reply.eml', emlFile({ subject: 'Zeppelins', from: ['Ada Example', 'ada@acme.test'], text: 'A zeppelin needs a hangar.' })))).text).toContain('A zeppelin needs a hangar.')
      expect(await refused(...office('locked.xlsx', fixture('locked/pricing.xlsx')))).toEqual([422, 'document_unreadable', 'needs_password'])
    })
  })
  test('without it, they are refused as before, before anything of them is read', async () => {
    await turned(false, async () => {
      for (const name of ['fees.xlsx', 'slides.pptx', 'reply.eml', 'prices.csv']) {
        const { status, body } = await read(...office(name, 'x'))
        expect([status, body.error.code, body.error.message]).toEqual([415, 'unsupported_media_type', `Send one of: ${Object.values(STUDIO_DOCUMENT_TYPES).join(', ')}.`])
      }
      expect((await taken('Word.docx', fixture('word-comments.docx'))).notes).toBeUndefined()
    })
  })
})

describe('what is refused', () => {
  test('pictures, scans, locked and empty files, another kind, too many bytes and a password', async () => {
    const png = fixture('checkout-screen.png')
    expect(await refused('screen.pdf', png)).toEqual([422, 'document_unreadable', 'convert_error'])
    expect((await refused('screen.png', png, { contentType: 'image/png' }))[0]).toBe(415)
    expect(await refused('scan.pdf', fixture('scan-2-pages.pdf'))).toEqual([422, 'document_unreadable', 'no_text'])
    expect(await refused('locked.pdf', fixture('locked/rate-limits.pdf'))).toEqual([422, 'document_unreadable', 'needs_password'])
    expect(await refused('empty.txt', '')).toEqual([422, 'document_unreadable', 'no_text'])
    expect((await refused('big.txt', new Uint8Array(L.fileBytes + 1).fill(97)))[0]).toBe(413)
    const secret = await read('secret.txt', `Returns are refused.\nAKIA${'IOSFODNN7QWERTYU'}\n`)
    expect([secret.status, secret.body.error.code]).toEqual([422, 'secret_in_attachment'])
    expect(secret.text).not.toContain('QWERTYU')
  })
  test('for whoever may not change the project, and for another organisation', async () => {
    const { viewer } = world.c.members.A
    expect((await refused('a.txt', 'Returns.', { who: viewer }))[0]).toBe(403)
    expect([403, 404]).toContain((await refused('a.txt', 'Returns.', { who: world.c.members.B.owner }))[0])
    expect((await refused('a.txt', 'Returns.', { of: Bun.randomUUIDv7() }))[0]).toBe(404)
  })
  test('personal data that the organisation does not allow', async () => {
    const settings = (value: string) => world.w.t.admin`update organizations set settings = jsonb_set(settings, '{specs}', coalesce(settings->'specs', '{}'::jsonb) || ${value}::text::jsonb) where id = ${world.A}`
    try {
      await settings('{"personalData":{"email":"refuse"}}')
      const answer = await read('returns.txt', 'Write to mira.holt@web-post.de about it.')
      expect([answer.status, answer.body.error.code]).toEqual([422, 'personal_data_refused'])
      expect(answer.text).not.toContain('mira.holt')
      await settings('{"personalData":{"email":"mask"}}')
      expect((await taken('returns.txt', 'Write to mira.holt@web-post.de about it.')).text).not.toContain('mira.holt')
    } finally {
      await world.w.t.admin`update organizations set settings = settings #- '{specs,personalData}' where id = ${world.A}`
    }
  })
})

test('nothing of it is kept', async () => {
  await taken('kept.txt', 'Returns are refused.')
  const [{ count }] = await world.w.t.admin`select count(*)::int as count from studio_chat_documents where org_id = ${world.A}`
  expect(count).toBe(0)
  expect(await world.versions(project)).toHaveLength(1)
})
