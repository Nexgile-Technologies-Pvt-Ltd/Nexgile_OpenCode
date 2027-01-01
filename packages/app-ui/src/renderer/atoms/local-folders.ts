/** Folders of this computer that the person's own chats in the cloud may use (CLI-7): what the desktop's engine says of them. */
import { atom } from 'jotai'
import { type LocalFoldersState, NO_LOCAL_FOLDERS } from '@nexgile/shared/local-folders'

export const localFoldersAtom = atom<LocalFoldersState>(NO_LOCAL_FOLDERS)
