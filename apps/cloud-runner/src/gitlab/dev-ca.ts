/**
 * RUN-19, development and test only: OPS-01's fake GitLab over HTTPS (`bun run cloud:dev --gitlab=fake`) has a
 * certificate of its own. `NEXGILE_DEV_GITLAB_HOST` (`host[:port]`: `localhost:4111` for the host runner,
 * `host.docker.internal:4111` in a runner container) and `NEXGILE_DEV_GITLAB_CA_FILE` (an absolute path) make the
 * runner's Git trust that certificate for that address only: `http.https://<host>/.sslCAInfo`, in `~/.gitconfig`
 * (which a thread's own Git reads) and on the runner's own Git commands. The runner's GitLab calls trust it through
 * `NODE_EXTRA_CA_CERTS`, which the stack and PLT-07's Docker provider set beside these.
 *
 * Checked at start with the rest of the configuration (exit 78 naming the variable): both or neither, and neither
 * outside development and test.
 */
import { isAbsolute } from 'node:path'

export interface DevGitLabCa {
  /** `https://<host>/`, the URL Git's `http.<url>.*` settings match (the port must match exactly). */
  url: string
  caFile: string
}

type Get = (name: string) => string | undefined

const HOST = /^[A-Za-z0-9.-]+(?::\d{1,5})?$/

/** The settings, or null when neither variable is set; each problem is pushed to `problems`. */
export function readDevGitLabCa(get: Get, environment: string | undefined, problems: string[]): DevGitLabCa | null {
  const host = get('NEXGILE_DEV_GITLAB_HOST')
  const caFile = get('NEXGILE_DEV_GITLAB_CA_FILE')
  if (host === undefined && caFile === undefined) return null
  if (environment !== 'development' && environment !== 'test') {
    problems.push('NEXGILE_DEV_GITLAB_* is allowed only in development and test')
    return null
  }
  if (host === undefined || caFile === undefined) {
    problems.push('NEXGILE_DEV_GITLAB_HOST and NEXGILE_DEV_GITLAB_CA_FILE go together: set both or neither')
    return null
  }
  let ok = true
  if (!HOST.test(host)) {
    problems.push('NEXGILE_DEV_GITLAB_HOST must be a host with an optional port (for example host.docker.internal:4111)')
    ok = false
  }
  if (!isAbsolute(caFile) || /["\\\n\r]/.test(caFile)) {
    problems.push('NEXGILE_DEV_GITLAB_CA_FILE must be an absolute path')
    ok = false
  }
  return ok ? { url: `https://${host.toLowerCase()}/`, caFile } : null
}

/** The `-c` arguments of the runner's own Git commands: none without the settings. */
export function devGitLabCaArgs(ca: DevGitLabCa | null | undefined): string[] {
  return ca ? ['-c', `http.${ca.url}.sslCAInfo=${ca.caFile}`] : []
}
