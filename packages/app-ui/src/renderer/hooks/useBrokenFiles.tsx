/**
 * Tells the person which file of the app could not be read (#2305): after a power cut, a full disk, or a change by hand with a mistake in it. The app goes on with
 * its defaults then, so labels, a source or the rules of what an agent may do were gone without a word. Asked once the window has read its lists, and again when
 * the person comes back to it; each file is told once.
 */
import { useEffect } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getFileManagerName } from '@/lib/platform'

export type BrokenFileNotice = Awaited<ReturnType<typeof window.electronAPI.getBrokenFiles>>[number]

/** The lists that read the files are asked for first. */
const AFTER_START_MS = 5_000
const SHOWN = 3

export function BrokenFilesText({ files, t }: { files: readonly BrokenFileNotice[]; t: TFunction }) {
  return (
    <>
      <ul className="my-1 list-disc ps-4">
        {files.slice(0, SHOWN).map(({ name, path }) => <li key={path} className="break-words">{name}</li>)}
        {files.length > SHOWN && <li>{t('toast.brokenFiles.more', { count: files.length - SHOWN })}</li>}
      </ul>
      <p>{t(files.every(({ isReplaced }) => isReplaced) ? 'toast.brokenFiles.replaced' : 'toast.brokenFiles.still')}</p>
    </>
  )
}

function tell(t: TFunction, files: readonly BrokenFileNotice[]): void {
  const fileManager = getFileManagerName()
  const show = (): void => {
    window.electronAPI.showInFolder(files[0]!.path).catch((error: unknown) => {
      toast.error(t('toast.failedToReveal', { fileManager }), { description: error instanceof Error ? error.message : undefined })
    })
  }
  toast.warning(t('toast.brokenFiles.title', { count: files.length }), {
    id: 'broken-files',
    duration: Infinity,
    className: 'toast-in-full',
    description: <BrokenFilesText files={files} t={t} />,
    // A browser has no folder of the app to show
    ...(window.electronAPI.getRuntimeEnvironment() === 'electron' ? { action: { label: t('sessionMenu.showInFileManager', { fileManager }), onClick: show } } : {}),
  })
}

/** Calls `onNews` with all broken files whenever one is among them that it was not called with yet. Returns what ends it. */
export function watchBrokenFiles(onNews: (files: readonly BrokenFileNotice[]) => void, read: () => Promise<BrokenFileNotice[]>, page: EventTarget = window, afterMs = AFTER_START_MS): () => void {
  const told = new Set<string>()
  let isOver = false
  const ask = async (): Promise<void> => {
    // A server of before this does not know the question
    const files = await read().catch(() => [])
    if (isOver || files.every(({ name }) => told.has(name))) return
    for (const { name } of files) told.add(name)
    onNews(files)
  }
  const onFocus = (): void => { void ask() }
  const timer = setTimeout(onFocus, afterMs)
  page.addEventListener('focus', onFocus)
  return () => {
    isOver = true
    clearTimeout(timer)
    page.removeEventListener('focus', onFocus)
  }
}

export function useBrokenFiles(workspaceId: string | null | undefined): void {
  const { t } = useTranslation()
  useEffect(() => {
    if (workspaceId) return watchBrokenFiles(files => tell(t, files), () => window.electronAPI.getBrokenFiles())
  }, [workspaceId, t])
}
