/**
 * Centralized branding assets for Nexgile Code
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

