/** Why a page stands where it does in the report of a source, and why a reading came to no good end, in a sentence for people. Programs go by the code. */
import { whyNotRead } from '../knowledge-bases/words.ts'
import type { ClosedReason } from '@nexgile/document-systems/readers'
import type { SystemProblemCode } from './document-system.ts'
import type { WhyNoBrowser } from './in-browser.ts'
import type { NO_ANSWER } from './rights.ts'
import type { SiteWhy } from './site.ts'
import { isNameThere, isSystem } from './there.ts'

type OwnWhy = 'elsewhere' | 'blocked' | 'not_published' | 'being_edited' | 'too_many_rows' | 'export_too_large' | 'unsupported_type' | 'empty_file' | 'scripts' | 'pictures' | 'empty' | 'unreadable' | 'settings' | 'person' | 'most' | 'refused' | 'of_others' | 'leads_out' | 'next_time' | 'missing' | 'heavy' | 'page_broke' | 'no_browser' | 'places' | 'is_file' | 'browser_busy'

const OF_PAGE: Record<SiteWhy | OwnWhy, string> = {
  robots: 'The site asks programs in its robots.txt not to read this page.',
  ai_input: 'The site asks programs in its robots.txt not to give its pages to AI models, or not to keep them (Content-Signal).',
  robots_away: 'The site does not say in its robots.txt what programs may read, because that file cannot be read now.',
  noindex: 'The page asks programs not to keep its text ("noindex").',
  sign_in: 'The page is behind a sign-in.',
  forbidden: 'The site does not show this page to everybody.',
  not_found: 'There is no such page.',
  elsewhere: 'It is somewhere else now, and not among what this source reads.',
  blocked: 'The system does not give it away now, because somebody has locked it, or because the account of the connection may not read it.',
  not_published: 'Nobody has published it yet.',
  being_edited: 'Somebody is writing it anew. The system gives only the draft of what was published.',
  too_many_rows: 'It is a table with more rows than one document may have.',
  export_too_large: 'The system makes no file of it, because it is too large.',
  unsupported_type: 'The Runtime reads no files of this kind.',
  empty_file: 'It is empty.',
  status: 'The site answers with an error.',
  other_site: 'The page leads to another site, which this source does not read.',
  loop: 'The page leads back to itself.',
  timeout: 'The site did not answer in time.',
  no_host: 'Nobody knows a site with this name.',
  host_inside: 'The address is in your own network, and the settings of the Runtime do not name it under connectionHosts.',
  host_never: 'The address leads to a place that the Runtime never asks.',
  certificate: 'The certificate of the site cannot be trusted.',
  proxy: 'The proxy of the Runtime opens no way to the site. Whoever looks after the proxy can let this address through.',
  host_refused: 'The settings of the Runtime name the only hosts that it calls, and the host of the site is not among them ("network.only").',
  connection: 'The line to the site broke.',
  too_large: 'It is larger than a page or a file may be.',
  type: 'It is no page and no file with a text.',
  busy: 'The site has asked for a pause.',
  scripts: 'The page shows its text only to a browser that runs its scripts.',
  pictures: 'There are only pictures on the page.',
  empty: 'There is no text in it.',
  unreadable: 'It could not be read.',
  settings: 'The settings of the source do not take it.',
  person: 'Somebody has taken it out of the knowledge base.',
  most: 'There are more pages than the source may take.',
  refused: 'The owner of the knowledge base has refused it.',
  of_others: 'A document with this address is in the knowledge base already, and it does not come from this source.',
  leads_out: 'It leads to a page that is not read.',
  next_time: 'Somebody has changed the knowledge base while it was read. It comes with the next reading.',
  missing: 'The element for which the reading waits did not come, or there was nothing in it.',
  heavy: 'The page needs more memory in a browser than one page may have.',
  page_broke: 'The page did not come to an end in the browser. A program on it may run for ever.',
  no_browser: 'The page shows its text only in a browser, and there was none.',
  places: 'The page takes its scripts from another place, which the settings of the source do not name.',
  is_file: 'This is a file and no page. A source that reads files behind links too makes a document of it.',
  browser_busy: 'All browsers are at work for others. Try it once more in a minute.',
}
/** The words that a program may meet in a report, beside those of a file that cannot be read. */
export const PAGE_WHYS: readonly string[] = Object.keys(OF_PAGE)
/** Where a file of a document system has another sentence than a page of a website. */
const OF_FILE: Partial<typeof OF_PAGE> = {
  status: 'The document system answers with an error for this one, for example because somebody has locked it.',
  connection: 'The line to the document system broke.',
  not_found: 'It is not there any more, or the account of the connection may not see it.',
  too_large: 'It is larger than a file may be.',
  type: 'It is no file with a text.',
  scripts: 'There is no text in it.',
  pictures: 'There are only pictures in it.',
  most: 'There are more files than the source may take.',
}
/** `address`: its address in the report. Null: there is nothing to say. */
export const whyOfPage = (why: string | null, address = ''): string | null =>
  why === null ? null : ((isNameThere(address) ? OF_FILE[why as keyof typeof OF_PAGE] : undefined) ?? (Object.hasOwn(OF_PAGE, why) ? OF_PAGE[why as keyof typeof OF_PAGE] : whyNotRead(why)))

export type WhyEnded = 'no_answer' | 'busy' | 'too_long' | 'connection' | 'no_room' | 'changed' | 'paused' | 'refused' | 'place_gone' | 'no_browser' | 'program'
const OF_READING: Record<WhyEnded, string> = {
  no_answer: 'The site gave no good answer.',
  busy: 'The site asked again and again for a pause.',
  too_long: 'It took longer than a day.',
  connection: 'The connection with which the site is read is not there, or its secret cannot be used.',
  no_room: 'The area has no room for more files.',
  changed: 'Somebody has changed the settings of the source.',
  paused: 'Somebody has paused the source.',
  refused: 'The system does not let the account of the connection in. Its test says what is wrong.',
  place_gone: 'What this source reads is not there any more, or the account of the connection may not see it.',
  no_browser: 'There was no browser in which its pages could be opened.',
  program: 'The Runtime has failed at the same place again and again. That is a mistake in the Runtime and not in the source. Its log says more under "source_reading_failed".',
}
export const READING_WHYS: readonly string[] = Object.keys(OF_READING)
const OF_SYSTEM: Partial<typeof OF_READING> = {
  no_answer: 'The document system gave no good answer.',
  busy: 'The document system asked again and again for a pause.',
  connection: 'The connection with which it is read is not there, or its secret cannot be used.',
}
const OF_PROBLEM: Record<SystemProblemCode, string> = {
  unreachable: 'It does not answer.',
  address_unknown: 'Nobody knows its address.',
  address_invalid: 'Nothing that the Runtime can read stands at its address.',
  not_trusted: 'Its certificate cannot be trusted.',
  too_many_requests: 'It was asked too often.',
  credential_refused: 'It does not take the secret.',
  rights_missing: 'The account does not have the right to read there.',
  policy_blocked: 'A rule of the company there keeps the account out.',
  api_disabled: 'The way in for programs is switched off there.',
  not_confluence: 'There is no Confluence at the address.',
  version_too_old: 'Its version is too old.',
  personal_token: 'The token is the one of a person, and not of the company.',
  places_closed: 'Nothing that was chosen can be read with the account.',
  no_secret: 'The connection has no secret yet.',
  held: 'A person holds the connection back, so nothing leaves over it.',
}
/** Why there is no browser for the pages of a website, and who can do something about it. */
const OF_NO_BROWSER: Record<WhyNoBrowser, string> = {
  no_service: 'This installation runs no sealed boxes. Whoever runs it sets up the service for them.',
  switched_off: 'The part "sealed_box" is switched off in this area.',
  no_readers: 'The service of the sealed boxes runs no browsers that read websites (browser.readers in its settings).',
  away: 'The service of the sealed boxes does not answer now.',
}
export const NO_BROWSER_WHYS = Object.keys(OF_NO_BROWSER) as WhyNoBrowser[]
export const whyNoBrowser = (why: WhyNoBrowser): string => OF_NO_BROWSER[why]
/** The words that a program may meet beside `refused` and `no_answer`, when a document system was read. */
export const PROBLEM_WHYS: readonly string[] = Object.keys(OF_PROBLEM)
export function whyOfReading({ kind = 'website', why, aboutWhy }: { kind?: string; why: string | null; aboutWhy: string | null }): string | null {
  if (why === null) return null
  const said = (isSystem(kind) ? OF_SYSTEM[why as WhyEnded] : undefined) ?? (Object.hasOwn(OF_READING, why) ? OF_READING[why as WhyEnded] : 'It could not be read to its end.')
  if (aboutWhy === null) return said
  if (Object.hasOwn(OF_PROBLEM, aboutWhy)) return `${said} ${OF_PROBLEM[aboutWhy as SystemProblemCode]}`
  if (why === 'no_browser' && Object.hasOwn(OF_NO_BROWSER, aboutWhy)) return `${said} ${OF_NO_BROWSER[aboutWhy as WhyNoBrowser]}`
  if (why !== 'no_answer') return said
  return /^\d+$/.test(aboutWhy) ? `${said} It says ${aboutWhy}.` : `${said} ${whyOfPage(aboutWhy)}`
}

/** Why a system sends no notices to this Runtime, and why it is not asked. `{system}` is its name. */
const OF_NEWS = {
  off: 'Nobody asks for what is new between two readings of this source.',
  paused: 'The source is paused.',
  no_notices: '{system} sends no notices about this.',
  no_address: 'This Runtime has no address that {system} could reach: the address in its settings is none on the internet with https.',
  not_reached: '{system} cannot reach this Runtime from the internet.',
  rights_missing: '{system} does not let the account of the connection ask for notices there.',
  taken: 'Another program has the notices of this place already, with the same registration at {system}, which sends them to one address only.',
  refused: '{system} did not take the question for notices.',
  connection: 'The connection to {system} cannot be used.',
  no_answer: '{system} gave no good answer when it was asked for notices.',
  ended: 'The notices have ended at {system}, and new ones are asked for.',
  lost: 'Something was changed there, and no notice has told it. Somebody looks whether they still come.',
}
export const NEWS_WHYS: readonly string[] = Object.keys(OF_NEWS)
const OF_REFUSAL: Readonly<Record<string, string>> = {
  'push.webhookUrlUnauthorized': 'Google sends notices only to a host that belongs to the project of the connection. Somebody says so once in the Google Cloud console.',
}
export function whyNoNews(system: string, why: string | null, aboutWhy: string | null): string | null {
  if (why === null || !Object.hasOwn(OF_NEWS, why)) return null
  const said = OF_NEWS[why as keyof typeof OF_NEWS].replaceAll('{system}', system)
  if (aboutWhy === null) return said
  const more = Object.hasOwn(OF_PROBLEM, aboutWhy) ? OF_PROBLEM[aboutWhy as SystemProblemCode] : Object.hasOwn(OF_REFUSAL, aboutWhy) ? OF_REFUSAL[aboutWhy]! : `It says ${aboutWhy}.`
  return `${said} ${more}`
}

/** Why nobody may read a document for now, for whoever looks after the source. Each one is closed until its system says who may. */
const OF_RIGHTS: Record<ClosedReason | typeof NO_ANSWER, string> = {
  no_answer: 'The system answers for others, and gives no good answer to who may read these. They are asked for with every reading.',
  no_right: 'The account of the connection may not see who may read them.',
  not_found: 'They are not there any more, or the account of the connection may not see them.',
  above_unknown: 'Nobody can say who may open the pages above them.',
  own_permissions: 'They have rights of their own that the account of the connection may not see.',
  unknown_kind: 'They are shared in a way that the Runtime does not know.',
  group_too_large: 'A group with too many members may read them.',
  group_levels: 'Too many groups are in one another.',
  only_anyone_link: 'They are open only to whoever has a link. Nobody is named.',
  groups_unread: 'Only groups may read them, and the account of the connection may not see who is in a group.',
  company_unread: 'The whole company may read them, and the account of the connection may not see who belongs to it.',
  nobody_named: 'Nobody whom the Runtime could know may read them there.',
}
export const CLOSED_WHYS: readonly string[] = Object.keys(OF_RIGHTS)
export const whyClosed = (why: string): string => (Object.hasOwn(OF_RIGHTS, why) ? OF_RIGHTS[why as keyof typeof OF_RIGHTS] : 'The system does not say who may read them.')
