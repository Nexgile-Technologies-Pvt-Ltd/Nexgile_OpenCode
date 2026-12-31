/**
 * Return to the project that opened organisation settings (HLP, `shell/way-back.ts`).
 */
import { useSyncExternalStore } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../../shell/ShellLink'
import { wayBackTo, wayBackWords } from '../../shell/way-back'

const never = () => () => {}

/** The page of the project, or null: they came from somewhere else. */
export function useWayBack(orgSlug: string): string | null {
  const path = useSyncExternalStore(never, () => wayBackTo(orgSlug), () => null)
  return path
}

export function WayBack({ orgSlug }: { orgSlug: string }) {
  const { t } = useTranslation()
  const path = useWayBack(orgSlug)
  if (path === null) return null
  return (
    <p className="flex min-w-0 items-center px-4 pt-2 md:min-h-14 md:border-r md:border-t md:border-border md:bg-navigator md:px-3 md:py-1">
      <ShellLink href={path} className="inline-flex min-h-11 items-center gap-3 rounded-md py-1.5 text-label font-medium text-accent no-underline hover:bg-fill-hover hover:no-underline md:w-full md:px-3" data-way-back="">
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
        <span className="min-w-0 wrap-anywhere">{t(wayBackWords(path).back)}</span>
      </ShellLink>
    </p>
  )
}
