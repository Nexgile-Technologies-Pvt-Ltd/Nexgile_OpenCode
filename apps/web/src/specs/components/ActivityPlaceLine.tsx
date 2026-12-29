/** What a line of a project's history is about, under its sentence: a link to its page, or only its name when it is deleted. */
import type { ActivityPlace } from './activity-place'
import { ShellLink } from './parts'

export function ActivityPlaceLine({ place }: { place: ActivityPlace | null }) {
  if (!place) return null
  const { label, whole, href } = place
  if (href === null) return <span dir="auto" title={whole} className="inline-flex min-h-6 min-w-0 items-center text-muted-foreground wrap-anywhere" data-history-place="">{label}</span>
  return <ShellLink href={href} dir="auto" title={whole} className="inline-flex min-h-6 min-w-0 items-center text-accent underline-offset-2 wrap-anywhere hover:underline" data-history-place="">{label}</ShellLink>
}
