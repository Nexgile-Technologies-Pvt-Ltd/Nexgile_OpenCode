import { CLOUDFLARE_AI_GATEWAY_PROVIDER, parseCloudflareGatewayUrl } from '../../shared/src/config/cloudflare-gateway.ts';

/**
 * Environment the Pi SDK reads a tenant-specific endpoint from, derived from the
 * connection's base URL (Pi provider ids, after `toPiProviderId`):
 *
 * - `azure`: AZURE_OPENAI_BASE_URL.
 * - `cloudflare-ai-gateway`: CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_GATEWAY_ID, which the
 *   SDK substitutes into every gateway model URL.
 *
 * Empty for other providers or an unusable URL.
 */
export function providerEndpointEnv(provider: string | undefined, baseUrl: string | undefined): Record<string, string> {
  const url = baseUrl?.trim();
  if (!provider || !url) return {};
  if (provider === 'azure') return { AZURE_OPENAI_BASE_URL: url };
  if (provider === CLOUDFLARE_AI_GATEWAY_PROVIDER) {
    const ids = parseCloudflareGatewayUrl(url);
    return ids ? { CLOUDFLARE_ACCOUNT_ID: ids.accountId, CLOUDFLARE_GATEWAY_ID: ids.gatewayId } : {};
  }
  return {};
}

/** Regional endpoints of a Pi provider that a connection may use instead of its default one. */
const REGIONAL_BASE_URL_HOSTS: Readonly<Record<string, readonly string[]>> = {
  // OpenAI data residency (the OpenAI EU / OpenAI US presets, PRV-05)
  openai: ['eu.api.openai.com', 'us.api.openai.com'],
};

/**
 * The base URL to put on a Pi provider for this connection, when the connection's
 * base URL is one of the provider's regional endpoints (Pi provider ids, after
 * `toPiProviderId`). Any other base URL leaves the provider's own one in place.
 */
export function providerBaseUrlOverride(provider: string | undefined, baseUrl: string | undefined): { provider: string; baseUrl: string } | null {
  const url = baseUrl?.trim();
  if (!provider || !url) return null;
  const hosts = REGIONAL_BASE_URL_HOSTS[provider];
  if (!hosts) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !hosts.includes(parsed.hostname)) return null;
    return { provider, baseUrl: url.replace(/\/+$/, '') };
  } catch {
    return null;
  }
}
