/**
 * Centralized branding assets for Craft Agent
 * Used by OAuth callback pages
 */

export const NEXGILE_LOGO = [
  '███    ██ ███████ ██   ██  ██████  ██ ██      ███████',
  '████   ██ ██       ██ ██  ██       ██ ██      ██     ',
  '██ ██  ██ █████     ███   ██  ████ ██ ██      █████  ',
  '██  ██ ██ ██       ██ ██  ██    ██ ██ ██      ██     ',
  '██   ████ ███████ ██   ██  ██████  ██ ███████ ███████',
] as const;

/** Logo as a single string for HTML templates */
export const NEXGILE_LOGO_HTML = NEXGILE_LOGO.map((line) => line.trimEnd()).join('\n');

/** Session viewer base URL */
export const VIEWER_URL = 'https://thecraftagents.com';
