/**
 * A made-up Confluence for agents (CNX-7, #2015): the one of the cloud, with the sign-in of Atlassian, and one in a data center of the company.
 *
 * The Confluence itself is the one of Studio's tests (`apps/platform-api/test/fakes/fake-confluence.ts`): its spaces and pages, its versions, its
 * search language, its trash. Here are its people, its pages, the limits, and the events that the one in the data center sends.
 *
 * It shares its hosts with Jira, as in the cloud: a call belongs here when it is below `/ex/confluence` or `/wiki`, or signs in to the app of this
 * file. Sources: `guide` at the end of it.
 */
import { type ConfluencePerson, createFakeConfluence, type FakeConfluence } from '../../../apps/platform-api/test/fakes/fake-confluence.ts'
import type { SourceAnswer } from '../../../apps/platform-api/test/fakes/source-server.ts'
import { A_SECOND, AT_ONCE, atSignIn, GATEWAY, INDEX_MS, SIGN_IN, SITE } from './atlassian.ts'
import { type Answer, type AppCall, appAddress, type AppService, type Around, BadCommand, bearerOf, type Input, listIn, onlyFields, PEOPLE, type Person, personOf, textIn } from './core.ts'
import { deskToken, DeskSignIn, maybeText } from './desk.ts'

const FILES = 'api.media.atlassian.com'
const OWN_HOST = 'confluence.acme.test'
/** Below a path, as companies often have it. */
const OWN_ADDRESS = `https://${OWN_HOST}/confluence`

const SCOPES = [
  'read:page:confluence', 'write:page:confluence', 'delete:page:confluence', 'read:space:confluence', 'read:content-details:confluence', 'read:user:confluence', 'read:comment:confluence', 'write:comment:confluence', 'delete:comment:confluence',
  'read:label:confluence', 'write:label:confluence', 'read:attachment:confluence', 'write:attachment:confluence', 'delete:attachment:confluence', 'offline_access',
] as const
const PROGRAM = { clientId: 'made-up-confluence-app', clientSecret: 'made-up-confluence-secret' } as const
/** `cloud`: the number of the site, which every address of the cloud has. */
export const DEV_CONFLUENCE = { site: 'acme', cloud: createFakeConfluence({ address: `https://${SITE}/wiki` }).cloudId, host: `${OWN_HOST}/confluence`, ...PROGRAM } as const

const DAY = 86_400_000
const SPACES = ['SALES', 'OPS', 'STAFF', '~mia'] as const
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** A text of a command: a line between two paragraphs. */
const written = (text: string): string => text.split('\n\n').map((one) => `<p>${escaped(one)}</p>`).join('')
const asRead = (storage: string): string => storage.replace(/<\/(?:p|h\d|li|tr)>/g, '\n\n').replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').trim()

/** One Confluence with what a company has in it. */
class Company {
  readonly wiki: FakeConfluence
  private readonly people: Map<string, ConfluencePerson>
  /** The pages by a short name, for the commands. */
  readonly ids: string[] = []
  constructor(private readonly around: Around, readonly isCloud: boolean) {
    const wiki = createFakeConfluence({ product: isCloud ? 'cloud' : 'datacenter', address: isCloud ? `https://${SITE}/wiki` : OWN_ADDRESS, now: () => around.now().getTime(), searchBehindMs: isCloud ? INDEX_MS : 0 })
    this.wiki = wiki
    this.people = new Map(PEOPLE.filter(({ outside }) => !outside).map(({ key, name, email }) => [key, wiki.person(name, email, { username: key, editor: key !== 'victor', admin: key === 'olivia', emailShown: key !== 'mia' })]))
    wiki.person('Automation', 'automation@acme.test', { username: 'automation', isApp: true, isOff: true })
    const [olivia, eddie, mia, adam] = ['olivia', 'eddie', 'mia', 'adam'].map((key) => this.people.get(key)!) as [ConfluencePerson, ConfluencePerson, ConfluencePerson, ConfluencePerson]
    const at = (days: number) => around.now().getTime() - days * DAY
    const add = (space: string, page: Parameters<ReturnType<FakeConfluence['space']>['addPage']>[0]): string => {
      const id = wiki.space(space, space).addPage(page)
      this.ids.push(id)
      return id
    }

    wiki.space('SALES', 'Sales')
    const sales = add('SALES', { title: 'Sales', body: '<p>Everything about our prices and customers.</p>', by: olivia, at: at(200) })
    const prices = add('SALES', {
      title: 'Price list 2027', parent: sales, by: eddie, at: at(40), labels: ['prices', 'approved'],
      body: '<h2>Printers</h2><table><tbody><tr><th>Name</th><th>Price</th></tr><tr><td>Laser 300</td><td>1,200 €</td></tr></tbody></table><p>Valid from <strong>1 January 2027</strong>.</p>',
      ...(isCloud && {
        adf: { type: 'doc', version: 1, content: [
          { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Printers' }] },
          { type: 'table', content: [['Name', 'Price'], ['Laser 300', '1,200 €']].map((cells, row) => ({ type: 'tableRow', content: cells.map((text) => ({ type: row === 0 ? 'tableHeader' : 'tableCell', attrs: {}, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) })) },
          { type: 'paragraph', content: [{ type: 'text', text: 'Valid from ' }, { type: 'text', text: '1 January 2027', marks: [{ type: 'strong' }] }, { type: 'text', text: '.' }] },
        ] },
      }),
    })
    wiki.attach(prices, 'prices.csv', Buffer.from('name;price\nLaser 300;1200\n'), { mediaType: 'text/csv', by: eddie, at: at(40) })
    const question = wiki.comment(prices, { body: '<p>Is the discount in it?</p>', by: mia, at: at(12) })
    wiki.comment(prices, { body: '<p>No, see the page below.</p>', by: eddie, answers: question, at: at(11) })
    wiki.comment(prices, { body: '<p>Please check this one.</p>', by: olivia, words: '1,200 €', at: at(9) })
    // a box and a list of contents, which Markdown does not have
    add('SALES', {
      title: 'Discounts', parent: prices, by: eddie, at: at(39), labels: ['prices'],
      body: '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>Only until March.</p></ac:rich-text-body></ac:structured-macro><p>10 % from five printers on.</p>',
      ...(isCloud && { adf: { type: 'doc', version: 1, content: [
        { type: 'panel', attrs: { panelType: 'info' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Only until March.' }] }] },
        { type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'toc' } },
        { type: 'paragraph', content: [{ type: 'text', text: '10 % from five printers on.' }] },
      ] } }),
    })

    wiki.space('OPS', 'Operations')
    const ops = add('OPS', { title: 'Operations', body: '<p>How we work.</p>', by: olivia, at: at(200) })
    const close = add('OPS', { title: 'How we close the month', parent: ops, by: mia, at: at(90), body: '<ol><li>Check the open invoices.</li><li>Send the report.</li></ol>' })
    wiki.change(close, { body: '<ol><li>Check the open invoices.</li><li>Send the report by the third day.</li></ol>', by: adam, message: 'With the day', at: at(30) })
    add('OPS', { title: 'Office keys', parent: ops, by: adam, at: at(60), body: '<p>The front desk has them.</p>' })

    wiki.space('~mia', 'Mia Member', { type: 'personal' }).addPage({ title: 'Notes of Mia', by: mia, at: at(50) })
    // whoever is not in it does not even hear that it is there
    wiki.space('STAFF', 'Staff', { readers: [{ person: olivia }, { person: adam }] })
    add('STAFF', { title: 'Salaries', by: olivia, at: at(80), body: '<p>For two people only.</p>' })
    wiki.messages()
  }

  who(value: unknown): ConfluencePerson {
    const person = this.people.get(personOf(value).key)
    if (!person) throw new BadCommand(`${String(value)} has no account here: ${[...this.people.keys()].join(', ')} have one`)
    return person
  }
  /** A page by its number or its title. */
  page(value: unknown): string {
    const found = this.ids.find((id) => id === value || this.wiki.see(id).title === value)
    if (!found) throw new BadCommand(`there is no page ${JSON.stringify(String(value).slice(0, 60))}`)
    return found
  }
  /** Pages that a call has made are not known here yet, and one that is gone for good is none any more. */
  catchUp(): void {
    const all = SPACES.flatMap((space) => this.wiki.pagesOf(space))
    this.ids.splice(0, this.ids.length, ...all)
  }

  answer(call: AppCall, person: Person | null, scopes: readonly string[] | null): Answer {
    const token = bearerOf(call.headers.authorization)
    if (token) {
      if (person) this.wiki.token(token, { account: this.who(person.key), ...(scopes && { scopes: [...scopes] }) })
      else this.wiki.revoke(token)
    }
    const url = new URL(`https://${call.host}${call.path}`)
    url.search = call.query.toString()
    // a smaller page than was asked for, which the documents allow
    if (call.pageSize !== null && call.method === 'GET') url.searchParams.set('limit', String(Math.min(call.pageSize, Number(url.searchParams.get('limit') ?? Infinity))))
    const answer = this.wiki.handle({ method: call.method, host: call.host, url, headers: call.headers, body: call.body }) as SourceAnswer
    this.catchUp()
    this.tell()
    return answer
  }

  /** Sends what waits to the addresses that somebody has entered in Confluence. */
  tell(): void {
    for (const { url, headers, body } of this.wiki.messages()) {
      const { event } = JSON.parse(body) as { event: string }
      const secret = this.wiki.webhooks.find((one) => one.url === url)?.secret
      void this.around.send({
        service: 'confluence_data_center', kind: `event/${event}`, url, body, timeoutMs: 20_000, again: [],
        // it signs no time, so `old` changes nothing here
        headers: (signed) => ({ ...headers, ...(signed === 'wrong' && secret !== undefined && { 'x-hub-signature': `sha256=${'0'.repeat(64)}` }) }),
      }).catch(() => {})
    }
  }

  state(): Record<string, unknown> {
    this.catchUp()
    return {
      cloud_id: this.isCloud ? this.wiki.cloudId : null,
      pages: this.ids.map((id) => {
        const { body, comments, ...page } = this.wiki.see(id)
        return { ...page, text: asRead(body), comments: comments.map(({ body: text, ...one }) => ({ ...one, text: asRead(text) })) }
      }),
      webhooks: this.wiki.webhooks.map(({ url, events }) => ({ url, events })),
    }
  }
}

function service(around: Around, isCloud: boolean): AppService {
  const name = isCloud ? 'confluence' : 'confluence_data_center'
  const { limits } = around
  const signIn = new DeskSignIn(around.now, { system: name, title: 'Atlassian', ...PROGRAM, scopes: isCloud ? SCOPES : [], between: ' ', lasts: 3600, replacesRefresh: true, itself: 'mia' })
  // most tests never ask it
  let company: Company | null = null
  const here = () => (company ??= new Company(around, isCloud))
  const known = (input: Input, field = 'page'): string => (here().catchUp(), here().page(textIn(input, field)))
  const spaceIn = (input: Input): string => {
    const space = textIn(input, 'space')
    if (!(SPACES as readonly string[]).includes(space)) throw new BadCommand(`space is one of ${SPACES.join(', ')}`)
    return space
  }
  const textFrom = (input: Input): string | undefined => {
    const text = maybeText(input, 'text')
    return text === undefined ? undefined : written(text)
  }
  /** What a command does, and then its events. */
  const does = (run: (company: Company, input: Input) => unknown) => (input: Input) => {
    const done = run(here(), input)
    here().tell()
    return done
  }
  const V2 = 'https://developer.atlassian.com/cloud/confluence/rest/v2'
  const only = isCloud ? [
    { what: 'A call outside the scopes of the token', answer: '401 "Unauthorized; scope does not match"', document: 'https://developer.atlassian.com/cloud/confluence/scopes-for-oauth-2-3LO-and-forge-apps/' },
    { what: 'A token with scopes at the address of the site', answer: '401', document: 'https://support.atlassian.com/user-management/docs/manage-api-tokens-for-service-accounts/' },
    { what: 'A document that is not in the format of Atlassian', answer: '400', document: 'https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/' },
    { what: 'A comment with a page and a comment that it answers', answer: '400', document: `${V2}/api-group-comment/#api-footer-comments-post` },
    { what: 'A page in the trash that is deleted again without "purge=true"', answer: '404', document: `${V2}/api-group-page/#api-pages-id-delete` },
    { what: 'More than 100 calls at once', answer: '429 with Retry-After', document: 'https://developer.atlassian.com/cloud/confluence/rate-limiting/' },
  ] : [
    { what: 'A sign-in with a name and a password', answer: '401', document: 'https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html' },
  ]

  return {
    name,
    label: isCloud ? 'Confluence (cloud)' : 'Confluence Data Center',
    hosts: isCloud ? [GATEWAY, SIGN_IN, SITE, FILES] : [OWN_HOST],
    ...(isCloud && {
      takes: ({ host, path, query, body }: Pick<AppCall, 'host' | 'path' | 'query' | 'body'>) => (host === SIGN_IN ? query.get('client_id') === PROGRAM.clientId || Buffer.from(body).toString().includes(PROGRAM.clientId) : path.startsWith(host === GATEWAY ? '/ex/confluence/' : '/wiki')),
    }),
    async handle(call) {
      if (isCloud && call.host === SIGN_IN) return atSignIn(signIn, call)
      // the address of a file holds the right to it, and nothing else is asked for
      if (call.host === FILES) return call.headers.authorization === undefined ? here().answer(call, null, null) : { status: 400, body: 'Only one auth mechanism allowed' }
      const token = bearerOf(call.headers.authorization)
      const wait = token && isCloud ? limits.take(`${name}/${token}/${call.method}`, AT_ONCE, A_SECOND) : null
      if (wait !== null) return { status: 429, headers: { 'retry-after': String(wait), 'ratelimit-reason': 'confluence-burst-based' }, body: { errors: [{ status: 429, code: 'TOO_MANY_REQUESTS', title: 'Rate limit exceeded.', detail: null }] } }
      const who = signIn.who(call)
      return typeof who === 'string' ? here().answer(call, null, null) : here().answer(call, who.person, isCloud ? who.scopes : null)
    },
    failure(kind, call, retryAfter) {
      if (isCloud && call.host === SIGN_IN) return { status: kind === 'limit_429' ? 429 : 500, headers: kind === 'limit_429' ? { 'retry-after': String(retryAfter) } : {}, body: { error: 'server_error', error_description: 'Ordered' } }
      if (kind === 'token_ended') {
        signIn.end(call)
        return here().answer({ ...call, headers: { ...call.headers, authorization: 'Bearer ended' } }, null, null)
      }
      const { status, headers, body } = here().wiki.failure(kind === 'limit_429' ? 429 : 500, { method: call.method, host: call.host, url: new URL(`https://${call.host}${call.path}`), headers: call.headers, body: call.body })
      return { status, headers: { ...headers, ...(kind === 'limit_429' && { 'retry-after': String(retryAfter) }) }, body }
    },
    state: () => ({ ...here().state(), sign_ins: isCloud ? signIn.state() : [] }),
    signIns: () => (isCloud ? { site: DEV_CONFLUENCE.site, cloud: DEV_CONFLUENCE.cloud, ...signIn.signIns() } : { host: DEV_CONFLUENCE.host, personal_tokens: signIn.signIns().personal_tokens }),
    guide: {
      follows: isCloud
        ? [`${V2}/intro/`, 'https://developer.atlassian.com/cloud/confluence/rest/v1/intro/', 'https://developer.atlassian.com/cloud/confluence/oauth-2-3lo-apps/', 'https://developer.atlassian.com/cloud/confluence/rate-limiting/', 'https://developer.atlassian.com/cloud/confluence/advanced-searching-using-cql/']
        : ['https://developer.atlassian.com/server/confluence/rest/', 'https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html', 'https://confluence.atlassian.com/doc/managing-webhooks-1021225606.html'],
      read: '2026-12-28',
      notPlayed: ['blog posts, databases, live documents, templates and tasks as such', 'a text in the other format beyond its paragraphs', 'the points that a call costs in an hour', ...(isCloud ? ['webhooks, which only an app inside of Confluence has'] : ['the pause after five messages that nobody took'])],
      refusals: [
        { what: 'A token that ended or is unknown', answer: '401', document: `${V2}/intro/#auth` },
        ...only,
        { what: 'A page whose version is not the next one', answer: '409', document: `${V2}/api-group-page/#api-pages-id-put` },
        { what: 'A second page with the same title in a space', answer: '400', document: `${V2}/api-group-page/#api-pages-post` },
        { what: 'A text in the storage format that is not well formed', answer: '400', document: 'https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html' },
        { what: 'A file without "X-Atlassian-Token: nocheck", or with the name of one that the page has', answer: '403, 400', document: 'https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-content---attachments/#api-wiki-rest-api-content-id-child-attachment-post' },
        { what: 'A page that this account may not see', answer: '404, as if it were not there', document: `${V2}/api-group-page/#api-pages-id-get` },
        { what: 'A change of a page that this account may only read', answer: isCloud ? '404 for a page and its comments, 403 for labels and files' : '403', document: `${V2}/api-group-page/#api-pages-id-put` },
        { what: 'A question of the search with a field or a sign that it does not have', answer: '400', document: 'https://developer.atlassian.com/cloud/confluence/cql-fields/' },
      ],
    },
    commands: {
      page: {
        takes: `{ "space": "SALES", "title": "…", "text"?, "below"?: "Sales", "person"?: "eddie", "labels"?: [] } makes a page as a person. A page is named by its title or its number, a space is one of ${SPACES.join(', ')}`,
        run: does((at, input) => {
          onlyFields(input, 'space', 'title', 'text', 'below', 'person', 'labels')
          const space = spaceIn(input)
          return { page: at.wiki.space(space, space).addPage({ title: textIn(input, 'title'), body: textFrom(input) ?? '', by: at.who(input.person ?? 'eddie'), ...(input.below !== undefined && { parent: known(input, 'below') }), ...(input.labels !== undefined && { labels: listIn(input, 'labels') }) }) }
        }),
      },
      change: {
        takes: '{ "page": "Price list 2027", "title"?, "text"?, "person"?: "eddie", "note"? } changes a page as a person, which makes a new version',
        run: does((at, input) => {
          onlyFields(input, 'page', 'title', 'text', 'person', 'note')
          const [title, body, message] = [maybeText(input, 'title'), textFrom(input), maybeText(input, 'note')]
          at.wiki.change(known(input), { by: at.who(input.person ?? 'eddie'), ...(title !== undefined && { title }), ...(body !== undefined && { body }), ...(message !== undefined && { message }) })
        }),
      },
      comment: {
        takes: '{ "page": "Price list 2027", "text": "…", "person"?: "mia", "answers"?: "<number of a comment>", "words"?: "words of the page that it is about", "at_blog_post"?: true } comments as a person',
        run: does((at, input) => {
          onlyFields(input, 'page', 'text', 'person', 'answers', 'words', 'at_blog_post')
          const [answers, words] = [maybeText(input, 'answers'), maybeText(input, 'words')]
          const page = known(input)
          if (answers !== undefined && !at.wiki.see(page).comments.some(({ id }) => id === answers)) throw new BadCommand('answers is the number of a comment of this page')
          return { comment: at.wiki.comment(page, { body: written(textIn(input, 'text')), by: at.who(input.person ?? 'mia'), ...(answers !== undefined && { answers }), ...(words !== undefined && { words }), isAtBlogPost: input.at_blog_post === true }) }
        }),
      },
      edit_comment: {
        takes: '{ "comment": "<number>", "text": "…" }: its writer changes a comment',
        run(input) {
          onlyFields(input, 'comment', 'text')
          here().catchUp()
          const comment = textIn(input, 'comment')
          if (!here().ids.some((id) => here().wiki.see(id).comments.some(({ id: one }) => one === comment))) throw new BadCommand('there is no such comment')
          here().wiki.editComment(comment, written(textIn(input, 'text')))
        },
      },
      file: {
        takes: '{ "page": "Price list 2027", "name": "a.txt", "text": "…", "person"?: "eddie" } attaches a file as a person, or a new version of it',
        run: does((at, input) => {
          onlyFields(input, 'page', 'name', 'text', 'person')
          return { file: at.wiki.attach(known(input), textIn(input, 'name'), Buffer.from(textIn(input, 'text')), { mediaType: 'text/plain', by: at.who(input.person ?? 'eddie') }) }
        }),
      },
      label: {
        takes: '{ "page": "Price list 2027", "label": "old", "on"?: false } gives a page a label, or takes it away',
        run(input) {
          onlyFields(input, 'page', 'label', 'on')
          here().wiki.label(known(input), textIn(input, 'label'), input.on !== false)
        },
      },
      state: {
        takes: '{ "page": "Office keys", "to": "trashed" }: somebody moves a page to the trash or the archive ("archived"), or back ("current")',
        run: does((at, input) => {
          onlyFields(input, 'page', 'to')
          const to = textIn(input, 'to')
          if (to !== 'trashed' && to !== 'archived' && to !== 'current') throw new BadCommand('to is one of trashed, archived, current')
          at.wiki.status(known(input), to)
        }),
      },
      delete: { takes: '{ "page": "Office keys" } deletes a page for good', run: does((at, input) => (onlyFields(input, 'page'), at.wiki.remove(known(input)), undefined)) },
      readers: {
        takes: '{ "page": "Discounts", "people": ["mia"] }: only they see the page from now on. "people": null for everybody',
        run(input) {
          onlyFields(input, 'page', 'people')
          here().wiki.restrict(known(input), input.people === null ? null : listIn(input, 'people').map((one) => ({ person: here().who(one) })))
        },
      },
      role: {
        takes: '{ "person": "eddie", "only_reads": true }: this person can only read from now on',
        run(input) {
          onlyFields(input, 'person', 'only_reads')
          here().who(input.person).editor = input.only_reads !== true
        },
      },
      approvals: {
        takes: '{ "space": "OPS", "on"?: false }: each page of the space needs an approval before it is published',
        run(input) {
          onlyFields(input, 'space', 'on')
          here().wiki.approvals(spaceIn(input), input.on !== false)
        },
      },
      ...(isCloud ? signIn.commands : {
        webhook: {
          takes: '{ "request_url": "http://127.0.0.1:…", "secret"?: "…", "events"?: ["page_created"] }: an administrator enters a webhook. An empty address: there is none any more',
          run(input: Input) {
            onlyFields(input, 'request_url', 'secret', 'events')
            const { wiki } = here()
            wiki.webhooks.length = 0
            if (input.request_url === '') return
            const secret = maybeText(input, 'secret')
            wiki.webhook({ url: appAddress(input.request_url, 'request_url'), ...(secret && { secret }), events: input.events === undefined ? ['page_created', 'page_updated', 'comment_created'] : listIn(input, 'events') })
          },
        },
      }),
    },
    ...(isCloud && { account: (person: Person) => signIn.account(person) }),
    reset() {
      company = null
      signIn.reset()
    },
  }
}

export const createConfluence = (around: Around): AppService => service(around, true)
export const createConfluenceDataCenter = (around: Around): AppService => service(around, false)
/** The access of a person that has no end: the token of a service account in the cloud, a personal access token in a data center. */
export const confluenceToken = (person: string, isCloud = true): string => deskToken(isCloud ? 'confluence' : 'confluence_data_center', person)
