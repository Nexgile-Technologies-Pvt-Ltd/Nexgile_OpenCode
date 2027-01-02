/** What was at work when a stop came, in words. They come with the list of stops: most pages have none to show. */
import type { Texts } from '../i18n/index.ts'
import type { OpenStop } from './words.ts'

/** The actions that were at a business system in the moment of the stop, and what became of them. Null: there was none. */
export function actionsText({ t }: Texts, actions: OpenStop['actions']): { summary: string; ends: string[]; isRunning: boolean } | null {
  if (actions === null) return null
  const { running, done, failed, unknown } = actions
  const all = running + done + failed + unknown
  if (all === 0) return { summary: t('agents.lift.actions.none'), ends: [], isRunning: false }
  const ends = ([['running', running], ['done', done], ['failed', failed], ['unknown', unknown]] as const).filter(([, count]) => count > 0).map(([end, count]) => t(`agents.lift.actions.${end}`, { count }))
  return { summary: t('agents.lift.actions', { count: all }), ends, isRunning: running > 0 }
}
