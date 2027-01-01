/** The servers of the settings file that check texts and actions, and how the program gets to them (SAF-7, SAF-6). */
import { type AreaChecks, createCompanyChecks, type CompanyChecks } from '@nexgile/agent-runtime/company-checks'
import type { Clock, WhyNotTo } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { type AreaSecrets, localSecrets, referenceOf } from '@nexgile/agent-runtime/secrets'
import type { Store } from '@nexgile/agent-runtime/store'
import type { Log } from './log.ts'
import type { Environment } from './models-part.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Pick<Settings, 'checks' | 'folder'>
  checksOf(areaId: string): AreaChecks
  whyNotTo: WhyNotTo
  store: Store
  secrets: AreaSecrets
  network: Pick<Network, 'fetch'>
  env: Environment
  /** Why the rules of the organisation let no text go to this service of a cloud. Null: they do. */
  whyNot(id: string): string | null
  /** Of the machine: the signatures of a request hold for some minutes of the real time. */
  clock: Clock
  log: Log
}

export const createChecks = ({ settings: { checks, folder }, checksOf, whyNotTo, store, secrets, network, env, whyNot, clock, log }: Base): CompanyChecks =>
  createCompanyChecks({
    servers: checks, checksOf, whyNotTo, send: network.fetch, store, clock, log, env, whyNot,
    own: localSecrets(env, folder),
    readKey: (area, { id, name }, place) => secrets.readPlace(area, `checks.${id}`, referenceOf(place, folder), `the check "${name}" cannot be asked`),
  })
