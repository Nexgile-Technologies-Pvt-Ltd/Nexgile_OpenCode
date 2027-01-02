/** The stops that hold now, and who may set and take away one. */
import type { Answer } from '../../api/client.ts'
import { API_ROUTES } from '../../api/routes.ts'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { Answers } from '../../state/answers.ts'
import { useAnswer, useConsole, type Shown } from '../../state/console.tsx'
import type { OpenStop } from '../words.ts'
import type { StopsProps } from './HeldList.tsx'
import type { LeftOverProps } from './LeftOver.tsx'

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

const HELD = { path: 'agents/held', load: async () => (await withLateTexts(import('./HeldList.tsx'), 'agents.lift', 'agents.problem', 'agents.stop', 'agents.stop.covers', 'stopped.version')).HeldList }
const OVER = { path: 'agents/held/over', load: async () => (await withLateTexts(import('./LeftOver.tsx'), 'agents.lift', 'agents.stop', 'agents.stop.covers')).LeftOver }

/** Their code comes when something is stopped. */
export const StopsThatHold = (props: StopsProps & { stops: readonly OpenStop[] }) => <OpenPage<StopsProps & { stops: readonly OpenStop[] }> page={HELD} {...props} />

/** Those that somebody has taken away, and at which cases still wait. */
export const StopsLeftOver = (props: LeftOverProps) => (props.over.length === 0 ? null : <OpenPage<LeftOverProps> page={OVER} {...props} />)
