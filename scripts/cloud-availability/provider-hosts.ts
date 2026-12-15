#!/usr/bin/env bun
/**
 * The AI provider hosts a cloud runner may reach (RUN-11 step 3), written to
 * `infra/runner/security/provider-hosts.json`, which RUN-09's egress gateway adds to every runner's allow-list
 * (`PROVIDER_HOSTS` in `apps/cloud-runner/src/egress-allow-list.ts`).
 *
 * The list is generated, never edited by hand: every preset of the setup screen (`provider-presets.ts`) and
 * every catalog provider (`provider-catalog.ts`) whose address is public gives its host; tenant addresses get
 * a `*.` entry (Azure OpenAI and Microsoft Foundry resources) or one entry per region (Amazon Bedrock and
 * Vertex AI, because the gateway's entries have no wildcard inside a name); and the hosts the sign-ins and the
 * usage display call (token endpoints, Copilot's API, ChatGPT's and Requesty's usage) are added by hand below.
 * Local defaults (LiteLLM's and LM Studio's `localhost`) are not hosts a runner reaches and are left out.
 *
 *   bun run scripts/cloud-availability/provider-hosts.ts           # write the file
 *   bun run scripts/cloud-availability/provider-hosts.ts --check   # exit 1 when the file is out of date
 *
 * `scripts/cloud-availability/__tests__/provider-hosts.test.ts` fails when a preset's host is missing from the
 * file, so a new provider cannot be added without regenerating it.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CLOUDFLARE_AI_GATEWAY_URL_EXAMPLE } from '../../packages/shared/src/config/cloudflare-gateway.ts'
import { checkCloudEndpointUrl } from '../../packages/shared/src/config/cloud-endpoint-url.ts'
import { PROVIDER_CATALOG, QWEN_CODE_DEFAULT_BASE_URL, VERTEX_REGIONS } from '../../packages/shared/src/config/provider-catalog.ts'
import { API_KEY_PRESETS, GOOGLE_PRESETS, OPENAI_PRESETS, PI_PRESETS } from '../../packages/shared/src/config/provider-presets.ts'

export const PROVIDER_HOSTS_FILE = join(dirname(fileURLToPath(import.meta.url)), '../../infra/runner/security/provider-hosts.json')

/** AWS regions, commercial and GovCloud: Bedrock's runtime and control plane are `bedrock[-runtime].<region>.amazonaws.com`. */
export const BEDROCK_REGIONS: readonly string[] = [
  'af-south-1', 'ap-east-1', 'ap-east-2', 'ap-northeast-1', 'ap-northeast-2', 'ap-northeast-3', 'ap-south-1', 'ap-south-2',
  'ap-southeast-1', 'ap-southeast-2', 'ap-southeast-3', 'ap-southeast-4', 'ap-southeast-5', 'ap-southeast-7', 'ca-central-1',
  'ca-west-1', 'eu-central-1', 'eu-central-2', 'eu-north-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-2', 'eu-west-3',
  'il-central-1', 'me-central-1', 'me-south-1', 'mx-central-1', 'sa-east-1', 'us-east-1', 'us-east-2', 'us-gov-east-1',
  'us-gov-west-1', 'us-west-1', 'us-west-2',
]

/** Tenant addresses: `https://<resource>.openai.azure.com`, `<resource>.cognitiveservices.azure.com`, `<resource>.services.ai.azure.com`. */
export const TENANT_HOST_PATTERNS: readonly string[] = ['*.openai.azure.com', '*.cognitiveservices.azure.com', '*.services.ai.azure.com']

/**
 * Hosts the runner itself calls that are no preset's address: the sign-ins' token endpoints (Claude, ChatGPT,
 * GitHub's device flow and Copilot's API), Google's token endpoint for a Vertex service account, Microsoft Entra ID's
 * for a Foundry service principal, and the usage display's hosts (ChatGPT's Codex usage, OpenRouter's and Requesty's
 * key balance).
 */
export const EXTRA_PROVIDER_HOSTS: readonly string[] = [
  'platform.claude.com', // Claude sign-in token endpoint (claude-oauth-config.ts)
  'console.anthropic.com', // Claude sign-in redirect and account endpoints
  'auth.openai.com', // ChatGPT sign-in token endpoint (chatgpt-oauth-config.ts)
  'chatgpt.com', // ChatGPT subscription models and Codex usage
  'github.com', // GitHub device flow (github-copilot.ts)
  'api.github.com', // Copilot token exchange
  '*.githubcopilot.com', // Copilot's API (api.individual., api.business., api.enterprise.)
  'oauth2.googleapis.com', // a Vertex service account's access token
  'login.microsoftonline.com', // a Foundry service principal's access token (RUN-23)
  'openrouter.ai', // OpenRouter key balance
  'api.requesty.ai', // Requesty key balance (provider-usage.ts)
]

/** The host of a preset address the cloud can use, or null for an empty, local or private one. */
export function publicHostOf(url: string | undefined): string | null {
  if (!url || !checkCloudEndpointUrl(url).ok) return null
  return new URL(url).hostname.toLowerCase()
}

/** Every provider host, sorted with `*.` entries by their domain, without duplicates. */
export function providerHosts(): string[] {
  const hosts = new Set<string>()
  const add = (host: string | null) => {
    if (host) hosts.add(host)
  }
  for (const preset of [...API_KEY_PRESETS, ...OPENAI_PRESETS, ...PI_PRESETS, ...GOOGLE_PRESETS]) add(publicHostOf(preset.url))
  for (const provider of PROVIDER_CATALOG) add(publicHostOf(provider.defaultBaseUrl))
  add(publicHostOf(QWEN_CODE_DEFAULT_BASE_URL))
  add(new URL(CLOUDFLARE_AI_GATEWAY_URL_EXAMPLE.replace(/<[^>]+>/g, 'x')).hostname)
  for (const pattern of TENANT_HOST_PATTERNS) add(pattern)
  for (const region of BEDROCK_REGIONS) {
    add(`bedrock-runtime.${region}.amazonaws.com`)
    add(`bedrock.${region}.amazonaws.com`)
  }
  add('aiplatform.googleapis.com')
  for (const region of VERTEX_REGIONS) if (region !== 'global') add(`${region}-aiplatform.googleapis.com`)
  for (const host of EXTRA_PROVIDER_HOSTS) add(host)
  const sortKey = (host: string) => host.replace(/^\*\./, '')
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...hosts].sort((a, b) => compare(sortKey(a), sortKey(b)) || compare(a, b))
}

export interface ProviderHostsFile {
  $comment: string
  hosts: string[]
}

export function providerHostsFile(): ProviderHostsFile {
  return {
    $comment: 'Generated by scripts/cloud-availability/provider-hosts.ts (RUN-11 step 3); do not edit. RUN-09\'s egress gateway adds these hosts to every runner\'s allow-list.',
    hosts: providerHosts(),
  }
}

export function renderProviderHostsFile(): string {
  return `${JSON.stringify(providerHostsFile(), null, 2)}\n`
}

if (import.meta.main) {
  const text = renderProviderHostsFile()
  if (process.argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(PROVIDER_HOSTS_FILE, 'utf8')
    } catch {}
    if (current !== text) {
      console.error(`${PROVIDER_HOSTS_FILE} is out of date: run bun run scripts/cloud-availability/provider-hosts.ts`)
      process.exit(1)
    }
    console.log(`${PROVIDER_HOSTS_FILE} is up to date (${providerHosts().length} hosts)`)
  } else {
    writeFileSync(PROVIDER_HOSTS_FILE, text)
    console.log(`wrote ${PROVIDER_HOSTS_FILE} (${providerHosts().length} hosts)`)
  }
}
