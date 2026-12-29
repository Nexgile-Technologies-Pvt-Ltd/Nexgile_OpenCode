/** Who may open a file or a folder at the made-up Dropbox: given once although answers get lost, only as far as somebody allowed it, and taken back alone. */
import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { dropboxWorld, EDDIE, GRACE, MIA, OTTO, VICTOR } from './dropbox-world.ts'

// a line that breaks is tried again after a pause
setDefaultTimeout(30_000)
const w = dropboxWorld()
const [FIRST, SECOND, MINE] = ['/Finance/Invoices/2026/4711.pdf', '/Finance/Invoices/2026/4712.pdf', '/Mia Member/Notes.txt']
const notSent = (message: string) => ({ kind: 'not_sent', message: expect.stringContaining(message) })

describe('sharing', () => {
  beforeEach(() => { w.settings.only = { 'share-file': { mail: ['acme.test', 'northwind.test'] } } })
  const rights = (path = MINE) => w.at(path)!.members.map(({ who, may }) => [who, may])
  const mailsTo = (who: string) => w.state().mails.filter(({ to }) => to === who).length
  test('gives a right to a file once and one mail, wherever the line breaks, and taking it back takes only that one', async () => {
    let last: JsonObject = {}
    await w.broken('share-file', async () => ({ file: MINE, mail: VICTOR, may: 'read' }), (output, where) => {
      expect([where, rights(), mailsTo(VICTOR), output.permission]).toEqual([where, [[VICTOR, 'viewer']], 1, VICTOR])
      last = output
    })
    await w.done('unshare-file', { file: last.file!, permission: last.permission! })
    expect(rights()).toEqual([])
    expect((await w.done('unshare-file', { file: last.file!, permission: last.permission! })).notes).toEqual(['This right was not there any more.'])
    expect(await w.ask('unshare-file', { file: MINE, mail: OTTO })).toMatchObject(notSent('no right of their own'))
    expect(await w.ask('unshare-file', { file: MINE })).toMatchObject(notSent('Say from whom'))
    for (const input of [{ permission: 'owner' }, { mail: MIA }] as JsonObject[]) expect(await w.ask('unshare-file', { file: MINE, ...input })).toMatchObject(notSent('the owner'))
    expect(await w.ask('unshare-file', { file: '/Mia Member/Contracts/Kunde GmbH.txt', mail: EDDIE })).toMatchObject(notSent('through a folder above'))
    const [{ permission }] = (await w.out('read-file-facts', { file: '/Finance' })).people
    expect(await w.ask('unshare-file', { file: '/Finance', permission })).toMatchObject(notSent('a group of the team'))
  })
  test('gives a right to a folder once, wherever the line breaks, also when Dropbox takes its time', async () => {
    const offers = '/Mia Member/Offers'
    const input = { file: offers, mail: OTTO, may: 'change' }
    await w.tell('folder', { path: offers })
    const { file, permission } = await w.out('share-file', input)
    expect([rights(offers), mailsTo(OTTO)]).toEqual([[[MIA, 'owner'], [OTTO, 'editor']], 1])
    await w.out('unshare-file', { file, permission })
    expect(rights(offers)).toEqual([[MIA, 'owner']])
    // it answers with the number of a job, and is asked how far that is
    const slowly = async () => {
      await w.tell('team', { slow: true })
      await w.tell('folder', { path: offers })
    }
    await w.broken('share-file', async () => {
      await slowly()
      return input
    }, (output, where) => expect([where, rights(offers), mailsTo(OTTO), output]).toEqual([where, [[MIA, 'owner'], [OTTO, 'editor']], 1, { file: w.idOf(offers), kind: 'folder', permission: OTTO }]))
    await w.broken('unshare-file', async () => {
      await slowly()
      const { file, permission } = await w.out('share-file', input)
      return { file, permission }
    }, (_, where) => expect([where, rights(offers)]).toEqual([where, [[MIA, 'owner']]]))
  }, 90_000)
  test('to a folder that somebody shares in the same moment is given all the same, and a job that went wrong is none that is done', async () => {
    const offers = '/Mia Member/Offers'
    await w.tell('folder', { path: offers })
    w.onTheWay(async ([, url], send) => {
      if (url.pathname.endsWith('/share_folder')) await w.tell('share', { item: offers, person: 'victor', may: 'viewer' })
      return send()
    })
    await w.done('share-file', { file: offers, mail: OTTO, may: 'read' })
    expect(rights(offers)).toEqual([[MIA, 'owner'], [VICTOR, 'viewer'], [OTTO, 'viewer']])
    const answering = (route: string, body: object) => w.onTheWay(async ([, url], send) => {
      const answer = await send()
      return url.pathname.endsWith(route) ? Response.json(body) : answer
    })
    answering('/check_remove_member_job_status', { '.tag': 'failed', failed: { '.tag': 'no_permission' } })
    await w.tell('team', { slow: true })
    expect(await w.ask('unshare-file', { file: offers, mail: OTTO })).toMatchObject({ kind: 'not_known', message: expect.stringContaining('no_permission') })
    // it takes longer than anybody waits
    answering('/check_remove_member_job_status', { '.tag': 'in_progress' })
    expect(await w.ask('unshare-file', { file: offers, mail: VICTOR })).toMatchObject({ kind: 'not_known', message: expect.stringContaining('still at it') })
    // nothing was given yet when the folder could not become a shared one
    await w.tell('folder', { path: '/Mia Member/Plans' })
    answering('/check_share_job_status', { '.tag': 'failed', failed: { '.tag': 'no_permission' } })
    expect(await w.ask('share-file', { file: '/Mia Member/Plans', mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused' })
  })
  test('is taken back once, wherever the line breaks', async () => {
    await w.broken('unshare-file', async () => {
      await w.done('share-file', { file: MINE, mail: VICTOR, may: 'read' })
      return { file: MINE, mail: VICTOR }
    }, (_, where) => expect([where, rights()]).toEqual([where, []]))
  })
  test('with somebody who had the right before changes nothing, and nobody can take that away with it', async () => {
    const contract = '/Mia Member/Contracts/Kunde GmbH.txt'
    const { output, notes } = await w.done('share-file', { file: contract, mail: EDDIE.toUpperCase(), may: 'read' })
    expect([output, notes]).toEqual([{ file: w.idOf(contract), kind: 'file' }, ['They had this right before, so nothing was changed.']])
    expect(await w.done('share-file', { file: contract, mail: MIA, may: 'change' })).toMatchObject({ notes: ['They had this right before, so nothing was changed.'] })
    await w.done('share-file', { file: contract, mail: VICTOR, may: 'read' })
    expect(await w.ask('share-file', { file: contract, mail: VICTOR, may: 'change' })).toMatchObject(notSent('They may only read it so far.'))
    // more than they have through the folder above
    await w.done('share-file', { file: contract, mail: EDDIE, may: 'change' })
    expect(rights(contract).sort()).toEqual([[EDDIE, 'editor'], [VICTOR, 'viewer']].sort())
    // somebody else gave them the right while nobody knew whether ours had arrived
    expect(await w.lost('share-file', { file: MINE, mail: VICTOR, may: 'read' }, () => w.tell('share', { item: MINE, person: 'victor', may: 'viewer' }), 'never arrives')).toMatchObject({ kind: 'done' })
    expect(rights()).toEqual([[VICTOR, 'viewer']])
  })
  test('goes only to the domains of the settings, and outside only when the team allows it', async () => {
    expect((await w.ask('share-file', { file: MINE, mail: 'x@evil.test', may: 'read' })).kind).toBe('not_sent')
    expect((await w.done('share-file', { file: MINE, mail: 'new@northwind.test', may: 'read' })).output).toMatchObject({ permission: 'new@northwind.test' })
    await w.tell('team', { outside: false })
    await w.tell('folder', { path: '/Mia Member/Offers' })
    expect(await w.ask('share-file', { file: MINE, mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused' })
    expect(await w.ask('share-file', { file: '/Mia Member/Offers', mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('cant_share_outside_team') })
    delete w.settings.only
    expect((await w.ask('share-file', { file: MINE, mail: VICTOR, may: 'read' })).kind).toBe('not_sent')
    expect([rights(), rights('/Mia Member/Offers')]).toEqual([[['new@northwind.test', 'viewer']], [[MIA, 'owner']]])
  })
  test('of a folder of the team, or of one that the account may only read, is refused', async () => {
    expect(await w.ask('share-file', { file: '/Finance', mail: OTTO, may: 'read' })).toMatchObject({ kind: 'refused' })
    w.as(EDDIE)
    expect(await w.ask('share-file', { file: w.idOf('/Mia Member/Contracts/Kunde GmbH.txt'), mail: VICTOR, may: 'read' })).toMatchObject({ kind: 'refused' })
    expect([mailsTo(OTTO), mailsTo(VICTOR)]).toEqual([0, 0])
  })
  const linksOf = (item: string) => w.state().links.filter((one) => one.item === item).map(({ audience }) => audience)
  test('with the company is a link that nobody outside can use, and that can be taken back', async () => {
    await w.broken('share-file-with-company', async () => ({ file: MINE }), (output, where) => expect([where, linksOf(MINE), output.permission]).toEqual([where, ['team'], output.link]))
    const again = await w.done('share-file-with-company', { file: MINE })
    expect([again.notes, (again.output as any).permission]).toEqual([['It has such a link already, so nothing was changed.'], undefined])
    await w.broken('unshare-file', async () => {
      const { file, permission } = await w.out('share-file-with-company', { file: MINE })
      return { file, permission }
    }, (_, where) => expect([where, linksOf(MINE)]).toEqual([where, []]))
    // the link of another file is not taken away with this one
    const { permission } = await w.out('share-file-with-company', { file: SECOND })
    expect(await w.done('unshare-file', { file: MINE, permission })).toMatchObject({ notes: ['This right was not there any more.'] })
    expect(linksOf(SECOND)).toEqual(['team'])
  })
  test('with the company opens a link that was for fewer people, and taking it back closes it again', async () => {
    const isClosedAgain = async ({ file, permission }: any, before: string, where = 'at once') => {
      expect([where, linksOf(SECOND)]).toEqual([where, ['team']])
      await w.done('unshare-file', { file, permission })
      expect([where, linksOf(SECOND)]).toEqual([where, [before]])
    }
    await w.tell('link', { item: SECOND, person: 'mia', audience: 'no_one' })
    await isClosedAgain(await w.out('share-file-with-company', { file: SECOND }), 'no_one')
    await w.broken('share-file-with-company', async () => {
      await w.tell('link', { item: SECOND, person: 'mia', audience: 'members' })
      return { file: SECOND }
    }, (output, where) => isClosedAgain(output, 'members', where))
  })
  test('with the company does not take a link for its own that somebody makes in the same moment', async () => {
    w.onTheWay(async ([, url], send) => {
      if (url.pathname.endsWith('/create_shared_link_with_settings')) await w.tell('link', { item: MINE, person: 'mia', audience: 'public' })
      return send()
    })
    expect(await w.ask('share-file-with-company', { file: MINE })).toMatchObject(notSent('Somebody has made a link to it in this moment'))
    expect(linksOf(MINE)).toEqual(['public'])
    // the list knows the link of the try before only a moment later
    let count = 0
    w.onTheWay(async ([, url], send) => {
      const answer = await send()
      if (url.pathname.endsWith('/create_shared_link_with_settings') && count++ === 0) throw new TypeError('The line broke.')
      return url.pathname.endsWith('/list_shared_links') && count === 1 ? Response.json({ links: [], has_more: false }) : answer
    })
    const { call, written } = w.callOf('share-file-with-company', { file: SECOND })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    const again = await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })
    expect([again.kind, (again as any).output?.permission, linksOf(SECOND)]).toEqual(['done', w.state().links.find(({ item }) => item === SECOND)!.url, ['team']])
  })
  test('with the company says when the settings of the team hold it to fewer, when more have it, and what only a person changes', async () => {
    await w.tell('team', { team_links: false })
    const held = await w.ask('share-file-with-company', { file: MINE })
    expect(held.kind === 'done' ? held.notes : [held.kind]).not.toEqual([])
    await w.tell('team', { team_links: true })
    await w.tell('link', { item: SECOND, person: 'mia', audience: 'public' })
    expect(await w.done('share-file-with-company', { file: SECOND })).toMatchObject({ notes: [expect.stringContaining('also outside the company')] })
    await w.tell('link', { item: FIRST, person: 'mia', audience: 'no_one', password: true })
    expect(await w.ask('share-file-with-company', { file: FIRST })).toMatchObject(notSent('a link with a password'))
    w.as(GRACE)
    await w.tell('put', { person: 'grace', path: '/Grace Globex Owner/Offer.txt', text: 'x' })
    expect(await w.ask('share-file-with-company', { file: '/Offer.txt' })).toMatchObject(notSent('belongs to no team'))
    expect([linksOf(SECOND), linksOf('/Grace Globex Owner/Offer.txt')]).toEqual([['public'], []])
  })
})
