/**
 * What a menu calls the two things to do with a file outside the app. On the desktop the file is on the person's
 * computer: its default app opens it, and Finder or Explorer shows it. In a browser it is on the runner: "opening" it is a
 * download, and "showing" it says its path (`apps/web/src/host/files/open-file.ts`), so the words say that.
 */
import { hostShowsSavedFiles } from '@/host'
import { getFileManagerName } from './platform'

/** Whether the workspace's files are on the person's own computer. */
export const filesAreHere = hostShowsSavedFiles

type Translate = (key: string, options?: Record<string, unknown>) => string

/** The words for showing where a file or folder is. */
export function showFileLabel(t: Translate): string {
  return filesAreHere() ? t('sessionMenu.showInFileManager', { fileManager: getFileManagerName() }) : t('sessionMenu.showPath')
}
