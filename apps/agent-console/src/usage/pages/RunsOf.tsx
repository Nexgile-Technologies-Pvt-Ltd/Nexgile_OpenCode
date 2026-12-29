/** A number of runs that opens them. Without a page to open, only the number. */
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'

export interface RunsOfProps {
  runs: number
  to: string | null
  /** Whose runs they are, for whoever hears only the link: links are read one by one, without the line around them. */
  of: string
  /** `3 runs` in place of the number alone, where no column says what is counted. */
  isSaid?: boolean
}

export function RunsOf({ runs, to, of, isSaid }: RunsOfProps) {
  const { t, language } = useTexts()
  const said = t('agents.cost.runs', { count: runs })
  const shown = isSaid ? said : runs.toLocaleString(language)
  if (to === null || runs === 0) return <>{shown}</>
  return (
    <Link to={to} className={`underline underline-offset-2 ${isSaid ? '' : 'pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:items-center sm:pointer-coarse:justify-end'}`}>
      <span aria-hidden>{shown}</span>
      <span className="sr-only">{t('usage.runs.of', { runs: said, of })}</span>
    </Link>
  )
}
