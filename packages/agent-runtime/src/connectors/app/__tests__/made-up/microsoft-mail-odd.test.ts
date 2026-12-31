/** What the actions on mails and their folders say when a name is taken, something is gone, or Outlook gives half an answer (ACT-3, #2137). */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const mailTo = async (fields: JsonObject = {}): Promise<string> => (await w.tell('mail', { to: 'mia', from: 'otto', subject: 'Order', text: 'Hello', ...fields })).immutable_id
/** One answer comes otherwise. */
const instead = (of: RegExp, change: (body: any) => unknown) => w.onTheWay(async ([, { pathname }], send) => {
  const answer = await send()
  return of.test(pathname) ? Response.json(change(await answer.json()), { status: answer.status }) : answer
})

describe('a copy of a mail', () => {
  test('is not made of one that has no number of its own, because nobody could tell the copy from it', async () => {
    const mail = await mailTo()
    instead(/\/messages\/[^/]+$/, ({ internetMessageId: _, ...body }) => body)
    await w.refused('copy-mail', { mail, folder: 'archive' }, /never sent, so it is a draft/)
  })
  test('is made, and Outlook does not say its number: the next try finds it and makes no second one', async () => {
    const mail = await mailTo()
    instead(/\/copy$/, ({ id: _, ...body }) => body)
    const first = await w.ask('copy-mail', { mail, folder: 'archive' })
    expect(first.kind).not.toBe('done')
    w.onTheWay((_, send) => send())
    await w.out('copy-mail', { mail, folder: 'archive' }, { known: first.written })
    expect(w.state().mailboxes.mia.archive).toHaveLength(1)
  })
})

describe('a folder of mails', () => {
  test('is not deleted while one with its name lies among the deleted ones, and is not brought back over another one', async () => {
    const first = await w.out('make-mail-folder', { name: 'Suppliers' })
    const gone = await w.agreed('delete-mail-folder', { folder: 'Suppliers' })
    await w.out('make-mail-folder', { name: 'suppliers' })
    await w.refused('delete-mail-folder', { folder: 'suppliers' }, /There is a folder "suppliers" where it would go\. Rename this one first/)
    await w.refused('bring-back-mail-folder', { folder: first.folder, from: gone.from }, /where it would go/)
  })
  test('that nobody finds any more, or whose place is gone, is said to be so', async () => {
    const { folder } = await w.out('make-mail-folder', { name: 'Suppliers' })
    const { from } = await w.agreed('delete-mail-folder', { folder })
    await w.refused('bring-back-mail-folder', { folder: `${folder.slice(0, -6)}AAAAAA`, from }, /Nobody finds this folder|not known|malformed/i)
    await w.refused('bring-back-mail-folder', { folder, from: `${folder.slice(0, -6)}AAAAAA` }, /not there any more|malformed/i)
  })
})

describe('what is new since the last look', () => {
  test('half an answer is no look', async () => {
    const { mark } = await w.out('list-mail-changes', {})
    for (const change of [({ value: _, ...body }: any) => body, ({ '@odata.nextLink': _, '@odata.deltaLink': __, ...body }: any) => body, ({ '@odata.deltaLink': _, ...body }: any) => ({ ...body, '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/x' })]) {
      instead(/\/delta$/, change)
      await w.refused('list-mail-changes', { mark }, /./, 'bad_answer')
    }
  })
  test('of a folder that never ends asks for a later time', async () => {
    let [asked, first] = [0, '']
    w.onTheWay(async ([, { pathname, href }], send) => {
      if (!pathname.endsWith('/delta')) return send()
      first ||= href
      asked++
      return Response.json({ value: [], '@odata.nextLink': `https://graph.microsoft.com/v1.0${pathname.slice(pathname.indexOf('/me/'))}?$skiptoken=${asked}` })
    })
    await w.refused('list-mail-changes', {}, /more than 6,000 mails since then\. Say a later time in "since"/)
    expect(asked).toBe(30)
  })
  test('a mail of which only the number comes is read, and one that is gone meanwhile is told as gone', async () => {
    const { mark } = await w.out('list-mail-changes', {})
    w.later(1_000)
    await mailTo({ subject: 'Bill' })
    const onlyNumbers = ({ value, ...body }: any) => ({ ...body, value: value.map(({ id }: any) => ({ id })) })
    instead(/\/delta$/, onlyNumbers)
    expect((await w.out('list-mail-changes', { mark })).mails).toMatchObject([{ what: 'new', subject: 'Bill' }])
    w.onTheWay(async ([, { pathname }], send) => {
      if (/\/messages\/(?!delta)[^/]+$/.test(pathname)) return Response.json({ error: { code: 'ErrorItemNotFound', message: 'The specified object was not found in the store.' } }, { status: 404 })
      const answer = await send()
      return pathname.endsWith('/delta') ? Response.json(onlyNumbers(await answer.json())) : answer
    })
    expect((await w.out('list-mail-changes', { mark })).mails).toMatchObject([{ what: 'gone', about: null }])
  })
})

test('a link to a file is named and not kept', async () => {
  const mail = await mailTo({ files: [{ name: 'Offer.pdf', text: 'x' }, { name: 'Plan.docx', text: 'y' }] })
  instead(/\/attachments$/, ({ value, ...body }) => ({ ...body, value: value.map((one: any) => (one.name === 'Plan.docx' ? { ...one, '@odata.type': '#microsoft.graph.referenceAttachment' } : one)) }))
  const outcome = await w.done('save-attachments', { mails: [mail] })
  expect(((outcome as any).notes ?? []).join(' ')).toMatch(/"Plan\.docx" is a link to a file and no file, so it was not kept/)
})
