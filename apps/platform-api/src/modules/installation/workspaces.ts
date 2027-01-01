/**
 * What the workspaces of an installation reach (CTL-10). Their gateway has a starting list of its own, with the places for packages, GitHub and every AI
 * provider that we know. An installation of one organisation does not want to know of them all: there, and where the settings closed one of the three, the list
 * that the platform gives a workspace is the whole list (`NEXGILE_EGRESS_ONLY_LISTED`), made from what is switched on. It is read when a workspace starts.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { PACKAGE_HOSTS } from '@nexgile/platform-client'
import providerHostsFile from '../../../../../infra/runner/security/provider-hosts.json' with { type: 'json' }
import type { PlatformConfig } from '../../config.ts'
import { workspaceModelHosts } from '../ai-settings/model-hosts.ts'
import { readAiPolicy } from '../ai-settings/service.ts'
import { egressHostsOf, registerWorkspaceEgressHosts, STARTING_EGRESS_HOSTS } from '../runners/env.ts'
import { isClosed } from './gate.ts'

type Config = Pick<PlatformConfig, 'singleOrg' | 'github'>

export const isListWhole = (config: Pick<Config, 'singleOrg'>): boolean => config.singleOrg || isClosed('packages') || isClosed('git_host') || isClosed('model')

/** Before the organisation names any: packages, and the GitHub that the installation is connected to. Its AI providers come with `modelHosts`. */
export function startingHosts(config: Config): string[] {
  const { app, webUrl, apiUrl } = config.github
  const github = egressHostsOf(webUrl)
  return [...new Set([
    ...(isClosed('packages') ? [] : PACKAGE_HOSTS),
    ...(isClosed('git_host') || (config.singleOrg && !app) ? [] : [...github, ...egressHostsOf(apiUrl), ...(github.includes('github.com') ? ['*.githubusercontent.com'] : [])]),
  ])]
}

/** What every workspace reaches here without a word from its organisation. */
export const usualHosts = (config: Config): readonly string[] => (isListWhole(config) ? startingHosts(config) : STARTING_EGRESS_HOSTS)

/** The AI providers of the organisation's connections, and all that we know while a workspace may have a key of its own (Settings, AI). */
export async function modelHosts(tx: OrgTx, workspaceId: string): Promise<string[]> {
  const ofConnections = await workspaceModelHosts(tx, workspaceId)
  return (await readAiPolicy(tx)).allowWorkspaceConnections ? [...new Set([...ofConnections, ...providerHostsFile.hosts])] : ofConnections
}

/** Returns the function that ends it. */
export const registerModelHosts = (db: Pick<Db, 'withOrg'>, config: Pick<Config, 'singleOrg'>): (() => void) =>
  registerWorkspaceEgressHosts(async (orgId, workspaceId) => (isListWhole(config) && !isClosed('model') ? db.withOrg(orgId, (tx) => modelHosts(tx, workspaceId), { name: 'installation.model_hosts' }) : []))
