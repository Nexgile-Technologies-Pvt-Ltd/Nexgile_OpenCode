/** What a line of a project's history is about, under its sentence: a link to its page, or only its name when it is deleted or its page is not for the reader. */
import { useContext } from 'react'
import { OpenPagesContext } from '../areas/places'
import type { ActivityPlace } from './activity-place'
import { ShellLink } from './parts'
import { pageOf } from './SpecsSubNav'

export function ActivityPlaceLine({ place }: { place: ActivityPlace | null }) {
  // a guest and somebody with a part of the project are told of things whose page is not theirs
  const pages = useContext(OpenPagesContext)
  if (!place) return null
  const { label, whole, href } = place
  if (href === null || (pages !== null && !pages.has(pageOf(href)))) return <span dir="auto" title={whole} className="inline-flex min-h-6 min-w-0 items-center text-muted-foreground wrap-anywhere" data-history-place="">{label}</span>
  return <ShellLink href={href} dir="auto" title={whole} className="inline-flex min-h-6 min-w-0 items-center text-accent underline-offset-2 wrap-anywhere hover:underline" data-history-place="">{label}</ShellLink>
}
