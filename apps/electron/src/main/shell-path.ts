/**
 * The PATH the app keeps after loading the login shell's environment (macOS, `shell-env.ts`).
 *
 * The shell's entries come first, then each entry of the PATH the app was started with that the shell's
 * lacks. Started from Finder or the Dock, the app inherits launchd's minimal PATH, which the shell's already
 * holds, so nothing changes. Started from a terminal, a script or a CI job, what that PATH added is kept: the
 * shell was asked with only HOME, USER and SHELL, so a Bun that a CI job put on PATH (or one a test HOME's
 * profile does not name) was lost, and the agent's runtime fell back to Electron, which cannot run the Pi
 * server (DSK-12: onboarding stuck at "Validating..." on macOS).
 */
export function mergeShellPath(shellPath: string | undefined, inheritedPath: string | undefined): string | undefined {
  const entries = [...(shellPath ?? '').split(':'), ...(inheritedPath ?? '').split(':')].filter(Boolean)
  if (entries.length === 0) return shellPath
  return [...new Set(entries)].join(':')
}
