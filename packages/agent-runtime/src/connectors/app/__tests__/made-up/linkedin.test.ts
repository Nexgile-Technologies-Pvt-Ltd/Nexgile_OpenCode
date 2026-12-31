/** LinkedIn against its made-up copy: a post that is written exactly as it was shown, comments that are answered once, and what LinkedIn does not let everybody do (APP-1, #2146). */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { DEV_LINKEDIN, linkedInPage, linkedInPerson, linkedInToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject, ToolCall } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const [OURS, LAMPS, THEIRS] = [linkedInPage('fabrikam'), linkedInPage('outdoor'), linkedInPage('northwind')]
const KIM = linkedInPerson('kim@kunde.test')
const DAY = 24 * 60 * MINUTE
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const files = (all: Record<string, [type: string, bytes: Uint8Array]>) => ({
  files: new Map(Object.entries(all).map(([id, [mediaType, bytes]]) => [id, { id, name: id, mediaType, size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'), read: () => (async function* () { yield new Uint8Array(bytes) })() }])),
}) as unknown as JsonObject
const LAMP = files({ 'lamp.png': ['image/png', PNG] })

describe('LinkedIn', () => {
  const world = madeUpWorld({ app: 'linkedin', service: 'linkedin', signIn: { area: { client_id: DEV_LINKEDIN.clientId } }, secretOf: linkedInToken, person: 'mia' })
  const { done, write, call, notRead, notDone, lost, later, state } = world
  const read: (action: string, input: JsonObject) => Promise<any> = world.read
  const does = (command: string, input: JsonObject = {}) => world.apps.do('linkedin', command, input)
  const post = (begins: string) => state().posts.find((one: any) => one.text.startsWith(begins))
  const news = () => post('Our new lamp')
  const newest = () => state().posts.at(-1)
  const [now, before] = [(id: string) => post('Our new lamp').comments.find((one: any) => one.comment === id), () => state().posts.length]
  /** What a person sees before saying yes. */
  const shown = async (action: string, input: JsonObject, more: JsonObject = {}): Promise<any> => {
    const outcome: any = await world.connector.shows!(call(action, input, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return outcome.output
  }

  describe('pages', () => {
    test('those on which the account has a role, once each, and none where the role was only asked for or is over', async () => {
      expect(await read('find-pages-i-look-after', {})).toEqual([
        { page: OURS, name: 'Fabrikam', roles: ['administrator', 'recruiter'], link: 'https://www.linkedin.com/company/fabrikam/' },
        { page: LAMPS, name: 'Fabrikam Outdoor', roles: ['content_administrator'], link: 'https://www.linkedin.com/showcase/fabrikam-outdoor/' },
      ])
      world.as('nora')
      expect(await read('find-pages-i-look-after', {})).toEqual([])
      world.as('olivia')
      expect(await read('find-pages-i-look-after', { role: 'administrator' })).toHaveLength(3)
      expect(await read('find-pages-i-look-after', { role: 'curator' })).toEqual([])
    })
    test('a company by the address of its page, by the end of it, and by its number, with both of its names', async () => {
      const found = await read('read-company', { company: 'https://de.linkedin.com/company/Northwind-Lamps/posts/?feedView=all', withFollowers: true })
      expect(found).toMatchObject({ page: THEIRS, name: 'Northwind Lamps', otherNames: ['Nordwind Leuchten'], kind: 'company', website: 'https://northwind.test', followers: 12_345, link: 'https://www.linkedin.com/company/northwind-lamps/' })
      expect(found.places).toEqual([{ street: 'Industriestraße 12', postalCode: '53721', town: 'Siegburg', country: 'DE', isMain: true }, { town: 'Dublin', country: 'IE', isMain: false }])
      for (const company of ['northwind-lamps', THEIRS, `urn:li:organization:${THEIRS}`]) expect(await read('read-company', { company })).toMatchObject({ page: THEIRS, name: 'Northwind Lamps' })
      // what a page says about itself, LinkedIn tells only those who look after it
      expect([(await read('read-company', { company: THEIRS })).about, (await read('read-company', { company: OURS })).about]).toEqual([undefined, 'Lamps and tables that are repaired and not thrown away.'])
      expect((await read('read-company', { company: OURS })).places[0]).toMatchObject({ town: 'Köln', isMain: true })
    })
    test('LinkedIn does not find a company by its name, and says so before it is asked', async () => {
      await notRead('read-company', { company: 'Northwind Lamps' }, /only by the address of its page/)
      await notRead('read-company', { company: 'nobody-at-all' }, /no page of a company with this address/)
      await notRead('read-company', { company: '99999999' }, /./, 'not_found')
    })

    test('the numbers of a page for some days are the sum of these days, the first and the last one too', async () => {
      const numbers = (from: string, to: string) => read('read-numbers-of-page', { page: OURS, from, to })
      const [all, ...parts] = [await numbers('2027-03-20', '2027-03-22'), await numbers('2027-03-20', '2027-03-20'), await numbers('2027-03-21', '2027-03-21'), await numbers('2027-03-22', '2027-03-22')]
      for (const name of ['newFollowers', 'views', 'impressions', 'seenBy', 'clicks', 'likes']) expect({ name, sum: parts.reduce((sum, one) => sum + one[name], 0) }).toEqual({ name, sum: all[name] })
      expect(all).toMatchObject({ page: OURS, followers: 4_812 })
      expect([all.impressions > 0, all.views > 0]).toEqual([true, true])
    })
    test('since the beginning, with the last posts, each with its own numbers and its text as people read it', async () => {
      const { posts, ...all } = await read('read-numbers-of-page', { page: OURS, posts: 50 })
      expect(all).toMatchObject({ followers: 4_812, views: 1_696, likes: 4, comments: 3 })
      expect(all.newFollowers).toBeUndefined()
      expect(posts).toHaveLength(12)
      expect(posts[0]).toMatchObject({ post: news().post, text: 'Our new lamp is here. It can be repaired by hand!', impressions: 530, likes: 4, comments: 3, shares: 2 })
      expect(posts[1]).toMatchObject({ text: 'We repair lamps (all makes) for #Repair days. With Fabrikam Outdoor.', impressions: 1_204 })
      expect(posts.map((one: any) => one.writtenAt)).toEqual(posts.map((one: any) => one.writtenAt).toSorted().reverse())
    })
    test('days that LinkedIn does not know, and a page that somebody else administers', async () => {
      const of = (more: JsonObject) => ({ page: OURS, ...more }) as JsonObject
      await notRead('read-numbers-of-page', of({ from: '2026-01-01' }), /for one year/)
      await notRead('read-numbers-of-page', of({ from: '2027-03-20', to: '2027-03-19' }), /after "to"/)
      await notRead('read-numbers-of-page', of({ to: '2027-03-19' }), /Say in "from"/)
      await notRead('read-numbers-of-page', of({ from: '2027-04-20', to: '2027-04-21' }), /has not begun/)
      for (const page of [LAMPS, THEIRS]) await notRead('read-numbers-of-page', { page }, /Read the pages that you look after and their numbers/, 'not_allowed')
      await notRead('read-numbers-of-page', { page: 'fabrikam' }, /named by its number/)
    })
  })

  describe('a post', () => {
    const SIGNS = 'Repair (all makes) *today* @Köln_Süd <b> [x] {y} a|b ~ C:\\lamps #1 & 50% #Repair_Day „ü“ 🎉\n\n- one\n- two'

    test('is shown as it will look, and written exactly so, with every sign that LinkedIn would read as one of its own', async () => {
      const input = { page: OURS, text: SIGNS, names: [] }
      const agreed = await shown('write-post', input)
      expect(agreed).toMatchObject({ as: { name: 'Fabrikam', handle: 'linkedin.com/company/fabrikam' }, facts: [{ kind: 'seen_by', value: 'Everybody' }] })
      expect(agreed.parts[0].text).toBe(SIGNS)
      expect(newest().text).not.toBe(SIGNS)
      const { post: made, link } = await done('write-post', input, { agreed })
      expect(link).toBe(`https://www.linkedin.com/feed/update/${made}/`)
      expect(newest()).toMatchObject({ post: made, by: 'fabrikam', text: SIGNS, tags: ['Repair_Day'], seenBy: 'PUBLIC', content: null, stays: false })
      // and it comes back as it was written
      expect((await read('read-numbers-of-page', { page: OURS, posts: 1 })).posts[0].text).toBe(SIGNS)
    })
    test('names in it lead to a page or a person, when they are written as they are called', async () => {
      await done('write-post', { page: OURS, text: 'Thanks to Fabrikam Outdoor and Kim (Kunde)', names: [{ name: 'Fabrikam Outdoor', of: LAMPS }, { name: 'Kim', of: KIM }] })
      expect(newest()).toMatchObject({ text: 'Thanks to Fabrikam Outdoor and Kim (Kunde)', names: ['outdoor', 'kim'] })
      // a name behind "#", and one inside of a longer one: each place in the text is one thing only, and no word is there twice
      later(MINUTE)
      await done('write-post', { page: OURS, text: 'New: #Outdoor of Fabrikam Outdoor', names: [{ name: 'Fabrikam Outdoor', of: LAMPS }, { name: 'Outdoor', of: LAMPS }, { name: 'Fabrikam', of: OURS }] })
      expect(newest()).toMatchObject({ text: 'New: #Outdoor of Fabrikam Outdoor', names: ['outdoor'] })
      await notDone('write-post', { page: OURS, text: 'Thanks to Kim', names: [{ name: 'Otto', of: KIM }] }, /does not stand in the text/)
    })
    test('3,000 signs are possible, also when each of them is a bracket, and one more is not', async () => {
      await done('write-post', { page: OURS, text: '('.repeat(3_000) })
      expect(newest().text).toHaveLength(3_000)
      await notDone('write-post', { page: OURS, text: 'a'.repeat(3_001) }, /3,?000|long/)
    })
    test('with a link, a picture or a document, and with one of them only', async () => {
      const link = { link: 'https://fabrikam.test/repair?a=1&b=2', linkTitle: 'Repair days' }
      const agreed = await shown('write-post', { page: OURS, text: 'Come', ...link, linkText: 'On Friday', linkPicture: 'lamp.png' }, LAMP)
      expect(agreed.parts).toMatchObject([{ text: 'Come' }, { title: 'Repair days', text: 'On Friday\nhttps://fabrikam.test/repair?a=1&b=2', files: ['lamp.png'] }])
      expect((await shown('write-post', { page: OURS, text: 'Come', ...link })).parts[1]).toEqual({ title: 'Repair days', text: link.link })
      // nobody has said yes, so LinkedIn has no file of ours
      expect(state().files).toEqual([])
      await done('write-post', { page: OURS, text: 'Come', ...link, linkText: 'On Friday', linkPicture: 'lamp.png' }, { ...LAMP, agreed })
      expect(newest().content).toEqual({ article: { source: link.link, title: 'Repair days', description: 'On Friday', thumbnail: state().files[0].urn } })
      later(MINUTE)
      const untold = { page: OURS, text: 'Look', picture: 'lamp.png' }
      const pictured = { ...untold, pictureText: 'A lamp' }
      expect((await shown('write-post', pictured, LAMP)).parts).toMatchObject([{ text: 'Look', files: ['lamp.png'], described: ['A lamp'] }])
      // without the words the person is told so before a yes
      expect((await shown('write-post', untold, LAMP)).parts).toMatchObject([{ described: [null] }])
      await done('write-post', pictured, LAMP)
      expect(newest().content).toEqual({ media: { id: state().files[1].urn, altText: 'A lamp' } })
      later(MINUTE)
      const paper = files({ 'plan.pdf': ['application/pdf', Buffer.from('%PDF-1.7')] })
      await done('write-post', { page: OURS, text: 'Read', document: 'plan.pdf' }, paper)
      expect(newest()).toMatchObject({ post: expect.stringMatching(/^urn:li:ugcPost:/), content: { media: { title: 'plan.pdf' } } })
      expect(state().files.map(({ bytes }: any) => bytes)).toEqual([PNG.length, PNG.length, 8])
      for (const [more, words] of [[{ ...link, picture: 'lamp.png' }, /only one of the three/], [{ link: link.link }, /does not read the title/], [{ linkTitle: 'x' }, /need the link/], [{ pictureText: 'x' }, /there is none/], [{ documentTitle: 'x' }, /there is none/], [{ document: 'lamp.png' }, /PDF, Word or PowerPoint/]] as const) await notDone('write-post', { page: OURS, text: 'No', ...more }, words, 'bad_input', LAMP)
      await notDone('write-post', { page: OURS, text: 'No', picture: 'plan.pdf' }, /JPG, PNG or GIF/, 'bad_input', paper)
      await notDone('write-post', { page: OURS, text: 'No', picture: 'large.png' }, /"large.png" has more than 20 MB/, 'bad_input', files({ 'large.png': ['image/png', Buffer.concat([PNG, Buffer.alloc(20 * 1024 * 1024)])] }))
    })
    test('a file that LinkedIn cannot read ends it before anybody sees a post', async () => {
      const [posts, broken] = [before(), files({ 'lamp.png': ['image/png', Buffer.from('no picture')] })]
      expect(await write('write-post', { page: OURS, text: 'Look', picture: 'lamp.png' }, broken)).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('cannot read this file, so nothing was posted') })
      expect(before()).toBe(posts)
    })
    test('a file on which LinkedIn works for long: nothing was posted, and it begins once more after a pause', async () => {
      await does('reads_files_for', { seconds: 60 })
      const count = before()
      expect(await write('write-post', { page: OURS, text: 'Look', picture: 'lamp.png' }, LAMP)).toMatchObject({ kind: 'not_sent', code: 'too_many_calls', message: 'LinkedIn is still reading the file, so nothing was posted yet.' })
      expect(before()).toBe(count)
      await does('reads_files_for', { seconds: 0 })
      await done('write-post', { page: OURS, text: 'Look', picture: 'lamp.png' }, LAMP)
      expect([before(), newest().text]).toEqual([count + 1, 'Look'])
    }, 20_000)
    test('in the own name, for everybody or for the contacts, also when the program may do nothing but that', async () => {
      await does('let_in', { scopes: ['r_basicprofile', 'w_member_social'] })
      expect(await shown('write-post', { text: 'Mine', seenBy: 'my_contacts' })).toMatchObject({ as: { name: 'Mia Member', handle: 'linkedin.com/in/mia-member' }, facts: [{ kind: 'seen_by', value: 'Your contacts' }] })
      await done('write-post', { text: 'Mine', seenBy: 'my_contacts', cannotBePassedOn: true, picture: 'lamp.png' }, LAMP)
      expect(newest()).toMatchObject({ by: 'mia', seenBy: 'CONNECTIONS', stays: true })
      await notDone('write-post', { page: OURS, text: 'No', seenBy: 'my_contacts' }, /page is for everybody/)
      // LinkedIn has not let the program write for pages
      await notDone('write-post', { page: OURS, text: 'No' }, /LinkedIn has to let your app in before that: https:\/\/learn\.microsoft\.com\/.*increasing-access/, 'not_allowed')
    })
    test('only for a page on which the account has a role that is enough', async () => {
      await done('write-post', { page: LAMPS, text: 'For gardens' })
      expect(newest()).toMatchObject({ by: 'outdoor' })
      await notDone('write-post', { page: THEIRS, text: 'No' }, /Write posts for your pages/, 'not_allowed')
      world.as('victor')
      await notDone('write-post', { page: OURS, text: 'No' }, /Write posts for your pages/, 'not_allowed')
    })
    test('what the own account has done, no program can see afterwards, so nobody asks the check of a package for it', () => {
      const comment = 'urn:li:comment:(urn:li:activity:1,2)'
      for (const [action, input] of [['write-post', { text: 'x' }], ['change-post', { post: 'urn:li:share:1', text: 'x' }], ['delete-post', { post: 'urn:li:share:1' }], ['answer-comment', { comment, text: 'x' }], ['delete-comment', { comment }]] as Array<[string, JsonObject]>) {
        const { operation } = call(action, input) as ToolCall
        expect([action, world.connector.leavesNoTrace!(operation, input), world.connector.leavesNoTrace!(operation, { ...input, page: OURS })]).toEqual([action, true, false])
        // the page can stand in the package, and then nobody gives it
        expect(world.connector.leavesNoTrace!({ ...operation, values: { page: OURS } }, input)).toBe(false)
        expect(world.connector.leavesNoTrace!({ ...operation, values: { page: '${input.whose}' } }, input)).toBe(true)
        expect(world.connector.leavesNoTrace!({ ...operation, values: { page: '${input.whose}' } }, { ...input, whose: OURS })).toBe(false)
      }
      expect(world.connector.leavesNoTrace!((call('read-comments', {}) as ToolCall).operation, {})).toBe(false)
    })
    test('the same post again is refused by LinkedIn itself', async () => {
      await done('write-post', { page: OURS, text: 'Once' })
      await notDone('write-post', { page: OURS, text: 'Once' }, /duplicate/, 'server_refused')
    })

    test('a lost answer: the post of a page is found by its words, and it is there once', async () => {
      const count = before()
      const { found, again } = await lost('write-post', { page: OURS, text: SIGNS }, { method: 'POST', path: '/rest/posts' })
      const there = { kind: 'found', times: 1, output: { post: newest().post, link: expect.stringContaining(newest().post) } }
      expect(found).toMatchObject(there)
      later(3 * MINUTE)
      expect(await again()).toMatchObject(there)
      expect(before()).toBe(count + 1)
    })
    test('one that never arrived is not there, and an older one with the same words is another one', async () => {
      await done('write-post', { page: OURS, text: 'Good morning' })
      later(DAY)
      world.apps.fault({ fault: 'error_500', service: 'linkedin', method: 'POST', path: '/rest/posts' })
      const wants = call('write-post', { page: OURS, text: 'Good morning' })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      // the list may be behind
      expect(await world.connector.findWrite!(wants)).toMatchObject({ kind: 'not_known', cannotTell: true, message: expect.stringContaining('a minute') })
      later(3 * MINUTE)
      expect(await world.connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
    })
    test('a lost answer in the own name: LinkedIn shows the posts of a person to no program, so a person has to look', async () => {
      const { again } = await lost('write-post', { text: 'Mine' }, { method: 'POST', path: '/rest/posts' })
      later(3 * MINUTE)
      expect(await again()).toMatchObject({ kind: 'not_known', cannotTell: true, message: expect.stringContaining('Look at your own posts on LinkedIn') })
    })

    test('its text changes, and the person sees the old one before', async () => {
      const input = { page: OURS, post: `https://www.linkedin.com/feed/update/${news().post}/?utm=1`, text: 'Our new lamp (B-60) is here' }
      const agreed = await shown('change-post', input)
      expect(agreed).toMatchObject({ as: { name: 'Fabrikam' }, parts: [{ text: input.text }], facts: [{ kind: 'takes', value: 'Our new lamp is here. It can be repaired by hand!' }, { kind: 'stands_in' }, { kind: 'seen_by', value: 'Everybody' }] })
      await done('change-post', input, { agreed })
      expect(news()).toMatchObject({ text: input.text, isEdited: true })
      await notDone('change-post', input, /has this text already/)
      await notDone('change-post', { ...input, post: news().activity, text: 'x' }, /only by its own number/)
      await notDone('change-post', { ...input, page: LAMPS, text: 'x' }, /not one of the page/)
      await notDone('change-post', { post: news().post, text: 'x' }, /name the page in "page"/)
      await notDone('change-post', { ...input, post: 'our lamp' }, /named by its number/)
    })
    test('of somebody else, it neither changes nor goes', async () => {
      const others = post('Of somebody else')
      await notDone('change-post', { page: OURS, post: others.post, text: 'x' }, /not one of this page/)
      await notDone('delete-post', { page: OURS, post: others.post }, /not one of this page/)
      world.as('eddie')
      await notDone('delete-post', { post: post('My own words').post }, /./, 'not_allowed')
      await notDone('delete-post', { page: OURS, post: 'urn:li:share:12' }, /./, 'not_found')
    })
    test('it goes, with a look at what goes, and a second try is no trouble', async () => {
      const input = { page: OURS, post: news().post }
      expect(await shown('delete-post', input)).toMatchObject({ as: { name: 'Fabrikam' }, parts: [{ text: 'Our new lamp is here. It can be repaired by hand!' }], facts: [{ kind: 'stands_in' }] })
      world.apps.fault({ fault: 'lost_answer', service: 'linkedin', method: 'DELETE' })
      const wants = call('delete-post', input)
      expect((await world.connector.write(wants)).kind).toBe('done')
      expect(news()).toBeUndefined()
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { post: input.post } })
      // one of the own name is shown without its words, because LinkedIn gives them to no program
      const mine = post('My own words').post
      expect((await shown('delete-post', { post: mine })).parts[0].text).toBeUndefined()
      await done('delete-post', { post: mine })
      expect(post('My own words')).toBeUndefined()
    })
    for (const action of ['change-post', 'delete-post'] as const) test(`${action} that LinkedIn does twice does no harm`, async () => {
      world.apps.fault({ fault: 'twice', service: 'linkedin', method: action === 'change-post' ? 'POST' : 'DELETE' })
      await done(action, { page: OURS, post: news().post, ...(action === 'change-post' && { text: 'New' }) })
      expect(state().posts.filter((one: any) => one.text === 'New')).toHaveLength(action === 'change-post' ? 1 : 0)
    })
  })

  describe('comments and reactions', () => {
    test('the comments on a post, page after page, and the answers to one of them', async () => {
      const [first, second, picture] = news().comments
      world.apps.fault({ fault: 'small_pages', service: 'linkedin', times: 5 })
      const all = await read('read-comments', { post: news().post })
      expect(all).toMatchObject([
        { comment: first.comment, text: 'Can it be dimmed?', person: KIM, isEdited: false, likes: 2, hasPicture: false, writtenAt: '2027-03-29T09:00:00.000Z' },
        { comment: picture.comment, isEdited: true, hasPicture: true, link: `https://www.linkedin.com/feed/update/${news().activity}/?${new URLSearchParams({ commentUrn: picture.comment })}` },
      ])
      const answers = [{ text: 'I should like to know that too', answerTo: first.comment }]
      expect(await read('read-comments', { comment: first.comment })).toMatchObject(answers)
      // whoever has answered an answer looks for it there, and it stands below the first comment
      expect(await read('read-comments', { comment: second.comment })).toMatchObject(answers)
      await notRead('read-comments', {}, /Say on which post, in "post", or below which comment/)
      expect(await read('read-comments', { post: post('Lamp of the week').post })).toEqual([])
    })
    test('neither the words nor the names of people stay in the record, and the numbers do', async () => {
      const { leaves } = await world.answered('read-comments', { post: news().post })
      expect(leaves).toEqual({ system: 'LinkedIn', docs: 'https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements', hours: 48, stays: ['page', 'post', 'comment', 'person'] })
      expect((await world.answered('read-company', { company: THEIRS })).leaves).toMatchObject({ hours: 0 })
      expect((await world.answered('find-pages-i-look-after', {})).leaves).toMatchObject({ hours: 56 * 24 })
    })
    test('of a person, LinkedIn shows no comments, and of a page only to those who look after it', async () => {
      await notRead('read-comments', { post: post('My own words').post }, /Read comments and reactions on your pages/, 'not_allowed')
      world.as('eddie')
      await notRead('read-reactions', { post: news().post }, /./, 'not_allowed')
    })

    test('an answer to an answer stands below the first comment, for the page, and the person gets the way to what is answered', async () => {
      const [first, second] = news().comments
      const input = { page: OURS, comment: second.comment, text: 'Yes (with every switch) & more' }
      const agreed = await shown('answer-comment', input)
      expect(agreed).toMatchObject({ as: { name: 'Fabrikam' }, parts: [{ text: input.text }], facts: [{ kind: 'stands_in', value: expect.stringContaining('commentUrn=') }, { kind: 'seen_by', value: 'Everybody' }] })
      // what a member wrote may be kept for 48 hours, and a decision is kept longer
      expect(JSON.stringify(agreed)).not.toContain('I should like to know')
      const { comment } = await done('answer-comment', input, { agreed })
      expect(now(comment)).toEqual({ comment, by: 'fabrikam', text: input.text, below: first.comment })
      await notDone('answer-comment', { ...input, comment: '6636062862760562688' }, /named by its whole number/)
      await notDone('answer-comment', { ...input, text: 'a'.repeat(1_251) }, /1,?250|long/)
    })
    test('a lost answer is found by who said it and when, once, and nobody else who said the same counts', async () => {
      const [first] = news().comments
      await does('say', { post: news().post, text: 'Thanks', as: 'una', below: first.comment })
      const { found, again } = await lost('answer-comment', { page: OURS, comment: first.comment, text: 'Thanks' }, { method: 'POST' })
      const there = { kind: 'found', times: 1, output: { comment: news().comments.at(-1).comment } }
      expect(found).toMatchObject(there)
      later(3 * MINUTE)
      expect(await again()).toMatchObject(there)
    })
    test('LinkedIn may let nobody write more comments for a minute, and then nothing was written', async () => {
      const [first] = news().comments
      world.apps.fault({ fault: 'limit_429', service: 'linkedin', method: 'POST' })
      expect(await write('answer-comment', { page: OURS, comment: first.comment, text: 'Yes' })).toMatchObject({ code: 'too_many_calls' })
      expect(news().comments).toHaveLength(3)
    })
    test('an own comment goes again, and one of somebody else does not', async () => {
      const [first] = news().comments
      const { comment } = await done('answer-comment', { page: OURS, comment: first.comment, text: 'Yes' })
      const { comment: mine } = await done('answer-comment', { comment: first.comment, text: 'I have one' })
      expect(now(mine)).toMatchObject({ by: 'mia' })
      await notDone('delete-comment', { page: OURS, comment: first.comment }, /not one of the page/)
      await notDone('delete-comment', { comment }, /name the page in "page"/)
      expect(await shown('delete-comment', { page: OURS, comment })).toMatchObject({ parts: [{ text: 'Yes' }] })
      world.apps.fault({ fault: 'lost_answer', service: 'linkedin', method: 'DELETE' })
      const wants = call('delete-comment', { page: OURS, comment })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'done' })
      await done('delete-comment', { comment: mine })
      expect(news().comments).toHaveLength(3)
    })

    test('how many react in which way, and the newest ones', async () => {
      await does('react', { post: news().post, kind: 'MAYBE', as: 'percy' })
      const found = await read('read-reactions', { post: news().post, newest: 2 })
      expect(found).toMatchObject({ all: 5, comments: 3, newest: [{ kind: 'curious' }, { kind: 'celebrate', page: LAMPS }] })
      expect(Object.fromEntries(found.kinds.map(({ kind, count }: any) => [kind, count]))).toEqual({ like: 2, celebrate: 1, love: 1, curious: 1 })
      expect(await read('read-reactions', { post: news().comments[0].comment })).toMatchObject({ all: 2, comments: 1, kinds: [{ kind: 'like', count: 2 }] })
      expect(await read('read-reactions', { post: post('Lamp of the week').post })).toEqual({ all: 0, comments: 0, kinds: [], newest: [] })
    })

    test('a new comment starts a workflow, an answer of the page does not', async () => {
      const page = { page: OURS }
      expect(await world.entries('comment-came', page)).toEqual([])
      later(MINUTE)
      const { comment } = await does('say', { post: news().post, text: 'How much is it?' }) as { comment: string }
      await done('answer-comment', { ...page, comment, text: 'It is on our page.' })
      later(MINUTE)
      expect(await world.entries('comment-came', page)).toEqual([{ comment, post: news().activity, page: OURS, toldAt: '2027-03-31T09:01:00.000Z' }])
      later(30 * MINUTE)
      expect(await world.entries('comment-came', page)).toEqual([])
      expect(await world.happened('comment-came', { page: LAMPS })).toMatchObject({ ok: false, code: 'not_allowed' })
    })
  })

  describe('when LinkedIn does not play along', () => {
    test('the calls of a day are used up, and nobody asks again before midnight in Greenwich', async () => {
      await does('day_is_used_up')
      expect(await world.connector.read(call('read-company', { company: OURS }))).toMatchObject({ kind: 'refused', code: 'day_used_up' })
      expect(await world.connector.read(call('read-company', { company: OURS }))).toMatchObject({ kind: 'not_sent', code: 'day_used_up', message: expect.stringContaining('so it was not called') })
      later(DAY)
      world.as('mia')
      expect(await read('read-company', { company: OURS })).toMatchObject({ name: 'Fabrikam' })
    })
    test('half an answer is never "nobody has commented"', async () => {
      for (const [action, input] of [['read-comments', { post: news().post }], ['read-reactions', { post: news().post }], ['find-pages-i-look-after', {}], ['read-company', { company: 'northwind-lamps' }], ['read-numbers-of-page', { page: OURS }]] as Array<[string, JsonObject]>) {
        world.apps.fault({ fault: 'wrong_shape', service: 'linkedin' })
        expect({ action, outcome: await world.connector.read(call(action, input)) }).toMatchObject({ action, outcome: { code: 'bad_answer' } })
        world.apps.clearFaults()
      }
    })
    test('a sign-in that has ended says that somebody has to sign in', async () => {
      world.apps.fault({ fault: 'token_ended', service: 'linkedin' })
      expect(await world.connector.read(call('read-company', { company: OURS }))).toMatchObject({ kind: 'refused', code: 'sign_in_needed' })
    })
    test('a year after its version, LinkedIn answers no more, and says why', async () => {
      later(300 * DAY)
      expect(await world.connector.read(call('read-company', { company: OURS }))).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('Requested version 202611 is not active') })
    })
  })
})
