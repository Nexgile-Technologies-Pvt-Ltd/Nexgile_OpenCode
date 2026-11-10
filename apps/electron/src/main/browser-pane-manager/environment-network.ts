/**
 * An environment's network settings in the built-in browser (BRW-12, issue #138): `network` of the
 * approved `.nexgile/browser.json` (resolved by `@nexgile/shared/config/browser-environment-network`).
 *
 * - `basicAuth`: the page's sign-in challenge (`login`) from that origin only is answered with the
 *   environment's user name and password, at most twice in a row (a wrong password stops there).
 * - `trustCertificates`: a certificate error on the environment's hosts is accepted (`certificate-error`).
 * - `clientCertificates`: when a site of the environment asks for a certificate
 *   (`select-client-certificate`), the one whose `cert` file matches is offered. Electron offers only
 *   certificates of the system's store: on Linux a `pfx` is imported into it first; elsewhere the
 *   certificate must be installed there, and the step says so when it is not.
 * - `proxy`: the environment's hosts go through its proxy (a PAC script on the browser's session),
 *   every other site keeps the app's proxy setting.
 *
 * Nothing applies for a project the user has not approved, or when its file changed since.
 */

import { readFileSync } from 'fs'
import { X509Certificate } from 'crypto'
import { resolve as resolvePath } from 'path'
import { app, type Certificate, type Session as ElectronSession } from 'electron'
import { browserProjectApprovalState, readBrowserProjectFile } from '@nexgile/shared/config/browser-project-approval'
import { parseSecretRef, type BrowserEnvironment, type ParsedBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { environmentForUrl, resolveAccountValue } from '@nexgile/shared/config/browser-test-accounts'
import {
  environmentHosts,
  environmentProxyPac,
  exactSiteOrigin,
  hostMatches,
  pacFallbackAnswer,
  resolveEnvironmentNetwork,
  type EnvironmentNetwork,
} from '@nexgile/shared/config/browser-environment-network'
import { mainLog } from '../logger'
import { namedPartitionProxyConfig, proxyConfigGeneration } from './named-partitions'
import type { BrowserInstance } from './types'
import type { BrowserPaneManager } from '../browser-pane-manager'

interface ProjectEnvironment {
  folder: string
  parsed: ParsedBrowserProjectFile
  environment: BrowserEnvironment
}

interface NetworkState {
  resolved: Map<string, { key: string; network: Promise<EnvironmentNetwork> }>
  /** Sign-in answers per origin, reset by a page that loaded. */
  loginAttempts: Map<string, number>
  noted: Set<string>
}

const states = new WeakMap<BrowserInstance, NetworkState>()
const appliedProxies = new WeakMap<ElectronSession, string>()
const importedPfx = new Set<string>()

/** Answers to one origin's sign-in challenge before giving up (a wrong password). */
export const BASIC_AUTH_MAX_ATTEMPTS = 2

function stateOf(instance: BrowserInstance): NetworkState {
  let state = states.get(instance)
  if (!state) {
    state = { resolved: new Map(), loginAttempts: new Map(), noted: new Set() }
    states.set(instance, state)
  }
  return state
}

function approvedProject(manager: BrowserPaneManager, instance: BrowserInstance): { folder: string; parsed: ParsedBrowserProjectFile } | null {
  const folder = manager.projectFolderFor(instance)
  if (!folder) return null
  try {
    const read = readBrowserProjectFile(folder)
    if (!read.exists || browserProjectApprovalState(read) !== 'trusted') return null
    return { folder: read.folder, parsed: read.parsed }
  } catch {
    return null
  }
}

/** The approved environment `url` belongs to, if it has network settings. */
function environmentAt(manager: BrowserPaneManager, instance: BrowserInstance, url: string): ProjectEnvironment | null {
  const project = approvedProject(manager, instance)
  if (!project) return null
  const environment = environmentForUrl(project.parsed, url)
  if (!environment?.network) return null
  return { ...project, environment }
}

/** The environment's settings with its refs read, kept while its entry in the file is unchanged. */
function networkOf(instance: BrowserInstance, at: ProjectEnvironment): Promise<EnvironmentNetwork> {
  const state = stateOf(instance)
  const key = JSON.stringify([at.folder, at.environment.url, at.environment.sites, at.environment.network])
  const cached = state.resolved.get(at.environment.name)
  if (cached && cached.key === key) return cached.network
  const network = resolveEnvironmentNetwork(at.environment, at.folder, async (ref, purpose) => {
    const parsed = parseSecretRef(ref, 'network')
    if (!parsed.ok) return undefined
    return resolveAccountValue({ name: purpose, ref: parsed.ref, field: 'password' }, { folder: at.folder, parsed: at.parsed, generated: new Map() })
  })
  state.resolved.set(at.environment.name, { key, network })
  void network.then(resolved => {
    for (const problem of resolved.problems) mainLog.warn(`[browser-pane] environment network: ${problem}`)
  })
  return network
}

function noteOnce(manager: BrowserPaneManager, instance: BrowserInstance, key: string, label: string): void {
  const state = stateOf(instance)
  if (state.noted.has(key)) return
  state.noted.add(key)
  manager.noteStep(instance, label)
}

function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

/** Whether the environment's basicAuth is for `origin` (sync: its file, not its refs). */
function basicAuthOrigin(environment: BrowserEnvironment): string | undefined {
  const basicAuth = environment.network?.basicAuth
  if (!basicAuth) return undefined
  return basicAuth.site ? exactSiteOrigin(basicAuth.site) : exactSiteOrigin(environment.url)
}

/** A PEM or DER certificate file's SHA-256 fingerprint (`AA:BB:…`), or undefined. */
function fingerprintOfFile(path: string): string | undefined {
  try {
    return new X509Certificate(readFileSync(path)).fingerprint256
  } catch {
    return undefined
  }
}

function fingerprintOfCertificate(certificate: Certificate): string | undefined {
  try {
    return new X509Certificate(certificate.data).fingerprint256
  } catch {
    return undefined
  }
}

/** The certificate of `list` the environment's entry names: by its `cert` file, else the only one. */
export function pickClientCertificate(list: Certificate[], entry: { certPath?: string; pfxPath?: string }): Certificate | undefined {
  if (entry.certPath) {
    const wanted = fingerprintOfFile(entry.certPath)
    if (wanted) return list.find(certificate => fingerprintOfCertificate(certificate) === wanted)
    return undefined
  }
  return entry.pfxPath && list.length === 1 ? list[0] : undefined
}

/** Listen for the page's sign-in challenges, certificate errors and certificate requests. */
export function setupEnvironmentNetwork(this: BrowserPaneManager, instance: BrowserInstance): void {
  const pageWc = instance.pageView.webContents
  if (typeof pageWc.on !== 'function') return

  pageWc.on('did-finish-load', () => { stateOf(instance).loginAttempts.clear() })

  pageWc.on('login', (event, details, authInfo, callback) => {
    if (authInfo.isProxy) return
    const origin = originOf(details.url)
    if (!origin) return
    const at = environmentAt(this, instance, details.url)
    if (!at || basicAuthOrigin(at.environment) !== origin) return
    const state = stateOf(instance)
    const attempts = state.loginAttempts.get(origin) ?? 0
    if (attempts >= BASIC_AUTH_MAX_ATTEMPTS) {
      noteOnce(this, instance, `basic-refused:${origin}`, `${origin} refused the ${at.environment.name} sign-in from .nexgile/browser.json`)
      return
    }
    state.loginAttempts.set(origin, attempts + 1)
    event.preventDefault()
    void networkOf(instance, at).then(network => {
      if (network.basicAuth?.origin === origin) {
        noteOnce(this, instance, `basic:${origin}`, `Signed in to ${origin} with the ${at.environment.name} sign-in from .nexgile/browser.json`)
        callback(network.basicAuth.username, network.basicAuth.password)
      } else {
        noteOnce(this, instance, `basic-missing:${origin}`, `The ${at.environment.name} sign-in for ${origin} could not be read: ${network.problems[0] ?? 'see .nexgile/browser.json'}`)
        callback()
      }
    }, () => callback())
  })

  pageWc.on('certificate-error', (event, url, error, _certificate, callback) => {
    const at = environmentAt(this, instance, url)
    if (!at || at.environment.network?.trustCertificates !== true) return
    let host: string
    try {
      host = new URL(url).hostname
    } catch {
      return
    }
    if (!hostMatches(host, environmentHosts(at.environment))) return
    event.preventDefault()
    noteOnce(this, instance, `trust:${host}`, `Accepted ${host}'s certificate (${error}): ${at.environment.name} trusts its certificates in .nexgile/browser.json`)
    callback(true)
  })

  pageWc.on('select-client-certificate', (event, url, list, callback) => {
    const origin = originOf(url)
    const at = origin ? environmentAt(this, instance, url) : null
    const entry = at?.environment.network?.clientCertificates?.find(candidate => exactSiteOrigin(candidate.site) === origin)
    if (!at || !origin || !entry) return
    // Chosen from the system's store by its cert file (no ref to read): the answer is given at once
    const picked = pickClientCertificate(list, {
      ...(entry.cert ? { certPath: resolvePath(at.folder, entry.cert) } : {}),
      ...(entry.pfx ? { pfxPath: resolvePath(at.folder, entry.pfx) } : {}),
    })
    if (!picked) {
      noteOnce(this, instance, `cert-missing:${origin}`, `${origin} asked for the ${at.environment.name} client certificate, which is not in the system's certificate store: install it there (on Linux a pfx file is imported for you)`)
      return
    }
    event.preventDefault()
    noteOnce(this, instance, `cert:${origin}`, `Offered ${origin} the ${at.environment.name} client certificate (${picked.subjectName})`)
    callback(picked)
  })
}

/**
 * Before the browser loads `url` (navigate): apply the project's environment proxies to the
 * browser's session, and on Linux import the environment's pfx client certificates.
 */
export async function prepareEnvironmentNetwork(this: BrowserPaneManager, instance: BrowserInstance, url: string): Promise<void> {
  const project = approvedProject(this, instance)
  const session = instance.pageView.webContents.session
  await applyEnvironmentProxies(session, project?.parsed.environments ?? [])

  if (!project || process.platform !== 'linux') return
  const environment = environmentForUrl(project.parsed, url)
  if (!environment?.network?.clientCertificates?.some(entry => entry.pfx)) return
  const network = await networkOf(instance, { ...project, environment })
  for (const entry of network.clientCertificates) {
    if (!entry.pfxPath || importedPfx.has(entry.pfxPath)) continue
    importedPfx.add(entry.pfxPath)
    await new Promise<void>(resolve => {
      app.importCertificate({ certificate: entry.pfxPath!, password: entry.passphrase ?? '' }, result => {
        if (result !== 0) mainLog.warn(`[browser-pane] could not import the ${environment.name} client certificate (${result})`)
        resolve()
      })
    })
  }
}

/** The environments' proxies as one PAC script on `session`; the app's setting again when none. */
async function applyEnvironmentProxies(session: ElectronSession | undefined, environments: readonly BrowserEnvironment[]): Promise<void> {
  if (!session || typeof session.setProxy !== 'function') return
  const entries = environments
    .filter(environment => environment.network?.proxy && environment.network.proxy.trim() !== 'system')
    .map(environment => ({ hosts: environmentHosts(environment), proxy: environment.network!.proxy!.trim() }))
  const appConfig = namedPartitionProxyConfig()
  const fallback = pacFallbackAnswer(appConfig)
  const pac = entries.length > 0 ? environmentProxyPac(entries, fallback.answer) : undefined
  const signature = `${proxyConfigGeneration()}:${pac ?? ''}`
  const applied = appliedProxies.get(session)
  if (applied === signature || (applied === undefined && !pac)) return
  appliedProxies.set(session, signature)
  if (pac) {
    if (!fallback.exact) mainLog.warn('[browser-pane] environment proxy: the app\'s proxy setting cannot be said in a PAC script; other sites go direct in the browser')
    await session.setProxy({ mode: 'pac_script', pacScript: `data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(pac).toString('base64')}` })
    mainLog.info(`[browser-pane] environment proxy applied for ${entries.length} environment(s)`)
  } else {
    await session.setProxy(appConfig ?? { mode: 'system' })
  }
}
