import type { ProviderHostKind } from '@config/provider-availability'
import { onClosedCloudPort, refusedByNetworkRules, unreachableBehindProxy } from '@nexgile/shared/utils/network-refusal'

/**
 * What went wrong with an export of agent activity, for the Enterprise page: a refusal of the network rules, a port that
 * the cloud opens for no host, or an address where nobody answers in words; anything else as it was reported.
 */
export function exportErrorText(t: (key: string) => string, error: string, { endpoint, host }: { endpoint: string; host: ProviderHostKind }): string {
  if (refusedByNetworkRules(error)) {
    return t(host === 'cloud' && onClosedCloudPort(endpoint) ? 'settings.enterprise.otel.errorClosedPort' : 'settings.enterprise.otel.errorNetworkRules')
  }
  return unreachableBehindProxy(error) ? t('settings.enterprise.otel.errorUnreachable') : error
}
