/**
 * The in-memory partitions of the agent's named browser sessions (BRW-02), while they are alive.
 *
 * The network proxy (network-proxy.ts) applies its settings to these as well as to the shared
 * browser partition, and records the configuration here so a session opened later follows it too.
 */

import type { Session as ElectronSession } from 'electron'

const partitions = new Set<ElectronSession>()
let currentProxyConfig: Electron.ProxyConfig | null = null
let proxyGeneration = 0

/** A named session's partition: it follows the proxy settings from now until it is released. */
export function registerNamedPartition(ses: ElectronSession): void {
  partitions.add(ses)
  if (currentProxyConfig && typeof ses.setProxy === 'function') void ses.setProxy(currentProxyConfig).catch(() => {})
}

export function releaseNamedPartition(ses: ElectronSession): void {
  partitions.delete(ses)
}

export function namedPartitions(): ElectronSession[] {
  return [...partitions]
}

/** The proxy configuration network-proxy.ts last applied, for partitions registered after it. */
export function setNamedPartitionProxyConfig(config: Electron.ProxyConfig): void {
  currentProxyConfig = config
  // It is applied to every browser session: an environment's proxy (BRW-12) goes on again at the next navigation
  proxyGeneration += 1
}

/** The app's proxy configuration, null before network-proxy.ts applied one (the system's). */
export function namedPartitionProxyConfig(): Electron.ProxyConfig | null {
  return currentProxyConfig
}

/** Counts the times network-proxy.ts applied its configuration. */
export function proxyConfigGeneration(): number {
  return proxyGeneration
}
