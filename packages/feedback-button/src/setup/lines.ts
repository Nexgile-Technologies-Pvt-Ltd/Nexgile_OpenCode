/**
 * The two lines that a customer puts into their pages (BTN-3), with the settings that were chosen on the page Connect. Pure, and in no
 * page of a customer: files in this folder do not change what is released.
 */
import type { Setting } from '../settings.ts'

/** One released version, as `released/versions.json` lists it. */
export interface ReleasedVersion {
  version: string
  files: Readonly<Record<string, string | undefined>>
}

/** The settings that stand in the lines, besides the key. */
export type LineSettings = Partial<Record<Exclude<Setting, 'form' | 'server'>, string | null>>

export interface LinesInput {
  /** Our address, `https://app.example`. */
  origin: string
  release: ReleasedVersion
  /** The sender's public key. */
  form: string
  settings?: LineSettings
}

/** In the order in which they are read best: what is seen first, then the rest. */
const ORDER = ['language', 'color', 'theme', 'position', 'label', 'heading', 'button', 'version', 'person', 'private', 'picture', 'link', 'test'] as const satisfies ReadonlyArray<keyof LineSettings>

export const oneLine = (value: string): string => value.replace(/[\s\u0000-\u001F\u007F\u2028\u2029]+/g, ' ').trim()

/** A value between `"` in HTML. */
export const attributeValue = (value: string): string =>
  oneLine(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')

export const newestOf = (releases: readonly ReleasedVersion[]): ReleasedVersion => {
  const newest = releases[releases.length - 1]
  if (!newest) throw new Error('feedback-button: nothing is released')
  return newest
}

/** The attributes besides `form`: only what was chosen, so that everything else follows the page. */
export function attributesOf(settings: LineSettings = {}): Array<[name: string, value: string]> {
  return ORDER.flatMap((name): Array<[string, string]> => {
    const value = attributeValue(settings[name] ?? '')
    return value ? [[name, value]] : []
  })
}

export function scriptLine({ origin, release }: Pick<LinesInput, 'origin' | 'release'>): string {
  const file = `feedback-${release.version}.js`
  const integrity = release.files[file]
  if (!integrity) throw new Error(`feedback-button: ${file} is not in the list of what is released`)
  return `<script src="${attributeValue(origin.replace(/\/+$/, ''))}/button/${file}" async crossorigin="anonymous" integrity="${integrity}"></script>`
}

export function elementLine({ form, settings }: Pick<LinesInput, 'form' | 'settings'>): string {
  const attributes = [['form', attributeValue(form)], ...attributesOf(settings)].map(([name, value]) => ` ${name}="${value}"`).join('')
  return `<nexgile-feedback${attributes}></nexgile-feedback>`
}

/** Both lines, as they are copied. */
export const linesOf = (input: LinesInput): string => `${scriptLine(input)}\n${elementLine(input)}`
