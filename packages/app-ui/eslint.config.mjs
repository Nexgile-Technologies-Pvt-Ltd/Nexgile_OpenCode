/**
 * ESLint configuration for @nexgile/app-ui.
 *
 * The renderer, shared and transport folders moved here from apps/electron/src
 * and keep the desktop app's rules (navigation, platform checks, z-index,
 * shadows, design-system guardrails). File globs in that config, such as
 * 'src/renderer/playground/**', match the same paths relative to this package.
 */
export { default } from '../../apps/electron/eslint.config.mjs'
