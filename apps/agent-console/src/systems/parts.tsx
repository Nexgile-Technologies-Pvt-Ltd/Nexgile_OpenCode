/** Small parts that the pages of the ready connections share. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { Fragment } from 'react'
import { useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { Pill } from '../ui/Pill.tsx'
import { dayIn, longDateIn } from '../ui/time.ts'
import { togetherPath } from './address.ts'
import { type State, type SystemState, TONES } from './state.ts'
import { listOf, togetherWith } from './together.ts'

/** `isFree`: nobody needs an account there, so nothing is missing before somebody connects it. */
export function StatePill({ state, isFree = false }: { state: State | SystemState; isFree?: boolean }) {
  const { t } = useTexts()
  if (isFree && (state === 'off' || state === 'ready')) return <Pill tone="good">{t(state === 'off' ? 'connections.state.free' : 'connections.state.free.ready')}</Pill>
  return <Pill tone={TONES[state]}>{t(`connections.state.${state}`)}</Pill>
}

/** That a check of everything came to its end with this account, and with the connection as it is now. Nothing without one. */
export function Checked({ at, timeZone }: { at: string | null | undefined; timeZone: string | undefined }) {
  const { t, language } = useTexts()
  return at ? <Pill tone="good">{t('connections.checked', { day: longDateIn(language, Date.parse(at), timeZone) })}</Pill> : null
}

/** The ready projects in which this system works together with others. */
export function WithOthers({ area, app }: { area: string; app: string }) {
  const { t, language } = useTexts()
  const projects = togetherWith(app)
  if (projects.length === 0) return null
  return (
    <ul className="mb-2 text-label">
      {projects.map(({ project, title, uses }) => (
        <li key={project}>
          <Link to={togetherPath(area, project)} className="inline-flex min-h-8 items-center break-words underline underline-offset-2 pointer-coarse:min-h-11">
            {t('connections.with', { project: title, systems: listOf(language, uses.filter((one) => one.app !== app).map((one) => one.name)) })}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** The first letter of a system in a box, as a picture that costs nothing. The name stands beside it. */
export const Mark = ({ name }: { name: string }) => (
  <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-fill-selected text-label-lg font-semibold text-accent">
    {[...name][0]?.toUpperCase()}
  </span>
)

/** `Files.ReadWrite.All`: a long name breaks where a part of it ends, and not in the middle of a word. */
export const Right = ({ name }: { name: string }) => (
  <code className="font-mono text-mono-ui break-words">
    {name.split(/(?<=[:/._])/).map((part, index) => (
      <Fragment key={index}>
        {index > 0 && <wbr />}
        {part}
      </Fragment>
    ))}
  </code>
)

/** With what somebody has seen a system work: a made-up service, or a real account, when, and what was not seen there. */
export function Tried({ app: { tried, actions, starts } }: { app: Pick<AppDescription, 'tried' | 'actions' | 'starts'> }) {
  const { t, language } = useTexts()
  if (!tried)
    return (
      <>
        <Pill>{t('connections.tried.made_up_service')}</Pill> {t('connections.tried.made_up_service.more')}
      </>
    )
  const unseen = (tried.without ?? []).map((id) => (actions[id] ?? starts?.[id])?.title[language] ?? id)
  return (
    <>
      <Pill tone="good">{t('connections.tried.real_account', { day: dayIn(language, tried.on) })}</Pill>
      {unseen.length > 0 && ` ${t('connections.tried.without', { names: listOf(language, unseen) })}`}
    </>
  )
}
