/**
 * ESLint configuration for @nexgile/web: the desktop renderer's rules, as packages/app-ui uses
 * them (navigation, platform checks, z-index, shadows, design-system guardrails). The frames
 * origin's host, server and build (`frames/`, WEB-13) get the same rules as `src/`.
 */
import base from '../../apps/electron/eslint.config.mjs'

export default base.map(block =>
  Array.isArray(block.files) && block.files.includes('src/**/*.{ts,tsx}')
    ? { ...block, files: [...block.files, 'frames/**/*.ts'] }
    : block,
)
