/**
 * Whether a file is there as a whole (docs/agents/file-places.md#a-file-that-is-still-being-written). A server shows a file from its first byte on,
 * with the size of that moment, and says nowhere that more is coming. So this goes by what the two sides have agreed, and without that by two looks.
 */
import { partsOfName } from '../file-places/names.ts'
import type { Entry } from './session.ts'
import type { SftpSettings } from './settings.ts'

/** What programs that send files put behind a name until the file is whole. */
export const UNFINISHED = ['.filepart', '.part', '.partial', '.tmp']
/** Whoever writes a file slowly writes at least once in this time. What was changed before is not looked at twice. */
const A_WHILE_MS = 10 * 60_000
/** Between the two looks. */
export const SECOND_LOOK_MS = 3_000

type Known = Pick<Entry, 'name' | 'size' | 'changedAt'>
const bytes = (size: number | null): string => (size === null ? 'some' : size.toLocaleString('en-US'))

export class Wholeness {
  private readonly endings: readonly string[]
  /** What stands before and behind the name in the name of its sign. */
  private readonly around: { before: string; behind: string; ofStem: boolean } | null

  constructor(private readonly settings: Pick<SftpSettings, 'unfinished' | 'done_sign' | 'quiet_seconds'>, private readonly now: () => Date) {
    this.endings = settings.unfinished ?? UNFINISHED
    const [, before, what, behind] = /^(.*)\{(name|stem)\}(.*)$/.exec(settings.done_sign ?? '') ?? []
    this.around = what === undefined ? null : { before: before!, behind: behind!, ofStem: what === 'stem' }
  }

  /** The name of the file that says that this one is whole. Null: nothing of this kind is agreed, or this file is a sign itself. */
  signOf(name: string): string | null {
    return this.around && !this.isSign(name) ? `${this.around.before}${this.around.ofStem ? partsOfName(name)[0] : name}${this.around.behind}` : null
  }

  isSign(name: string): boolean {
    if (!this.around) return false
    const { before, behind } = this.around
    return name.length > before.length + behind.length && name.startsWith(before) && name.endsWith(behind)
  }

  /** Whether a second file comes with each file. */
  get hasSigns(): boolean {
    return this.around !== null
  }

  /** Whether one sign can stand for files with several names: "payments.ok" for "payments.csv" and for "payments.pdf". */
  get isShared(): boolean {
    return this.around?.ofStem === true
  }

  /** Why it is not whole by what is agreed, in words for a person. Null: nothing speaks against it. `sign`: the file that says that it is, when it is there. */
  why(file: Known, sign: Known | null): string | null {
    const { name, changedAt } = file
    const { quiet_seconds: quiet } = this.settings
    const ending = this.endings.find((one) => name.length > one.length && name.toLowerCase().endsWith(one.toLowerCase()))
    if (ending !== undefined) return `"${name}" is not whole yet. Its ending "${ending}" says so.`
    const unsigned = this.whyUnsigned(file, sign)
    if (unsigned !== null) return unsigned
    if (quiet !== undefined && changedAt !== null && this.now().getTime() - Date.parse(changedAt) < quiet * 1000) return `"${name}" may not be whole yet. It was changed at ${changedAt}, and the settings of the connection wait until nobody has changed it for ${quiet} seconds.`
    return null
  }

  /** Null: its sign is there, or it needs none. */
  whyUnsigned({ name, changedAt }: Known, sign: Known | null): string | null {
    const own = this.signOf(name)
    if (own === null) return null
    if (!sign) return `"${name}" is not whole yet. "${own}", which says that it is, is not there.`
    // it is left from the file that had this name before
    return isBefore(sign.changedAt, changedAt) ? `"${name}" is not whole yet. "${own}", which says that it is, is older than the file itself.` : null
  }

  /** Whether only a second look can say it: nothing is agreed, and it was changed a moment ago. A clock that goes ahead says so of every file. */
  needsSecondLook({ name, changedAt }: Known): boolean {
    if (this.settings.quiet_seconds !== undefined || this.signOf(name) !== null) return false
    return changedAt === null || this.now().getTime() - Date.parse(changedAt) < A_WHILE_MS
  }
}

/** What has happened with a file between two looks, in words for a person. Null: nothing. */
export function changedSince(before: Known, now: Known | null): string | null {
  const { name } = before
  if (!now) return `"${name}" was taken away or got another name while it was looked at.`
  if (now.size !== before.size) return `"${name}" is still being written. It had ${bytes(before.size)} bytes, and a moment later ${bytes(now.size)}.`
  return now.changedAt === before.changedAt ? null : `"${name}" is still being written. It was changed while it was looked at.`
}

/** One that has no byte yet has just been begun. */
export const stillEmpty = ({ name }: Known): string => `"${name}" is still empty.`

const isBefore = (a: string | null, b: string | null): boolean => a !== null && b !== null && Date.parse(a) < Date.parse(b)
