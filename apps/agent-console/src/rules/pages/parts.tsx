/** Small parts that the pages about rules in words share (GRD-4). */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { SET_NAMES, type SetId } from '../sets.ts'

/** The laws and standards that a ready question is for. */
export function SetMarks({ sets }: { sets: readonly string[] }) {
  const { t } = useTexts()
  if (sets.length === 0) return null
  return (
    <span className="flex flex-wrap gap-1">
      {sets.map((set) => (
        <span key={set} data-set={set} className="rounded-full border border-subtle px-2 text-label whitespace-nowrap text-secondary">
          {Object.hasOwn(SET_NAMES, set) ? t(SET_NAMES[set as SetId]) : visible(set)}
        </span>
      ))}
    </span>
  )
}
