/**
 * **Copy link** in the menu of a thing (QAL, #1865): a work item, a test, a bug, a file, a theme. It gives the short address of the thing itself.
 * The address bar has more in it, such as the filters of the list that a side sheet stands beside, and on a phone, or in the app without a
 * browser around it, nobody sees an address at all. A document says it under its bar instead (`editor/CopyLinkEntry.ts`).
 */
import { useTranslation } from 'react-i18next'
import { Link } from 'lucide-react'
import { toast } from '@/lib/host-toast'
import { copyText } from './copy-text'
import type { PageBarEntry } from './PageBar'

/** Copies the address of `path` and says so; where the browser refuses it, that and what to do instead. */
export function useCopyLink(): (path: string) => Promise<void> {
  const { t } = useTranslation()
  return (path) => copyText(`${window.location.origin}${path}`).then(
    () => void toast.success(t('specs.pageBar.settings.copied')),
    () => void toast.error(t('specs.pageBar.copyRefused', { link: `${window.location.origin}${path}` })),
  )
}

export function useCopyLinkEntry(): (path: string) => PageBarEntry {
  const { t } = useTranslation()
  const copy = useCopyLink()
  return (path) => ({ id: 'copy-link', label: t('specs.pageBar.settings.copyLink'), icon: Link, data: { 'data-copy-link': '' }, onSelect: () => void copy(path) })
}
