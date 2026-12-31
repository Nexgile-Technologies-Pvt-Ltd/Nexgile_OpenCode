/**
 * PRQ-6: the Git settings of one session, as files in its own folder that its commands can read and not change:
 *
 * - `names`: the name and address of the person, where their pushes go (`url.<platform>.pushInsteadOf`), and the credential helper
 *   for that address; for our bot who is beside it; and why nothing is committed, when an account is missing.
 * - `gitconfig`: the settings of the runner and then `names`, for `GIT_CONFIG_GLOBAL`.
 * - `command`: `names` once more, for the settings of a command (`GIT_CONFIG_COUNT`), which count more than a repository's own: a
 *   checkout of GitLab has the name of its bot in them. For a session without hooks of its own also the hooks that read `names`.
 *
 * Fetching stays at the Git server. The name differs by server (people have another address there), so a checkout is known by its
 * remotes (https://git-scm.com/docs/git-config#_conditional_includes, `hasconfig:remote.*.url`).
 */
import { CO_AUTHOR_SETTING, NO_COMMIT_SETTING } from '@nexgile/shared/git/person-git'
import type { Named } from './decide.ts'

const MARKER = '# Written by the Nexgile cloud runner for this session. What you change here is lost.'

export interface ServerNames {
  /** The server as a remote names it: `https://github.com`, and its host for SSH. */
  webBase: string
  sshHost: string | null
  /** The name that commits get; null: the runner's own (our bot). */
  person: Named | null
  /** Who is named beside our bot. */
  beside: Named | null
  /** Why nothing is committed. */
  noCommit: string | null
  /** The repositories whose pushes go through the platform. */
  pushes: ReadonlyArray<{ id: string; fullName: string }>
}

const quoted = (value: string): string => `"${value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
/** A setting `section.name` with its value. */
const setting = (name: string, value: string): string[] => {
  const at = name.indexOf('.')
  return [`[${name.slice(0, at)}]`, `\t${name.slice(at + 1)} = ${quoted(value)}`]
}

function namesOf({ person, beside, noCommit }: ServerNames): string[] {
  return [
    ...(person ? ['[user]', `\tname = ${quoted(person.name)}`, `\temail = ${quoted(person.email)}`] : []),
    ...(beside ? setting(CO_AUTHOR_SETTING, `${beside.name.replace(/[<>]/g, '')} <${beside.email}>`) : []),
    ...(noCommit ? setting(NO_COMMIT_SETTING, noCommit) : []),
  ]
}

/** Every way in which a remote names the repository; the longest one that fits counts for Git, so `shop` does not take `shop-api`'s. */
function addressesOf({ webBase, sshHost }: ServerNames, fullName: string): string[] {
  const names = [`${fullName}.git`, fullName]
  return [
    ...names.map((name) => `${webBase.replace(/\/+$/, '')}/${name}`),
    ...(sshHost ? names.flatMap((name) => [`git@${sshHost}:${name}`, `ssh://git@${sshHost}/${name}`]) : []),
  ]
}

/** `names`, and beside it a file for each server whose commits get another name than those of the first. */
export function namesFiles(servers: readonly ServerNames[], pushBase: string, helper: string, folder: string): Map<string, string> {
  const files = new Map<string, string>()
  const [first] = servers
  const lines = first ? namesOf(first) : []
  servers.slice(1).forEach((server, index) => {
    const own = namesOf(server)
    if (own.join('\n') === namesOf(first!).join('\n')) return
    const file = `names-${index + 1}`
    // what the first says and this one does not: an empty text counts as none
    const other = [...(first!.beside && !server.beside ? setting(CO_AUTHOR_SETTING, '') : []), ...(first!.noCommit && !server.noCommit ? setting(NO_COMMIT_SETTING, '') : [])]
    files.set(file, [MARKER, ...other, ...own, ''].join('\n'))
    const web = server.webBase.replace(/\/+$/, '')
    for (const remote of [`${web}/**`, ...(server.sshHost ? [`git@${server.sshHost}:*/**`, `ssh://git@${server.sshHost}/**`] : [])]) lines.push(`[includeIf ${quoted(`hasconfig:remote.*.url:${remote}`)}]`, `\tpath = ${quoted(`${folder}/${file}`)}`)
  })
  const pushes = servers.flatMap((server) => server.pushes.flatMap(({ id, fullName }) => [`[url ${quoted(`${pushBase}/${id}.git`)}]`, ...addressesOf(server, fullName).map((address) => `\tpushInsteadOf = ${quoted(address)}`)]))
  if (pushes.length > 0) lines.push(`[credential ${quoted(pushBase)}]`, '\thelper =', `\thelper = ${quoted(helper)}`, '\tuseHttpPath = true', ...pushes)
  files.set('names', [MARKER, ...lines, ''].join('\n'))
  return files
}

const included = (paths: readonly string[]): string[] => ['[include]', ...paths.map((path) => `\tpath = ${quoted(path)}`)]

/** `~/.config/git/config` and `~/.gitconfig`, as Git reads them without `GIT_CONFIG_GLOBAL`, and then the session's names. */
export const globalFile = (home: string, folder: string): string => [MARKER, ...included([`${home}/.config/git/config`, `${home}/.gitconfig`, `${folder}/names`]), ''].join('\n')

export const commandFile = (folder: string, hooksDir: string | null): string =>
  [MARKER, ...included([`${folder}/names`]), ...(hooksDir ? ['[core]', `\thooksPath = ${quoted(hooksDir)}`] : []), ''].join('\n')
