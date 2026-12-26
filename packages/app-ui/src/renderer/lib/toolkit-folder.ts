/**
 * Which folder the Toolkit (Skills, Steering, Hooks) and the settings read "this folder"'s files from.
 *
 *   1. the folder of the chat selected in this window: none, if that chat has none, else
 *   2. the folder a new chat of the workspace starts in: after a reload, or at an address opened directly, no chat
 *      is selected yet (the page of a folder's skill said "Skill not found" there).
 */

export interface ToolkitFolderInput {
  /** The selected chat; undefined when there is none */
  chat?: { workingDirectory?: string } | undefined
  /** The workspace's default working directory */
  startFolder?: string
}

export function resolveToolkitFolder({ chat, startFolder }: ToolkitFolderInput): string | undefined {
  const folder = chat ? chat.workingDirectory : startFolder
  return folder?.trim() ? folder : undefined
}
