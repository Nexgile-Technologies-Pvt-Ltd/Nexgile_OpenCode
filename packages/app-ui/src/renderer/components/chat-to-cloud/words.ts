/** The words of a chat that goes on in the cloud (CLI-5), by the codes that the engine and the look answer. */
import type { MoveBlock, MoveChangedFile, MoveFolderStays } from '@nexgile/shared/chat-moves/types'
import type { MoveProblem, MoveStep } from '@nexgile/shared/chat-moves/to-cloud'

export const PROBLEM_WORDS: Record<MoveProblem, string> = {
  needs_sign_in: 'chat.toCloud.problem.needsSignIn',
  unreachable: 'chat.toCloud.problem.unreachable',
  off: 'chat.toCloud.problem.off',
  no_workspace: 'chat.toCloud.problem.noWorkspace',
  workspace_outdated: 'chat.toCloud.problem.workspaceOutdated',
  workspace_failed: 'chat.toCloud.problem.workspaceFailed',
  no_room: 'chat.toCloud.problem.noRoom',
  no_room_here: 'chat.toCloud.problem.noRoomHere',
  too_large: 'chat.toCloud.problem.tooLarge',
  too_many: 'chat.toCloud.problem.tooMany',
  new_key: 'chat.toCloud.problem.newKey',
  folder: 'chat.toCloud.problem.folder',
  busy: 'chat.toCloud.problem.busy',
  no_chat: 'chat.toCloud.problem.noChat',
  too_late: 'chat.toCloud.problem.tooLate',
  failed: 'chat.toCloud.problem.failed',
  app_outdated: 'chat.toCloud.problem.appOutdated',
  // Only on the way to the computer
  folder_changed: 'chat.toCloud.problem.failed',
  in_the_way: 'chat.toCloud.problem.failed',
  no_access: 'chat.toCloud.problem.failed',
  no_space: 'chat.toCloud.problem.failed',
}

export const STEP_WORDS: Record<Exclude<MoveStep, 'failed' | 'stopped'>, string> = {
  waking: 'chat.toCloud.step.waking',
  packing: 'chat.toCloud.step.packing',
  sending: 'chat.toCloud.step.sending',
  taking: 'chat.toCloud.step.taking',
  done: 'chat.toCloud.step.done',
}

export const BLOCK_WORDS: Record<MoveBlock, string> = {
  git_busy: 'chat.toCloud.blocked.gitBusy',
  too_large: 'chat.toCloud.blocked.tooLarge',
  too_many_files: 'chat.toCloud.blocked.tooManyFiles',
  git_failed: 'chat.toCloud.blocked.gitFailed',
}

export const STAYS_WORDS: Record<MoveFolderStays['why'], string> = {
  home: 'chat.toCloud.stays.home',
  root: 'chat.toCloud.stays.root',
  missing: 'chat.toCloud.stays.missing',
  too_large: 'chat.toCloud.stays.tooLarge',
  too_many_files: 'chat.toCloud.stays.tooManyFiles',
}

/** What stays where the chat was: on this computer (`toCloud`), or in the workspace. */
export const LEFT_WORDS = {
  toCloud: { stays: 'chat.toCloud.kind.stays', ignored: 'chat.toCloud.stays.ignored', hidden: 'chat.toCloud.stays.hidden', nested: 'chat.toCloud.stays.nested', stashes: 'chat.toCloud.stashes' },
  toComputer: { stays: 'chat.toComputer.kind.stays', ignored: 'chat.toComputer.stays.ignored', hidden: 'chat.toComputer.stays.hidden', nested: 'chat.toComputer.stays.nested', stashes: 'chat.toComputer.stashes', folder: 'chat.toComputer.stays.folder' },
} as const

export const FILE_WORDS: Record<MoveChangedFile['what'], string> = {
  new: 'chat.toCloud.file.new',
  changed: 'chat.toCloud.file.changed',
  deleted: 'chat.toCloud.file.deleted',
  conflict: 'chat.toCloud.file.conflict',
}
