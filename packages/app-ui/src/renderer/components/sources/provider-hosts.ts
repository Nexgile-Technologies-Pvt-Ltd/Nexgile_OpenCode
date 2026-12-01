/**
 * The hosts the built-in Google, Microsoft and Slack sources sign in to and call (WEB-16, "What exists today"). A
 * cloud workspace reaches them only when the organisation's network allow-list names them: the Sources screens check
 * them before saving (`sourceHosts`), and Settings > Network access offers them as presets (a test keeps both equal).
 */
export const PROVIDER_SIGN_IN_HOSTS = {
  google: ['accounts.google.com', 'oauth2.googleapis.com', 'www.googleapis.com'],
  microsoft: ['login.microsoftonline.com', 'graph.microsoft.com'],
  slack: ['slack.com'],
} as const satisfies Record<'google' | 'microsoft' | 'slack', readonly string[]>

export type SignInProvider = keyof typeof PROVIDER_SIGN_IN_HOSTS
