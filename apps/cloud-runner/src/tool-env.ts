/**
 * The environment the agent's commands need (RUN-01 step 9), ported from the desktop main process
 * (`apps/electron/src/main/index.ts`, "Bundle CLI tools") for the runner layout, so the document tools
 * such as `resources/bin/pdf-tool` (which runs `"$NEXGILE_UV" run ... "$NEXGILE_SCRIPTS/pdf_tool.py"`)
 * work in a cloud session as on the desktop.
 *
 * `resourcesBase` is `NEXGILE_BUNDLED_ASSETS_ROOT`: `apps/electron` in a checkout (what the root
 * `server:dev` script passes), `/app/apps/electron/dist` in RUN-02's image; both hold `resources/`.
 * `NEXGILE_COMMANDS_ENTRY` and `NEXGILE_CLI_ENTRY` stay unset: the desktop points them at packages this
 * repository does not have.
 */
import { existsSync, statSync } from 'node:fs'
import { basename, delimiter, join } from 'node:path'

export interface ToolEnvBase {
  resourcesBase: string
  appRoot: string
  version: string
  /** `${process.platform}-${process.arch}`, the folder of the bundled uv. */
  platformKey: string
  /** The Bun running the runner (default `process.execPath` when it is Bun); null when there is none. */
  bunRuntime?: string | null
}

/** Variables the runner removes because the desktop's values point at packages that do not exist here. */
export const TOOL_ENV_UNSET = ['NEXGILE_COMMANDS_ENTRY', 'NEXGILE_CLI_ENTRY', 'NEXGILE_COMMANDS_DOC_PATH', 'NEXGILE_CLI_DOC_PATH'] as const

export function buildToolEnv(
  base: ToolEnvBase,
  env: Record<string, string | undefined>,
  warn: (binary: string, detail: string) => void = () => {},
): Record<string, string> {
  const win = base.platformKey.startsWith('win32')
  const binDir = join(base.resourcesBase, 'resources', 'bin')
  const uvPlatformDir = join(binDir, base.platformKey)
  const scriptsDir = join(base.resourcesBase, 'resources', 'scripts')
  const bundledUv = join(uvPlatformDir, win ? 'uv.exe' : 'uv')
  const pathValue = [binDir, uvPlatformDir, env.PATH].filter(Boolean).join(delimiter)

  const out: Record<string, string> = {
    NEXGILE_IS_PACKAGED: '0',
    NEXGILE_RESOURCES_BASE: base.resourcesBase,
    NEXGILE_RESOURCES_PATH: join(base.resourcesBase, 'resources'),
    NEXGILE_APP_ROOT: base.appRoot,
    NEXGILE_SCRIPTS: scriptsDir,
    NEXGILE_AGENT_VERSION: base.version,
    PATH: pathValue,
  }

  // uv: the bundled binary, else one on PATH (an absolute path, so `echo $NEXGILE_UV` names a real file).
  if (isExecutable(bundledUv)) {
    out.NEXGILE_UV = bundledUv
  } else {
    const onPath = Bun.which(win ? 'uv.exe' : 'uv', { PATH: env.PATH ?? '' })
    if (onPath) {
      out.NEXGILE_UV = onPath
    } else {
      out.NEXGILE_UV = 'uv'
      warn('uv', `not in ${join('resources', 'bin', base.platformKey)} and not on PATH: the document tools (pdf-tool, docx-tool, ...) will fail`)
    }
  }

  // Bun: a vendored one (packaged layout), else the Bun running the runner.
  const vendoredBun = join(base.resourcesBase, 'vendor', 'bun', win ? 'bun.exe' : 'bun')
  const runtime = base.bunRuntime === undefined ? currentBun() : base.bunRuntime
  if (isExecutable(vendoredBun)) out.NEXGILE_BUN = vendoredBun
  else if (runtime && isExecutable(runtime)) out.NEXGILE_BUN = runtime
  else warn('bun', 'no vendored Bun and the runner does not run on Bun: scripts that need Bun use the one on PATH')

  if (!existsSync(scriptsDir)) warn('scripts', `${join('resources', 'scripts')} is missing under NEXGILE_BUNDLED_ASSETS_ROOT`)
  return out
}

function currentBun(): string | null {
  return /^bun(\.exe)?$/i.test(basename(process.execPath)) ? process.execPath : null
}

function isExecutable(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}
