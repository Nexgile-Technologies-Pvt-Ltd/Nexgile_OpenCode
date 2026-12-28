/** Files at the made-up Google Drive: found wherever they are, read as Word and Excel, put there once, and shared only as far as somebody allowed it. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, EDDIE, googleWorld, MIA, GROUP } from './google-world.ts'

const w = googleWorld()
const OTTO = 'otto@northwind.test'
const put = async (name: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'mia', name, ...(more.type === undefined && { text: 'Some words' }), ...more })).id
const bytesOf = (outcome: any): Uint8Array => outcome.files[0].bytes
/** Everything with this name, as an administrator over there sees it, with who may do what. */
const named = async (name: string, who = MIA): Promise<any[]> =>
  (await w.google.call(await w.google.asService(who, 'drive'), 'GET', `www.googleapis.com/drive/v3/files?corpora=allDrives&includeItemsFromAllDrives=true&supportsAllDrives=true&fields=files(id,name,trashed,parents,size,permissions(id,type,role,emailAddress,domain))&q=${encodeURIComponent(`name = '${name.replace(/[\\']/g, '\\$&')}'`)}`)).body.files
const mailsOf = async (who: string): Promise<number> => (await w.google.call(await w.google.asService(who, 'gmail.modify'), 'GET', 'gmail.googleapis.com/gmail/v1/users/me/messages')).body.messages?.length ?? 0

describe('finding a file', () => {
  test('also in shared drives, by its name with every sign in it, and never one from the bin', async () => {
    const odd = `Mia's "plan" \\ 100 % & more.txt`
    await w.tell('shared_drive', { name: 'Finance', by: 'eddie', members: { mia: 'writer' } })
    const [mine, theirs] = [await put(odd), await put(odd, { in: 'Finance' })]
    await w.tell('change_file', { file: await put('Mia\'s "plan" thrown away.txt'), trash: true })
    const found = await w.out('find-files', { name: `Mia's "plan"` })
    expect(found.map((one: any) => one.file).sort()).toEqual([mine, theirs].sort())
    const [{ drive }] = await w.out('find-drives', { words: 'fin' })
    expect((await w.out('find-files', { name: `Mia's`, drive })).map((one: any) => one.file)).toEqual([theirs])
    expect(await w.out('find-files', { name: `x' or name contains '` })).toEqual([])
  })
  test('by what is written in it, by its kind, its folder and since when', async () => {
    const { id: folder } = await w.tell('file', { in: 'mia', name: 'Invoices', type: 'folder' })
    const inside = await put('4711.txt', { in: 'mia/Invoices', text: 'Amount due: 120 EUR' })
    const sheet = await put('Numbers', { type: 'spreadsheet' })
    await w.out('find-files', { words: 'amount due' }).then((found) => expect(found.map((one: any) => one.file)).toEqual([inside]))
    expect((await w.out('find-files', { folder })).map((one: any) => one.name)).toEqual(['4711.txt'])
    expect((await w.out('find-files', { kind: 'sheet' })).map((one: any) => one.file)).toContain(sheet)
    expect((await w.out('find-files', { kind: 'file' })).every((one: any) => one.kind === 'file')).toBeTrue()
    w.later(3_600_000)
    const newer = await put('new.txt')
    expect((await w.out('find-files', { since: '2027-03-22T09:30:00Z' })).map((one: any) => one.file)).toEqual([newer])
  })
  test('says when Drive did not look everywhere', async () => {
    await w.tell('drive_policy', { incomplete: true })
    expect((await w.done('find-files', { name: 'x' })).notes).toEqual([expect.stringContaining('did not look into all shared drives')])
  })
})

describe('reading a file', () => {
  test('gives documents and sheets as Word and Excel, or as PDF, and other files as they are', async () => {
    // the copy of Google here makes no PDF and no slides of PowerPoint
    w.onTheWay(([, url], send) => {
      const type = url.searchParams.get('mimeType')
      return type === 'application/pdf' ? Promise.resolve(new Response('%PDF-1.4', { headers: { 'content-type': type } })) : type?.endsWith('presentationml.presentation') ? Promise.resolve(new Response('PK', { headers: { 'content-type': type } })) : send()
    })
    for (const [type, as, name, begins] of [['document', undefined, 'Text.docx', 'PK'], ['spreadsheet', undefined, 'Text.xlsx', 'PK'], ['presentation', undefined, 'Text.pptx', 'PK'], ['document', 'pdf', 'Text.pdf', '%PDF'], [undefined, 'pdf', 'Text', 'Some words']] as const) {
      const got = await w.done('read-file', { file: await put('Text', type ? { type } : {}), ...(as && { as }) })
      expect([(got as any).files[0].name, new TextDecoder().decode(bytesOf(got).slice(0, begins.length))]).toEqual([name, begins])
      expect((got.output as any).content).toBe('came-along:0')
    }
    // in Drive a name can hold what elsewhere leads into a folder
    expect((await w.done('read-file', { file: await put('Invoice 11/2026 \\ <b>Zoë</b>', { type: 'document' }) }) as any).files[0].name).toBe('Invoice 11-2026 - <b>Zoë<-b>.docx')
  })
  test('follows a shortcut, and says when it leads nowhere', async () => {
    const target = await put('real.txt', { text: 'The real one' })
    const { id: shortcut } = await w.tell('file', { in: 'mia', name: 'Short', leads_to: target })
    expect((await w.out('find-files', { kind: 'shortcut' }))[0]).toMatchObject({ file: shortcut, leadsTo: target })
    const got = await w.done('read-file', { file: shortcut })
    expect([(got.output as any).file, new TextDecoder().decode(bytesOf(got))]).toEqual([target, 'The real one'])
    await w.tell('change_file', { file: target, delete: true })
    expect(await w.ask('read-file', { file: shortcut })).toMatchObject({ kind: 'refused', message: '"Short" is a shortcut, and what it leads to is gone, or this account may not see it.' })
  })
  test('that cannot be read says why', async () => {
    const { id: folder } = await w.tell('file', { in: 'mia', name: 'Box', type: 'folder' })
    expect(await w.ask('read-file', { file: folder })).toMatchObject({ kind: 'refused', message: expect.stringContaining('is a folder') })
    expect(await w.ask('read-file', { file: await put('virus.exe', { abusive: true }) })).toMatchObject({ kind: 'refused', message: expect.stringContaining('malware') })
    await w.tell('drive_refuses', { reason: 'exportSizeLimitExceeded' })
    expect(await w.ask('read-file', { file: await put('Long', { type: 'document' }) })).toMatchObject({ kind: 'refused', message: expect.stringContaining('too large to be exported') })
    const foreign = await put('secret.txt', { in: 'eddie' })
    expect((await w.ask('read-file', { file: '../about' })).kind).toBe('refused')
    for (const file of [foreign, 'x'.repeat(200), 'a?b=c']) expect(await w.ask('read-file', { file })).toMatchObject({ kind: 'refused', message: expect.stringContaining('that this account may see') })
    expect(JSON.stringify(await w.out('find-files', { name: 'secret' }))).toBe('[]')
    // Eddie sees it, when the agent works for Eddie
    expect((await w.out('read-file', { file: foreign, person: EDDIE })).name).toBe('secret.txt')
  })
  test('that belongs to nobody any more, and one whose people we may not see', async () => {
    await w.tell('shared_drive', { name: 'Finance', by: 'eddie', members: { mia: 'reader' } })
    const ours = await put('Rules.txt', { in: 'Finance' })
    expect(await w.out('read-file-facts', { file: ours })).toMatchObject({ owner: null, ownerName: null, reach: 'unknown', people: [] })
    const lost = await put('lost.txt', { nowhere: true })
    expect(await w.out('read-file-facts', { file: lost })).toMatchObject({ folder: null, owner: MIA })
  })
})

describe('who has a file', () => {
  test('with the link is everybody, and that is not the company', async () => {
    const file = await put('Price list.txt')
    expect((await w.out('read-file-facts', { file })).reach).toBe('people')
    await w.tell('share_file', { file, with: 'domain' })
    expect((await w.out('read-file-facts', { file })).reach).toBe('a_company')
    await w.tell('share_file', { file, with: 'anyone' })
    const facts = await w.out('read-file-facts', { file })
    expect([facts.reach, facts.people.map((one: any) => one.who).sort()]).toEqual(['everybody_with_the_link', ['acme.test', 'everybody with the link', MIA]])
  })
})

describe('sharing', () => {
  beforeEach(() => { w.settings.only = { 'share-file': { mail: ['acme.test', 'fabrikam.test', 'northwind.test'] }, 'share-file-with-company': { domain: ['acme.test'] } } })
  test('with a person: once, they are told, and it can be taken back', async () => {
    const file = await put('Plan.txt')
    const { output } = await w.done('share-file', { file, mail: EDDIE, may: 'comment', message: 'Please read' })
    expect(await mailsOf(EDDIE)).toBe(1)
    expect((await w.out('read-file', { file, person: EDDIE })).name).toBe('Plan.txt')
    const again = await w.done('share-file', { file, mail: 'Editor@Acme.test', may: 'read' })
    expect([again.output, again.notes]).toEqual([{ file }, ['They had this right before, so nothing was changed.']])
    expect(await w.ask('share-file', { file, mail: EDDIE, may: 'change' })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('They may only comment it so far.') })
    await w.done('unshare-file', output as JsonObject)
    expect((await w.ask('read-file', { file, person: EDDIE })).kind).toBe('refused')
    expect((await w.done('unshare-file', output as JsonObject)).notes).toEqual(['This right was not there any more.'])
    expect(await w.ask('unshare-file', { file, mail: EDDIE })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('no right of their own') })
    expect(await w.ask('share-file', { file, mail: 'not an address', may: 'read' })).toMatchObject({ kind: 'not_sent' })
  })
  test('with the address of a group reaches everybody in it', async () => {
    const file = await put('Plan.txt')
    await w.done('share-file', { file, mail: GROUP, may: 'change' })
    expect((await named('Plan.txt'))[0].permissions.map((one: any) => [one.type, one.role]).sort()).toEqual([['group', 'writer'], ['user', 'owner']])
    expect((await w.out('read-file', { file, person: EDDIE })).name).toBe('Plan.txt')
  })
  test('that worked although the mail about it did not go out', async () => {
    await w.tell('drive_policy', { mails: false })
    const file = await put('Plan.txt')
    const { output, notes } = await w.done('share-file', { file, mail: EDDIE, may: 'read' })
    expect([(output as any).permission.length > 0, notes]).toEqual([true, ['The right is given, but Drive could not send its mail about it.']])
    expect((await named('Plan.txt'))[0].permissions.length).toBe(2)
  })
  test('with the company is not sharing with everybody', async () => {
    const file = await put('Plan.txt')
    await w.done('share-file-with-company', { file, domain: 'acme.test', may: 'read' })
    expect(await w.out('read-file-facts', { file })).toMatchObject({ reach: 'a_company' })
    // whoever has the link; a search does not find it
    expect(await w.out('find-files', { name: 'Plan', person: EDDIE })).toEqual([])
    expect((await w.out('read-file', { file, person: EDDIE })).name).toBe('Plan.txt')
  })
  test('that the administrator of Google forbids is a refusal, and nobody has it', async () => {
    await w.tell('drive_policy', { outside: false })
    const file = await put('Plan.txt')
    expect(await w.ask('share-file', { file, mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect((await named('Plan.txt'))[0].permissions.length).toBe(1)
    await w.tell('shared_drive', { name: 'Closed', by: 'mia', restrictions: { domainUsersOnly: true } })
    await w.tell('drive_policy', { outside: true })
    expect(await w.ask('share-file', { file: await put('Closed.txt', { in: 'Closed' }), mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', message: expect.stringContaining('only allows sharing with people of the domain') })
    // and to somebody of a company that the settings do not name, nothing is even asked
    w.asked.length = 0
    expect(await w.ask('share-file', { file, mail: 'gina@example.test', may: 'read' })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect(w.asked).toEqual([])
  })
  test('is one right after a broken line, wherever it broke', async () => {
    let file = ''
    const runs = await w.broken('share-file', async () => ({ file: (file = await put('Plan.txt')), mail: EDDIE, may: 'read' }), async (output, where) => {
      expect([where, (await named('Plan.txt'))[0].permissions.length, await mailsOf(EDDIE)]).toEqual([where, 2, 1])
      expect(output).toEqual({ file, permission: expect.any(String) })
    })
    expect(runs).toBeGreaterThanOrEqual(4)
  }, 60_000)
})

describe('making', () => {
  test('a folder and a file in it, and the same name only when somebody says so', async () => {
    const folder = await w.out('make-folder', { name: 'New\nfolder ' })
    expect(folder).toMatchObject({ name: 'New folder', kind: 'folder', owner: MIA })
    const content = w.file(`Größe "2".pdf`, '%PDF-1.7 x')
    const made = await w.out('put-file', { content, folder: folder.file })
    expect(made).toMatchObject({ name: `Größe "2".pdf`, type: 'application/pdf', size: 10, folder: folder.file })
    expect(await w.ask('put-file', { content, folder: folder.file })).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('has something with the name') })
    const both = await w.out('put-file', { content, folder: folder.file, sameName: 'keep_both' })
    expect(both.file).not.toBe(made.file)
    expect((await w.done('put-file', { content, folder: folder.file, name: 'other.pdf' })).output).toMatchObject({ name: 'other.pdf' })
    expect((await w.ask('make-folder', { name: ' \n ' })).kind).toBe('not_sent')
    expect((await w.ask('make-folder', { name: 'x', folder: 'gone' })).kind).toBe('refused')
  })
  test('in a shared drive belongs to the drive, and a reader cannot', async () => {
    const { id } = await w.tell('shared_drive', { name: 'Finance', by: 'eddie', members: { mia: 'writer', adam: 'reader' } })
    expect(await w.out('put-file', { content: w.file('a.txt', 'x', 'text/plain'), folder: id })).toMatchObject({ owner: null, drive: id, folder: id })
    expect(await w.ask('put-file', { content: w.file('b.txt', 'x', 'text/plain'), folder: id, person: ADAM })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
  test('a file of no bytes, and one of many parts of which Drive takes only a piece at a time', async () => {
    expect(await w.out('put-file', { content: w.file('empty.txt', '', 'text/plain') })).toMatchObject({ size: 0 })
    const data = new Uint8Array(17 * 1024 * 1024 + 5).map((_, at) => at % 251)
    w.asked.length = 0
    const { file } = await w.out('put-file', { content: w.file('large.bin', data, 'application/octet-stream') })
    expect(w.asked.filter((one) => one.startsWith('PUT')).length).toBe(3)
    expect(Buffer.compare(bytesOf(await w.done('read-file', { file })), data)).toBe(0)
  }, 30_000)
  test.each(['make-folder', 'put-file'])('%s: one is there after a broken line, wherever it broke', async (action) => {
    const large = new Uint8Array(9 * 1024 * 1024)
    const runs = await w.broken(action, async (): Promise<JsonObject> => (action === 'put-file' ? { content: w.file('large.bin', large) } : { name: 'large.bin' }), async (output, where) => {
      const all = await named('large.bin')
      expect([where, all.map((one) => one.id)]).toEqual([where, [output.file]])
      if (action === 'put-file') expect(Number(all[0].size)).toBe(large.length)
    })
    expect(runs).toBeGreaterThanOrEqual(action === 'put-file' ? 10 : 6)
  }, 120_000)
  test('what was made goes to the bin and comes back', async () => {
    const { output } = await w.done('make-folder', { name: 'Mistake' })
    expect(await w.out('trash-file', { file: (output as any).file })).toEqual({ file: (output as any).file, name: 'Mistake' })
    expect((await named('Mistake'))[0].trashed).toBeTrue()
    expect(await w.out('find-files', { name: 'Mistake' })).toEqual([])
    await w.done('restore-file', { file: (output as any).file })
    expect((await named('Mistake'))[0].trashed).toBeFalse()
    // only its owner may
    const foreign = await put('Eddie.txt', { in: 'eddie' })
    await w.tell('share_file', { file: foreign, with: 'mia', role: 'writer' })
    expect(await w.ask('trash-file', { file: foreign })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
})

describe('Drive says no', () => {
  beforeEach(() => { w.settings.only = { 'share-file': { mail: ['acme.test'] } } })
  test.each([
    ['domainPolicy', 'find-files', 'refused'], ['dailyLimitExceeded', 'find-files', 'refused'], ['storageQuotaExceeded', 'put-file', 'refused'], ['activeItemCreationLimitExceeded', 'make-folder', 'refused'],
    ['numChildrenInNonRootLimitExceeded', 'make-folder', 'refused'], ['teamDriveFileLimitExceeded', 'make-folder', 'refused'], ['sharingRateLimitExceeded', 'share-file', 'refused'],
  ])('%s when it is asked to %s', async (reason, action, kind) => {
    const inputs: Record<string, () => Promise<JsonObject>> = { 'find-files': async () => ({}), 'put-file': async () => ({ content: w.file('a.txt', 'x') }), 'make-folder': async () => ({ name: 'x' }), 'share-file': async () => ({ file: await put('Plan.txt'), mail: EDDIE, may: 'read' }) }
    const input = await inputs[action]!()
    await w.tell('drive_refuses', { reason, times: 9 })
    const outcome = await w.ask(action, input) as any
    expect([outcome.kind, outcome.message.length > 20, outcome.code]).toEqual([kind, true, expect.stringMatching(/^(not_allowed|day_used_up|server_refused|too_many_calls|full)$/)])
  })
  test('too many at once: it waits and goes on', async () => {
    await w.tell('drive_refuses', { reason: 'rateLimitExceeded' })
    expect(await w.out('make-folder', { name: 'Later' })).toMatchObject({ name: 'Later' })
    expect((await named('Later')).length).toBe(1)
  }, 30_000)
})
