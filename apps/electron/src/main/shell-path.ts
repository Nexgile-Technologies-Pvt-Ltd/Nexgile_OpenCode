/**
 * The PATH the app keeps after loading the login shell's environment (macOS, `shell-env.ts`).
 *
 * The entries of the PATH the app was started with that the shell's lacks come first, then the shell's. Started
 * from Finder or the Dock, the app inherits launchd's minimal PATH, which the shell's already holds, so the shell's
 * PATH is kept as it is. Started from a terminal, a script or a CI job, what that PATH added is kept: the shell was
 * asked with only HOME, USER and SHELL, so a Bun that a CI job put on PATH (or one a test HOME's profile does not
 * name) was lost, and the agent's runtime fell back to Electron, which cannot run the Pi server (DSK-12: onboarding
 * stuck at "Validating..." on macOS). Such a folder was put there for this start (a terminal's virtualenv, a job's
 * tools, a test's fake `gh`), so it goes before the shell's folders: after them, the runner's own gh in
 * /opt/homebrew/bin answered instead of the e2e's fake GitHub CLI (DSK-12).
 */
export function mergeShellPath(shellPath: string | undefined, inheritedPath: string | undefined): string | undefined {
  const shell = (shellPath ?? '').split(':').filter(Boolean)
  const added = (inheritedPath ?? '').split(':').filter(entry => entry && !shell.includes(entry))
  const entries = [...added, ...shell]
  if (entries.length === 0) return shellPath
  return [...new Set(entries)].join(':')
}
