/**
 * PRQ-6: the Git settings of one session, as files in its own folder that its commands can read and not change:
 *
 * - `names`: the name and address of the person, where their pushes go (`url.<platform>.pushInsteadOf`), and the credential helper
 *   for that address; for our bot who is beside it; and why nothing is committed, when an account is missing. Repositories of a
 *   server whose accesses cannot be limited to reading are fetched from the platform too (`insteadOf`).
 * - `gitconfig`: the settings of the runner and then `names`, for `GIT_CONFIG_GLOBAL`.
 * - `signing-<n>`: for one repository whose commits are signed (PRQ-7), the program that gets the signature from the runner, the key by its public
 *   half, and the committer, who is the account that has the key. `signers`: whose signatures `git log --show-signature` calls good.
 * - `command`: `names` once more, for the settings of a command (`GIT_CONFIG_COUNT`), which count more than a repository's own: a
 *   checkout of GitLab has the name of its bot in them. For a session without hooks of its own also the hooks that read `names`.
 *
 * Git looks for an address in all of them, and the longest one that fits counts, so these come before the runner's own. The name
 * differs by server (people have another address there), so a checkout is known by its remotes
 * (https://git-scm.com/docs/git-config#_conditional_includes, `hasconfig:remote.*.url`).
 */
import type { RunnerCommitSigning } from '@nexgile/platform-client/internal'
import { CO_AUTHOR_SETTING, NO_COMMIT_SETTING } from '@nexgile/shared/git/person-git'
import type { Named } from './decide.ts'

const MARKER = '# Written by the Nexgile cloud runner for this session. What you change here is lost.'

export interface ServerNames {
  /** What the remotes of its checkouts look like. */
  remotes: readonly string[]
  /** The name that commits get; null: the runner's own (our bot). */
  person: Named | null
  /** Who is named beside our bot. */
  beside: Named | null
  /** Why nothing is committed. */
  noCommit: string | null
  /** The repositories whose pushes go through the platform, with every way in which a remote names them. */
  repositories: ReadonlyArray<{ id: string; addresses: readonly string[] }>
  /** They are fetched from there too. */
  readsHere: boolean
}

/** The commits of one repository, and who signs them. */
export interface SignedNames {
  repositoryId: string
  addresses: readonly string[]
  committer: { name: string; email: string }
  publicKey: string
}

export interface SigningPlace {
  folder: string
  /** `git-sign-nexgile`, as Git's settings name it. */
  program: string
  socket: string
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

/**
 * `names`, and beside it a file for each server whose commits get another name than those of the first. Where our bot commits at one
 * server and the person at another, none of them is the first: what one file says of a name, another cannot take back.
 */
export function namesFiles(servers: readonly ServerNames[], pushBase: string, helper: string, folder: string, more: readonly string[] = []): Map<string, string> {
  const files = new Map<string, string>()
  const isMixed = servers.some((s) => s.person) && servers.some((s) => !s.person && !s.noCommit)
  const [first] = isMixed ? [] : servers
  const lines = first ? namesOf(first) : []
  const usual = lines.join('\n')
  servers.forEach((server, index) => {
    const own = namesOf(server)
    if (own.join('\n') === usual) return
    const file = `names-${index}`
    // what the first says and this one does not: an empty text counts as none
    const other = [...(first?.beside && !server.beside ? setting(CO_AUTHOR_SETTING, '') : []), ...(first?.noCommit && !server.noCommit ? setting(NO_COMMIT_SETTING, '') : [])]
    files.set(file, [MARKER, ...other, ...own, ''].join('\n'))
    for (const remote of server.remotes) lines.push(`[includeIf ${quoted(`hasconfig:remote.*.url:${remote}`)}]`, `\tpath = ${quoted(`${folder}/${file}`)}`)
  })
  const to = (address: string, how: 'insteadOf' | 'pushInsteadOf', from: readonly string[]) => [`[url ${quoted(address)}]`, ...from.map((one) => `\t${how} = ${quoted(one)}`)]
  const ours = servers.flatMap(({ repositories, readsHere }) =>
    repositories.flatMap(({ id, addresses }) => [...to(`${pushBase}/${id}.git`, 'pushInsteadOf', addresses), ...(readsHere ? to(`${pushBase}/read/${id}.git`, 'insteadOf', addresses) : [])]))
  if (ours.length > 0) lines.push(`[credential ${quoted(pushBase)}]`, '\thelper =', `\thelper = ${quoted(helper)}`, '\tuseHttpPath = true', ...ours)
  files.set('names', [MARKER, ...lines, ...more, ''].join('\n'))
  return files
}

/** `202701312359` in UTC, as a list of signers has a time. */
const signersTime = (iso: string): string => `${new Date(iso).toISOString().replace(/[-:T]|\.\d+/g, '').slice(0, 14)}Z`

/** The files for the commits that are signed, and the lines with which `names` leads there. */
export function signingFiles(repositories: readonly SignedNames[], signers: RunnerCommitSigning['signers'], { folder, program, socket }: SigningPlace): { files: Map<string, string>; lines: string[] } {
  const files = new Map<string, string>()
  const lines: string[] = []
  repositories.forEach(({ repositoryId, addresses, committer, publicKey }, index) => {
    const file = `signing-${index}`
    files.set(file, [
      MARKER,
      '[gpg]', '\tformat = ssh',
      '[gpg "ssh"]', `\tprogram = ${quoted(program)}`, `\tallowedSignersFile = ${quoted(`${folder}/signers`)}`,
      '[commit]', '\tgpgSign = true',
      // the platform signs nothing else
      '[tag]', '\tgpgSign = false', '[push]', '\tgpgSign = false',
      // Git hands the key to the program as it stands here, and with it where the program asks, and for which repository
      '[user]', `\tsigningKey = ${quoted(`key::${publicKey} nexgile:${repositoryId}:${socket}`)}`,
      '[committer]', `\tname = ${quoted(committer.name)}`, `\temail = ${quoted(committer.email)}`,
      '',
    ].join('\n'))
    for (const address of addresses) lines.push(`[includeIf ${quoted(`hasconfig:remote.*.url:${address}`)}]`, `\tpath = ${quoted(`${folder}/${file}`)}`)
  })
  if (repositories.length > 0) {
    // what is no address in such a list could name others
    const known = signers.filter(({ email }) => /^[^\s"*?!,#]+$/.test(email))
    files.set('signers', known.map(({ email, publicKey, until }) => `${email} namespaces="git"${until ? `,valid-before="${signersTime(until)}"` : ''} ${publicKey}\n`).join(''))
  }
  return { files, lines }
}

const included = (paths: readonly string[]): string[] => ['[include]', ...paths.map((path) => `\tpath = ${quoted(path)}`)]

/** `~/.config/git/config` and `~/.gitconfig`, as Git reads them without `GIT_CONFIG_GLOBAL`, and then the session's names. */
export const globalFile = (home: string, folder: string): string => [MARKER, ...included([`${home}/.config/git/config`, `${home}/.gitconfig`, `${folder}/names`]), ''].join('\n')

export const commandFile = (folder: string, hooksDir: string | null): string =>
  [MARKER, ...included([`${folder}/names`]), ...(hooksDir ? ['[core]', `\thooksPath = ${quoted(hooksDir)}`] : []), ''].join('\n')
