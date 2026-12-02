/**
 * How the Pi subprocess turns its init message into provider routing: the `custom-endpoint`
 * provider of an OpenAI / Anthropic compatible endpoint and its key (where the credential may
 * go otherwise: credential-routing.ts). The subprocess
 * (index.ts) and the provider regression suite (PRV-08) both build on these, so the
 * suite checks the requests the app really sends.
 */
import type { PiCredential } from './adapt-credential.ts';
import {
  buildCustomEndpointModelDef,
  customEndpointProviderHeaders,
  type CustomEndpointApi,
  type CustomEndpointConfig,
  type CustomEndpointModelOverrides,
} from './custom-endpoint-models.ts';

/** The parts of the init message that decide where requests go and how they authenticate. */
export interface ProviderRoutingConfig {
  apiKey?: string;
  /** The connection's provider (Pi SDK id), sent apart from piAuth (credential-routing.ts) */
  piAuthProvider?: string;
  piAuth?: { provider: string; credential: PiCredential };
  baseUrl?: string;
  customEndpoint?: CustomEndpointConfig;
}

/** Whether a URL points at this machine (local endpoints such as Ollama or LM Studio need no key). */
export function isLocalhostUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    const normalizedHostname = hostname.startsWith('[') && hostname.endsWith(']')
      ? hostname.slice(1, -1)
      : hostname;
    return normalizedHostname === 'localhost' || normalizedHostname === '127.0.0.1' || normalizedHostname === '::1';
  } catch {
    return false;
  }
}

/**
 * The API key for custom endpoint auth. A local endpoint without a key gets a placeholder,
 * since the Pi SDK needs a truthy apiKey to register models; `missing` says a remote
 * endpoint has none (its requests will likely fail).
 */
export function customEndpointApiKey(config: ProviderRoutingConfig | null | undefined): { key: string; missing: boolean } {
  if (config?.piAuth?.credential?.type === 'api_key') {
    return { key: config.piAuth.credential.key, missing: false };
  }
  const key = config?.apiKey || '';
  if (!key && config?.baseUrl) {
    if (isLocalhostUrl(config.baseUrl)) return { key: 'not-needed', missing: false };
    return { key, missing: true };
  }
  return { key, missing: false };
}

/**
 * The `custom-endpoint` provider for `registry.registerProvider`, with every model id
 * known so far (registerProvider replaces the whole provider).
 */
export function customEndpointProviderConfig(
  config: ProviderRoutingConfig,
  api: CustomEndpointApi,
  baseUrl: string,
  modelIds: string[],
  overrides: (id: string) => CustomEndpointModelOverrides | undefined,
) {
  const headers = customEndpointProviderHeaders(config.customEndpoint);
  return {
    baseUrl,
    apiKey: customEndpointApiKey(config).key,
    api,
    authHeader: true,
    ...(headers ? { headers } : {}),
    models: modelIds.map(id => buildCustomEndpointModelDef(
      id,
      {
        supportsImages: config.customEndpoint?.supportsImages === true,
        maxTokens: config.customEndpoint?.maxTokens,
        reasoning: config.customEndpoint?.reasoning === true,
      },
      overrides(id),
      api,
    )),
  };
}
