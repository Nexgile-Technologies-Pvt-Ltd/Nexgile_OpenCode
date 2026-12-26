/** Where a change is (STU-7), from the outside to the inside: "Workflow Refund a customer", "Step Ask the finance lead", "Field of the form Note". */
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioChange } from '@nexgile/platform-client'

export function placesOf({ part, id, title, file, inside }: StudioChange, t: TFunction): string[] {
  const said = (key: string, raw: string) => {
    const name = written(raw)
    const words = t(key, { name })
    // a kind that only a newer version of the app has a word for
    return words === key ? name : words
  }
  return [said(`studio.changes.part.${part}`, title ?? id ?? file), ...inside.map((thing) => said(`studio.changes.inside.${thing.what}`, thing.title ?? thing.id ?? '').trim())]
}
