import { about, type Here, missing, type Round } from '../round.ts'
import { always, has, TEXT } from './help.ts'

const [NUMBER, KEY, LINE] = [{ type: 'string', maxLength: 30 }, { type: 'string', maxLength: 255 }, { type: 'string', maxLength: 500 }] as const
/** The words that somebody marks to say something about them. */
const MARKED = 'bold'

/** Its versions, two of them beside each other, and the way back. */
async function versions({ read, change, name }: Here, page: any, first: any): Promise<void> {
  await read('list-versions', { page }, { has: about(page, (all: any[]) => all.some((one) => one.note === name('a note')) && all.filter(({ isNow }) => isNow).length === 1) })
  await read('read-version', { page, version: first }, { has: { title: name('a page'), text: (text: string) => text.includes('**bold**') } })
  await read('compare-versions', { page, version: first }, { has: { linesNew: 1, linesGone: 0, changes: (text: string) => text.includes('+ One more line.') } })
  await change('go-back-to-version', { page, version: first })
  await read('read-page', { page }, { has: { title: name('a page'), text: (text: string) => !text.includes('One more line.') } })
}

/** Closed to everybody but ourselves, and open again. */
async function doors({ account, read, change, part }: Here, page: any): Promise<void> {
  await part(async () => {
    await change('restrict-page', { page, mayOpen: [account.id] })
    await read('read-who-may-open', { page }, { has: { everybody: 'nothing', named: has('who', account.id) } })
    await change('open-page-again', { page })
    await read('read-who-may-open', { page }, { has: { everybody: 'change', named: [] } })
  })
}

/** A note at a word of the text: its answer, and in the cloud its end. */
async function notes({ system, read, change, start, person, part, name }: Here, space: any, page: any): Promise<void> {
  await part(async () => {
    // as it is called by now: what was to change its name before may not have been allowed
    const { title } = await read('read-page', { page })
    const words = {
      en: `Open the page "${title}", mark the word "${MARKED}" and write this comment about it: ${name('a note in the text')}`,
      de: `Öffnen Sie die Seite „${title}“, markieren Sie das Wort „${MARKED}“ und schreiben Sie dazu diesen Kommentar: ${name('a note in the text')}`,
    }
    // a data center lets no program mark words
    const { note } = system === 'confluence' ? await change('mark-words', { page, text: name('a note in the text') }) : await person('note', { words })
    await read('read-notes-in-text', { page }, { has: about(note, (all: any[]) => all.some((one) => one.comment === note && one.about === MARKED)) })
    await start('note-waits', { space, alsoOwn: true }, { comment: note }, { within: '2m' })
    const { comment } = await change('answer-note', { page, note, text: name('an answer to it') })
    await read('read-notes-in-text', { page }, { has: about(comment, (all: any[]) => all.some((one) => one.comment === comment && one.answers === note)) })
    if (system !== 'confluence') return
    await change('settle-note', { note })
    await read('read-notes-in-text', { page, alsoSettled: true }, { has: about(note, (all: any[]) => all.some((one) => one.comment === note && one.isResolved)) })
    await change('open-note-again', { note })
  })
}

async function posts({ read, make, change, start, name }: Here, space: any): Promise<void> {
  const { post } = await make('make-post', { space, title: name('a post'), text: 'A **bold** word.' })
  await start('post-made', { space, alsoOwn: true }, { post }, { within: '2m' })
  await change('change-post', { post, addText: 'One more line.' })
  await read('read-post', { post }, { has: { title: name('a post'), text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })
  await read('find-posts', { title: name('a post') }, { within: '2m', has: has('post', post) })
  await change('delete-post', { post })
  await change('restore-post', { post })
}

/** A space of our own, with two pages in it that change their places. */
async function ofSpace({ read, make, change, part, name, mark }: Here): Promise<void> {
  const { space } = await make('make-space', { space: `NX${mark.replace(/\D/g, '').slice(0, 8)}`, name: name('a space'), about: name('a text'), isPrivate: true })
  const { home } = await read('read-space', { space }, { has: { name: name('a space'), about: name('a text') } })
  await change('change-space', { space, about: name('another text') })
  await read('read-space', { space }, { has: { about: name('another text') } })
  await part(async () => {
    const [one, other] = [await change('make-page', { space, title: name('one of two'), below: home }), await change('make-page', { space, title: name('the other one'), below: home })]
    const { wasAt, wasPlace } = await change('move-page', { page: other.page, target: one.page })
    await read('list-pages-of-space', { space }, { has: about(other.page, (all: any[]) => all.some(({ page, parent }) => page === other.page && parent === one.page)) })
    await change('move-page-back', { page: other.page, wasAt, wasPlace })
    await read('read-page', { page: other.page }, { has: { parent: home } })
    const label = mark.toLowerCase().replaceAll(' ', '-')
    await change('add-labels', { page: one.page, labels: [label] })
    await read('list-labels-of-space', { space }, { within: '1m', has: about(one.page, (all: any[]) => all.some((found) => found.label === label)) })
    await read('find-by-label', { labels: [label], space: [space] }, { within: '2m', has: has('number', one.page) })
  })
}

/** Only for the cloud: a data center has neither for a program. */
async function copies({ read, make, pick, part, name }: Here, space: any, page: any): Promise<void> {
  await part(async () => {
    const { page: copy } = await make('copy-page', { page, title: name('a copy') })
    await read('read-page', { page: copy }, { has: { title: name('a copy') } })
  })
  await part(async () => {
    const { template, fields } = pick(await read('find-templates', {}), always, 'a template')
    const filled = Array.isArray(fields) ? fields.map((one: any) => ({ name: one.name, value: one.choices[0] ?? name('a field') })) : missing({ why: 'before', about: 'find-templates' })
    await make('make-page-from-template', { template, space, title: name('from a template'), fields: filled })
  })
}

/** Confluence Cloud. A space can be deleted only with a right that no agent needs, so a connection does not have it. */
export const confluence: Round = {
  back: {
    'make-page': ({ page }) => ['delete-page', { page }],
    'copy-page': ({ page }) => ['delete-page', { page }],
    'make-page-from-template': ({ page }) => ['delete-page', { page }],
    'make-post': ({ post }) => ['delete-post', { post }],
  },
  lasts: ['make-space'],
  there: {
    'read-version': ({ page }) => ({ page, version: '1' }),
    'compare-versions': ({ page }) => ({ page, version: '1' }),
    'find-by-label': ({ labels }) => (Array.isArray(labels) && labels.length > 0 ? { labels: [labels[0]] } : null),
  },
  tidies: {
    // https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-comment/#api-inline-comments-post
    'mark-words': {
      right: ['write:comment:confluence'], input: { type: 'object', properties: { page: NUMBER, text: LINE }, required: ['page', 'text'] }, output: { type: 'object', properties: { note: NUMBER }, required: ['note'] },
      request: { method: 'POST', path: '/api/v2/inline-comments', body: { pageId: '${input.page}', body: { representation: 'storage', value: '<p>${input.text}</p>' }, inlineCommentProperties: { textSelection: MARKED, textSelectionMatchCount: 1, textSelectionMatchIndex: 0 } } },
      answer: { fields: { note: 'id' } },
    },
  },
  async run(here) {
    const { system, read, make, change, start, choices, pick, part, name, file, mark } = here
    const { value: space } = pick(await choices('space'), always, 'a space')
    await read('find-spaces', {})
    await read('find-people', { words: 'a' })

    const { page, version } = await make('make-page', { space, title: name('a page'), text: '# A heading\n\nA **bold** word.' })
    await read('read-page', { page }, { has: { title: name('a page') } })
    await change('change-page', { page, title: name('a page, changed'), addText: 'One more line.', note: name('a note') })
    await read('read-page', { page }, { has: { title: name('a page, changed'), text: (text: string) => text.includes('**bold**') && text.includes('One more line.') } })
    await part(async () => {
      const label = mark.toLowerCase().replaceAll(' ', '-')
      await change('add-labels', { page, labels: [label] })
      await read('read-page', { page }, { has: { labels: (all: string[]) => all.includes(label) } })
      await change('remove-label', { page, label })
    })
    await part(async () => {
      const { comment } = await change('write-comment', { page, text: name('a comment') })
      await change('write-comment', { page, text: name('an answer'), answers: comment })
      await read('read-comments', { page }, { has: has('comment', comment) })
      await start('comment-written', { space, alsoOwn: true }, { comment }, { within: '2m' })
      await change('delete-comment', { comment })
    })
    await part(async () => {
      const added = await change('add-file', { page, file: file('Nexgile check.txt', TEXT, name('a file')) })
      await read('read-files', { page }, { has: has('file', added.file) })
      await read('read-file', { file: added.file }, { holds: name('a file') })
      await change('replace-file', { page, file: added.file, content: file('Nexgile check.txt', TEXT, name('another file')) })
      await read('read-file', { file: added.file }, { holds: name('another file') })
      await change('remove-file', { page, file: added.file })
    })
    await part(async () => {
      const below = await make('make-page', { space, title: name('a page below it'), below: page })
      await read('read-below', { page }, { has: has('page', below.page) })
      await change('delete-page', { page: below.page })
      await change('restore-page', { page: below.page })
    })
    await start('page-made', { space, alsoOwn: true }, { page }, { within: '2m' })
    await start('page-changed', { space, alsoOwn: true }, { page }, { within: '2m' })
    await read('find-pages', { title: name('a page, changed') }, { within: '2m', has: has('page', page) })

    await part(() => versions(here, page, version))
    await part(async () => {
      await change('write-property', { page, key: 'nexgile-check', value: name('a property') })
      await read('read-properties', { page, key: 'nexgile-check' }, { has: (all: any[]) => all.some((one) => one.value === name('a property')) })
      await change('put-property-back', { page, key: 'nexgile-check', before: null })
    })
    await doors(here, page)
    await notes(here, space, page)
    if (system === 'confluence') await copies(here, space, page)
    await part(() => posts(here, space))
    await part(() => ofSpace(here))
  },
}

/** Confluence on a server of the company, where whoever has made a space may delete it. */
export const confluenceDataCenter: Round = {
  ...confluence,
  back: { ...confluence.back, 'make-space': ({ space }) => ['remove-space', { space }], note: ({ note }) => ['delete-comment', { comment: note }] },
  lasts: [],
  // a page that the check has made is there when somebody writes a note at its text
  finds: {
    async note({ read, mark, seen }) {
      const found = []
      for (const { page } of await read('find-pages', { title: mark })) {
        for (const one of await read('read-notes-in-text', { page })) {
          if (seen.has(one.comment)) continue
          if (one.answers === null && one.text.includes(mark)) found.push({ note: one.comment })
          else seen.add(one.comment)
        }
      }
      return found
    },
  },
  tidies: {
    // https://developer.atlassian.com/server/confluence/rest/v10223/api-group-space/#api-rest-api-space-spacekey-delete
    'remove-space': { right: 'write', input: { type: 'object', properties: { space: KEY }, required: ['space'] }, request: { method: 'DELETE', path: '/rest/api/space/{space}' } },
  },
}
