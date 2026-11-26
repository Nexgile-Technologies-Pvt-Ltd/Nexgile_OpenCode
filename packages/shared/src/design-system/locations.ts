import * as path from "path"

import { resolveConfigDir } from "../config/paths.ts"
import { DESIGN_SYSTEM_DIR_NAME, PROJECT_DESIGN_SYSTEM_PATH } from "./types"

/**
 * Where design systems live (AR-10, #1101; recorded in
 * `docs/Artifacts_Issue_Map.md` section 7). The same folder format in each.
 */

/** The project's own: `<project>/.nexgile/design-system/`. */
export function projectDesignSystemDir(projectRoot: string): string {
	return path.join(projectRoot, ...PROJECT_DESIGN_SYSTEM_PATH.split("/"))
}

/**
 * The person's default: `design-system/` in the app's config folder
 * (`CONFIG_DIR`: `~/.nexgile-opencode/design-system/`, `%USERPROFILE%\.nexgile-opencode\design-system\`
 * on Windows, or under `NEXGILE_CONFIG_DIR` when that is set), where global
 * rules and skills already live.
 */
export function userDesignSystemDir(
	configDir: string = resolveConfigDir(),
	platform: NodeJS.Platform = process.platform,
): string {
	return (platform === "win32" ? path.win32 : path.posix).join(configDir, DESIGN_SYSTEM_DIR_NAME)
}

/**
 * The machine default an administrator sets: `design-system/` in the machine
 * Nexgile folder, beside the managed catalog (`catalog/managed.ts`): `%PROGRAMDATA%\Nexgile\design-system\` on
 * Windows, `/Library/Application Support/Nexgile/design-system/` on macOS,
 * `/etc/nexgile/design-system/` on Linux.
 */
export function machineDesignSystemDir(
	platform: NodeJS.Platform = process.platform,
	env: Record<string, string | undefined> = process.env,
): string {
	const machine = machineNexgileDirectory(platform, env)
	return platform === "win32"
		? path.win32.join(machine, DESIGN_SYSTEM_DIR_NAME)
		: path.posix.join(machine, DESIGN_SYSTEM_DIR_NAME)
}

/**
 * The machine-wide Nexgile folder an administrator writes (the managed catalog
 * lives there too): `%PROGRAMDATA%\\Nexgile` on Windows,
 * `/Library/Application Support/Nexgile` on macOS, `/etc/nexgile` elsewhere.
 */
export function machineNexgileDirectory(
	platform: NodeJS.Platform = process.platform,
	env: Record<string, string | undefined> = process.env,
): string {
	if (platform === "win32") return path.win32.join(env.ProgramData || env.PROGRAMDATA || "C:\\ProgramData", "Nexgile")
	if (platform === "darwin") return "/Library/Application Support/Nexgile"
	return "/etc/nexgile"
}
