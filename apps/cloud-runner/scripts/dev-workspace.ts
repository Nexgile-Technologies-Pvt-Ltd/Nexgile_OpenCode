#!/usr/bin/env bun
/**
 * Creates the runner's engine workspace in a config folder before the runner starts. The runner makes
 * the same one itself at start when the folder lists none (`src/engine-workspace.ts`; a client cannot
 * create one in the cloud since RUN-10); tests use this when they need the workspace's id first.
 *
 *   bun run apps/cloud-runner/scripts/dev-workspace.ts --config /tmp/runner-cfg --root /tmp/runner-ws [--name Workspace]
 *
 * `--config` is the runner's NEXGILE_CONFIG_DIR and `--root` its NEXGILE_WORKSPACE_ROOT. Running it again
 * keeps the same workspace. Prints `{ "id", "rootPath" }` as one JSON line.
 */
import { mkdirSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { config: { type: 'string' }, root: { type: 'string' }, name: { type: 'string' } } })
const configDir = values.config
const root = values.root
if (!configDir || !root || !isAbsolute(configDir) || !isAbsolute(root)) {
  console.error('usage: dev-workspace.ts --config <absolute folder> --root <absolute folder> [--name <text>]')
  process.exit(2)
}

// The engine reads its config folder once, when its modules load.
process.env.NEXGILE_CONFIG_DIR = configDir
mkdirSync(configDir, { recursive: true, mode: 0o700 })
mkdirSync(root, { recursive: true, mode: 0o700 })
const { addWorkspace, ensureConfigDir, loadStoredConfig, saveConfig, setActiveWorkspace } = await import('@nexgile/shared/config')
ensureConfigDir()
if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null })
const workspace = addWorkspace({ name: values.name ?? 'Workspace', rootPath: root })
setActiveWorkspace(workspace.id)
console.log(JSON.stringify({ id: workspace.id, rootPath: workspace.rootPath }))
