/** What a person types in their own copy of the repository to have the chat's branch (CLI-6). */
import type { ChatMoveOutLook } from '@nexgile/platform-client'

/** As one word of a shell: a branch may hold what a shell reads as more than a name. */
const word = (text: string): string => (/^[\w./@+-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)

export const branchCommands = (branch: string): string => `git fetch\ngit switch ${word(branch)}`

/** The chat's own repository: the folder that it works in is the first one, its submodules stand behind it. */
export const repositoryOf = ({ folders }: Pick<ChatMoveOutLook, 'folders'>): ChatMoveOutLook['folders'][number] | undefined => folders.find(folder => folder.kind === 'repository' && !folder.at)
