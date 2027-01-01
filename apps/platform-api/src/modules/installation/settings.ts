/** What an installation for one organisation is told about itself (CTL-10, docs/cloud/single-customer.md). Read by `config.ts`. */
import { InstallationVersionName, type OutgoingKind } from '@nexgile/platform-client'
import { NO_COMPANY_NETWORK, parseCompanyNetwork, type CompanyNetwork } from './company-network.ts'

/** In the order of the documentation. */
export const INSTALLATION_VARIABLES = ['PLATFORM_OUTGOING_OFF', 'PLATFORM_UPDATES_URL', 'PLATFORM_INSTALLED_VERSION', 'PLATFORM_PROXY_RESOLVES'] as const

/** A file of our own web app (apps/web/build/installation-versions.ts). Nobody asks it before an administrator switches it on. */
export const OUR_UPDATES_URL = 'https://app.nexgileaidynamics.com/installation-versions.json'

export interface InstallationConfig {
  /** PLATFORM_OUTGOING_OFF: the kinds of outgoing connections that whoever runs the installation closed. The page cannot open them. */
  closed: readonly OutgoingKind[]
  /** PLATFORM_UPDATES_URL: the list of versions of installations, as a file; ours when it is not set. Null, when it is set to nothing: there is nobody to ask. */
  updatesUrl: string | null
  /** PLATFORM_INSTALLED_VERSION: the name of what runs here. Null: it is looked up by the commit of the build. */
  version: string | null
  /** Where SENTRY_DSN leads, without its key. */
  errorReportsUrl: string | null
  /** OTEL_EXPORTER_OTLP_ENDPOINT, when NEXGILE_OTEL_ENABLED is on. */
  telemetryUrl: string | null
  /** What the network around an installation for one organisation asks of everything that goes out. */
  network: CompanyNetwork
}

export const NO_INSTALLATION: InstallationConfig = { closed: [], updatesUrl: null, version: null, errorReportsUrl: null, telemetryUrl: null, network: NO_COMPANY_NETWORK }

const originOf = (text: string | undefined): string | null => {
  const url = URL.parse(text?.trim() ?? '')
  return url && /^https?:$/.test(url.protocol) ? url.origin : null
}

/** `switched`: the kinds that can be closed at all. It comes from the list (outgoing.ts), which reads the configuration itself. `isOwn`: PLATFORM_SINGLE_ORG. */
export function parseInstallation(
  e: Partial<Record<(typeof INSTALLATION_VARIABLES)[number], string | undefined>>, all: Record<string, string | undefined>, switched: readonly OutgoingKind[], isLax: boolean, problems: string[], isOwn = false,
): InstallationConfig {
  const closed = new Set<OutgoingKind>()
  for (const name of (e.PLATFORM_OUTGOING_OFF ?? '').split(',').map((one) => one.trim()).filter(Boolean)) {
    const kind = switched.find((one) => one === name)
    if (kind) closed.add(kind)
    else problems.push(`PLATFORM_OUTGOING_OFF: ${JSON.stringify(name.slice(0, 40))} is none of ${switched.join(', ')}`)
  }
  // config.ts leaves out what is set to nothing, which here is an answer of its own
  const said = (e.PLATFORM_UPDATES_URL ?? all.PLATFORM_UPDATES_URL ?? OUR_UPDATES_URL).trim()
  let updatesUrl: string | null = null
  if (said) {
    const url = URL.parse(said)
    if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLax)) || url.username || url.password || url.hash) problems.push('PLATFORM_UPDATES_URL: must be an https address without a user name (http only in development and test)')
    else updatesUrl = url.href
  }
  const version = e.PLATFORM_INSTALLED_VERSION?.trim() || null
  if (version !== null && !InstallationVersionName.safeParse(version).success) problems.push('PLATFORM_INSTALLED_VERSION: must be the name of a version, such as 2027.1.0')
  const isMeasured = ['1', 'true', 'yes', 'on'].includes((all.NEXGILE_OTEL_ENABLED ?? '').trim().toLowerCase())
  return { closed: Object.freeze([...closed]), updatesUrl, version, errorReportsUrl: originOf(all.SENTRY_DSN), telemetryUrl: isMeasured ? originOf(all.OTEL_EXPORTER_OTLP_ENDPOINT) : null, network: parseCompanyNetwork(e.PLATFORM_PROXY_RESOLVES, all, isOwn, problems) }
}
