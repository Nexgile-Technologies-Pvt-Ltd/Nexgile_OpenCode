/**
 * `@nexgile/artifact` for app artifacts (ART-70, #312): React hooks over the page capabilities an `html`
 * page reaches through `window.nexgile` (ART-45, ART-46, ART-76), so an app keeps rows, offers downloads,
 * reads the project's files and asks the AI model with the same consent, limits and refusals.
 *
 *   import { useRows, useDownload, useProjectFiles, useAi, useCapabilityError } from '@nexgile/artifact'
 *
 * The app compiler (ART-67) declares the capabilities from what the source imports (`useRows` and
 * `useRow` → `db`, `useDownload` → `downloads`, `useProjectFiles` → `files`, `useAi` → `ai`), so an app declares none by
 * hand. Every hook works without `window.nexgile` (an export, a card, the render check): it reads what
 * there is, its writes answer `false` or `null` with a refusal, and nothing throws or rejects.
 *
 * Built into the kit as `kit:app/nexgile-artifact.mjs` by scripts/artifact-kit-app.ts (React stays
 * outside it), typed by `kit:app/nexgile-artifact.d.ts`. It imports only `react` and does nothing when
 * it loads. This folder is the module's source, not part of the desktop app.
 */
export * from './types'
export * from './hooks'
