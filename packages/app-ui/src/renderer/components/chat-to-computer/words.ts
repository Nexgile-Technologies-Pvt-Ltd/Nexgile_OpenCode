/** The words of a chat that comes to this computer (CLI-6), by the codes that the engine answers. */
import type { MoveProblem } from '@nexgile/shared/chat-moves/to-cloud'
import type { ComingStep, FolderAnswer, PlaceBlock, PlaceKind } from '@nexgile/shared/chat-moves/to-computer'

export const PROBLEM_WORDS: Record<MoveProblem, string> = {
  needs_sign_in: 'chat.toCloud.problem.needsSignIn',
  unreachable: 'chat.toCloud.problem.unreachable',
  off: 'chat.toCloud.problem.off',
  no_workspace: 'chat.toComputer.problem.noWorkspace',
  workspace_outdated: 'chat.toComputer.problem.workspaceOutdated',
  workspace_failed: 'chat.toCloud.problem.workspaceFailed',
  no_room: 'chat.toComputer.problem.noRoom',
  no_room_here: 'chat.toCloud.problem.noRoomHere',
  too_large: 'chat.toComputer.problem.tooLarge',
  too_many: 'chat.toCloud.problem.tooMany',
  new_key: 'chat.toComputer.problem.failed',
  folder: 'chat.toComputer.problem.folder',
  busy: 'chat.toComputer.problem.busy',
  no_chat: 'chat.toComputer.problem.noChat',
  too_late: 'chat.toComputer.problem.tooLate',
  failed: 'chat.toComputer.problem.failed',
  folder_changed: 'chat.toComputer.problem.folderChanged',
  in_the_way: 'chat.toComputer.problem.inTheWay',
  no_access: 'chat.toComputer.problem.noAccess',
  no_space: 'chat.toComputer.problem.noSpace',
  app_outdated: 'chat.toCloud.problem.appOutdated',
}

export const STEP_WORDS: Record<Exclude<ComingStep, 'failed' | 'stopped'>, string> = {
  waking: 'chat.toCloud.step.waking',
  ending_step: 'chat.toComputer.step.endingStep',
  packing: 'chat.toComputer.step.packing',
  loading: 'chat.toComputer.step.loading',
  placing: 'chat.toComputer.step.placing',
  done: 'chat.toComputer.step.done',
}

export const PLACE_WORDS: Record<PlaceKind, string> = {
  beside: 'chat.toComputer.place.beside',
  in: 'chat.toComputer.place.in',
  new: 'chat.toComputer.place.new',
}

export const BLOCK_WORDS: Record<PlaceBlock, string> = {
  open_changes: 'chat.toComputer.blocked.openChanges',
  git_busy: 'chat.toComputer.blocked.gitBusy',
  submodules: 'chat.toComputer.blocked.submodules',
  no_commit: 'chat.toComputer.blocked.noCommit',
}

export const FOLDER_WORDS: Record<Extract<FolderAnswer, { problem: unknown }>['problem'], string> = {
  no_folder: 'chat.toComputer.folder.missing',
  no_access: 'chat.toComputer.folder.noAccess',
  other_repository: 'chat.toComputer.folder.otherRepository',
}
