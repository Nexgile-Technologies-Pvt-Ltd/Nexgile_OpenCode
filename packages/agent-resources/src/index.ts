import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Folder whose `resources/` holds the agent-facing files; pass it to setBundledAssetsRoot().
 *
 * Read it only where this module runs as an ES module (Bun, Vite, the runner image). A CommonJS bundle
 * such as the desktop main process has no `import.meta.url`, so it must never import this module at
 * start: the desktop app finds the same files in its own `dist/resources/` (FND-05).
 *
 * The path has no trailing separator (`resolve` drops the one the folder URL gives), so it compares
 * equal to a `join` of the same folder.
 */
export const AGENT_RESOURCES_ROOT: string = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** The folders under `resources/` (besides `config-defaults.json`) that this package holds. */
export const AGENT_RESOURCE_FOLDERS = [
  'docs', 'modes', 'permissions', 'skills', 'themes', 'artifact-kit', 'scripts', 'policy', 'workflow-recipes', 'tool-icons',
] as const

export type AgentResourceFolder = (typeof AGENT_RESOURCE_FOLDERS)[number]
