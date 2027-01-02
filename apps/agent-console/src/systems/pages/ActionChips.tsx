import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { systemPath } from '../address.ts'

/** Some actions of a system, each with the way to its place on the page of the system, and how many more there are. `without`: one that has a button beside them. `of`: the id of what names the system. */
export function ActionChips({ area, app, actions, without, of }: { area: string; app: AppDescription; actions: readonly string[]; without?: string; of: string }) {
  const { t, language } = useTexts()
  const others = Object.keys(app.actions).length - actions.length
  return (
    <ul className="flex flex-wrap gap-1.5">
      {actions.filter((id) => id !== without).map((id) => (
        <li key={id} className="max-w-full">
          <Link to={systemPath(area, app.id, { action: id })} aria-describedby={of} className={CHIP}>
            {app.actions[id]!.title[language]}
          </Link>
        </li>
      ))}
      {others > 0 && (
        <li>
          <Link to={systemPath(area, app.id)} aria-label={t('connections.together.others.of', { system: app.name, count: others })} className="inline-flex min-h-8 items-center px-1 text-label underline underline-offset-2 pointer-coarse:min-h-11">
            {t('connections.actions.more', { count: others })}
          </Link>
        </li>
      )}
    </ul>
  )
}
const CHIP = 'inline-flex min-h-8 max-w-full items-center rounded-2xl border border-subtle px-2.5 text-label break-words hover:bg-fill-hover pointer-coarse:min-h-11'
