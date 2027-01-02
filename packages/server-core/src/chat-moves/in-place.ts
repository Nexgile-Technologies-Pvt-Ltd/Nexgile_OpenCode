/**
 * A chat that comes back can go on in the folder that the person has, instead of one of its own beside it (CLI-6). Only when
 * they choose it, and only while nothing of theirs is open there: no changed file, no new one, no merge or rebase. Then
 * everything that the folder holds stands in its commits, except what Git ignores, and an ignored file is never written
 * over: the move says that it is in the way, before anything is changed.
 *
 * When the move does not end, the folder goes back to where it stood, but only while it holds nothing except what the move
 * wrote. A file that somebody changed since stays, and with it the folder as it is. Git itself can have been ended in the
 * middle too, on the way there and on the way back (`cut-off-git.ts`).
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import type { PackedFolder } from '@nexgile/shared/chat-moves/types'
import { changedBetween, clearLocks, otherwise } from './cut-off-git'
import { CannotTakeError, changeFolder, chooseBranch, HALF_FILE, removePath, takeObjects, validBranch, type ChosenPlace } from './git-apply'
import { git, gitLine, gitSays, MoveGitError, nameOf, zeroEnded } from './git-call'
import { gitPlaceOf, inFolder, isAncestor, linkTarget, readGitState } from './git-look'
import type { PackReader } from './pack-file'

export interface InPlace {
  /** What the folder stood at before. */
  head: string
  branch: string | null
  /** What the move writes there: a file by its content, a link by where it leads, `null` for one that goes. */
  files: Record<string, { sha256: string } | { link: string } | null>
  /** What the move stages, as `<stage> <mode> <sha>`. */
  staged: Record<string, string[]>
  /** When the folder was chosen: a lock of Git that is older is not of this move. A move of an earlier version does not say it. */
  since?: number
  /** The Git that changes the folder now or did so last. On some systems it goes on when the app is ended. */
  git?: number
  /** A Git of this move was ended in the middle of its work here. */
  wasCutOff?: true
}

/** Why a chat can not go on in a folder. */
export type NotInPlace = 'no_repository' | 'open_changes' | 'git_busy' | 'submodules'

const headOf = (folder: string) => gitLine(folder, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
const branchOf = (folder: string) => gitLine(folder, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
const stagedLine = ({ stage, mode, sha }: { stage: number; mode: string; sha: string | null }) => `${stage} ${mode} ${sha}`

/** Whether a chat could go on in this folder now: null when it could. */
export async function whyNotInPlace(folder: string): Promise<NotInPlace | null> {
  const place = await gitPlaceOf(folder)
  const state = place && await readGitState(place)
  if (!state?.head) return 'no_repository'
  if (state.busy || Object.keys(state.underWay).length > 0) return 'git_busy'
  // A folder with a Git of its own that this one shows as new is open work as well
  if (state.status.length > 0 || state.submodules.length > 0 || state.nested.length > 0 || state.unnameable > 0) return 'open_changes'
  // Submodules have branches of their own, which would have to go forward too
  return await gitSays(state.root, ['cat-file', '-e', 'HEAD:.gitmodules']) ? 'submodules' : null
}

async function assertOpenToMoves(folder: string): Promise<void> {
  const why = await whyNotInPlace(folder)
  if (why) throw new CannotTakeError('not_clean', `The chat can not go on in ${folder}: ${why}`)
}

/**
 * Chooses the person's folder. Nothing in it changes yet; only the commits of the chat are put to its others, since what
 * becomes of its branch hangs on them: it goes forward when it is the chat's and loses nothing, else the chat gets one.
 */
export async function chooseInPlace(reader: PackReader, folder: string, packed: PackedFolder): Promise<ChosenPlace> {
  const source = packed.git
  if (!source?.head) throw new CannotTakeError('not_clean', 'What came has no commit that the folder could stand at.')
  await assertOpenToMoves(folder)
  const place = (await gitPlaceOf(folder))!
  const { root } = place
  await takeObjects(reader, source, place)
  const [head, branch] = [(await headOf(root))!, await branchOf(root)]
  const wanted = validBranch(source.branch)
  const isForward = wanted !== null && wanted === branch && await isAncestor(root, head, source.head)
  const files: InPlace['files'] = {}
  for (const file of packed.files) {
    if (file.kind !== 'gone' && !file.entry) throw new CannotTakeError('damaged', 'A file of this chat has no content.')
    files[file.path] = file.kind === 'gone' ? null : file.kind === 'link' ? { link: await reader.text(file.entry!) } : { sha256: reader.sha256(file.entry!) }
  }
  const staged: InPlace['staged'] = {}
  for (const entry of source.index) (staged[entry.path] ??= []).push(stagedLine(entry))
  return { folder: root, checkout: root, ...(isForward ? { branch: wanted, makesBranch: false } : await chooseBranch(root, wanted, source.head)), inPlace: { head, branch, files, staged, since: Date.now() } }
}

/** Runs a Git that changes many files. `note` writes the place down, so that whoever comes after us knows which one it is. */
async function gitOfMove({ folder, inPlace }: ChosenPlace, note: () => Promise<void>, args: readonly string[]): Promise<void> {
  let noted = Promise.resolve()
  try {
    await git(folder, args, { timeoutMs: 600_000, started: pid => {
      inPlace!.git = pid
      noted = note().catch(() => {})
    } })
  } finally {
    await noted
  }
}

/** Puts the folder to where the chat stands. `note`: writes down what stands in `place` (`gitOfMove`). */
export async function changeInPlace(reader: PackReader, packed: PackedFolder, place: ChosenPlace, note: () => Promise<void>): Promise<void> {
  const { folder, branch, makesBranch } = place
  const before = place.inPlace!
  const head = packed.git!.head!
  // The person may have gone on there meanwhile
  await assertOpenToMoves(folder)
  if (await headOf(folder) !== before.head || await branchOf(folder) !== before.branch) throw new CannotTakeError('not_clean', `${folder} stands at another commit now.`)
  await assertNothingInTheWay(folder, [...Object.keys(before.files), ...Object.keys(before.staged)])
  const args = branch !== null && branch === before.branch ? ['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', head]
    : ['checkout', '--no-overwrite-ignore', '--quiet', ...(branch === null ? ['--detach', head] : makesBranch ? ['--no-track', '-b', branch, head] : [branch])]
  try {
    await gitOfMove(place, note, args)
  } catch (error) {
    // Git checks every file before it writes the first one
    if (error instanceof MoveGitError && await headOf(folder) === before.head) throw new CannotTakeError('in_the_way', `An ignored file in ${folder} is in the way: ${error.message}`)
    throw error
  }
  await changeFolder(reader, packed, folder, branch)
}

/** A path that is there and that Git does not hold is an ignored one: the folder has no others. */
async function assertNothingInTheWay(folder: string, paths: readonly string[]): Promise<void> {
  const tracked = new Set(zeroEnded(await git(folder, ['ls-files', '-z'])).map(nameOf))
  const folders = new Set([...tracked].flatMap(path => foldersAbove(path ?? '')))
  for (const path of paths) {
    for (const one of [...foldersAbove(path), path]) {
      if (tracked.has(one) || folders.has(one)) continue
      const stat = await lstat(inFolder(folder, one)).catch(() => null)
      // A folder of ignored files takes a new one in; it is only never replaced by a file
      if (stat && !(one !== path && stat.isDirectory())) throw new CannotTakeError('in_the_way', `An ignored file in ${folder} is in the way: ${one}`)
    }
  }
}

function foldersAbove(path: string): string[] {
  const parts = path.split('/')
  return parts.slice(1).map((_, n) => parts.slice(0, n + 1).join('/'))
}

/** Puts the folder back to where it stood before a move that did not end. False: somebody worked in it since, and it stays. */
export async function leaveInPlace(place: ChosenPlace, head: string | null, note: () => Promise<void>): Promise<boolean> {
  const { folder } = place
  const before = place.inPlace!
  const git_ = await gitPlaceOf(folder)
  if (!git_ || head === null) return false
  const found = async () => {
    before.wasCutOff = true
    await note()
  }
  if (!await clearLocks(git_, [before.branch, place.branch], { since: before.since, pid: before.git, found })) return false
  const state = await readGitState(git_)
  const isAt = (commit: string, branch: string | null) => state.head === commit && state.branch === branch
  if (state.busy || (!isAt(before.head, before.branch) && !isAt(head, place.branch))) return false
  if (!isAt(before.head, before.branch) || state.status.length > 0) {
    const changed = await changedBetween(folder, before.head, head)
    const isOfCommit = ({ path, mode, sha }: (typeof state.index)[number]) => {
      const both = changed.get(path)
      return both !== undefined && [both.before, both.after].some(version => (sha === null ? version === null : version?.sha === sha && version.mode === mode))
    }
    if (state.index.some(entry => !(before.staged[entry.path]?.includes(stagedLine(entry)) ?? false) && !(entry.stage === 0 && isOfCommit(entry)))) return false
    const rest: typeof state.changed = []
    for (const one of state.changed) if (!await isOfMove(folder, one.path, before)) rest.push(one)
    if ((await otherwise(folder, rest, changed, before.wasCutOff ?? false)).length > 0) return false
    for (const { path } of state.changed) await removePath(folder, path)
    await gitOfMove(place, note, isAt(before.head, before.branch) || place.branch === before.branch ? ['reset', '--hard', '--quiet', before.head]
      : ['checkout', '--force', '--quiet', ...(before.branch === null ? ['--detach', before.head] : [before.branch])])
  }
  if (place.branch !== null && place.branch !== before.branch && place.makesBranch) await gitSays(folder, ['update-ref', '-d', `refs/heads/${place.branch}`, head])
  return true
}

/** Whether a changed path holds what the move wrote there. One that is gone was about to be written. */
async function isOfMove(folder: string, path: string, { files, staged }: InPlace): Promise<boolean> {
  const at = inFolder(folder, path)
  if (path.endsWith(HALF_FILE)) return path.slice(0, -HALF_FILE.length) in files
  const stat = await lstat(at).catch(() => null)
  if (!stat) return path in files || path in staged
  const wrote = files[path]
  if (!wrote) return false
  if ('link' in wrote) return await linkTarget(folder, path) === wrote.link
  if (!stat.isFile()) return false
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(at)) hash.update(chunk as Buffer)
  return hash.digest('hex') === wrote.sha256
}
