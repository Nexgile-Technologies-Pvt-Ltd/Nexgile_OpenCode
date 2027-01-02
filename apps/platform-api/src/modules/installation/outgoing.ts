/**
 * Everybody outside whom an installation talks to (CTL-10, docs/cloud/single-customer.md#nothing-goes-home): the one list that the code, the guide and the page
 * read. Each call of platform-api names a kind of this list (`safeFetch`'s `out`, `fetchOut`, `leave` in gate.ts) and is refused while that kind is off;
 * `__tests__/outgoing.test.ts` finds a file that calls and names none. `bun scripts/outgoing.ts` writes the table of the guide.
 *
 * A call inside the installation, from one of its programs to another one, is in no list: `INSIDE` in the test names those files, with the reason.
 */
import { OUTGOING_KINDS, type OutgoingKind, PACKAGE_HOSTS } from '@nexgile/platform-client'
import type { PlatformConfig } from '../../config.ts'

export interface Outgoing {
  /** Who is at the other end, and what goes there: the words of the guide. The page has them in the language of the reader (`web.settings.installation.to.*`). */
  to: string
  what: string
  /** Who calls: platform-api, a workspace, or the browser of a person. */
  from: readonly ('platform' | 'workspace' | 'browser')[]
  /** `always`: without it nobody signs in, or nothing starts. `off`: off in an installation until somebody switches it on. */
  atFirst: 'on' | 'off' | 'always'
  /** The settings of the installation that name who it is, or leave it out. */
  settings: readonly string[]
  /** The addresses that the settings name. Null: nobody is named, so nothing can go there. Empty: people name them in the product, or it is a list of its own. */
  addresses(config: PlatformConfig): readonly string[] | null
}

const given = (...urls: ReadonlyArray<string | null | undefined>): string[] | null => {
  const all = urls.filter((url): url is string => !!url)
  return all.length > 0 ? all : null
}
/** People name them in the product: a connection, an address of a webhook. */
const byPeople = (): readonly string[] => []

export const OUTGOING: Readonly<Record<OutgoingKind, Outgoing>> = {
  model: {
    to: 'Your model provider', what: 'Messages, and the code that an agent reads for its answer', from: ['platform', 'workspace'], atFirst: 'on',
    settings: [], addresses: byPeople,
  },
  git_host: {
    to: 'Your Git host', what: 'Code, pull requests and what is said in them', from: ['platform', 'workspace'], atFirst: 'on',
    settings: ['GITHUB_API_URL', 'GITHUB_WEB_URL', 'PLATFORM_ALLOW_PRIVATE_GIT_HOSTS'], addresses: (config) => (config.github.app ? given(config.github.apiUrl, config.github.webUrl) : []),
  },
  updates: {
    to: 'Our update service', what: 'Nothing but the question which versions there are', from: ['platform'], atFirst: 'off',
    settings: ['PLATFORM_UPDATES_URL'], addresses: (config) => given(config.installation.updatesUrl),
  },
  error_reports: {
    to: 'Our error reports', what: 'The place in our program where it failed, without texts and names of people', from: ['platform'], atFirst: 'off',
    settings: ['SENTRY_DSN'], addresses: (config) => given(config.installation.errorReportsUrl),
  },
  sign_in: {
    to: 'Your sign-in', what: 'That somebody signs in, and the question who they are', from: ['platform', 'browser'], atFirst: 'always',
    settings: ['PLATFORM_OIDC_ISSUER'], addresses: (config) => given(config.identity.clientId && config.identity.issuer),
  },
  own_cloud: {
    to: 'Your own cloud', what: 'Files, keys, and the machines of the workspaces', from: ['platform', 'browser'], atFirst: 'always',
    settings: ['OBJECT_STORAGE_ENDPOINT', 'PLATFORM_KMS_ENDPOINT', 'RUNNER_PROVIDER'], addresses: byPeople,
  },
  mail: {
    to: 'Your mail server', what: 'Invitations, codes and messages, with their text', from: ['platform'], atFirst: 'on',
    settings: ['PLATFORM_SMTP_URL', 'PLATFORM_SMTP_MICROSOFT_TENANT'], addresses: (config) => given(config.email.smtpUrl, config.email.microsoft && 'https://login.microsoftonline.com'),
  },
  push: {
    to: 'The services of phones and browsers for messages', what: 'That something waits. Only the device of the person can read what', from: ['platform'], atFirst: 'on',
    settings: [], addresses: byPeople,
  },
  chat: {
    to: 'Chat programs that you connect', what: 'Answers and questions of the agent, messages about work', from: ['platform'], atFirst: 'on',
    settings: [], addresses: byPeople,
  },
  sources: {
    to: 'Programs that your people connect', what: 'Questions for documents, tickets, designs, data and findings, with the sign-in of whoever connected them', from: ['platform', 'workspace'], atFirst: 'on',
    settings: ['PLATFORM_ALLOW_PRIVATE_DATA_HOSTS'], addresses: byPeople,
  },
  addresses: {
    to: 'Addresses that your people write down', what: 'A call when a piece of work changes, a file or a page that somebody asked for', from: ['platform'], atFirst: 'on',
    settings: [], addresses: byPeople,
  },
  packages: {
    to: 'The public places for packages', what: 'The names of the packages that a workspace loads', from: ['workspace'], atFirst: 'on',
    settings: [], addresses: () => PACKAGE_HOSTS.map((host) => `https://${host}`),
  },
  web_search: {
    to: 'A search page of the internet', what: 'The words that an agent of Specs looks for, and the pages that it then opens', from: ['workspace'], atFirst: 'on',
    settings: ['SPECS_WEB_SEARCH_URL'], addresses: (config) => given(config.specsAgent.webSearchUrl),
  },
  weaknesses: {
    to: 'The open list of weaknesses of packages', what: 'Nothing: the whole list is fetched once a day', from: ['platform'], atFirst: 'on',
    settings: ['ADVISORIES_URL'], addresses: (config) => given(config.advisoriesUrl),
  },
  public_code: {
    to: 'A service that knows public code', what: 'Fingerprints of new lines, without the lines, names of files or names of people', from: ['platform'], atFirst: 'on',
    settings: [], addresses: byPeople,
  },
  speech: {
    to: 'The publisher of the models for dictation', what: 'Nothing: each model is fetched once', from: ['platform'], atFirst: 'on',
    settings: ['DICTATION_MODEL_DIR'], addresses: (config) => (config.dictationModelDir ? null : ['https://huggingface.co']),
  },
  telemetry: {
    to: 'Your monitoring', what: 'How long requests take and how many fail, without texts', from: ['platform', 'workspace'], atFirst: 'on',
    settings: ['NEXGILE_OTEL_ENABLED', 'OTEL_EXPORTER_OTLP_ENDPOINT', 'RUNNER_OTLP_ENDPOINT'], addresses: (config) => given(config.installation.telemetryUrl, config.runners.otlpEndpoint),
  },
  payments: {
    to: 'A payment service', what: 'What is bought. An installation of your own has none', from: ['platform', 'browser'], atFirst: 'on',
    settings: ['PLATFORM_BILLING_PROVIDER'], addresses: (config) => (config.billing.provider === 'none' ? null : []),
  },
  certificates: {
    to: 'An authority for certificates', what: 'The names of hosted agents that have an address of their own', from: ['platform'], atFirst: 'on',
    settings: ['STUDIO_HOSTED_PLACES'], addresses: () => null,
  },
}

/** Those that whoever runs the installation, or an administrator, can switch off. */
export const SWITCHED: readonly OutgoingKind[] = OUTGOING_KINDS.filter((kind) => OUTGOING[kind].atFirst !== 'always')
