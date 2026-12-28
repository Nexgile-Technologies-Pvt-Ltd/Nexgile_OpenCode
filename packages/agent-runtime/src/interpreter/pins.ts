/** The pinned answers of a try (FLW-10, `Pins`), in the runs that its steps start. */
import { placeOfKey } from '@nexgile/agent-spec/studio-link'
import type { Trial } from './services.ts'

/** What of a try holds in the run that the step with this key starts: the model, the pins of the steps in that run, and all those of the systems. */
export function trialInside({ model, pins }: Trial, key: string): Trial {
  const before = `${placeOfKey(key)}>`
  const steps = Object.fromEntries(Object.entries(pins?.steps ?? {}).flatMap(([place, output]) => (place.startsWith(before) ? [[place.slice(before.length), output]] : [])))
  return { ...(model !== undefined && { model }), ...(pins && { pins: { steps, reads: pins.reads } }) }
}
