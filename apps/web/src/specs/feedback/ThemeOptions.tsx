/**
 * The themes of a list to choose from: by name, with the name first, so that somebody who types its first letters gets to it. A project
 * can have hundreds, and nobody knows one by its key.
 */
import type { Theme } from '@nexgile/platform-client'
import { byTitle } from '../by-name'

export const ThemeOptions = ({ themes }: { themes: ReadonlyArray<Pick<Theme, 'id' | 'key' | 'title'>> }) => (
  <>{byTitle(themes).map(({ id, key, title }) => <option key={id} value={id}>{`${title} (${key})`}</option>)}</>
)
