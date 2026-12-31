/**
 * The way back to the project from which somebody came to the settings of its organisation (HLP, `shell/way-back.ts`): one line above
 * the page. Without it a person who connects their first repository or AI provider stands in the settings and has to find the
 * project again by themselves.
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
    <p className="flex px-4 pt-4 md:px-8 md:pt-6">
      <ShellLink href={path} className="inline-flex min-h-9 items-center gap-2 rounded-md border border-border bg-raised px-3 text-label-sm font-medium text-secondary no-underline hover:bg-fill-hover hover:text-foreground pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-accent" data-way-back="">
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
        {t(wayBackWords(path).back)}
      </ShellLink>
    </p>
  )
}
