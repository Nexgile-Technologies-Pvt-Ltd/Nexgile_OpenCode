/** The words for each way to sign in, each field and each part of a secret. A test holds them beside the schema of the settings (`scripts/__tests__/http-service-page.test.ts`). */
import type { SignInWay } from '@nexgile/agent-connectors/settings'
import type { TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { CERTIFICATE, type Draft, isShown } from './form.ts'

/** `text`: null where only the settings have a name for it, because the Runtime is newer than these words. */
export interface Words {
  label: TextKey | null
  hint: TextKey | null
  /** Where the words come with the description of a system, in the language of the person. They stand in the place of `label` and `hint`. */
  said?: { label: string; hint?: string; example: string | null }
  /** What the label names, such as a site. */
  values?: Readonly<Record<string, string>>
}
/** The words themselves. `name`: how the settings call it, for whatever these words do not know. */
export const labelIn = (t: Texts['t'], { label, said, values }: Words, name: string): string => said?.label ?? (label ? t(label, values) : visible(name))
export function hintIn(t: Texts['t'], { hint, said }: Words): string | undefined {
  if (!said) return hint ? t(hint) : undefined
  const all = [said.hint, said.example === null ? undefined : t('connect.app.example', { example: said.example })].filter((one) => one !== undefined)
  return all.length === 0 ? undefined : all.join(' ')
}
export const NO_WORDS: Words = { label: null, hint: null }
const words = (label: TextKey, hint: TextKey | null = null): Words => ({ label, hint })

const WAYS: Readonly<Record<string, Words>> = {
  basic: words('connect.way.basic', 'connect.way.basic.more'),
  entra: words('connect.way.entra', 'connect.way.entra.more'),
  [CERTIFICATE]: words('connect.way.certificate', 'connect.way.certificate.more'),
  signed_token: words('connect.way.signed_token', 'connect.way.signed_token.more'),
  aws: words('connect.way.aws', 'connect.way.aws.more'),
  bearer: words('connect.way.bearer', 'connect.way.bearer.more'),
  header: words('connect.way.header', 'connect.way.header.more'),
  key_as_user: words('connect.way.key_as_user', 'connect.way.key_as_user.more'),
  oauth: words('connect.way.oauth', 'connect.way.oauth.more'),
  person: words('connect.way.person', 'connect.way.person.more'),
  signed_body: words('connect.way.signed_body', 'connect.way.signed_body.more'),
  soap_header: words('connect.way.soap_header', 'connect.way.soap_header.more'),
  none: words('connect.way.none', 'connect.way.none.more'),
  password: words('connect.way.password', 'connect.way.password.more'),
  key: words('connect.way.key', 'connect.way.key.more'),
}
export const wayWords = (way: string): Words => WAYS[way] ?? NO_WORDS

/** By the name of the field. Where it means something else in one way, by its place. */
const FIELDS: Readonly<Record<string, Words>> = {
  url: words('connect.field.url', 'connect.field.url.hint'),
  test: words('connect.test'),
  client_certificate: words('connect.field.client_certificate'),
  tls: words('connect.field.tls'),
  ca: words('connect.field.ca', 'connect.field.ca.hint'),
  openapi: words('connect.field.openapi', 'connect.field.openapi.hint'),
  test_path: words('connect.field.test_path', 'connect.field.test_path.hint'),
  at_once: words('connect.field.at_once', 'connect.field.at_once.hint'),
  per_second: words('connect.field.per_second', 'connect.field.per_second.hint'),
  per_day: words('connect.field.per_day', 'connect.field.per_day.hint'),
  kept_for_others: words('connect.field.kept_for_others', 'connect.field.kept_for_others.hint'),
  user: words('connect.field.user'),
  tenant: words('connect.field.tenant', 'connect.field.tenant.hint'),
  'entra.client_id': words('connect.field.application'),
  'entra.scope': words('connect.field.scope', 'connect.field.scope.entra.hint'),
  by: words('connect.field.by'),
  'header.header': words('connect.field.header'),
  token_url: words('connect.field.token_url'),
  authorize_url: words('connect.field.authorize_url'),
  client_id: words('connect.field.client_id'),
  scope: words('connect.field.scope'),
  audience: words('connect.field.audience', 'connect.field.audience.hint'),
  client_in: words('connect.field.client_in'),
  signed: words('connect.field.signed'),
  algorithm: words('connect.field.algorithm'),
  key_id: words('connect.field.key_id', 'connect.field.key_id.hint'),
  issuer: words('connect.field.issuer', 'connect.field.issuer.hint'),
  subject: words('connect.field.subject', 'connect.field.subject.hint'),
  seconds: words('connect.field.seconds'),
  'soap_header.seconds': words('connect.field.seconds.soap'),
  claims: words('connect.field.claims', 'connect.field.claims.hint'),
  certificate_as: words('connect.field.certificate_as', 'connect.field.certificate_as.hint'),
  as: words('connect.field.as'),
  service: words('connect.field.service', 'connect.field.service.hint'),
  region: words('connect.field.region', 'connect.field.region.hint'),
  role: words('connect.field.role', 'connect.field.role.hint'),
  external_id: words('connect.field.external_id', 'connect.field.external_id.hint'),
  sts_url: words('connect.field.sts_url', 'connect.field.sts_url.hint'),
  'signed_body.header': words('connect.field.signature.header'),
  value: words('connect.field.value', 'connect.field.value.hint'),
  over: words('connect.field.over', 'connect.field.over.hint'),
  digest: words('connect.field.digest'),
  written: words('connect.field.written'),
  key_is: words('connect.field.key_is'),
  headers: words('connect.field.headers', 'connect.field.headers.hint'),
  time_as: words('connect.field.time_as'),
  password_as: words('connect.field.password_as'),
  attempt_column: words('connect.field.attempt_column', 'connect.field.attempt_column.hint'),
  sites: words('connect.field.sites', 'connect.field.sites.hint'),
  functions: words('connect.field.functions', 'connect.field.functions.hint'),
  secrets: words('connect.field.functions.secrets', 'connect.field.functions.secrets.hint'),
  made_up: words('connect.field.made_up', 'connect.field.made_up.hint'),
  protocol: words('connect.field.protocol', 'connect.field.protocol.hint'),
  pass_on: words('connect.field.pass_on', 'connect.field.pass_on.hint'),
  number_header: words('connect.field.number_header', 'connect.field.number_header.hint'),
  allow: words('connect.field.allow', 'connect.field.allow.hint'),
  'allow.tools': words('connect.field.allow.tools', 'connect.field.allow.tools.hint'),
  'allow.texts': words('connect.field.allow.texts', 'connect.field.allow.texts.hint'),
  'allow.prompts': words('connect.field.allow.prompts', 'connect.field.allow.tools.hint'),
  'oauth.issuer': words('connect.field.issuer.oauth', 'connect.field.issuer.oauth.hint'),
  'person.issuer': words('connect.field.issuer.oauth', 'connect.field.issuer.oauth.hint'),
  resource: words('connect.field.resource', 'connect.field.resource.hint'),
  tells_issuer: words('connect.field.tells_issuer'),
  host: words('connect.field.host', 'connect.field.host.hint'),
  port: words('connect.field.port', 'connect.field.port.hint'),
  host_key: words('connect.field.host_key', 'connect.field.host_key.hint'),
  next_host_key: words('connect.field.next_host_key', 'connect.field.next_host_key.hint'),
  folder: words('connect.field.folder', 'connect.field.folder.hint'),
  may_write: words('connect.field.may_write'),
  unfinished: words('connect.field.unfinished', 'connect.field.unfinished.hint'),
  done_sign: words('connect.field.done_sign', 'connect.field.done_sign.hint'),
  quiet_seconds: words('connect.field.quiet_seconds', 'connect.field.quiet_seconds.hint'),
  files: words('connect.field.files'),
  'files.folder': words('connect.field.folder', 'connect.field.files.folder.hint'),
  'files.may_write': words('connect.field.may_write', 'connect.field.files.may_write.hint'),
}
/** Of the connection itself, beside every way to sign in. The same name means something else inside a way. */
const OF_CONNECTION: Readonly<Record<string, Words>> = {
  agent_at: words('connect.field.agent_at'),
  signed: words('connect.field.card_signed', 'connect.field.card_signed.hint'),
  seconds: words('connect.field.answer_seconds', 'connect.field.answer_seconds.hint'),
  days: words('connect.field.answer_days', 'connect.field.answer_days.hint'),
  a_minute: words('connect.field.a_minute', 'connect.field.a_minute.hint'),
  call_back: words('connect.field.call_back', 'connect.field.call_back.hint'),
}
const lastOf = (place: string): string => place.slice(place.lastIndexOf('.') + 1)
export const fieldWords = (place: string): Words => OF_CONNECTION[place] ?? FIELDS[place] ?? FIELDS[lastOf(place)] ?? NO_WORDS

/** `null`: it is called the same everywhere, such as RS256. */
const CHOICES: Readonly<Record<string, Readonly<Record<string, TextKey | null>>>> = {
  tls: { verify: 'connect.choice.tls.verify', off: 'connect.choice.tls.off' },
  by: { secret: 'connect.choice.by.secret', certificate: 'connect.choice.by.certificate' },
  client_in: { header: 'connect.choice.client_in.header', body: 'connect.choice.client_in.body', certificate: 'connect.choice.client_in.certificate', none: 'connect.choice.client_in.none', signed: 'connect.choice.client_in.signed' },
  protocol: { '2026-07-28': null, '2025-11-25': null },
  header: { 'x-sn-apikey': null },
  algorithm: { RS256: null, ES256: null, PS256: null },
  certificate_as: { x5t: null, 'x5t#S256': null, x5c: null },
  as: { client: 'connect.choice.as.client', grant: 'connect.choice.as.grant' },
  digest: { sha256: null, sha512: null },
  written: { hex: 'connect.choice.hex', base64: 'connect.choice.base64' },
  key_is: { text: 'connect.choice.key_is.text', hex: 'connect.choice.hex', base64: 'connect.choice.base64' },
  time_as: { seconds: 'connect.choice.time_as.seconds', milliseconds: 'connect.choice.time_as.milliseconds', iso: 'connect.choice.time_as.iso' },
  server: {
    github: 'connect.choice.server.github', gitlab: 'connect.choice.server.gitlab', bitbucket: 'connect.choice.server.bitbucket', bitbucket_server: 'connect.choice.server.bitbucket_server',
    azure_devops: 'connect.choice.server.azure_devops', other: 'connect.choice.server.other',
  },
  search: { brave: 'connect.choice.search.brave', tavily: 'connect.choice.search.tavily', perplexity: 'connect.choice.search.perplexity', anthropic: 'connect.choice.search.anthropic', openai: 'connect.choice.search.openai' },
  password_as: { digest: 'connect.choice.password_as.digest', text: 'connect.choice.password_as.text' },
}
/** Undefined: these words do not know it. */
export const choiceWords = (place: string, choice: string): TextKey | null | undefined => CHOICES[lastOf(place)]?.[choice]

const PARTS: Readonly<Record<string, Words>> = {
  token: words('connect.part.token'),
  key: words('connect.part.key'),
  password: words('connect.part.password'),
  secret: words('connect.part.secret'),
  certificate: words('connect.part.certificate', 'connect.part.certificate.hint'),
  certificate_key: words('connect.part.certificate_key', 'connect.part.certificate_key.hint'),
  certificate_password: words('connect.part.certificate_password', 'connect.part.onlyLocked'),
  key_password: words('connect.part.key_password', 'connect.part.onlyLocked'),
  access_key_id: words('connect.part.access_key_id'),
  secret_access_key: words('connect.part.secret_access_key'),
  session_token: words('connect.part.session_token', 'connect.part.session_token.hint'),
  private_key: words('connect.part.private_key', 'connect.part.private_key.ssh.hint'),
  private_key_password: words('connect.part.key_password', 'connect.part.onlyLocked'),
}
const PRIVATE_KEY = words('connect.part.private_key', 'connect.part.private_key.hint')
export const partWords = ({ name, isLong }: { name: string; isLong: boolean }): Words => (name === 'key' && isLong ? PRIVATE_KEY : (PARTS[name] ?? NO_WORDS))

/** The words of one form. A page for something that is no service has its own for some of them. */
export interface FormWords {
  way(way: string): Words
  field(place: string): Words
  part(part: { name: string; isLong: boolean }): Words
  /** What each of the things is that a person names in this field, such as a site. Null: it has a name. */
  entry?(place: string): TextKey | null
  /** Over the fields of a group that nobody has to fill in. */
  more?(place: string): TextKey | null
  /** Where a field stands that nobody has to fill in: at once, or behind "More", as they usually do. Null: nowhere, because it says nothing beside what is chosen. */
  stands?(place: string, draft: Draft): 'first' | 'more' | null
  /** What a choice is called when nothing is chosen. */
  none?(place: string): TextKey | null
}
export const OF_SERVICE: FormWords = { way: wayWords, field: fieldWords, part: partWords }
/** SharePoint finds nothing without a right to read, and it must not ask for more. */
const AT_SITES: Readonly<Record<string, Words>> = {
  'person.scope': words('connect.field.scope', 'connect.field.scope.sites.hint'),
  'person.token_url': words('connect.field.token_url', 'connect.field.token_url.sites.hint'),
  'person.authorize_url': words('connect.field.authorize_url', 'connect.field.authorize_url.sites.hint'),
}
const OF_SITES: FormWords = { ...OF_SERVICE, field: (place) => AT_SITES[place] ?? fieldWords(place) }
/** Of a ready connection. What only its system has a name for, its description says (`../connections/app-form.ts`). */
export const WAYS_OF_APP: Readonly<Record<SignInWay, Words>> = {
  none: words('connect.way.app.none', 'connect.way.app.none.more'),
  key: words('connect.way.app.key', 'connect.way.app.key.more'),
  channel: words('connect.way.app.channel', 'connect.way.app.channel.more'),
  program: words('connect.way.app.program', 'connect.way.app.program.more'),
  certificate: words('connect.way.app.certificate', 'connect.way.app.certificate.more'),
  area: words('connect.way.app.area', 'connect.way.app.area.more'),
  person: words('connect.way.app.person', 'connect.way.app.person.more'),
  service_account: words('connect.way.app.service_account', 'connect.way.app.service_account.more'),
}
/** An app of the system that is installed there, whose key the system has made. */
export const INSTALLED: Words = words('connect.way.app.installed', 'connect.way.app.installed.more')
/** A program whose key the system has made, and which works as a user who has agreed to that. */
export const KEY_THERE: Words = words('connect.way.app.keyThere', 'connect.way.app.keyThere.more')
/** The program is registered there, and gets its number there. */
const CLIENT = /\.client_id$/
const PLACES_OF_APP: Readonly<Record<string, Words>> = {
  app: words('connect.field.app'),
  actions: words('connect.app.actions'),
  starts: words('connect.app.starts'),
  only: words('connect.field.only'),
  'certificate.user': words('connect.field.user.account'),
  'service_account.acts_for': words('connect.field.acts_for', 'connect.field.acts_for.hint'),
  'program.acts_for': words('connect.field.mailboxes', 'connect.field.mailboxes.hint'),
  'certificate.acts_for': words('connect.field.mailboxes', 'connect.field.mailboxes.hint'),
  'area.acts_for': words('connect.field.mailboxes.beside', 'connect.field.mailboxes.beside.hint'),
  'person.acts_for': words('connect.field.mailboxes.beside', 'connect.field.mailboxes.beside.hint'),
}
export const OF_APP: FormWords = {
  ...OF_SERVICE,
  way: (way) => (Object.hasOwn(WAYS_OF_APP, way) ? WAYS_OF_APP[way as SignInWay] : NO_WORDS),
  field: (place) => PLACES_OF_APP[place] ?? (CLIENT.test(place) ? words('connect.app.client') : fieldWords(place)),
  // a program has no mailbox of its own, and who has one looks for the shared ones here and not among what few need
  stands: (place) => (/^(program|certificate|area|person)\.acts_for$/.test(place) ? 'first' : 'more'),
}
const PLACES_OF_WEB: Readonly<Record<string, Words>> = {
  search: words('connect.field.search', 'connect.field.search.hint'),
  model: words('connect.field.model', 'connect.field.model.hint'),
  url: words('connect.field.url.search', 'connect.field.url.search.hint'),
  sites: words('connect.field.sites.web', 'connect.field.sites.web.hint'),
  never: words('connect.field.never', 'connect.field.never.hint'),
  inside: words('connect.field.inside', 'connect.field.inside.hint'),
  country: words('connect.field.country', 'connect.field.country.hint'),
  language: words('connect.field.language', 'connect.field.language.hint'),
  browser: words('connect.field.browser', 'connect.field.browser.hint'),
  forms: words('connect.field.forms', 'connect.field.forms.hint'),
  sign_ins: words('connect.field.sign_ins', 'connect.field.sign_ins.hint'),
  'sign_ins.name': words('connect.field.sign_ins.name'),
  programs: words('connect.field.programs', 'connect.field.programs.hint'),
  packages: words('connect.field.packages', 'connect.field.packages.hint'),
  'packages.npm': words('connect.field.packages.npm'),
  'packages.pypi': words('connect.field.packages.pypi'),
  'packages.maven': words('connect.field.packages.maven'),
  'packages.npm.address': words('connect.field.packages.address', 'connect.field.packages.address.npm'),
  'packages.pypi.address': words('connect.field.packages.address', 'connect.field.packages.address.pypi'),
  'packages.maven.address': words('connect.field.packages.address', 'connect.field.packages.address.maven'),
  hide: words('connect.web.hide'),
  at_once: words('connect.field.at_once.search', 'connect.field.at_once.hint'),
  per_second: words('connect.field.per_second.search', 'connect.field.per_second.search.hint'),
  per_day: words('connect.field.per_day.search', 'connect.field.per_day.search.hint'),
}
/** The same for every kind of package. */
const OF_PACKAGES: Readonly<Record<string, Words>> = {
  only: words('connect.field.packages.only', 'connect.field.packages.only.hint'),
  hosts: words('connect.field.packages.hosts', 'connect.field.packages.hosts.hint'),
  login: words('connect.field.packages.login', 'connect.field.packages.login.hint'),
  'login.name': words('connect.field.user'),
}
const PACKAGE_PLACE = /^packages\.\w+\.(.+)$/
const BY_MODEL = ['anthropic', 'openai']
/** Which of its models answers questions. It has a usual one, so nobody has to say it. */
const HAS_A_MODEL = 'perplexity'
const OF_SEARCH = ['url', 'tls', 'country', 'language', 'at_once', 'per_second', 'per_day']
/** Of the web. Who searches is asked at once, although pages can be opened without a search. */
export const OF_WEB: FormWords = {
  ...OF_SERVICE,
  field: (place) => PLACES_OF_WEB[place] ?? OF_PACKAGES[PACKAGE_PLACE.exec(place)?.[1] ?? ''] ?? fieldWords(place),
  // everything but the key of the search is the password of an account, on a site or where packages are
  part: (part) => (part.name === 'key' ? partWords(part) : part.name.startsWith('packages.') ? { label: 'connect.part.packages', hint: null, values: { from: visible(part.name.slice('packages.'.length)) } } : { label: 'connect.part.site', hint: null, values: { site: visible(part.name) } }),
  entry: (place) => (place === 'sign_ins' ? 'connect.entry.site' : null),
  none: (place) => (place === 'search' ? 'connect.choice.search.none' : null),
  stands(place, { values }) {
    const search = values.search ?? ''
    if (['sites', 'search', 'browser', 'programs', 'packages'].includes(place) || /^packages\.\w+(\.(address|only))?$/.test(place)) return 'first'
    if (place === 'model') return BY_MODEL.includes(search) ? 'first' : search === HAS_A_MODEL ? 'more' : null
    if (place === 'forms' || place === 'sign_ins') return isShown({ values }, 'browser') ? 'first' : null
    return search === '' && OF_SEARCH.includes(place) ? null : 'more'
  },
}
const PLACES_OF_GIT: Readonly<Record<string, Words>> = {
  server: words('connect.field.server'),
  url: words('connect.field.url', 'connect.field.url.git.hint'),
  repositories: words('connect.field.repositories', 'connect.field.repositories.hint'),
  branches: words('connect.field.branches', 'connect.field.branches.hint'),
  never: words('connect.field.never.files', 'connect.field.never.files.hint'),
  hide: words('connect.git.hide'),
  author_email: words('connect.field.author_email', 'connect.field.author_email.hint'),
  'app.app_id': words('connect.field.app_id'),
  'app.installation_id': words('connect.field.installation_id', 'connect.field.installation_id.hint'),
}
const WAYS_OF_GIT: Readonly<Record<string, Words>> = {
  token: words('connect.way.token', 'connect.way.token.more'),
  app: words('connect.way.app.github', 'connect.way.app.github.more'),
  none: words('connect.way.none', 'connect.way.none.git.more'),
}
/** These have no address that everybody knows. */
export const HAS_ITS_OWN_ADDRESS: readonly string[] = ['azure_devops', 'bitbucket_server', 'other']
/** Of a Git server (docs/agents/repositories.md). */
export const OF_GIT: FormWords = {
  ...OF_SERVICE,
  way: (way) => WAYS_OF_GIT[way] ?? wayWords(way),
  field: (place) => PLACES_OF_GIT[place] ?? fieldWords(place),
  stands: (place, { values }) => (place === 'url' ? (HAS_ITS_OWN_ADDRESS.includes(values.server ?? '') ? 'first' : 'more') : place === 'branches' || place === 'never' ? 'first' : 'more'),
}
export const wordsOfKind = (kind: string): FormWords => (kind === 'git' ? OF_GIT : kind === 'sharepoint' ? OF_SITES : kind === 'app' ? OF_APP : kind === 'web' ? OF_WEB : OF_SERVICE)
