import type { ProviderConfig as ProviderConfigInput } from '@earendil-works/pi-coding-agent';
import { mistralConversationsApi } from '@earendil-works/pi-ai/api/mistral-conversations.lazy';
import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { openAICodexResponsesApi } from '@earendil-works/pi-ai/api/openai-codex-responses.lazy';
import type { SimpleStreamOptions } from '@earendil-works/pi-ai';
import { CLOUDFLARE_AI_GATEWAY_PROVIDER, parseCloudflareGatewayUrl } from '../../shared/src/config/cloudflare-gateway.ts';
import { isCodestralModel, type ProviderOptions } from '../../shared/src/config/provider-options.ts';

/**
 * RUN-23: a Vertex AI project's location (`https://<region>-aiplatform.googleapis.com/v1/projects/<p>/locations/<l>`),
 * the base URL the cloud gives Gemini on Vertex AI: the client then calls the project's models under it, with the key
 * proxy's token as its API key, which the proxy replaces with the runner's access token.
 */
const VERTEX_LOCATION_BASE = /^https:\/\/(?:[a-z]+-[a-z]+\d{1,2}-)?aiplatform\.googleapis\.com\/v1\/projects\/[a-z0-9.:-]+\/locations\/[a-z0-9-]+$/;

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
  // Z.ai entrypoints (PRV-02): international (api.z.ai) or China (open.bigmodel.cn),
  // coding plan or standard API
  zai: ['api.z.ai', 'open.bigmodel.cn'],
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

/** A provider registration that changes where (some of) a built-in provider's models are called. */
export interface ProviderEndpointOverride {
  provider: string;
  config: ProviderConfigInput;
  /** For the debug log. */
  description: string;
}

/**
 * Every endpoint change a connection makes to its Pi provider:
 * - a regional base URL (OpenAI EU / US, Z.ai entrypoints), from `providerBaseUrlOverride`;
 * - Bedrock's VPC endpoint (PRV-02): all models are called there;
 * - Mistral's Codestral base URL (PRV-02): only `codestral-*` models are called there.
 * - Anthropic's custom base URL and Authorization header (PRV-02): all its models are
 *   called at that base URL, with the key as `Authorization: Bearer` instead of x-api-key.
 * - Vertex AI's project location as the base URL (RUN-23, the cloud): all Gemini models are called under it.
 * - ChatGPT over the cloud's key proxy (RUN-23, `keyProxied`): every request over HTTP (SSE). Pi's ChatGPT client tries
 *   a WebSocket first, which the network interceptor cannot send through the proxy: it would go to chatgpt.com
 *   directly, with the proxy's token, and fail before falling back.
 * Custom endpoints have their own provider and get none.
 */
export function providerEndpointOverrides(
  provider: string | undefined,
  baseUrl: string | undefined,
  options: ProviderOptions | undefined,
  { keyProxied = false }: { keyProxied?: boolean } = {},
): ProviderEndpointOverride[] {
  const overrides: ProviderEndpointOverride[] = [];
  if (provider === 'openai-codex' && keyProxied) {
    const streams = openAICodexResponsesApi();
    overrides.push({
      provider,
      config: {
        api: 'openai-codex-responses',
        streamSimple: (model, context, streamOptions) => streams.streamSimple(model, context, { ...streamOptions, transport: 'sse' }),
      },
      description: 'ChatGPT over HTTP (SSE) through the key proxy',
    });
  }
  const regional = providerBaseUrlOverride(provider, baseUrl);
  if (regional) {
    overrides.push({ provider: regional.provider, config: { baseUrl: regional.baseUrl }, description: `base URL ${regional.baseUrl}` });
  }
  const vertexBase = baseUrl?.trim();
  if (provider === 'google-vertex' && vertexBase && VERTEX_LOCATION_BASE.test(vertexBase)) {
    overrides.push({ provider, config: { baseUrl: vertexBase }, description: `Vertex AI location ${vertexBase}` });
  }
  const vpc = options?.bedrock?.vpcEndpoint?.trim();
  if (provider === 'amazon-bedrock' && vpc) {
    overrides.push({ provider, config: { baseUrl: vpc.replace(/\/+$/, '') }, description: `VPC endpoint ${vpc}` });
  }
  const codestral = options?.mistral?.codestralBaseUrl?.trim().replace(/\/+$/, '');
  if (provider === 'mistral' && codestral) {
    const streams = mistralConversationsApi();
    overrides.push({
      provider,
      config: {
        api: 'mistral-conversations',
        // The built-in Mistral stream, with Codestral models pointed at their own base URL
        streamSimple: (model, context, streamOptions) => streams.streamSimple(
          isCodestralModel(model.id) ? { ...model, baseUrl: codestral } : model,
          context,
          streamOptions,
        ),
      },
      description: `Codestral base URL ${codestral}`,
    });
  }
  const anthropic = options?.anthropic;
  if (provider === 'anthropic' && (anthropic?.baseUrl?.trim() || anthropic?.useAuthToken)) {
    const config: ProviderConfigInput = {};
    const notes: string[] = [];
    const anthropicBaseUrl = anthropic.baseUrl?.trim().replace(/\/+$/, '');
    if (anthropicBaseUrl) {
      config.baseUrl = anthropicBaseUrl;
      notes.push(`base URL ${anthropicBaseUrl}`);
    }
    if (anthropic.useAuthToken) {
      const streams = anthropicMessagesApi();
      config.api = 'anthropic-messages';
      config.streamSimple = (model, context, streamOptions) => streams.streamSimple(model, context, withAnthropicAuthToken(streamOptions));
      notes.push('key sent as the Authorization header');
    }
    overrides.push({ provider, config, description: `Anthropic ${notes.join(', ')}` });
  }
  return overrides;
}

/**
 * Stream options that send the key as `Authorization: Bearer` instead of `x-api-key`
 * (the Anthropic provider's option, PRV-02): the key moves into the headers, so the
 * Anthropic client is built for header-owned auth and sends no x-api-key. A Claude
 * sign-in token (`sk-ant-oat…`) is already sent as a bearer token and is left alone.
 */
export function withAnthropicAuthToken<T extends SimpleStreamOptions | undefined>(options: T): T {
  const key = options?.apiKey;
  if (!options || !key || key.includes('sk-ant-oat')) return options;
  return {
    ...options,
    apiKey: undefined,
    headers: { ...options.headers, Authorization: `Bearer ${key}`, 'x-api-key': null },
  };
}
