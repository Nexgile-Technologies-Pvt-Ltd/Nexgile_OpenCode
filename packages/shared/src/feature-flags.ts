/**
 * Feature flags for controlling experimental or in-development features.
 */

/** Safe accessor for process.env — returns undefined in browser/renderer contexts. */
function getEnv(key: string): string | undefined {
  if (typeof process !== 'undefined' && process.env) return process.env[key];
  return undefined;
}

function parseBooleanEnv(value: string | undefined): boolean | undefined {
  if (value == null) return undefined;
  const normalized = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return undefined;
}

/**
 * Shared runtime detector for development/debug environments.
 *
 * Use this instead of app-specific debug flags (e.g., Electron main isDebugMode)
 * so behavior stays consistent across shared code and subprocess backends.
 */
export function isDevRuntime(): boolean {
  const nodeEnv = (getEnv('NODE_ENV') || '').toLowerCase();
  return nodeEnv === 'development' || nodeEnv === 'dev' || getEnv('NEXGILE_DEBUG') === '1';
}

/**
 * Runtime-evaluated check for developer feedback feature.
 * Explicit env override has precedence over dev-runtime defaults.
 */
export function isDeveloperFeedbackEnabled(): boolean {
  const override = parseBooleanEnv(getEnv('NEXGILE_FEATURE_DEVELOPER_FEEDBACK'));
  if (override !== undefined) return override;
  return isDevRuntime();
}

/**
 * Runtime-evaluated check for craft-agents-cli integration.
 *
 * Defaults to disabled. Override with NEXGILE_FEATURE_CRAFT_AGENTS_CLI=1|0.
 */
export function isCraftAgentsCliEnabled(): boolean {
  const override = parseBooleanEnv(getEnv('NEXGILE_FEATURE_CRAFT_AGENTS_CLI'));
  if (override !== undefined) return override;
  return false;
}

/**
 * Runtime-evaluated check for embedded server settings page.
 *
 * Defaults to disabled. Override with NEXGILE_FEATURE_EMBEDDED_SERVER=1|0.
 */
export function isEmbeddedServerEnabled(): boolean {
  const override = parseBooleanEnv(getEnv('NEXGILE_FEATURE_EMBEDDED_SERVER'));
  if (override !== undefined) return override;
  return false;
}

/**
 * Runtime-evaluated check for Pages sharing (Cloudflare publication).
 *
 * Server-evaluated: the renderer learns it via `pages:getShareCapabilities`,
 * never from its own process.env. Gates publish/update only — unpublish stays
 * available regardless, so disabling the flag never strands a published page.
 *
 * Defaults to DISABLED: the default publication API (DEFAULT_PAGES_SHARE_API_BASE_URL) is the
 * upstream Craft Agents service, not one Nexgile runs. Enable with NEXGILE_FEATURE_PAGES_SHARING=1
 * once NEXGILE_PAGES_SHARE_API_URL points at a Nexgile-hosted publication Worker.
 */
export function isPagesSharingEnabled(): boolean {
  const override = parseBooleanEnv(getEnv('NEXGILE_FEATURE_PAGES_SHARING'));
  if (override !== undefined) return override;
  return false;
}

/**
 * Runtime-evaluated check for session sharing (upload to the session viewer at VIEWER_URL).
 *
 * Server-evaluated like Pages sharing: the renderer learns it via `pages:getShareCapabilities`
 * (`sessionSharingEnabled`). Gates share/update only — opening, copying and revoking an
 * existing share stay available, so disabling it never strands a shared session.
 *
 * Defaults to DISABLED: VIEWER_URL (branding.ts) is the upstream Craft Agents viewer, so a share
 * would upload the session to a third-party server. Enable with NEXGILE_FEATURE_SESSION_SHARING=1
 * once VIEWER_URL points at a Nexgile-hosted viewer (apps/viewer).
 */
export function isSessionSharingEnabled(): boolean {
  const override = parseBooleanEnv(getEnv('NEXGILE_FEATURE_SESSION_SHARING'));
  if (override !== undefined) return override;
  return false;
}

export const FEATURE_FLAGS = {
  /** Enable Opus 4.7 fast mode (speed:"fast" + beta header). 6x pricing. */
  fastMode: false,
  /**
   * Enable agent developer feedback tool.
   *
   * Defaults to enabled in explicit development runtimes; disabled otherwise.
   * Override with NEXGILE_FEATURE_DEVELOPER_FEEDBACK=1|0.
   */
  get developerFeedback(): boolean {
    return isDeveloperFeedbackEnabled();
  },
  /**
   * Enable craft-agent CLI guidance and guardrails.
   *
   * Defaults to disabled. Override with NEXGILE_FEATURE_CRAFT_AGENTS_CLI=1|0.
   */
  get craftAgentsCli(): boolean {
    return isCraftAgentsCliEnabled();
  },
  /**
   * Enable embedded server settings page.
   *
   * Defaults to disabled. Override with NEXGILE_FEATURE_EMBEDDED_SERVER=1|0.
   */
  get embeddedServer(): boolean {
    return isEmbeddedServerEnabled();
  },
  /**
   * Enable Pages sharing (publish to the publication Worker).
   *
   * Defaults to disabled (the default endpoint is the upstream Craft service). Enable with
   * NEXGILE_FEATURE_PAGES_SHARING=1.
   */
  get pagesSharing(): boolean {
    return isPagesSharingEnabled();
  },
  /**
   * Enable session sharing (upload to the session viewer).
   *
   * Defaults to disabled (VIEWER_URL is the upstream Craft viewer). Enable with
   * NEXGILE_FEATURE_SESSION_SHARING=1.
   */
  get sessionSharing(): boolean {
    return isSessionSharingEnabled();
  },
} as const;
