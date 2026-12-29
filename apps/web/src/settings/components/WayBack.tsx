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
import { useNewScreens } from '../../specs/hooks/useNewScreens'

const never = () => () => {}

/** The page of the project, or null: they came from somewhere else. */
export function useWayBack(orgSlug: string): string | null {
  const isNew = useNewScreens()
  const path = useSyncExternalStore(never, () => wayBackTo(orgSlug), () => null)
  return isNew ? path : null
}

export function WayBack({ orgSlug }: { orgSlug: string }) {
  const { t } = useTranslation()
  const path = useWayBack(orgSlug)
  if (path === null) return null
  return (
    <p className="px-4 pt-4 text-label-sm md:px-8">
      <ShellLink href={path} className="inline-flex items-center gap-1.5 rounded-sm font-medium text-accent no-underline hover:underline pointer-coarse:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" data-way-back="">
        <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
        {t(wayBackWords(path).back)}
      </ShellLink>
    </p>
  )
}
