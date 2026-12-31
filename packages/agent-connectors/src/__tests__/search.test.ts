/** The search by the task, in English and in German, over the whole catalogue. */
import { describe, expect, test } from 'bun:test'
import { appIds, readApp, readExamples } from '../../scripts/read.ts'
import { type AppSummary, CatalogueSearch, likeness, plain, SUMMARIES, wordsIn } from '../index.ts'
import { missingRights, ofProgram, openIn, rightsFor, rightsNeeded, rightsOutOf } from '../rights/index.ts'
import { isProgram } from '../settings/index.ts'
import { SENTENCES } from './sentences.ts'

const search = new CatalogueSearch(SUMMARIES)
/** Read once: a description is long. */
const READ = new Map(appIds().map((id) => [id, { app: readApp(id), tasks: readExamples(id).tasks }]))
const kindOf = (app: string, id: string) => (Object.hasOwn(READ.get(app)!.app.actions, id) ? ('action' as const) : ('start' as const))
/** Of one system: several of them have tickets and customers, and then the person takes the one that the company has. */
const best = (text: string, kinds: Array<'action' | 'start'>, app: string) => search.find(text, { kinds, most: 1_000 }).find((one) => one.app === app)

/** Whoever chooses an action searches among actions, and whoever chooses a start among starts. */
function hits(tasks: Array<{ app: string; text: string; finds: string }>): { found: number; missed: string[] } {
  const missed = tasks.flatMap(({ app, text, finds }) => {
    const first = best(text, [kindOf(app, finds)], app)
    return first?.app === app && first.id === finds ? [] : [`${text} → ${first?.id ?? 'nothing'}, not ${finds}`]
  })
  return { found: tasks.length - missed.length, missed }
}

test('finds the right action first for nine of ten written tasks', () => {
  const tasks = [...READ].flatMap(([app, { tasks: written }]) => written.map((task) => ({ app, ...task })))
  expect(tasks.length).toBeGreaterThanOrEqual(40)
  const { found, missed } = hits(tasks)
  expect(missed.join('\n')).toBe(found >= Math.ceil(tasks.length * 0.9) ? missed.join('\n') : `at most ${Math.floor(tasks.length * 0.1)} misses`)
}, 30_000)

test('whoever names the system in the task gets one of its actions first', () => {
  const missed = [...READ].flatMap(([id, { app, tasks }]) => tasks.flatMap(({ text, finds }) => {
    const first = search.find(`${text} ${app.name}`, { kinds: [kindOf(id, finds)], most: 1 })[0]
    return first?.app === id ? [] : [`${text} ${app.name} → ${first?.app} ${first?.id}`]
  }))
  expect(missed).toEqual([])
  // hundreds of searches, one after another
}, 30_000)

test('on the page of a system with up to 190 actions, a sentence in the words of an office finds the right one first, or among the first three', () => {
  const pages = new Map(SUMMARIES.map((app) => [app.id, new CatalogueSearch([app])]))
  for (const [at, language] of [[1, 'English'], [2, 'German']] as const) {
    const missed = { first: [] as string[], three: [] as string[] }
    for (const sentence of SENTENCES) {
      const [app, , , finds] = sentence
      const found = pages.get(app)!.find(sentence[at], { kinds: ['action'], most: 3, inOne: true }).map(({ id }) => id!)
      const place = found.findIndex((id) => finds.includes(id))
      const says = `${app}: ${sentence[at]} → ${found.join(', ')}, not ${finds[0]}`
      if (place !== 0) missed.first.push(says)
      if (place === -1) missed.three.push(says)
    }
    const most = { first: Math.floor(SENTENCES.length * 0.07), three: Math.floor(SENTENCES.length * 0.01) }
    for (const where of ['first', 'three'] as const) expect(missed[where].length > most[where] ? [language, where, ...missed[where]] : []).toEqual([])
  }
})

test('on the page of one system the way back comes first only for whoever asks for it', () => {
  const first = (app: string, text: string) => new CatalogueSearch(SUMMARIES.filter(({ id }) => id === app)).find(text, { kinds: ['action'], most: 1, inOne: true })[0]?.id
  for (const [app, text, does] of [
    ['salesforce', 'give the records of Ben to Olivia', 'hand-over-records'], ['salesforce', 'give the records back to Ben', 'give-records-back'],
    ['microsoft-365', 'archive the team', 'archive-team'], ['microsoft-365', 'bring the archived team back', 'bring-team-back'], ['microsoft-365', 'das archivierte Team wieder öffnen', 'bring-team-back'],
    ['github', 'open the pull request again', 'reopen-pull-request'], ['github', 'open a pull request', 'make-pull-request'],
  ] as const) expect([text, first(app, text)]).toEqual([text, does])
})

test('finds it for tasks that nobody looked at when the words were written', () => {
  const tasks = (
    [
      ['Please add "order toner" to my tasks', 'make-task'], ['make a task for the cleaning of the office', 'make-task'], ['bitte eine neue Aufgabe für Eddie anlegen', 'make-task'],
      ['which tasks are overdue', 'find-tasks'], ['alle offenen Aufgaben auflisten', 'find-tasks'], ['find the tasks about the printer', 'find-tasks'],
      ['read one task', 'read-task'], ['Aufgabe öffnen und lesen', 'read-task'], ['close the task now', 'finish-task'], ['Haken an die Aufgabe, sie ist fertig', 'finish-task'],
      ['open the finished task again', 'reopen-task'], ['change the priority of the task', 'change-task'], ['Neue Frist für die Aufgabe', 'change-task'],
      ['remove the task', 'delete-task'], ['Aufgabe entfernen', 'delete-task'], ['leave a comment on the task', 'comment-on-task'], ['Notiz zur Aufgabe', 'comment-on-task'],
      ['show my projects', 'find-projects'], ['a task gets ticked off', 'task-finished'], ['wenn jemand eine Aufgabe abgeschlossen hat', 'task-finished'],
    ] as const
  ).map(([text, finds]) => ({ app: 'todoist', text, finds }))
  const { found, missed } = hits(tasks)
  expect(missed.join('\n')).toBe(found >= 18 ? missed.join('\n') : 'at most 2 misses')
})

test('over all systems, a task in the words of an office finds an action that does it, and not one that only has the same words', () => {
  const TICKET = ['freshdesk', 'hubspot', 'intercom', 'zendesk']
  const MAIL = ['google-workspace/send-mail', 'microsoft-365/send-mail', 'dynamics/answer-case', 'salesforce/answer-case']
  const REFUND = ['stripe/make-refund', 'shopify/make-refund']
  const MEETING = ['google-workspace/make-event', 'microsoft-365/make-event']
  const of = (apps: readonly string[], ...actions: string[]) => apps.flatMap((app) => actions.map((action) => `${app}/${action}`))
  const STORES = ['box', 'dropbox', 'google-workspace', 'microsoft-365']
  const ISSUES = ['github', 'jira', 'jira-data-center', 'linear']
  const tasks: Array<[string, string[]]> = [
    ['tell the customer by mail', MAIL], ['inform the supplier by e-mail', MAIL], ['send the invoice by email', MAIL], ['dem Kunden per E-Mail Bescheid geben', MAIL], ['Rechnung per Mail schicken', MAIL],
    ['read the latest mails', of(['google-workspace', 'microsoft-365'], 'find-mails', 'read-mail')],
    ['book a refund', REFUND], ['refund the customer', REFUND], ['give the money back', REFUND], ['Geld zurückzahlen', REFUND], ['Erstattung buchen', REFUND],
    ['arrange a meeting with the customer', MEETING], ['Termin vereinbaren', MEETING], ['find a free time for three people', ['calendly/find-free-times', ...of(['google-workspace', 'microsoft-365'], 'find-free-times')]],
    ['put the contract into a folder', of(STORES, 'put-file')], ['Datei ablegen', of(STORES, 'put-file')], ['share the document with a colleague', of(STORES, 'share-file')], ['Dokument mit einer Kollegin teilen', of(STORES, 'share-file')],
    ['open a new ticket', of(TICKET, 'make-ticket')], ['close the ticket', of(TICKET, 'change-ticket')], ['hand the ticket to a colleague', of(TICKET, 'change-ticket')], ['write to the customer', of(TICKET, 'answer-customer')],
    ['make a new contact', of(['apollo', 'dynamics', 'hubspot', 'salesforce'], 'make-contact')], ['close the deal', ['apollo/change-deal', 'dynamics/close-opportunity', 'hubspot/change-deal', 'salesforce/change-opportunity']],
    ['register a complaint', of(['dynamics', 'salesforce'], 'make-case')],
    ['look for the invoice', ['sap-s4hana/find-supplier-invoices', 'sap-s4hana/find-customer-invoices']], ['create a supplier invoice', ['sap-s4hana/post-supplier-invoice']], ['check the open orders', ['sap-s4hana/find-sales-orders', 'shopify/find-orders']],
    ['cancel the order', ['shopify/cancel-order']],
    ['have the contract signed', ['docusign/send-for-signing']], ['Vertrag unterschreiben lassen', ['docusign/send-for-signing']],
    ['how many days of holiday does somebody have left', of(['successfactors', 'workday'], 'find-balances')], ['Urlaub beantragen', of(['successfactors', 'workday'], 'ask-absence')],
    ['open an issue for the bug', of(ISSUES, 'make-issue')],
    ['post a message into the channel', ['discord/send-message', 'slack/send-message', 'microsoft-365/post-in-channel']],
    ['write a page in the wiki', of(['notion', 'confluence', 'confluence-data-center'], 'make-page')],
    ['how long does it take to drive to the customer', ['google-maps/find-way', 'google-maps/table-of-ways']], ['Anfahrt zum Kunden', ['google-maps/find-way']], ['Karte mit der Route zeichnen', ['google-maps/make-map-picture']],
    ['write a post for our company page', ['linkedin/write-post']], ['Beitrag auf der Firmenseite veröffentlichen', ['linkedin/write-post']], ['answer a comment under our post', ['linkedin/answer-comment']], ['Kommentare unter einem Beitrag lesen', ['linkedin/read-comments']],
    ['post a tweet with a picture', ['x/write-post']], ['einen Tweet mit Bild schreiben', ['x/write-post']], ['what do people say about us', ['x/find-posts']], ['was sagen die Leute über uns', ['x/find-posts']], ['who has mentioned us today', ['x/read-mentions']],
    ['wer hat uns heute erwähnt', ['x/read-mentions']], ['how did our post do', ['x/read-numbers-of-post', 'instagram/read-numbers']], ['answer a tweet', ['x/write-post']], ['Direktnachricht auf Twitter schreiben', ['x/write-message']],
    ['put a film on YouTube', ['youtube/upload-video']], ['Video auf YouTube hochladen', ['youtube/upload-video']], ['make a video public', ['youtube/change-video']], ['Video veröffentlichen', ['youtube/change-video']], ['transcript of a video', ['youtube/read-captions']],
    ['was wird im Video gesagt', ['youtube/read-captions']], ['what do people say below the video', ['youtube/read-comments']], ['wie liefen unsere Videos', ['youtube/read-numbers']], ['remove an insulting comment', ['youtube/hide-comment']], ['how many subscribers do we have', ['youtube/read-channel']],
    // automation
    ['run an automation', ['n8n/start-workflow']], ['einen Workflow in n8n starten', ['n8n/start-workflow']], ['hand it over to n8n', ['n8n/start-workflow']], ['is the automation done', ['n8n/read-run']], ['auf das Ende eines Workflows warten', ['n8n/read-run']],
    ['which workflows failed today', ['n8n/list-runs']], ['fehlgeschlagene Läufe', ['n8n/list-runs']], ['which automations are there', ['n8n/list-workflows']], ['welche Automatisierungen gibt es', ['n8n/list-workflows']],
    ['what does this automation do', ['n8n/read-workflow']], ['switch an automation off', ['n8n/turn-off']], ['Automatisierung einschalten', ['n8n/turn-on']],
    // contents of a website
    ['correct a text on our website', ['contentful/change-entry']], ['Text auf der Website berichtigen', ['contentful/change-entry']], ['publish a blog post in Contentful', ['contentful/publish-entry']], ['which translation is missing', ['contentful/read-entry']],
    ['draft a news item for the website', ['contentful/make-entry']], ['Bild in die Medienbibliothek legen', ['contentful/put-asset']], ['take a page of the website offline', ['contentful/take-back-entry']], ['Seite der Website finden', ['contentful/find-entries']],
    // the search of a shop or of a website
    ['look something up in the search index', ['algolia/find']], ['im Suchindex nachsehen', ['algolia/find']], ['put a product into the search', ['algolia/add-records']], ['Preis im Suchindex ändern', ['algolia/change-records']],
    ['searches of visitors without a result', ['algolia/read-numbers-of-search']], ['Suchen ohne Treffer', ['algolia/read-numbers-of-search']], ['take a product out of the search', ['algolia/delete-records']], ['which fields can be filtered in the search', ['algolia/read-settings-of-index']],
    // research
    ['find papers about agents', ['arxiv/find-papers']], ['wissenschaftliche Artikel suchen', ['arxiv/find-papers']], ['read a paper as text', ['arxiv/read-paper']], ['was ist neu auf arXiv', ['arxiv/newest-papers']], ['newest papers in a subject', ['arxiv/newest-papers']],
    ['who wrote this paper', ['arxiv/read-paper-facts']], ['Fachgebiete von arXiv', ['arxiv/list-subjects']], ['top stories on Hacker News', ['hacker-news/top-stories']], ['Kommentare auf Hacker News lesen', ['hacker-news/read-story']],
    ['what do developers discuss today', ['hacker-news/top-stories', 'hacker-news/new-stories', 'hacker-news/find-stories']], ['Beiträge auf Hacker News suchen', ['hacker-news/find-stories']],
    ['post a picture on Instagram', ['instagram/write-post']], ['ein Bild auf Instagram posten', ['instagram/write-post']], ['answer a direct message on Instagram', ['instagram/answer-message']], ['Kommentar auf Instagram verbergen', ['instagram/hide-comment']], ['publish a reel', ['instagram/write-post']],
    ['make a cold mail campaign', ['instantly/make-campaign']], ['eine Mailkampagne anlegen', ['instantly/make-campaign']], ['stop the campaign', ['instantly/pause-campaign']], ['Kampagne starten', ['instantly/start-campaign']], ['how does our mail campaign do', ['instantly/read-numbers-of-campaign']],
    ['wer hat auf die Kampagne geantwortet', ['instantly/find-mails']], ['put these leads into the campaign', ['instantly/add-leads', 'salesforce/add-to-campaign']], ['Leads in die Kampagne aufnehmen', ['instantly/add-leads']], ['does this mail address exist', ['instantly/check-address']], ['which mailboxes send', ['instantly/list-senders']],
    ['how many followers does our page have', ['linkedin/read-numbers-of-page']], ['wie viele Follower hat unsere Seite', ['linkedin/read-numbers-of-page']],
    ['find out the mail address of somebody at this company', ['apollo/enrich-person', 'apollo/enrich-many']], ['Ansprechpartner bei einer Firma finden', ['apollo/find-people']], ['enrich the leads from the fair', ['apollo/enrich-many']], ['Leads anreichern', ['apollo/enrich-many']],
    ['how many employees does this company have', ['apollo/enrich-company']], ['put these people into a mail sequence', ['apollo/add-to-sequence']], ['Personen in eine Sequenz aufnehmen', ['apollo/add-to-sequence']], ['how many credits are left', ['apollo/read-use']],
    ['add a row to the spreadsheet', ['google-workspace/add-rows']], ['remind me tomorrow', ['todoist/make-task']],
  ]
  for (const [, right] of tasks) for (const one of right) expect([one, Object.hasOwn(READ.get(one.split('/')[0]!)!.app.actions, one.split('/')[1]!)]).toEqual([one, true])
  const missed = tasks.flatMap(([text, right]) => {
    const first = search.find(text, { kinds: ['action'], most: 1 })[0]
    const name = first ? `${first.app}/${first.id}` : 'nothing'
    return right.includes(name) ? [] : [`${text} → ${name}`]
  })
  expect(missed).toEqual([])
})

test('"mail", "email" and "E-Mail" are one word', () => {
  expect([wordsIn('mail'), wordsIn('E-Mails'), wordsIn('e-mail address')]).toEqual([wordsIn('email'), wordsIn('emails'), wordsIn('Email address')])
  expect(wordsIn('E-Mail')).toEqual(['mail'])
  // no letter in front of it belongs to it
  expect(wordsIn('voice-mail')).toEqual(wordsIn('voice mail'))
  const titles = (text: string) => search.find(text, { kinds: ['action'], most: 5 }).map(({ app, id }) => `${app}/${id}`)
  expect(titles('send an e-mail')).toEqual(titles('send a mail'))
})

test('of two systems that do the same, the one that is connected comes first, unless the text names the other one', () => {
  const first = (text: string, ...connected: string[]) => search.find(text, { kinds: ['action'], connected: new Set(connected) })[0]!.app
  for (const app of ['zendesk', 'freshdesk']) for (const text of ['open a new ticket', 'Ein neues Ticket erstellen']) expect(first(text, app)).toBe(app)
  expect(first('open a new ticket in Zendesk', 'freshdesk')).toBe('zendesk')
  // it brings nothing in that does not fit
  expect(search.find('Zylinderkopfdichtung', { connected: new Set(['zendesk']) })).toEqual([])
  expect(search.find('make a task', { most: 1_000, connected: new Set(['zendesk']) }).length).toBe(search.find('make a task', { most: 1_000 }).length)
})

test('the form of a sentence says whether somebody waits for something, asks, or wants something done', () => {
  const first = (text: string, app = 'trello') => search.find(text, { connected: new Set([app]) })[0]
  for (const [text, app, id] of [
    ['When somebody comments on a card, tell me', 'trello', 'comment-written'], ['Sobald eine neue Karte da ist, sag Bescheid', 'trello', 'card-made'], ['Starte, wenn ein neuer Kontakt da ist', 'hubspot', 'contact-made'],
    ['Write a comment on the card', 'trello', 'write-comment'], ['Which cards are open?', 'trello', 'find-cards'], ['Welche Karten sind offen', 'trello', 'find-cards'],
    // the verb stands in two parts
    ['Lege eine neue Aufgabe für Mia an.', 'asana', 'make-task'], ['Leg einen neuen Kontakt an', 'hubspot', 'make-contact'],
  ] as const) expect([text, `${first(text, app)?.app}/${first(text, app)?.id}`]).toEqual([text, `${app}/${id}`])
  // a condition in the middle is no start, and a word alone can be either
  expect(first('finish the task when the parts are here', 'todoist')).toMatchObject({ app: 'todoist', kind: 'action' })
  expect(search.find('new comment', { most: 40 }).some(({ kind }) => kind === 'start')).toBeTrue()
})

test('a to-do is one word, so that "Make a to-do" is not first for everything that somebody makes', () => {
  const first = (text: string) => search.find(text, { kinds: ['action', 'start'], most: 1 })[0]
  expect(first('make a refund')).toMatchObject({ app: 'shopify', id: 'make-refund' })
  expect(first('make a to-do in Microsoft 365')).toMatchObject({ app: 'microsoft-365', id: 'make-to-do' })
  expect(wordsIn('To-dos und eine To-do-Liste')).toEqual(['todo', 'todo', 'list'])
})

test('Todoist is a name, and not a longer word for a to-do', () => {
  const found = (text: string) => search.find(text, { kinds: ['action', 'start'], most: 32 }).filter(({ score }) => score > 0.5).map(({ app }) => app)
  expect(new Set(found('Todoist'))).toEqual(new Set(['todoist']))
  const connected = new Set(['microsoft-365'])
  for (const text of ['What is on my to-do list?', 'Tick off my to-do', 'Hak mein To-do ab']) expect([text, search.find(text, { connected })[0]?.app]).toEqual([text, 'microsoft-365'])
})

test('who is away is found in the words of whoever asks, also when the calendar knows a next week', () => {
  for (const text of ['who is on holiday next week', 'who is ill today', 'is somebody on vacation', 'wer ist krank', 'wer hat Urlaub']) {
    expect([text, search.find(text, { kinds: ['action'], most: 1 })[0]]).toEqual([text, expect.objectContaining({ id: 'find-absences' })])
  }
})

test('finds a system by its name, also with a slip of the finger', () => {
  for (const text of ['Todoist', 'todoist', 'Todosit', 'todois', 'Aufgabenliste']) expect(search.find(text, { kinds: ['app'] })[0]).toMatchObject({ app: 'todoist', id: null, kind: 'app' })
})

test('gives nothing for nothing, for words of every sentence, and for something else', () => {
  for (const text of ['', '   ', 'the and of', 'bitte der die das', '🚲', '?!', 'Zylinderkopfdichtung']) expect(search.find(text)).toEqual([])
})

test('writes German letters in three ways, and they are one word', () => {
  expect(new Set(['löschen', 'loeschen', 'LÖSCHEN'].map(plain))).toEqual(new Set(['loschen']))
  expect(wordsIn('Straße')).toEqual(wordsIn('Strasse'))
  expect(likeness('aufgab', 'aufgabenliste')).toBe(0.85)
  expect(likeness('task', 'tusk')).toBe(0)
})

test('a group holds the search to its systems', () => {
  expect(search.find('task', { group: 'finance' })).toEqual([])
  expect(search.find('task', { group: 'office' }).length).toBeGreaterThan(3)
})

describe('with 1,000 systems', () => {
  const one = SUMMARIES.find(({ id }) => id === 'todoist') as AppSummary
  const many = Array.from({ length: 1_000 }, (_, n): AppSummary => ({ ...one, id: `made-up-${n}`, name: `Made-up ${n}` }))
  const large = new CatalogueSearch([...many, one])
  test('answers while somebody types, and still knows the one that is named', () => {
    const from = performance.now()
    const found = large.find('todoist make a task', { kinds: ['action'] })
    expect(performance.now() - from).toBeLessThan(700)
    expect(found[0]).toMatchObject({ app: 'todoist', id: 'make-task' })
  })
  test('a very long text does not stop it', () => {
    const from = performance.now()
    large.find('aufgabe löschen '.repeat(50_000).slice(0, 500_000))
    expect(performance.now() - from).toBeLessThan(1_500)
  })
})

describe('rights', () => {
  const app = readApp('todoist')
  test('a larger right holds the smaller ones, and not the other way round', () => {
    expect(missingRights(app, ['data:read'], ['data:read_write'])).toEqual([])
    expect(missingRights(app, ['data:read_write'], ['data:read'])).toEqual(['data:read_write'])
    expect(missingRights(app, ['data:read'], [])).toEqual(['data:read'])
    expect(missingRights(app, ['data:read'], ['unknown', 'constructor'])).toEqual(['data:read'])
    // some services write them back in other letters
    expect(missingRights(app, ['data:read'], ['Data:Read_Write'])).toEqual([])
  })
  test('a service may write its own address in front of a right, and nobody else’s', () => {
    const office = readApp('microsoft-365')
    const graph = 'https://graph.microsoft.com/'
    const lacks = (...granted: string[]) => missingRights(office, ['Mail.Read', 'Mail.Send'], granted)
    expect(lacks('openid', `${graph}Mail.ReadWrite`, `${graph}mail.send`)).toEqual([])
    expect(lacks('Mail.Read', 'Mail.Send')).toEqual([])
    expect(lacks(`${graph}Mail.Read`, 'https://graph.example.com/Mail.Send', `x${graph}Mail.Send`)).toEqual(['Mail.Send'])
    // without the word in the description it stays another right
    const { told_after: _, ...consent } = office.sign_in.consent!
    expect(missingRights({ ...office, sign_in: { consent } }, ['Mail.Read'], [`${graph}Mail.Read`])).toEqual(['Mail.Read'])
  })
  const needed = (from: Parameters<typeof rightsNeeded>[0], actions: string[], starts: string[] = []) => rightsNeeded(from, { actions: new Set(actions), starts: new Set(starts) })
  test('asks for as few as possible', () => {
    expect(needed(app, ['find-tasks'])).toEqual(['data:read'])
    expect(needed(app, ['find-tasks', 'make-task'], ['task-finished'])).toEqual(['data:read_write'])
    expect(needed(app, ['make-task', 'delete-task'])).toEqual(['data:delete', 'data:read_write'])
    expect(needed(app, [], ['task-finished'])).toEqual(['data:read'])
    expect(needed(app, [])).toEqual([])
    expect(needed(app, ['no-such-action'])).toEqual([])
    expect(rightsNeeded(app)).toEqual(['data:delete', 'data:read_write'])
  })
  test('fields of the company need the right to see which there are, and only when an action has them', () => {
    const { rights, actions } = readApp('todoist')
    const own = { ...actions['read-task']!, own_fields: { of: { kind: 'task' }, output: 'more' } }
    const more = { rights: { ...rights, 'fields:read': rights['data:delete']! }, actions: { ...actions, 'read-task': own }, fields_of: { docs: 'https://example.com', right: 'fields:read' } }
    expect(needed(more, ['read-task'])).toEqual(['data:read', 'fields:read'])
    expect(needed(more, ['find-tasks'])).toEqual(['data:read'])
  })
  test('mailboxes and programs change which rights are needed, and what they are called', () => {
    const office = readApp('microsoft-365')
    const chosen = { actions: new Set(['find-mails', 'send-mail']), starts: new Set<string>() }
    expect(rightsNeeded(office, chosen)).toEqual(['Mail.ReadWrite', 'Mail.Send'])
    expect(rightsNeeded(office, chosen, { hasMailboxes: true })).toEqual(['Mail.ReadWrite', 'Mail.ReadWrite.Shared', 'Mail.Send', 'Mail.Send.Shared'])
    // a program has no mailbox of its own, and one name for both
    expect(rightsNeeded(office, chosen, { isProgram: true, hasMailboxes: true })).toEqual(['Mail.ReadWrite', 'Mail.Send'])
    expect(rightsNeeded(office, { actions: new Set(['find-mails']), starts: new Set() }, { isProgram: true, hasMailboxes: true })).toEqual(['Mail.Read'])
    const [mail] = [office.actions['send-mail']!]
    expect([rightsFor(mail, {}), rightsFor(mail, { mailbox: null }), rightsFor(mail, { mailbox: '' })]).toEqual(Array(3).fill(['Mail.ReadWrite', 'Mail.Send']))
    expect(rightsFor(mail, { mailbox: 'invoices@example.com' })).toEqual(['Mail.ReadWrite.Shared', 'Mail.Send.Shared'])
    expect([ofProgram(office, 'Mail.Send.Shared'), ofProgram(office, 'Mail.Send'), ofProgram({ rights: { own: { title: { en: 'x', de: 'x' }, of_program: null } } }, 'own')]).toEqual(['Mail.Send', 'Mail.Send', null])
  })
  test('what has to be named is not open with everything, and asks for no right until it is', () => {
    const office = readApp('microsoft-365')
    const everything = { actions: null, starts: null }
    const open = openIn(office, everything)
    const closed = Object.keys(office.actions).filter((id) => office.actions[id]!.when_named)
    expect([closed.includes('read-meeting-notes'), closed.includes('give-right'), closed.some((id) => open.actions!.has(id))]).toEqual([true, true, false])
    expect([open.actions!.size, open.starts]).toEqual([Object.keys(office.actions).length - closed.length, null])
    // what a person agreed to before these actions came is enough for everything still
    expect(rightsNeeded(office).filter((right) => /^SharePoint:|^Sites\.Read\.All$|^OnlineMeetingTranscript/.test(right))).toEqual([])
    expect(rightsNeeded(office)).toContain('OnlineMeetings.ReadWrite')
    const named = { actions: new Set(['read-meeting-notes']), starts: new Set<string>() }
    expect([openIn(office, named), rightsNeeded(office, named)]).toEqual([named, ['OnlineMeetingTranscript.Read.All', 'OnlineMeetings.Read']])
    // where nothing has to be named, everything stays everything
    expect(openIn(app, everything)).toEqual(everything)
  })
  test('the bot of a channel is a program too: no page asks for what only a person can have', () => {
    const slack = readApp('slack')
    expect(rightsNeeded(slack).filter((right) => right.startsWith('search:'))).toEqual(['search:read.private', 'search:read.public'])
    expect([isProgram('channel'), rightsNeeded(slack, undefined, { isProgram: isProgram('channel') }).some((right) => right.startsWith('search:'))]).toEqual([true, false])
  })
  test('one action asks with those that the whole connection has', () => {
    expect(rightsOutOf(app, ['data:read'], ['data:delete', 'data:read_write'])).toEqual(['data:read_write'])
    expect(rightsOutOf(app, ['data:read', 'data:read_write'], ['data:delete', 'data:read_write'])).toEqual(['data:read_write'])
    expect(rightsOutOf(app, ['data:read'], ['data:read'])).toEqual(['data:read'])
    expect(rightsOutOf(app, [], ['data:read'])).toEqual([])
    // nobody has it, and the system says so with its own words
    expect(rightsOutOf(app, ['data:delete'], ['data:read'])).toEqual(['data:delete'])
  })
  test('two rights that hold each other are one', () => {
    const both = { ...app, rights: { a: { title: { en: 'a', de: 'a' }, includes: ['b'] }, b: { title: { en: 'b', de: 'b' }, includes: ['a'] } }, actions: { one: { ...app.actions['find-tasks']!, right: ['a', 'b'] } } }
    expect(needed(both, ['one'])).toEqual(['a'])
    expect(missingRights(both, ['b'], ['a'])).toEqual([])
    expect(missingRights(both, ['c'], ['a'])).toEqual(['c'])
  })
})

describe('on the page of one system', () => {
  const inOne = (app: string, text: string): string[] =>
    new CatalogueSearch([SUMMARIES.find(({ id }) => id === app)!]).find(text, { most: Infinity, inOne: true }).flatMap(({ id }) => (id === null ? [] : [id]))

  test('a word that the system says of itself finds only what is about it: "sprint" is a word of Jira, and not each of its actions ends one', () => {
    for (const words of ['sprint', 'finish the sprint', 'Sprint beenden']) {
      const found = inOne('jira', words)
      expect(found, words).toContain('close-sprint')
      for (const other of ['find-people', 'write-comment', 'make-project']) expect(found, words).not.toContain(other)
    }
    expect(inOne('jira', 'finish the sprint')[0]).toBe('close-sprint')
  })
  test('for each system, few of its own words find everything, and none of them finds nothing', () => {
    let [words, everything] = [0, 0]
    for (const app of SUMMARIES) {
      const search = new CatalogueSearch([app])
      for (const word of new Set([...app.words.en, ...app.words.de])) {
        // "to do" has only words that stand in every sentence
        if (wordsIn(word).length === 0) continue
        const found = search.find(word, { most: Infinity, inOne: true }).filter(({ kind }) => kind !== 'app').length
        expect(found, `${app.id}: ${word}`).toBeGreaterThan(0)
        words++
        if (found === app.actions.length + app.starts.length) everything++
      }
    }
    expect(everything / words).toBeLessThan(1 / 3)
  })
  test('its name finds everything that it can do, and a word that nobody says finds nothing', () => {
    const jira = SUMMARIES.find(({ id }) => id === 'jira')!
    expect(inOne('jira', 'Jira')).toHaveLength(jira.actions.length + jira.starts.length)
    expect(inOne('jira', 'umbrella')).toEqual([])
  })
})
