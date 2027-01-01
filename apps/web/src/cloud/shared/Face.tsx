/** The letters of a person or a group in a circle (SHW-4). The name stands beside it. */
import { initialsOf } from '../../initials'

export const Face = ({ name }: { name: string | null }) => (
  <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-tint text-caption font-semibold text-accent">{initialsOf(name ?? '')}</span>
)
