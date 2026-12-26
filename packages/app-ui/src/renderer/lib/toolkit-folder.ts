/**
 * Which folder the Toolkit (Skills, Steering, Hooks) and the settings read "this folder"'s files from.
 *
 *   1. the folder of the chat selected in this window: none, if that chat has none, else
 *   2. the folder of the chat or the workstream that was open last in this window: an empty chat is removed when
 *      the person leaves it for the Toolkit, and a hook "of this workspace" then went into the app's own folder
 *      and not into the repository they were in, else
 *   3. the folder a new chat of the workspace starts in: after a reload, or at an address opened directly, no chat
 *      is selected yet (the page of a folder's skill said "Skill not found" there).
 */

export interface ToolkitFolderInput {
  /** The selected chat; undefined when there is none */
  chat?: { workingDirectory?: string } | undefined
  /** The folder of the chat or the workstream that was open last (`useLastFolder`) */
  lastFolder?: string
  /** The workspace's default working directory */
  startFolder?: string
}

export function resolveToolkitFolder({ chat, lastFolder, startFolder }: ToolkitFolderInput): string | undefined {
  const folder = chat ? chat.workingDirectory : lastFolder ?? startFolder
  return folder?.trim() ? folder : undefined
}
