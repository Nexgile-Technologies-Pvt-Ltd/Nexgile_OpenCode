/**
 * The environment variables an AI connection sets for the Claude CLI, as plain lists with no imports, so the browser can
 * read them too. `agent/options.ts` and `config/llm-connections.ts` re-export the two public lists under their old names.
 *
 * - The cloud runner never lets a workspace secret replace one of these (RUN-04, `apps/cloud-runner/src/index.ts`).
 * - WEB-07's Secrets page warns as soon as a secret's name is one of them (`isConnectionEnvKey`), since the runner
 *   skips such a secret.
 */

/**
 * Env vars that carry Claude credentials or API routing. The host env may hold another
 * connection's values: those `ClaudeAgent.postInit` wrote to the shared `process.env` (the next
 * session's postInit overwrites them), and any the login shell exported (`ANTHROPIC_AUTH_TOKEN`,
 * a cloud provider or gateway switch), which the CLI prefers over the connection's own key or token.
 * The provider switches are every `CLAUDE_CODE_USE_*` flag the bundled CLI checks before using
 * the first-party API (claude-subprocess-env.test.ts compares them with the binary); its other
 * `CLAUDE_CODE_USE_*` flags turn on features, so this list is explicit rather than a prefix.
 */
export const CLAUDE_AUTH_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_UNIX_SOCKET',
  'CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR',
  'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
  'CLAUDE_CODE_OAUTH_SCOPES',
  'CLAUDE_CODE_SESSION_ACCESS_TOKEN',
  'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST',
  'CLAUDE_CODE_HOST_AUTH_ENV_VAR',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_GATEWAY',
  'CLAUDE_CODE_USE_GATEWAY_AUTH',
  // Microsoft Foundry's endpoint and key (COW-03): another connection's must never reach this one
  'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_FOUNDRY_RESOURCE',
] as const

/** Env the Claude Agent SDK reads to send Claude's requests through Amazon Bedrock. */
export const CLAUDE_BEDROCK_ROUTING_ENV_KEYS = [
  'CLAUDE_CODE_USE_BEDROCK',
  'AWS_BEARER_TOKEN_BEDROCK',
  'ANTHROPIC_BEDROCK_BASE_URL',
] as const

/** Env the Claude Agent SDK reads for Claude on Vertex AI (PRV-01). */
export const CLAUDE_VERTEX_ENV_KEYS = [
  'CLAUDE_CODE_USE_VERTEX',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'CLOUD_ML_REGION',
  'GOOGLE_APPLICATION_CREDENTIALS',
  // The cloud's key proxy (RUN-23): its address for Vertex AI, and the CLI's own Google sign-in skipped
  'ANTHROPIC_VERTEX_BASE_URL',
  'CLAUDE_CODE_SKIP_VERTEX_AUTH',
] as const

/** Env the Claude Agent SDK reads for Claude on Microsoft Foundry (COW-03). */
export const CLAUDE_FOUNDRY_ENV_KEYS = [
  'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_FOUNDRY_RESOURCE',
  'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_FOUNDRY_API_KEY',
  // The cloud's key proxy with a service principal (RUN-23): the CLI's own Entra ID sign-in skipped
  'CLAUDE_CODE_SKIP_FOUNDRY_AUTH',
  // Model aliases the CLI resolves for its own requests (memory selection, subagents)
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
] as const

/** Every variable a connection sets for the Claude CLI; the cloud runner never lets a workspace secret replace one (RUN-04). */
export const MANAGED_ANTHROPIC_AUTH_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  // The key as `Authorization: Bearer` (the Anthropic provider's option, PRV-02)
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  ...CLAUDE_VERTEX_ENV_KEYS,
  ...CLAUDE_FOUNDRY_ENV_KEYS,
  ...CLAUDE_BEDROCK_ROUTING_ENV_KEYS,
  'AWS_REGION',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
] as const

/** Every name a workspace secret cannot set for agents: the runner skips them (RUN-04). */
export const CONNECTION_ENV_KEYS: ReadonlySet<string> = new Set<string>([...CLAUDE_AUTH_ENV_KEYS, ...MANAGED_ANTHROPIC_AUTH_ENV_KEYS])

/** Whether `name` (exactly, as environment variable names are) is one an AI connection sets. */
export function isConnectionEnvKey(name: string): boolean {
  return CONNECTION_ENV_KEYS.has(name)
}
