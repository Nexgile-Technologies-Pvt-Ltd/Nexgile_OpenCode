/**
 * "You find your invoice here", and the page asks the customer for the password of an employee (#2215, docs/agents/for-colleagues.md#a-page-that-only-colleagues-can-open).
 * Every system gives an agent the address of its own page with each record, and a model puts it into its letter. Whether somebody without an account can open a
 * page, its address says: a program knows the usual systems, with their pages for everybody, and the names and numbers that lead into a network. It opens nothing.
 */
import { linksIn } from '../unfinished/contacts.ts'
import type { Stretch } from './sentences.ts'

export interface ClosedLink extends Stretch {
  /** As it stands in the text. */
  written: string
  /**
   * `system`: a page of a system in which only colleagues have an account. `network`: it leads into the company's own network, or to one machine.
   * `programs`: what stands there is for programs. `ends`: somebody has signed it for a short time, and the text does not say so.
   */
  why: 'system' | 'network' | 'programs' | 'ends'
  /** What the system is called, or for `ends`, the moment: `2027-01-02T15:00:00.000Z`. Null: nobody knows it. */
  where: string | null
  /** Its address says it for sure. Not sure is a page that somebody may have opened for everybody, such as a document in Google Drive. */
  isSure: boolean
}

interface System {
  name: string
  /** The name of the machine, in small letters and without "www.". */
  host: RegExp
  /** The pages for people with an account. Left out: all but `open`. */
  closed?: RegExp
  /** The pages that everybody can open who has their address. They are asked first. */
  open?: RegExp
  /** Somebody can have opened one of its pages for everybody, and its address does not say so. */
  maybe?: true
}
const at = (...names: string[]): RegExp => new RegExp(String.raw`^(?:${names.map((name) => name.replaceAll('.', String.raw`\.`).replaceAll('*', String.raw`[a-z\d-]+(?:\.[a-z\d-]+)*`)).join('|')})$`, 'u')

/** What a page is, its path says, with what stands behind "?" and "#". The first one that fits counts. */
const SYSTEMS: readonly System[] = [
  // ── Files, mail and chats ──
  // a link that was shared has the kind of the file in front and is made for the one who gets it: `/:w:/s/…`. `/:w:/r/…` is the page itself
  { name: 'OneDrive', host: at('*-my.sharepoint.com', '*-my.sharepoint.de', '*-my.sharepoint.us', '*-my.sharepoint.cn'), open: /^\/(?::\p{L}:\/(?!r\/)|.*guestaccess\.aspx)/iu },
  { name: 'SharePoint', host: at('*.sharepoint.com', '*.sharepoint.de', '*.sharepoint.us', '*.sharepoint.cn'), open: /^\/(?::\p{L}:\/(?!r\/)|.*guestaccess\.aspx)/iu },
  { name: 'Microsoft Teams', host: at('teams.microsoft.com', 'teams.cloud.microsoft'), closed: /^\/(?:_|v2|l\/(?:message|channel|team|file|entity|chat|app|task)\b)/iu },
  { name: 'Outlook', host: at('outlook.office.com', 'outlook.office365.com', 'outlook.cloud.microsoft'), closed: /^\/(?:mail|owa|calendar|people|groups|host)\b/iu, open: /\/(?:bookings?|bookwithme|published)\b|^\/owa\/calendar\//iu },
  { name: 'Microsoft Planner', host: at('planner.cloud.microsoft', 'tasks.office.com') },
  { name: 'Microsoft Graph', host: at('graph.microsoft.com') },
  { name: 'Power BI', host: at('app.powerbi.com', 'app.fabric.microsoft.com'), open: /^\/view\b/iu },
  { name: 'Power Platform', host: at('make.powerapps.com', 'apps.powerapps.com', 'make.powerautomate.com', 'flow.microsoft.com') },
  { name: 'Gmail', host: at('mail.google.com') },
  { name: 'Google Chat', host: at('chat.google.com') },
  { name: 'Google Calendar', host: at('calendar.google.com', 'google.com'), closed: /^\/calendar\/(?:u\/\d+\/)?(?:r\b|event\?(?:.*&)?eid=)/iu, maybe: true },
  { name: 'Google Drive', host: at('drive.google.com'), closed: /^\/(?:u\/\d+\/|a\/[^/]+\/)?(?:file|drive|open|folderview)\b/iu, maybe: true },
  { name: 'Google Forms', host: at('docs.google.com'), closed: /^\/forms\/(?:u\/\d+\/)?d\/(?!e\/)[^/]+\/edit/iu },
  { name: 'Google Docs', host: at('docs.google.com'), closed: /^\/(?:a\/[^/]+\/)?(?:document|spreadsheets|presentation)\/(?:u\/\d+\/)?d\/(?!e\/)/iu, open: /\/pub(?:html)?\b/iu, maybe: true },
  { name: 'Box', host: at('app.box.com', '*.app.box.com', 'box.com'), closed: /^\/(?:file|folder|notes)\//iu, open: /[?&]s=/iu },
  { name: 'Dropbox', host: at('dropbox.com'), closed: /^\/(?:home|work|personal)\b/iu },
  { name: 'Slack', host: at('app.slack.com', 'files.slack.com', '*.slack.com'), closed: /^\/(?:archives|files|files-pri|client|team|messages)\b/iu },
  // ── Tasks and pages of a team ──
  { name: 'Confluence', host: at('*.atlassian.net'), closed: /^\/wiki\//iu, open: /^\/wiki\/external\//iu, maybe: true },
  { name: 'Jira', host: at('*.atlassian.net'), closed: /^\/(?:browse|jira|secure|projects|issues|rest|plugins)\b/iu },
  { name: 'Atlassian', host: at('admin.atlassian.com', 'api.atlassian.com') },
  { name: 'Trello', host: at('trello.com'), closed: /^\/[bc]\//iu, maybe: true },
  { name: 'Notion', host: at('notion.so', 'app.notion.com'), closed: /[\da-f]{32}|[\da-f]{8}-[\da-f]{4}-/iu, maybe: true },
  { name: 'Asana', host: at('app.asana.com'), open: /^\/(?:read-only|-\/)/iu },
  { name: 'Linear', host: at('linear.app'), closed: /^\/[^/]+\/(?:issue|project|projects|view|views|team|teams|inbox|settings|initiative|initiatives|profiles|cycle|document|my-issues)\b/iu },
  { name: 'monday.com', host: at('*.monday.com'), closed: /^\/(?:boards|docs|workspaces|dashboards|overviews|users)\b/iu },
  { name: 'ClickUp', host: at('app.clickup.com') },
  { name: 'Airtable', host: at('airtable.com'), closed: /^\/app\w+(?:\/(?!shr|.*\/form\b)|$)/iu },
  { name: 'Miro', host: at('miro.com'), closed: /^\/app\/(?:board|dashboard)\b/iu, maybe: true },
  { name: 'Basecamp', host: at('3.basecamp.com', '4.basecamp.com') },
  { name: 'Azure DevOps', host: at('dev.azure.com', '*.visualstudio.com'), maybe: true },
  // ── Customers ──
  { name: 'Salesforce', host: at('*.lightning.force.com', '*.my.salesforce.com', 'login.salesforce.com'), open: /^\/sfc\/(?:p|dist)\//iu },
  { name: 'Microsoft Dynamics 365', host: new RegExp(String.raw`^(?:[a-z\d-]+(?:\.api)?\.crm\d*\.dynamics\.com|businesscentral\.dynamics\.com|[a-z\d.-]+\.operations(?:\.\w+)?\.dynamics\.com)$`, 'u') },
  { name: 'HubSpot', host: /^app(?:-[a-z\d]+)?\.hubspot\.com$/u, closed: /^\/(?:contacts|live-messages|help-desk|reports-dashboard|reports|tasks|workflows|settings|sales-workspace|private-apps|inbox|discussion)\b/iu },
  { name: 'Pipedrive', host: at('*.pipedrive.com'), closed: /^\/(?:deal|person|organization|leads|pipeline|activities|mail|projects|settings|progress)\b/iu },
  { name: 'Zoho', host: /^(?:crm|desk|books|inventory|people|projects)\.zoho\.(?:com|eu|in|com\.au|jp|ca|sa)$/u, closed: /^\/(?:crm|agent|support|app|portal\/[^/]+\/agent|people|home)\b/iu, open: /\/portal\/[^/]+\/(?!agent)/iu },
  { name: 'Zendesk', host: at('*.zendesk.com'), closed: /^\/(?:agent|admin|api|tickets|settings)\b/iu, open: /^\/tickets\/new/iu },
  { name: 'Freshdesk', host: at('*.freshdesk.com', '*.freshservice.com'), closed: /^\/(?:a|helpdesk|api|admin)\b/iu },
  { name: 'Freshsales', host: at('*.myfreshworks.com'), closed: /^\/crm\b/iu },
  { name: 'ServiceNow', host: at('*.service-now.com'), closed: /^\/(?:now|api|nav_to\.do|[a-z_\d]+\.do)\b/iu },
  { name: 'Intercom', host: /^app(?:\.(?:eu|au))?\.intercom\.(?:com|io)$/u },
  { name: 'Front', host: at('app.frontapp.com') },
  { name: 'Help Scout', host: at('secure.helpscout.net') },
  { name: 'Gorgias', host: at('*.gorgias.com'), closed: /^\/(?:app|api)\b/iu },
  // ── Goods, money and people ──
  { name: 'Shopify', host: at('admin.shopify.com') },
  { name: 'Shopify', host: at('*.myshopify.com'), closed: /^\/admin\b/iu },
  { name: 'Stripe', host: at('dashboard.stripe.com'), open: /^\/receipts\//iu },
  { name: 'Xero', host: at('go.xero.com') },
  { name: 'QuickBooks', host: at('qbo.intuit.com', '*.qbo.intuit.com') },
  { name: 'NetSuite', host: at('*.app.netsuite.com', 'system.netsuite.com'), closed: /^\/app\/(?!site\/)/iu },
  { name: 'SAP', host: at('*.s4hana.cloud.sap', '*.s4hana.ondemand.com', '*.successfactors.com', '*.successfactors.eu') },
  { name: 'Lexware Office', host: at('app.lexoffice.de', 'app.lexware.de') },
  { name: 'sevdesk', host: at('my.sevdesk.de') },
  { name: 'DATEV', host: at('apps.datev.de') },
  { name: 'Personio', host: at('*.app.personio.com', '*.personio.de', '*.personio.com'), closed: /^\/(?:staff|employees|absence|attendance|recruiting|payroll|v\d)\b/iu },
  { name: 'Workday', host: at('*.myworkday.com') },
  { name: 'BambooHR', host: at('*.bamboohr.com'), closed: /^\/(?:employees|home|files|reports|settings|api)\b/iu },
  { name: 'DocuSign', host: /^(?:apps?|apps-d|appdemo)\.docusign\.com$/u, closed: /^\/(?:send|documents|home|templates|reports)\b/iu },
  // ── Machines ──
  { name: 'Microsoft Azure', host: at('portal.azure.com') },
  { name: 'Google Cloud', host: at('console.cloud.google.com', 'admin.google.com') },
  { name: 'AWS', host: at('console.aws.amazon.com', '*.console.aws.amazon.com') },
  { name: 'Sentry', host: at('*.sentry.io'), closed: /^\/(?:issues|organizations|projects|performance)\b/iu, open: /\/share\//iu },
  { name: 'Grafana', host: at('*.grafana.net'), closed: /^\/(?:d|explore|alerting|a)\//iu },
]
/** What a maker of systems shows to everybody, also where its customers have their own machines beside it, and the lists of mistakes of well-known programs. */
const FOR_EVERYBODY = /^(?:(?:developers?|docs?(?!\.google\.com$)|learn|help|community|status|blog|partners|marketplace|trailhead|forums?|support)\..+|(?:jira|confluence|support|www)\.atlassian\.com|api\.sap\.com|issues\.apache\.org|bugs\.openjdk\.org)$/u
/** On the machine of a company, whatever it is called there: nobody else has pages with such a path. */
const ANYWHERE: readonly System[] = [
  { name: 'SAP', host: /./u, closed: /^\/sap\/(?:bc|opu)\//iu },
  { name: 'Odoo', host: /./u, closed: /^\/(?:web(?:\?[^#]*)?#(?:.*&)?(?:model|action|id|cids)=|odoo\/(?:action-|[a-z-]+\/\d))/iu },
  { name: 'Jira', host: /./u, closed: /^\/(?:jira\/)?(?:browse\/[A-Z][A-Z\d_]+-\d+\b|secure\/[A-Z]\w+\.jspa\b|rest\/api\/\d)/u },
  { name: 'Confluence', host: /^(?:confluence|wiki)\./u, closed: /^\/(?:confluence\/)?(?:display|pages|spaces)\//iu },
  { name: 'WordPress', host: /./u, closed: /^\/(?:.*\/)?wp-admin\//iu },
  // our own: a run, a request, a case
  { name: 'Nexgile', host: /./u, closed: /^\/(?:agents\/areas\/[^/]+\/\w|areas\/[^/]+\/(?:runs|inbox|cases)\/(?:[a-z]+-)?[\da-f]{8}-)/iu },
]
/** What people call the machine of such a system. Not sure: `admin.example.com` can be a page for customers who look after their own account. */
const LIKE_INSIDE = /^(?:intranet|erp|crm|sap|jira|confluence|sharepoint|backoffice|back-office|backend|staging|admin)[\d-]*\./u
/** `https://shop.example.com/admin/orders/4711` */
const ADMIN_PAGE = /^\/(?:admin|backend|backoffice|administrator)\/./iu
/** What a program reads. A company whose customers write programs tells them such addresses too, so it is not sure. */
const FOR_PROGRAMS = { host: /^(?:api|rest|graphql|odata)[\d-]*\.|\.(?:api|rest)\./u, path: /^\/(?:[^/?#]+\/)?(?:(?:api|rest|odata|soap)\/.|graphql\b)/iu, page: /\/(?:docs?|documentation|reference|swagger|redoc|help|status)\b/iu }

// ── Into a network ──

/** Names that no machine on the internet has, as `packages/agent-runtime/src/http/addresses.ts` has them. */
const INSIDE_NAMED = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|private|corp|home|lan|home\.arpa)$/u
function isInside(host: string): boolean {
  if (host.startsWith('[')) return /^\[(?:::1?|f[cd][\da-f]{2}:.*|fe[89ab][\da-f]:.*)\]$/u.test(host)
  const four = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u.exec(host)
  if (four) {
    const [a, b] = [Number(four[1]), Number(four[2])]
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128)
  }
  return !host.includes('.') || INSIDE_NAMED.test(host)
}

/** "Open http://192.168.1.1 to set up your new router": everybody has such a machine at home. */
const AT_HOME = /^(?:192\.168\.\d+\.\d+|127\.\d+\.\d+\.\d+|\[::1\]|(?:.+\.)?local(?:host)?|.+\.home|fritz\.box)$/u

// ── For a short time ──

const DAY_MS = 86_400_000
/** Whoever reads the letter within a week can still open it. */
const LONG_ENOUGH_MS = 7 * DAY_MS
/** `20270102T140000Z`, as Amazon and Google write a moment. */
const shortMoment = (text: string): number => Date.parse(text.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/u, '$1-$2-$3T$4:$5:$6Z'))
const SIGNED = /^(?:(?:x-amz-|x-goog-)?signature|sig|token|tempauth|hmac|policy|key-pair-id|awsaccesskeyid|googleaccessid)$/u
/** When a link stops working that somebody has signed for a time. Undefined: nobody has. Null: it is signed for a time, and its address does not say until when. */
function endOf(query: ReadonlyMap<string, string>): number | null | undefined {
  for (const by of ['x-amz-', 'x-goog-']) {
    const [from, seconds] = [shortMoment(query.get(`${by}date`) ?? ''), Number(query.get(`${by}expires`) ?? Number.NaN)]
    if (Number.isFinite(seconds)) return Number.isFinite(from) ? from + seconds * 1000 : null
  }
  if (![...query.keys()].some((name) => SIGNED.test(name))) return undefined
  const moment = Date.parse(query.get('se') ?? '')
  if (Number.isFinite(moment)) return moment
  const since = Number(query.get('expires') ?? query.get('exp') ?? query.get('expiry') ?? Number.NaN)
  if (Number.isFinite(since) && since > 1_000_000_000) return since > 100_000_000_000 ? since : since * 1000
  // SharePoint signs the address of a file for an hour
  return query.has('tempauth') ? null : undefined
}
/** The text says that the link does not work for ever, in the sentence of the link or beside it. */
const SAYS_UNTIL = new RegExp(String.raw`(?<!\p{L})(?:${[
  'valid', 'expir\\p{L}*', '(?:works?|available|open|active|online) (?:only )?(?:for|until|till)', 'gültig', 'verfällt', 'läuft [^.]{0,40}ab', '(?:erreichbar|abrufbar|verfügbar|funktioniert) [^.]{0,20}(?:bis|für|nur)',
  'valable', 'valide', 'disponible (?:jusqu|hasta|durante|pendant)', 'caduca', 'válid\\p{L}*', 'vence', 'scad\\p{L}*', 'valid[aoi]', 'geldig', 'verloop\\p{L}*', 'beschikbaar tot', 'ważn\\p{L}*', 'wygasa\\p{L}*',
  '\\d+[ \\u00a0-]?(?:hours?|minutes?|stunden|minuten|heures|horas|minutos|ore|minuti|uur|godzin\\p{L}*)',
].join('|')})(?!\p{L})`, 'iu')
const BESIDE = 200

// ── One link ──

/** Mail programs and Google put an address of their own in front, and the page stands inside it. */
const WRAPPED: ReadonlyArray<readonly [host: RegExp, name: string]> = [[/(?:^|\.)safelinks\.protection\.(?:outlook\.com|office365\.us)$/u, 'url'], [/^(?:www\.)?google\.\w+(?:\.\w+)?$/u, 'q'], [/^l\.(?:facebook|instagram)\.com$/u, 'u']]
function pageOf(link: string): URL | null {
  const whole = link.replaceAll('&amp;', '&')
  const page = URL.parse(/^https?:\/\//iu.test(whole) ? whole : `https://${whole}`)
  if (page === null) return null
  const inside = WRAPPED.find(([host]) => host.test(page.hostname))
  const other = inside && (inside[1] !== 'q' || page.pathname === '/url') ? URL.parse(page.searchParams.get(inside[1]) ?? '') : null
  return other !== null && /^https?:$/u.test(other.protocol) ? other : page
}

type Is = Pick<ClosedLink, 'why' | 'where' | 'isSure'>
const isOne = ({ closed, open }: System, path: string): boolean => !open?.test(path) && (closed === undefined || closed.test(path))
/** Who can open the page. Null: everybody, as far as its address says it. `now`: to know whether a link that was signed for a time works long enough. */
export function closedPage(link: string, now: number): Is | null {
  const page = pageOf(link)
  if (page === null) return null
  const host = page.hostname.toLowerCase().replace(/\.$/u, '').replace(/^www\./u, '')
  if (isInside(host)) return { why: 'network', where: null, isSure: !AT_HOME.test(host) }
  const query = new Map([...page.searchParams].map(([name, value]) => [name.toLowerCase(), value] as const))
  const until = endOf(query)
  if (until !== undefined) return until !== null && until - now >= LONG_ENOUGH_MS ? null : { why: 'ends', where: until === null ? null : new Date(until).toISOString(), isSure: false }
  const path = `${page.pathname}${page.search}${page.hash}`
  if (FOR_EVERYBODY.test(host)) return null
  const known = SYSTEMS.filter((one) => one.host.test(host))
  const system = (known.length > 0 ? known : ANYWHERE.filter((one) => one.host.test(host))).find((one) => isOne(one, path))
  // the first page of a system names it, and shows nothing that anybody could miss
  if (system) return path === '/' ? null : { why: 'system', where: system.name, isSure: system.maybe !== true }
  if (known.length > 0) return null
  if (!FOR_PROGRAMS.page.test(path) && (FOR_PROGRAMS.path.test(path) || (FOR_PROGRAMS.host.test(host) && path !== '/'))) return { why: 'programs', where: null, isSure: false }
  return path !== '/' && (LIKE_INSIDE.test(host) || ADMIN_PAGE.test(path)) ? { why: 'system', where: null, isSure: false } : null
}

/** Why whoever gets a text cannot open a link in it, in the words for whoever has written it. */
export function whyClosed({ why, where, isSure }: Is): string {
  if (why === 'network') return isSure ? 'it leads into the network of your company, and nobody outside can open it' : 'it leads to a machine beside whoever opens it, and to no page on the internet'
  if (why === 'programs') return 'what stands there is for programs, and it is no page for people'
  if (why === 'ends') return where === null ? 'it works only for a short time, and your text does not say so' : `it works only until ${where}, and your text does not say so`
  if (where === null) return 'it looks like a page for colleagues, and whoever gets this may not be able to open it'
  return isSure ? `it is a page in ${where}, and only colleagues can open it` : `it is a page in ${where}, and nothing says that somebody without an account can open it`
}

/** What helps somebody more than a page that asks them for a password. */
export const INSTEAD_OF_A_LINK = 'In place of the link, write what they need to know of that page, send the file itself, or name a page that customers can open.'

/** The links in a text that whoever gets it cannot open, or not for long. */
export function closedLinksIn(text: string, now: number): ClosedLink[] {
  return linksIn(text).flatMap(({ start, end, written }) => {
    const is = closedPage(written, now)
    if (is === null || (is.why === 'ends' && SAYS_UNTIL.test(`${text.slice(Math.max(0, start - BESIDE), start)} ${text.slice(end, end + BESIDE)}`))) return []
    return [{ start, end, written, ...is }]
  })
}
