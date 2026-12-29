/** Tells the operators of an area before a model that it works with comes to its end (MDL-4): once an hour, and as soon as somebody changes the models. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { tellModelEnds } from '@nexgile/agent-runtime/models'
import type { Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Settings } from './settings.ts'

export interface ModelEnds {
  round(area: string): Promise<void>
  /** Until the answer is called. */
  listen(): () => void
}

const CONCERNS = ['models.', 'modelFacts.', 'modelConnections.']

export function modelEnds({ settings, areaSettings, store, clock, log }: { settings: Pick<Settings, 'areas'>; areaSettings: Pick<AreaSettingsNow, 'of' | 'onChange'>; store: Store; clock: Clock; log: Log }): ModelEnds {
  // an area without the part hears nothing, and what it has heard before goes away
  const round = (area: string): Promise<void> =>
    tellModelEnds({ store, clock }, area, { connections: areaSettings.of(area, 'modelConnections'), choices: hasFeature(settings, area, 'models') ? areaSettings.of(area, 'models') : {}, facts: areaSettings.of(area, 'modelFacts') })
  return {
    round,
    listen: () => areaSettings.onChange(({ areaId, names }) => {
      if (names.some((name) => CONCERNS.some((start) => name.startsWith(start)))) void round(areaId).catch((err: unknown) => log.warn('model_ends_not_looked_at', { area: areaId, ...errorWords(err) }))
    }),
  }
}
