/**
 * The GitHub host the runner works with (RUN-03, "GitHub host from the environment"): `GITHUB_API_URL` (default
 * `https://api.github.com`) and `GITHUB_WEB_URL` (default `https://github.com`), the names the plan fixes for every
 * component. OPS-01's local stack sets both to its fake GitHub (`http://127.0.0.1:4110`); a container runner of
 * PLT-07's Docker provider gets `http://host.docker.internal:4110`. Every Git and `gh` rule of the runner uses this
 * instead of the literal `github.com`.
 *
 * Checked at start with the rest of the configuration (exit 78 naming the variable): `https:` only, `http:` also
 * when `NEXGILE_ENV` is `development` or `test` (the plain-HTTP fake); no user, query or fragment; no path on the
 * web URL (GitHub Enterprise Server's `/api/v3` path is allowed on the API URL). `NEXGILE_DEV_GH_HOST` and
 * `NEXGILE_DEV_GH_CA_FILE` (the fake's HTTPS listener for `gh`) are refused outside development and test.
 *
 * No engine import: config.ts reads this before `CONFIG_DIR` is set.
 */
import { isAbsolute } from 'node:path'

export interface GitHubHost {
  apiUrl: URL
  webUrl: URL
  /** The web URL's host, lower-case, with its port when it has one: what Git sends as `host=` (`127.0.0.1:4110`). */
  host: string
  /** The web URL's host name without the port: what `parseRemoteUrl` gives the engine's PR watcher. */
  hostname: string
  /** `https:` or `http:`. */
  protocol: 'https:' | 'http:'
  isDotCom: boolean
  /** `GITHUB_API_URL` without a trailing slash. */
  apiBase: string
  /** `GITHUB_WEB_URL` without a trailing slash (scheme, host and port). */
  webBase: string
}

/** OPS-01's fake GitHub HTTPS listener for `gh` (development and test only). */
export interface DevGhSettings {
  /** `GH_HOST` for `gh`, for example `localhost:4112`. */
  host?: string
  /** The listener's certificate, for `SSL_CERT_FILE`. */
  caFile?: string
}

export const DEFAULT_GITHUB_API_URL = 'https://api.github.com'
export const DEFAULT_GITHUB_WEB_URL = 'https://github.com'

type Get = (name: string) => string | undefined

/**
 * Reads the GitHub host. Problems are pushed to `problems` (one line each, naming the variable, never its value);
 * the answer is then a placeholder that is never used, because the runner exits 78.
 */
export function readGitHubHost(get: Get, environment: string | undefined, problems: string[]): { github: GitHubHost; devGh: DevGhSettings } {
  const devOrTest = environment === 'development' || environment === 'test'
  const apiUrl = parse('GITHUB_API_URL', get('GITHUB_API_URL') ?? DEFAULT_GITHUB_API_URL, true)
  const webUrl = parse('GITHUB_WEB_URL', get('GITHUB_WEB_URL') ?? DEFAULT_GITHUB_WEB_URL, false)

  const devHost = get('NEXGILE_DEV_GH_HOST')
  const devCa = get('NEXGILE_DEV_GH_CA_FILE')
  const devGh: DevGhSettings = {}
  if (devHost !== undefined || devCa !== undefined) {
    if (!devOrTest) problems.push('NEXGILE_DEV_GH_* is allowed only in development and test')
    else {
      if (devHost !== undefined) {
        if (!/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(devHost)) problems.push('NEXGILE_DEV_GH_HOST must be a host with an optional port (for example localhost:4112)')
        else devGh.host = devHost.toLowerCase()
      }
      if (devCa !== undefined) {
        if (!isAbsolute(devCa)) problems.push('NEXGILE_DEV_GH_CA_FILE must be an absolute path')
        else devGh.caFile = devCa
      }
    }
  }

  const web = webUrl ?? new URL(DEFAULT_GITHUB_WEB_URL)
  const api = apiUrl ?? new URL(DEFAULT_GITHUB_API_URL)
  const host = web.host.toLowerCase()
  return {
    github: {
      apiUrl: api,
      webUrl: web,
      host,
      hostname: web.hostname.toLowerCase(),
      protocol: web.protocol === 'http:' ? 'http:' : 'https:',
      isDotCom: host === 'github.com',
      apiBase: api.href.replace(/\/+$/, ''),
      webBase: web.origin,
    },
    devGh,
  }

  function parse(name: string, raw: string, pathAllowed: boolean): URL | null {
    let url: URL
    try {
      url = new URL(raw)
    } catch {
      problems.push(`${name} must be a URL`)
      return null
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && devOrTest)) {
      problems.push(`${name} must be an https URL (http only when NEXGILE_ENV is development or test)`)
      return null
    }
    if (url.username || url.password) {
      problems.push(`${name} must not hold a user name or password`)
      return null
    }
    if (url.search || url.hash || raw.includes('?') || raw.includes('#')) {
      problems.push(`${name} must have no query or fragment`)
      return null
    }
    if (!pathAllowed && url.pathname !== '/') {
      problems.push(`${name} must have no path (scheme, host and port only)`)
      return null
    }
    return url
  }
}

/** The `owner/name` of a Git URL path (`/owner/name.git`, `owner/name`, `/owner/name/`), lower-case, or null. */
export function repositoryOfPath(path: string): string | null {
  const m = /^\/?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(path)
  if (!m) return null
  const [, owner, name] = m
  if (owner === '.' || owner === '..' || name === '.' || name === '..' || !name || name.toLowerCase() === '.git') return null
  return `${owner}/${name}`.toLowerCase()
}
