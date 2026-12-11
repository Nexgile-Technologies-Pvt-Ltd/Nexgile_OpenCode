/**
 * Provider credentials for the subprocess: Pi auth, AWS env, token refresh and API keys.
 *
 * Part of PiAgent, split out of pi-agent.ts (issue #90). Functions that take
 * `this: PiAgent` are the bodies of PiAgent methods; the class delegates to them.
 */

import { getBackendRuntime } from '../backend/internal/driver-types.ts'
import { getCredentialManager } from '../../credentials/manager.ts'
import { refreshChatGptTokens } from '../../auth/chatgpt-oauth.ts'
import { PiAgent } from '../pi-agent.ts'
import { getLlmConnection } from '../../config/storage.ts'
import { buildVertexGeminiEnv, getQwenCodeAccess } from '../../config/provider-credentials.ts'
import { getAgentKeyBroker } from '../key-broker.ts'

/**
 * Build structured Pi auth from connection config.
 * Returns a provider-aware credential object for the subprocess,
 * or null if no piAuthProvider is configured (falls back to legacy getApiKey).
 *
 * OAuth tokens from Craft (Claude Max, ChatGPT Plus, Copilot) are passed as
 * api_key type because they function as bearer tokens that the Pi SDK's provider
 * modules use directly. The OAuth exchange happens on the Craft side; by the time
 * it reaches Pi, it's just an access token.
 */
export async function getPiAuth(this: PiAgent): Promise<{
  provider: string;
  credential:
    | { type: 'api_key'; key: string }
    | { type: 'oauth'; access: string; refresh: string; expires: number }
    | { type: 'iam'; accessKeyId: string; secretAccessKey: string; region?: string; sessionToken?: string }
    | { type: 'ambient' }
} | null> {
  const piAuthProvider = getBackendRuntime(this.config).piAuthProvider;
  if (!piAuthProvider) return null;

  try {
    const credentialManager = getCredentialManager();
    const slug = this.config.connectionSlug || 'pi';
    const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;

    // Gemini on Vertex AI (PRV-01): resolves from the GOOGLE_* env set at spawn
    // (buildProviderEnv), so nothing is stored — the credential only names the provider.
    if (connection?.vertex) {
      return { provider: piAuthProvider, credential: { type: 'ambient' } };
    }

    // Qwen Code (PRV-01): the token comes from the Qwen client's OAuth file, refreshed when due.
    if (connection?.credentialsPath && connection.providerPreset === 'qwen-code') {
      // RUN-23: in the cloud the runner reads and refreshes the file itself and its key proxy sends the token; a
      // second refresher here would use up the refresh token the runner holds. The empty key only says that a
      // credential exists: the subprocess gets the proxy's token in its place.
      if (getAgentKeyBroker()) {
        this.debug('Qwen Code sign-in held by the runner\'s key proxy');
        return { provider: piAuthProvider, credential: { type: 'api_key', key: '' } };
      }
      const { accessToken } = await getQwenCodeAccess(connection.credentialsPath);
      this.debug(`Read Qwen Code token from ${connection.credentialsPath}`);
      return { provider: piAuthProvider, credential: { type: 'api_key', key: accessToken } };
    }

    if (this.config.authType === 'oauth') {
      const oauth = await credentialManager.getLlmOAuth(slug);
      if (oauth?.accessToken) {
        // Copilot: pass full OAuth credential so the Pi SDK can derive the
        // correct API endpoint from the Copilot token's proxy-ep field.
        // The refresh token is the GitHub access token used to obtain fresh
        // Copilot tokens when they expire (~1 hour).
        if (piAuthProvider === 'github-copilot' && oauth.refreshToken) {
          this.debug(`Retrieved Copilot OAuth credential for Pi provider: ${piAuthProvider}`);
          return {
            provider: piAuthProvider,
            credential: {
              type: 'oauth',
              access: oauth.accessToken,
              refresh: oauth.refreshToken,
              expires: oauth.expiresAt ?? 0,
            },
          };
        }
        // Other OAuth providers: pass as api_key (bearer token)
        this.debug(`Retrieved OAuth access token for Pi provider: ${piAuthProvider}`);
        return {
          provider: piAuthProvider,
          credential: { type: 'api_key', key: oauth.accessToken },
        };
      }
    } else if (this.config.authType === 'iam_credentials') {
      // AWS IAM credentials — pass structured fields so the subprocess can
      // identify the credential type. Actual AWS env var injection happens
      // at spawn time (see spawnSubprocess) for proper process isolation.
      const iam = await credentialManager.getLlmIamCredentials(slug);
      if (iam) {
        this.debug(`Retrieved IAM credentials for Pi provider: ${piAuthProvider}`);
        return {
          provider: piAuthProvider,
          credential: {
            type: 'iam',
            accessKeyId: iam.accessKeyId,
            secretAccessKey: iam.secretAccessKey,
            region: iam.region,
            sessionToken: iam.sessionToken,
          },
        };
      }
    } else {
      // API key-based connections.
      // NOTE: authType === 'environment' (e.g. Bedrock with ~/.aws/credentials)
      // intentionally falls through here, finds no API key, and returns null.
      // The subprocess inherits process.env which contains the AWS credential chain.
      const apiKey = await credentialManager.getLlmApiKey(slug);
      if (apiKey) {
        this.debug(`Retrieved API key credential for Pi provider: ${piAuthProvider}`);
        return {
          provider: piAuthProvider,
          credential: { type: 'api_key', key: apiKey },
        };
      }
    }

    this.debug(`No credentials found for Pi provider: ${piAuthProvider}`);
    return null;
  } catch (error) {
    this.debug(`Failed to retrieve Pi auth: ${error}`);
    return null;
  }
}

/**
 * Build AWS environment variables from piAuth credentials for the subprocess.
 *
 * The Pi SDK's Bedrock provider reads from the AWS default credential chain
 * (env vars), not from Pi AuthStorage. We inject at spawn time so credentials
 * are scoped to the subprocess and don't leak to the main process.
 *
 * NOTE: IAM credentials (especially STS session tokens) are immutable after
 * spawn — they cannot be refreshed in a running subprocess. Long sessions
 * with temporary credentials (~1h STS tokens) will fail on expiry.
 */
export function buildAwsEnv(
  this: PiAgent,
  piAuth: Awaited<ReturnType<PiAgent['getPiAuth']>>,
  runtime: { piAuthProvider?: string },
): Record<string, string> {
  if (runtime.piAuthProvider !== 'amazon-bedrock') return {};

  const env: Record<string, string> = {};

  // Provider options (PRV-02): the region for every auth method, a named profile,
  // and a Bedrock API key as the bearer token the AWS SDK sends.
  const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
  const bedrock = connection?.providerOptions?.bedrock;
  if (bedrock?.region) env.AWS_REGION = bedrock.region;
  if (bedrock?.profile && connection?.authType === 'environment') {
    env.AWS_PROFILE = bedrock.profile;
    this.debug(`Using AWS profile ${bedrock.profile} for Bedrock`);
  }
  if (piAuth?.credential.type === 'api_key' && connection?.authType === 'api_key') {
    env.AWS_BEARER_TOKEN_BEDROCK = piAuth.credential.key;
    this.debug('Injecting Bedrock API key as AWS_BEARER_TOKEN_BEDROCK');
  }

  if (piAuth?.credential.type === 'iam') {
    env.AWS_ACCESS_KEY_ID = piAuth.credential.accessKeyId;
    env.AWS_SECRET_ACCESS_KEY = piAuth.credential.secretAccessKey;
    if (piAuth.credential.region) env.AWS_REGION = piAuth.credential.region;
    if (piAuth.credential.sessionToken) env.AWS_SESSION_TOKEN = piAuth.credential.sessionToken;
    this.debug('Injecting IAM credentials into subprocess env for AWS SDK');
  }

  // Defensive: force HTTP/1.1 for Bedrock. AWS SDK v3 defaults to HTTP/2
  // (NodeHttp2Handler) which can be incompatible with Bun/Electron runtimes.
  if (!process.env.AWS_BEDROCK_FORCE_HTTP1) {
    env.AWS_BEDROCK_FORCE_HTTP1 = '1';
  }

  return env;
}

/**
 * Env a provider needs in the subprocess beyond its stored credential (PRV-01):
 * Gemini on Vertex AI reads project, region and key file from GOOGLE_* variables.
 * Injected at spawn so the values stay scoped to this subprocess.
 */
export async function buildProviderEnv(
  this: PiAgent,
  runtime: { piAuthProvider?: string },
): Promise<Record<string, string>> {
  const connection = this.config.connectionSlug ? getLlmConnection(this.config.connectionSlug) : null;
  if (!connection?.vertex || connection.vertex.family !== 'gemini' || runtime.piAuthProvider !== 'google-vertex') return {};
  // RUN-23: in the cloud the runner keeps the service account key and the agent's requests go through its key proxy,
  // so no key file is written and none is named
  const inCloud = !!getAgentKeyBroker();
  const serviceAccount = connection.authType === 'service_account_file' && !inCloud
    ? await getCredentialManager().getLlmServiceAccount(connection.slug)
    : null;
  const env = buildVertexGeminiEnv(connection.vertex, serviceAccount?.serviceAccountJson);
  if (inCloud) delete env.GOOGLE_APPLICATION_CREDENTIALS;
  this.debug(`Vertex AI env for ${connection.slug}: project ${env.GOOGLE_CLOUD_PROJECT}, region ${env.GOOGLE_CLOUD_LOCATION}${env.GOOGLE_APPLICATION_CREDENTIALS ? ', key file' : ', application default credentials'}`);
  return env;
}

/**
 * Refresh OAuth tokens and push updated credentials to the running subprocess.
 * Handles both Copilot (Pi SDK) and ChatGPT Plus token refresh.
 */
export async function refreshAndPushTokens(this: PiAgent): Promise<void> {
  if (this.config.authType !== 'oauth') return;
  // RUN-20/RUN-23: in the cloud the runner refreshes a sign-in for its key proxy, and no token goes to a subprocess
  if (getAgentKeyBroker()) return;

  const slug = this.config.connectionSlug || 'pi';

  // Global mutex — if another PiAgent instance on the same connection slug
  // is already refreshing, just wait for that to finish and push the
  // (now-fresh) credentials to our subprocess.
  const existing = PiAgent.globalRefreshMutex.get(slug);
  if (existing) {
    this.debug(`Waiting on existing refresh for slug "${slug}"`);
    await existing;
    // The other instance refreshed the credential store — push to our subprocess
    if (this.subprocess) {
      const piAuth = await this.getPiAuth();
      if (piAuth) {
        this.send({ type: 'token_update', piAuth });
        this.debug('Pushed credentials refreshed by sibling instance');
      }
    }
    return;
  }

  const refreshPromise = (async () => {
    const piAuthProvider = getBackendRuntime(this.config).piAuthProvider;
    const credentialManager = getCredentialManager();
    const stored = await credentialManager.getLlmOAuth(slug);

    if (!stored?.refreshToken) {
      this.debug('No refresh token available — re-auth required');
      this.onBackendAuthRequired?.('No refresh token — please sign in again');
      return;
    }

    try {
      if (piAuthProvider === 'github-copilot') {
        // Copilot: refresh the short-lived Copilot token using the GitHub access token
        const { refreshGitHubCopilotToken } = await import('../../auth/github-copilot.ts');
        const newCreds = await refreshGitHubCopilotToken(stored.refreshToken);
        await credentialManager.setLlmOAuth(slug, {
          accessToken: newCreds.access,
          refreshToken: newCreds.refresh,
          expiresAt: newCreds.expires,
        });
      } else {
        // ChatGPT Plus: use existing refresh utility
        const newTokens = await refreshChatGptTokens(stored.refreshToken);
        await credentialManager.setLlmOAuth(slug, {
          accessToken: newTokens.accessToken,
          idToken: newTokens.idToken,
          refreshToken: newTokens.refreshToken,
          expiresAt: newTokens.expiresAt,
        });
      }
      this.debug('Token refresh successful');

      // Push refreshed credentials to running subprocess
      if (this.subprocess) {
        const piAuth = await this.getPiAuth();
        if (piAuth) {
          this.send({ type: 'token_update', piAuth });
          this.debug('Pushed refreshed credentials to subprocess');
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.debug(`Token refresh failed: ${msg}`);
      this.onBackendAuthRequired?.(`Token refresh failed: ${msg}`);
    }
  })();

  // Store in both instance and global mutex
  this.tokenRefreshInProgress = refreshPromise;
  PiAgent.globalRefreshMutex.set(slug, refreshPromise);

  try {
    await refreshPromise;
  } finally {
    this.tokenRefreshInProgress = null;
    // Only clear global if it's still our promise (no newer refresh started)
    if (PiAgent.globalRefreshMutex.get(slug) === refreshPromise) {
      PiAgent.globalRefreshMutex.delete(slug);
    }
  }
}

/**
 * Retrieve API key from the credential manager for subprocess injection.
 * Legacy fallback when piAuthProvider is not set.
 * The subprocess expects a single API key string (passed via init.apiKey).
 */
export async function getApiKey(this: PiAgent): Promise<string | null> {
  try {
    const credentialManager = getCredentialManager();
    const slug = this.config.connectionSlug || 'pi';

    // Try LLM OAuth first (for OAuth-based connections)
    const oauth = await credentialManager.getLlmOAuth(slug);
    if (oauth?.accessToken) {
      this.debug('Retrieved API key from LLM OAuth');
      return oauth.accessToken;
    }

    // Try Anthropic API key
    const apiKey = await credentialManager.getApiKey();
    if (apiKey) {
      this.debug('Retrieved Anthropic API key');
      return apiKey;
    }

    this.debug('No API keys found for Pi agent');
    return null;
  } catch (error) {
    this.debug(`Failed to retrieve API key: ${error}`);
    return null;
  }
}
