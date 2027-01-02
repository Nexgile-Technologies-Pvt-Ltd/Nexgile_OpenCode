/** With what somebody signs in to each made-up copy, and what a person says there. */
import { APPS } from '@nexgile/agent-connectors/all'
import type { PersonDoes } from '@nexgile/agent-connectors/proof'
import type { JsonObject } from '../../../packages/agent-runtime/src/contracts/index.ts'
import {
  apolloKey, asanaToken, boxToken, calendlyToken, CLICKUP_WORKSPACE, clickupToken, confluenceToken, DEV_ASANA, DEV_BOX, DEV_CONFLUENCE, DEV_DISCORD_BOT, DEV_DOCUSIGN, DEV_DROPBOX, DEV_ENTRA, DEV_GITHUB_SERVER, DEV_GOOGLE_MAPS, DEV_INSTAGRAM, DEV_JIRA, DEV_LINKEDIN, DEV_SHOPIFY, DEV_SLACK_APP, DEV_STRIPE, DEV_TELEGRAM_BOT, DEV_TODOIST, DEV_TRELLO, DEV_X,
  DISCORD_CHANNELS, docusignToken, docusignUser, dropboxToken, type Apps, githubToken, googleMapsKey, instagramToken, instantlyKey, jiraToken, linearKey, linkedInPage, linkedInToken, notionToken, PEOPLE, shopifyToken, stripeKey, telegramUser, trelloToken, xToken,
} from '../fake-apps.ts'
import { idOf } from '../fake-apps/core.ts'
import { algoliaKey, DEV_ALGOLIA } from '../fake-apps/algolia.ts'
import { contentfulToken, DEV_CONTENTFUL } from '../fake-apps/contentful.ts'
import { DEV_N8N, n8nKey, n8nPassphrase } from '../fake-apps/n8n.ts'
import { DEV_SAP } from '../fake-apps/sap.ts'
import { GROUP as TELEGRAM_GROUP } from '../fake-apps/telegram.ts'
import { DISCORD_ROLES, DISCORD_SERVER } from '../fake-apps/discord.ts'
import { DEV_DYNAMICS } from '../fake-apps/dynamics.ts'
import { DEV_SALESFORCE } from '../fake-apps/salesforce.ts'
import { DEV_SUCCESSFACTORS } from '../fake-apps/successfactors.ts'
import { DEV_WORKDAY } from '../fake-apps/workday.ts'
import { selfSignedClient } from '../certificates.ts'
import { graphOf } from '../__tests__/fake-apps/graph-help.ts'
import { googleOf } from '../__tests__/fake-apps/google-help.ts'
import { deskToken } from '../fake-apps/desk.ts'

export interface CopySignIn {
  /** When this is another way to sign in to a system that stands here already. */
  system?: string
  /** Empty where nobody signs in. */
  secret: string
  sign_in?: JsonObject | 'key' | 'none'
  fields?: Record<string, string>
  given?: Record<string, string>
  /** What an administrator lets some actions go to. Without it, each goes exactly where the check wants it to. */
  only?: Record<string, Record<string, string[]>>
  /** Where a token is only made when somebody asks for it. */
  token?(apps: Apps): Promise<string>
  /** The same account at another interface of the vendor, where a token holds only at one. */
  others?(apps: Apps, scope: string): Promise<string>
  /** What has to be there first. */
  before?(apps: Apps): Promise<unknown>
  /** More of `given`, where it is only known once the copy runs. */
  finds?(apps: Apps): Promise<Record<string, string>>
  /** What a person does over there when the check asks them to. */
  person?(apps: Apps, does: PersonDoes): Promise<unknown>
  /** When the check begins. Else on a working day at eleven, as `START` of the tests says. */
  at?: string
  /** What the copy is called in `apps.state`, when it is not the name of the system. */
  service?: string
}
const certificate = selfSignedClient()
const personOf = (key: string) => PEOPLE.find((one) => one.key === key)!

const OFFICE_RIGHTS = APPS['microsoft-365']!.rights
/** Those of SharePoint's own interface go with a token of their own. */
const OFFICE_AT = Object.groupBy(Object.keys(OFFICE_RIGHTS), (right) => (right.startsWith('SharePoint:') ? 'sharepoint' : 'graph')) as Record<'sharepoint' | 'graph', string[]>
const OFFICE_FIELDS = { tenant: DEV_ENTRA.tenantId, sharepoint: 'fabrikam' }
const OFFICE = { colleague: 'editor@acme.test', site: 'https://fabrikam.sharepoint.com/sites/finance', list: 'Approvals', plan: 'Month end' }
/** What an administrator has given a program. */
async function officeProgram(apps: Apps): Promise<void> {
  await officeBefore(apps)
  await apps.do('microsoft', 'app', { application_permissions: Object.entries(OFFICE_RIGHTS).flatMap(([name, { of_program = name }]) => of_program ?? []) })
}
async function officeBefore(apps: Apps): Promise<void> {
  // a file that hung on an entry before the check came
  await apps.do('microsoft', 'list_item', { list: 'Approvals', fields: { Title: 'Offer 12' }, files: [{ name: 'offer.txt', text: 'The offer of the supplier.' }] })
  await apps.do('microsoft', 'site', { site: 'Finance', app: 'fullcontrol', owners: ['mia'], members: ['adam'] })
  await apps.do('microsoft', 'app', { agreed_for_everybody: Object.keys(OFFICE_RIGHTS).filter((right) => OFFICE_RIGHTS[right]!.by_administrator) })
}
/** One white point. */
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC'
async function officeFinds(apps: Apps): Promise<Record<string, string>> {
  const [{ group }] = (apps.state('microsoft') as { plans: Array<{ group: string }> }).plans as [{ group: string }]
  const graph = graphOf(() => apps)
  const token = await graph.asPerson('mia', 'Channel.ReadBasic.All', 'ChannelMessage.Read.All', 'OnlineMeetings.ReadWrite')
  const { body } = await graph.call(token, 'GET', `/teams/${group}/channels`)
  // what stood there before the check came: a picture in a message, and a meeting in which somebody has spoken
  const { ids } = await apps.do('microsoft', 'talks', { in: 'Finance/General', messages: [{ person: 'eddie', html: '<p>The desk <img src="picture:0" alt="image"></p>', pictures: [{ data: PICTURE, type: 'image/png' }] }] }) as { ids: string[] }
  const { body: picture } = await graph.call(token, 'GET', `/teams/${group}/channels/${encodeURIComponent(body.value[0].id)}/messages/${ids[0]}`)
  const { body: meeting } = await graph.call(token, 'POST', '/me/onlineMeetings', { subject: 'Month end', startDateTime: '2027-03-30T09:00:00Z', endDateTime: '2027-03-30T09:30:00Z' })
  await apps.do('microsoft', 'transcript', { meeting: meeting.id, says: [{ who: 'eddie', text: 'The invoices are booked.' }] })
  return { team: group, channel: body.value[0].webUrl, picture: picture.webUrl, meeting: meeting.joinWebUrl }
}

/** What the check asks them to write. */
const markOf = ({ words }: PersonDoes): string => /Nexgile check \d+/.exec(words.en)![0]

/** What a customer writes with a screenshot between two lines. Only the beginning of the picture is there, and it says how large the picture is. */
const withPicture = (text: string) => ({
  html: `<p>${text}</p><p><img src="cid:shot"></p>`,
  files: [{ name: 'image001.png', cid: 'shot', base64: Buffer.from('89504e470d0a1a0a0000000d49484452000002800000019008060000', 'hex').toString('base64') }],
})
/** Who works there has such a ticket already. */
const ticketWithPicture = (system: 'zendesk' | 'freshdesk') => (apps: Apps): Promise<unknown> => apps.do(system, 'write', { customer: 'kim', subject: 'It stops when I pay', ...withPicture('This comes up when I pay:') })

/** Without one, nobody can make a row from a template. */
const usualTask = (apps: Apps): Promise<unknown> => apps.do('notion', 'template', { title: 'A usual task', database: 'Tasks', text: '- [ ] Write down what is wrong' })

const INSTANTLY: CopySignIn = {
  secret: instantlyKey('fabrikam'), given: { sender: 'mia@fabrikam-lamps.test', reader: 'reader@elsewhere.test', credit: 'yes' },
  person: async (apps, does) => { const name = `${markOf(does)} a campaign`; await apps.do('instantly', 'let_it_send', { campaign: name }); await apps.do('instantly', 'answer_comes', { campaign: name, from: 'reader@elsewhere.test', text: 'Here is an answer.' }) },
}

export const COPIES: Readonly<Record<string, CopySignIn>> = {
  asana: { secret: asanaToken('olivia'), fields: { workspace: DEV_ASANA.workspace }, given: { colleague: personOf('mia').email, goal: 'Open five shops' } },
  // of the four teams of the company, only the third one is theirs
  'asana-in-one-team': { system: 'asana', secret: asanaToken('adam'), fields: { workspace: DEV_ASANA.workspace }, given: { colleague: personOf('mia').email } },
  'asana-without-teams': { system: 'asana', secret: asanaToken('olivia'), fields: { workspace: DEV_ASANA.workspace }, given: { colleague: personOf('mia').email, goal: 'Open five shops' }, before: async (apps) => void (await apps.do('asana', 'organization', { is: false })) },
  calendly: { secret: calendlyToken('mia'), person: (apps, does) => apps.do('calendly', 'book', { link: does.link, guest: 'otto', as: markOf(does) }) },
  clickup: { secret: clickupToken('eddie'), fields: { workspace: CLICKUP_WORKSPACE } },
  confluence: { secret: confluenceToken('mia', true), fields: { cloud: DEV_CONFLUENCE.cloud, site: DEV_CONFLUENCE.site } },
  'confluence-data-center': {
    service: 'confluence_data_center', secret: confluenceToken('mia', false), fields: { host: DEV_CONFLUENCE.host },
    person: (apps, does) => apps.do('confluence_data_center', 'comment', { page: /^Open the page "(.+?)"/.exec(does.words.en)![1]!, words: /mark the word "(\w+)"/.exec(does.words.en)![1]!, text: `${markOf(does)} a note in the text`, person: 'eddie' }),
  },
  freshdesk: { secret: deskToken('freshdesk', 'mia'), fields: { site: 'acme' }, before: ticketWithPicture('freshdesk') },
  intercom: {
    secret: deskToken('intercom', 'mia'), fields: { region: 'api' },
    person: (apps, does) => apps.do('intercom', 'write', { customer: 'kim', ...withPicture(markOf(does)) }),
  },
  linear: { secret: linearKey('eddie') },
  hubspot: {
    secret: deskToken('hubspot', 'mia'),
    person: (apps, does) => {
      const [mail] = /[\w-]+@example\.com/.exec(does.words.en) ?? []
      return mail === undefined ? apps.do('hubspot', 'write', { customer: 'kim', subject: markOf(does), ...withPicture('Please help.') }) : apps.do('hubspot', 'send_form', { values: { email: mail, message: 'Please help.' } })
    },
  },
  'microsoft-365': {
    service: 'microsoft', secret: '', sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: OFFICE_FIELDS, given: OFFICE, before: officeBefore, finds: officeFinds,
    token: (apps) => graphOf(() => apps).asPerson('mia', 'User.Read', ...OFFICE_AT.graph),
    others: async (apps, scope) => (await graphOf(() => apps).accountOf('mia', 'User.Read', ...OFFICE_AT.graph, ...OFFICE_AT.sharepoint)).tokenFor(scope),
  },
  'microsoft-365-program': {
    system: 'microsoft-365', service: 'microsoft', secret: DEV_ENTRA.connections.clientSecret, sign_in: { program: { client_id: DEV_ENTRA.connections.clientId, acts_for: ['service-desk@fabrikam.test'] } }, fields: OFFICE_FIELDS,
    given: { ...OFFICE, mailbox: 'service-desk@fabrikam.test' }, finds: officeFinds, before: officeProgram,
  },
  // SharePoint's own interface takes a program only with a certificate
  'microsoft-365-certificate': {
    system: 'microsoft-365', service: 'microsoft', secret: `${certificate.key}\n${certificate.certificate}`, sign_in: { certificate: { client_id: DEV_ENTRA.connections.clientId, acts_for: ['service-desk@fabrikam.test'] } }, fields: OFFICE_FIELDS,
    given: { ...OFFICE, mailbox: 'service-desk@fabrikam.test' }, finds: officeFinds,
    async before(apps) {
      await officeProgram(apps)
      await apps.do('microsoft', 'certificate', { pem: certificate.certificate })
    },
  },
  notion: { secret: notionToken('eddie'), before: usualTask },
  'notion-connection': { system: 'notion', secret: notionToken('connection'), before: usualTask },
  shopify: {
    secret: shopifyToken('adam'), fields: { shop: DEV_SHOPIFY.shop },
    person: (apps, does) => (does.words.en.includes('product') ? apps.do('shopify', 'product', { title: markOf(does) }) : apps.do('shopify', 'order', { note: markOf(does) })),
  },
  slack: { secret: DEV_SLACK_APP.botToken, given: { channel: idOf('C0', 'general'), mail: personOf('mia').email } },
  'slack-person': { system: 'slack', secret: DEV_SLACK_APP.userToken('mia'), given: { channel: idOf('C0', 'general'), mail: personOf('mia').email } },
  discord: { secret: DEV_DISCORD_BOT.token, given: { channel: DISCORD_CHANNELS.general, server: DISCORD_SERVER, role: DISCORD_ROLES.guest } },
  // whether a thread lies in a channel that is on the list has to be asked first
  'discord-listed': {
    system: 'discord', secret: DEV_DISCORD_BOT.token, given: { channel: DISCORD_CHANNELS.general, server: DISCORD_SERVER, role: DISCORD_ROLES.guest },
    only: Object.fromEntries(['send-message', 'delete-channel'].map((action) => [action, { channel: [DISCORD_CHANNELS.general] }])),
  },
  telegram: {
    secret: DEV_TELEGRAM_BOT.token, given: { chat: String(telegramUser(personOf('mia'))), group: String(TELEGRAM_GROUP.id) },
    before: (apps) => { apps.do('telegram', 'say', { person: 'mia', text: 'Hello' }); apps.do('telegram', 'group', { person: 'mia', add: true }); return apps.do('telegram', 'admin', {}) },
  },
  // Telegram tells of a group other things than of a chat with one person
  'telegram-group': { system: 'telegram', secret: DEV_TELEGRAM_BOT.token, given: { chat: String(TELEGRAM_GROUP.id), group: String(TELEGRAM_GROUP.id) }, before: (apps) => { apps.do('telegram', 'group', { person: 'mia', add: true }); return apps.do('telegram', 'admin', {}) } },
  'sap-s4hana': { service: 'sap', secret: deskToken('sap', 'adam'), fields: { host: DEV_SAP.host, client: DEV_SAP.client, user: DEV_SAP.user }, given: { order: '4500000001', customer: '17100001', taxCode: 'V0' } },
  successfactors: {
    secret: `${certificate.key}\n${certificate.certificate}`, sign_in: { certificate: { client_id: DEV_SUCCESSFACTORS.clientId, user: DEV_SUCCESSFACTORS.user } }, fields: { host: DEV_SUCCESSFACTORS.host, company: DEV_SUCCESSFACTORS.company },
    given: { mail: personOf('mia').email }, before: (apps) => apps.do('successfactors', 'certificate', { pem: certificate.certificate }),
  },
  workday: {
    secret: deskToken('workday', 'olivia'), sign_in: { area: { client_id: DEV_WORKDAY.clientId } }, fields: { host: DEV_WORKDAY.host, pages: DEV_WORKDAY.pages, tenant: DEV_WORKDAY.tenant },
    given: { mail: personOf('mia').email, report: 'oowner/Headcount_by_Unit' },
  },
  box: { secret: boxToken('mia'), sign_in: { area: { client_id: DEV_BOX.clientId } }, given: { colleague: personOf('eddie').email } },
  dropbox: { secret: dropboxToken('mia'), sign_in: { area: { client_id: DEV_DROPBOX.clientId } }, given: { colleague: personOf('eddie').email } },
  docusign: {
    secret: docusignToken('mia'), sign_in: { area: { client_id: DEV_DOCUSIGN.clientId } }, fields: { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account },
    given: { signer: personOf('mia').email },
  },
  jira: { secret: jiraToken('olivia', true), fields: { cloud: DEV_JIRA.cloud, site: DEV_JIRA.site }, given: { colleague: 'editor@acme.test' } },
  'jira-data-center': { service: 'jira_data_center', secret: jiraToken('olivia', false), fields: { host: DEV_JIRA.host }, given: { colleague: 'editor@acme.test' } },
  github: { secret: githubToken('olivia'), given: { repo: 'acme/tools', newRepository: 'acme/nexgile-check', workflow: 'ci.yml' } },
  'github-server': { system: 'github', service: 'github_enterprise_server', secret: githubToken('olivia', true), fields: { ...DEV_GITHUB_SERVER }, given: { repo: 'acme/tools', newRepository: 'acme/nexgile-check', workflow: 'ci.yml' } },
  'box-program': { system: 'box', secret: DEV_BOX.clientSecret, sign_in: { program: { client_id: DEV_BOX.clientId } }, fields: { enterprise: DEV_BOX.enterprise }, given: { colleague: 'editor@acme.test' } },
  'docusign-program': {
    system: 'docusign', secret: '', sign_in: { certificate: { client_id: DEV_DOCUSIGN.clientId, user: docusignUser('mia') } }, fields: { host: DEV_DOCUSIGN.host, sign_in: DEV_DOCUSIGN.signIn, account: DEV_DOCUSIGN.account },
    given: { signer: personOf('mia').email }, token: async (apps) => ((await apps.do('docusign', 'rsa_key', {})) as { private_key: string }).private_key,
  },
  dynamics: { secret: '', sign_in: { area: { client_id: DEV_ENTRA.connections.clientId } }, fields: { environment: DEV_DYNAMICS.environment, tenant: DEV_DYNAMICS.tenant }, token: async (apps) => ((await apps.do('dynamics', 'token', { person: 'mia' })) as { access_token: string }).access_token },
  salesforce: { secret: deskToken('salesforce', 'mia'), sign_in: { area: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site } },
  // the made-up arXiv counts in real time, and a check of a copy in one of its own
  arxiv: { secret: '', sign_in: 'none', before: async (apps) => apps.limits(false) },
  'hacker-news': { service: 'hacker_news', secret: '', sign_in: 'none' },
  algolia: { secret: algoliaKey(), fields: { app: DEV_ALGOLIA.fabrikam, region: 'us' }, given: { index: 'products' } },
  contentful: { secret: contentfulToken(), fields: { host: 'contentful.com', space: DEV_CONTENTFUL.fabrikam, environments: 'master, staging' }, given: { kind: 'Author' } },
  n8n: { secret: JSON.stringify({ key: n8nKey(), signing_key: n8nPassphrase() }), fields: { host: DEV_N8N.host }, given: { workflow: 'Check an order' } },
  'google-maps': { service: 'google_maps', secret: googleMapsKey(), fields: { project: DEV_GOOGLE_MAPS.project }, given: { start: 'Hafenstraße 4, Köln', end: 'Industriestraße 12, Siegburg' } },
  apollo: { secret: apolloKey('fabrikam'), before: (apps) => apps.do('apollo', 'phones_after', { seconds: 30 }), given: { domain: 'northwind.test', phone: 'yes', sequence: 'After the fair in Bonn', mailbox: personOf('mia').email } },
  linkedin: { secret: linkedInToken('mia'), sign_in: { area: { client_id: DEV_LINKEDIN.clientId } }, given: { page: linkedInPage('fabrikam') }, person: (apps, does) => apps.do('linkedin', 'say', { post: /urn:li:\w+:\d+/.exec(does.link!)![0], text: markOf(does), as: 'kim' }) },
  x: { secret: xToken('mia'), sign_in: { area: { client_id: DEV_X.clientId } }, given: { other: '@kim_kunde', list: 'Press' }, person: (apps, does) => apps.do('x', 'post', { text: `@fabrikam ${markOf(does)}`, as: 'una' }) },
  youtube: {
    service: 'google', secret: '', sign_in: { area: { client_id: 'nexgile' } }, token: (apps) => googleOf(() => apps).asPerson('mia', ...Object.keys(APPS.youtube!.rights)),
    person: (apps, does) => apps.do('google', 'comment', { video: new URL(does.link!).searchParams.get('v'), text: markOf(does), as: 'una' }),
  },
  instagram: {
    secret: instagramToken('mia'), sign_in: { area: { client_id: DEV_INSTAGRAM.clientId } }, finds: async (apps) => ({ picture: `${apps.at('www.instagram.com')}/made-up/picture.jpg` }),
    person: (apps, does) => (does.link!.includes('ig.me') ? apps.do('instagram', 'message', { text: markOf(does), as: 'una' }) : apps.do('instagram', 'comment', { post: does.link, text: markOf(does), as: 'una' })),
  },
  instantly: INSTANTLY,
  // a campaign that waits for the morning says why it does not send
  'instantly-at-night': { ...INSTANTLY, system: 'instantly', at: '2027-03-31T22:00:00Z' },
  'google-workspace': { service: 'google', secret: '', sign_in: { area: { client_id: 'nexgile' } }, given: { colleague: 'editor@acme.test' }, token: (apps) => googleOf(() => apps).asPerson('mia', 'openid', 'userinfo.email', ...Object.keys(APPS['google-workspace']!.rights)) },
  'google-workspace-program': {
    system: 'google-workspace', service: 'google', secret: '', sign_in: { service_account: { acts_for: ['member@acme.test'] } }, given: { colleague: 'editor@acme.test', mailbox: 'member@acme.test' },
    async token(apps) {
      await apps.do('google', 'service_account', { delegated_scopes: Object.keys(APPS['google-workspace']!.rights) })
      return JSON.stringify(await googleOf(() => apps).newKey())
    },
  },
  stripe: { secret: stripeKey('adam'), fields: { account: DEV_STRIPE.account }, person: (apps, does) => apps.do('stripe', 'pay', { customer: 'kim', coins: 1200, ...(does.words.en.includes('transfer') ? { about: `${markOf(does)}, transfer`, by: 'customer_balance' } : { about: markOf(does) }) }) },
  todoist: { secret: DEV_TODOIST.personalToken('mia') },
  zendesk: { secret: deskToken('zendesk', 'adam'), fields: { site: 'acme' }, before: ticketWithPicture('zendesk') },
  trello: { secret: trelloToken('eddie'), fields: { api_key: DEV_TRELLO.key }, given: { colleague: '@miamember' } },
}
