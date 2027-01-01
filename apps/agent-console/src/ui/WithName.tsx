/** A sentence around a name that somebody types or copies. The name stays as it is, also while the browser translates the page. */
import { visible } from './outside.ts'

/** A sign for own use, which no text has. */
const PLACE = '\ue000'

export function WithName({ text, name }: { text(place: string): string; name: string }) {
  const [before, after] = text(PLACE).split(PLACE)
  return (
    <>
      {before}
      <bdi translate="no">{visible(name)}</bdi>
      {after}
    </>
  )
}
