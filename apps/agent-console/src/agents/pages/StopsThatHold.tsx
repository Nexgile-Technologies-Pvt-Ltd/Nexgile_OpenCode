/** The stops that hold now: who set each and why, what waits, and how the actions ended that were at work. Operators take them away here. */
import type { Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { areaPath } from '../../state/address.ts'
import { Answers } from '../../state/answers.ts'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { actionsText, coveredBy, type OpenStop } from '../words.ts'

const EVERY_MS = 5000
/** While an action is still at work, somebody waits for its end. */
const QUICK_MS = 1500

export const maySetStops = (roles: readonly string[]): boolean => (API_ROUTES['stops.set'].roles as readonly string[]).some((role) => roles.includes(role))

/** The stops of the area, asked more often while somebody waits for the end of an action. */
export function useStops(area: string): Shown<Answer<'stops.list'>> {
  const input = { params: { area } }
  const { answers } = useConsole()
  const last = answers.get(Answers.key('stops.list', input)).data as Answer<'stops.list'> | undefined
  const isRunning = last?.stops.some(({ actions }) => (actions?.running ?? 0) > 0) ?? false
  return useAnswer('stops.list', input, { every: isRunning ? QUICK_MS : EVERY_MS })
}

export function StopsThatHold({ area, stops, names, onLifted }: { area: { id: string; roles: readonly string[] }; stops: readonly OpenStop[]; names?: ReadonlyMap<string, string>; onLifted(): void }) {
  return (
    <ul className="max-w-3xl space-y-3">
      {stops.map((stop) => (
        <li key={stop.stopId}>
          <OneStop area={area} stop={stop} names={names} onLifted={onLifted} />
        </li>
      ))}
    </ul>
  )
}

function OneStop({ area, stop, names, onLifted }: { area: { id: string; roles: readonly string[] }; stop: OpenStop; names?: ReadonlyMap<string, string>; onLifted(): void }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const times = useTimes(stop.at, stop.at)
  const what = coveredBy(texts, stop, names)
  const actions = actionsText(texts, stop.actions)
  const lift = async (reason: string): Promise<void> => {
    try {
      await client('stops.lift', { params: { area: area.id, stop: stop.stopId }, body: { reason } })
    } catch (error) {
      // perhaps somebody else was faster: then the stop goes away here too
      onLifted()
      throw error
    }
  }
  const who = stop.byName === null ? t('undo.somebody') : visible(stop.byName)
  return (
    <Notice kind="bad" title={t(`agents.stop.held.${stop.form}`, { what })}>
      <p>{t('agents.stop.by', { who, at: times.moment(stop.at) })}</p>
      <blockquote className="my-1 border-s-2 border-control ps-3 break-words whitespace-pre-line">
        <bdi>{visible(stop.reason)}</bdi>
      </blockquote>
      {stop.allowsReserve && <p>{t('agents.stop.withReserve')}</p>}
      {stop.waitingRuns > 0 && <p>{t('agents.stop.waiting', { count: stop.waitingRuns })}</p>}
      {actions && (
        <div role="status">
          <p>{actions.summary}</p>
          {actions.ends.length > 0 && (
            <ul className="ms-4 list-disc">
              {actions.ends.map((end) => (
                <li key={end}>{end}</li>
              ))}
            </ul>
          )}
          {stop.actions!.unknown > 0 && (
            <p>
              <Link to={areaPath(area.id, 'inbox', 'unknown')} className="font-medium underline underline-offset-2">
                {t('agents.problem.unknown_results.go')}
              </Link>
            </p>
          )}
        </div>
      )}
      {stop.covers === 'runtime' ? (
        <p className="mt-2">{t('agents.lift.onServer')}</p>
      ) : (
        maySetStops(area.roles) && (
          <div className="mt-3">
            <ReasonDialog
              label={t('agents.lift')}
              title={t('agents.lift.title', { what })}
              confirm={t('agents.lift.now')}
              reasonLabel={t('agents.lift.reason')}
              send={lift}
              failed={({ error }) => (error ? <ErrorNotice error={error} /> : <Notice kind="bad">{t('agents.lift.unsure')}</Notice>)}
              onDone={() => {
                // the button goes away with the stop
                document.querySelector<HTMLElement>('main h1')?.focus()
                onLifted()
              }}
            >
              <p className="text-label">{t('agents.lift.more')}</p>
            </ReasonDialog>
          </div>
        )
      )}
    </Notice>
  )
}
