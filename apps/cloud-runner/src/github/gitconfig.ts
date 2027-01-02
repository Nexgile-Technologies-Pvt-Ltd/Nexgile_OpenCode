/**
 * The runner's `~/.gitconfig` (RUN-03 steps 4 and 8), written at each start and whenever the commit identity
 * changes: what depends on the GitHub host, and the commit identity. The image's `/etc/gitconfig`
 * (`infra/runner/gitconfig`) holds the part that does not, and names no host.
 *
 * - `[credential]` and `[credential "<GITHUB_WEB_URL>"]`: an empty `helper` (clears any other helper), then
 *   `git-credential-nexgile`, with `useHttpPath` so the helper sees which repository Git asks for.
 * - `[url "<GITHUB_WEB_URL>/"] insteadOf = git@<host>:` and `ssh://git@<host>/`, so SSH remotes use HTTPS.
 * - Transport rules: `protocol.allow = never`, `protocol.https.allow = always`, and plain HTTP only where `plain-http.ts` lets it, so a `.gitmodules` or remote that uses `ext::`,
 *   `file://`, `ssh://` or `git://` cannot make the runner's Git run a command or read a local folder.
 * - RUN-19: per GitLab or generic host of the workspace's connections, `[credential "<its URL>"]` with the same helper
 *   lines, and `[url "<its URL>/"] insteadOf = git@<host>:` and `ssh://git@<host>/` (a GitLab under a sub-path
 *   serves SSH without it, so `git@git.example.com:group/project.git` becomes `https://git.example.com/gitlab/...`).
 *   RPO-3.3: Azure DevOps' SSH addresses (`git@ssh.dev.azure.com:v3/<organisation>/<project>/<repository>`) lack the
 *   `_git` of its HTTPS ones, so no prefix can rewrite them: its hosts get the helper lines alone (`sshHost` null).
 *   RPO-4: the SSH addresses of Bitbucket Cloud name the workspace, which the connection's URL has too, and those of a
 *   Data Center server lack its `scm/` and have a port: `sshBase` is what the names after `git@<host>:` follow.
 *   RPO-9: a server behind a relay is reached at an address of the platform, so its own (`insteadOf`), which a submodule or a
 *   person may name, becomes that.
 * - `[user]`: the App's bot (PLT-05's `botIdentity()`, from the token answer).
 * - RUN-19, development and test only: `[http "https://<NEXGILE_DEV_GITLAB_HOST>/"] sslCAInfo`, the fake GitLab's
 *   certificate for its address only (`gitlab/dev-ca.ts`).
 *
 * The file starts with a marker line. A `.gitconfig` without it (a person's own HOME in dev mode) is never
 * overwritten: the runner then logs `github.git_home_config` `skipped` and its own Git commands still pass the
 * credential and transport settings on the command line.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { logEvent } from '../log.ts'
import type { GitHubHost } from './host.ts'
import { gitRuleFor, type PlainHttp } from './plain-http.ts'
import type { DevGitLabCa } from '../gitlab/dev-ca.ts'

export const GITCONFIG_MARKER = '# Written by the Nexgile cloud runner at each start (RUN-03). Your own settings go in ~/.config/git/config.'

export interface GitConfigOptions {
  homeDir: string
  host: GitHubHost
  helpersDir: string
  allowHttp: PlainHttp
  identity?: { name: string; email: string } | null
  /** RUN-19: the other hosts (`webBase` with its sub-path, and the host name SSH remotes use; null: no rewrite). */
  extraHosts?: ReadonlyArray<{ webBase: string; insteadOf?: string; sshHost: string | null; sshBase?: string; sshPort?: number }>
  /** RUN-19, development and test only: the fake GitLab's certificate for its address. */
  devGitLabCa?: DevGitLabCa | null
}

/**
 * `credential.helper`'s value for the runner's helper. Git hands an absolute helper path to the shell (so it can carry
 * arguments), which splits a path with a space; a quoted one is no longer absolute to Git, so such a path goes in as
 * a shell command (`!'…'`, Git adds `get`, `store` or `erase`). A plain path, as in the image (`/opt/nexgile/bin`), is
 * written as it is.
 */
export function credentialHelperValue(helpersDir: string, platform: NodeJS.Platform = process.platform, bun: string = process.execPath): string {
  const helper = join(helpersDir, 'git-credential-nexgile')
  const quoted = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`
  // Git for Windows brings a shell in which the helper's first line finds no `bun` (MCH-11)
  if (platform === 'win32') return `!${[bun, '--no-env-file', '--config=NUL', helper].map((word) => quoted(word.replaceAll('\\', '/'))).join(' ')}`
  return /^[\w@%+=:,./-]+$/.test(helper) ? helper : `!${quoted(helper)}`
}

/** The file's text. Values are quoted for Git's config syntax. */
export function renderGitConfig(opts: GitConfigOptions): string {
  const helper = credentialHelperValue(opts.helpersDir)
  const web = opts.host.webBase
  const plain = gitRuleFor(opts.allowHttp)
  const q = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  const lines = [
    GITCONFIG_MARKER,
    // Names that are not ASCII as they are, not as "\346\226\207.md", in the terminal and for the agent's commands
    '[core]',
    '\tquotePath = false',
    // Git for Windows changes line endings unless it is told not to, and fails with paths over 260 characters (MCH-11)
    ...(process.platform === 'win32' ? ['\tautocrlf = false', '\tlongpaths = true'] : []),
    // Where Git leaves TLS to Windows: the lists of called-back certificates cannot be reached from a workspace (`goOnWithoutRevocationLists`)
    ...(process.platform === 'win32' ? ['[http]', '\tschannelCheckRevoke = false'] : []),
    '[credential]',
    '\thelper =',
    `\thelper = ${q(helper)}`,
    '\tuseHttpPath = true',
    `[credential ${q(web)}]`,
    '\thelper =',
    `\thelper = ${q(helper)}`,
    '\tuseHttpPath = true',
    `[url ${q(`${web}/`)}]`,
    `\tinsteadOf = ${q(`git@${opts.host.hostname}:`)}`,
    `\tinsteadOf = ${q(`ssh://git@${opts.host.hostname}/`)}`,
    ...extraHostLines(opts, q, helper),
    '[protocol]',
    '\tallow = never',
    '[protocol "https"]',
    '\tallow = always',
    ...(plain ? ['[protocol "http"]', `\tallow = ${plain}`] : []),
    ...(opts.devGitLabCa ? [`[http ${q(opts.devGitLabCa.url)}]`, `\tsslCAInfo = ${q(opts.devGitLabCa.caFile)}`] : []),
    ...(opts.identity ? ['[user]', `\tname = ${q(opts.identity.name)}`, `\temail = ${q(opts.identity.email)}`] : []),
    '',
  ]
  return lines.join('\n')
}

/** The blocks of the GitLab and generic hosts, once per URL, in a stable order; none for GitHub's own host. */
function extraHostLines(opts: GitConfigOptions, q: (v: string) => string, helper: string): string[] {
  const seen = new Set<string>([opts.host.webBase.toLowerCase()])
  const ssh = new Set<string>([opts.host.hostname.toLowerCase()])
  const lines: string[] = []
  for (const h of [...(opts.extraHosts ?? [])].sort((a, b) => a.webBase.localeCompare(b.webBase))) {
    const web = h.webBase.replace(/\/+$/, '')
    if (!/^https?:\/\/[^\s"\\]+$/.test(web) || seen.has(web.toLowerCase())) continue
    seen.add(web.toLowerCase())
    lines.push(`[credential ${q(web)}]`, '\thelper =', `\thelper = ${q(helper)}`, '\tuseHttpPath = true')
    const own = h.insteadOf?.replace(/\/+$/, '')
    if (own && /^https?:\/\/[^\s"\\]+$/.test(own) && !seen.has(own.toLowerCase())) {
      seen.add(own.toLowerCase())
      lines.push(`[url ${q(`${web}/`)}]`, `\tinsteadOf = ${q(`${own}/`)}`)
    }
    const sshHost = h.sshHost?.toLowerCase()
    // one SSH rewrite per host name (two sub-paths on one host cannot both take `git@host:`)
    const base = (h.sshBase ?? web).replace(/\/+$/, '')
    if (!sshHost || !/^[a-z0-9.-]+$/.test(sshHost) || ssh.has(sshHost) || !/^https?:\/\/[^\s"\\]+$/.test(base)) continue
    ssh.add(sshHost)
    lines.push(`[url ${q(`${base}/`)}]`, `\tinsteadOf = ${q(`git@${sshHost}:`)}`, `\tinsteadOf = ${q(`ssh://git@${sshHost}/`)}`, ...(h.sshPort ? [`\tinsteadOf = ${q(`ssh://git@${sshHost}:${h.sshPort}/`)}`] : []))
  }
  return lines
}

/** Writes `<home>/.gitconfig`; `skipped` when a file the runner did not write is there. */
export function writeRunnerGitConfig(opts: GitConfigOptions): 'written' | 'unchanged' | 'skipped' {
  const file = join(opts.homeDir, '.gitconfig')
  const text = renderGitConfig(opts)
  if (existsSync(file)) {
    const current = readFileSync(file, 'utf8')
    if (!current.startsWith(GITCONFIG_MARKER)) {
      logEvent('github.git_home_config', { result: 'skipped', reason: 'not_written_by_runner' }, 'warn')
      return 'skipped'
    }
    if (current === text) return 'unchanged'
  }
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, text, { mode: 0o644 })
  renameSync(tmp, file)
  logEvent('github.git_home_config', { result: 'written', host: opts.host.host, identity: opts.identity ? opts.identity.name : null, extraHosts: (opts.extraHosts ?? []).map(h => h.webBase) })
  return 'written'
}
