/**
 * The days on which a file says that it was made and changed (KNW-9): the properties of an Office file and of a PDF, and the day of an email. A knowledge base
 * takes them where nobody says anything else, so that newer documents can count more. What a file says about itself is text from outside: only a time that can
 * be true is taken, and nothing else of it.
 */

/** Each as ISO 8601, in UTC. */
export interface OwnDays {
  made?: string
  changed?: string
}

/** Before that, nobody wrote files as they are read here, and a program without a clock writes the first day that it can. */
const FIRST = Date.UTC(1985, 0, 1)
const A_DAY_MS = 86_400_000

const within = (at: Date | null, now: Date): string | null => (at !== null && at.getTime() > FIRST && at.getTime() < now.getTime() + A_DAY_MS ? at.toISOString() : null)
export function ownDays({ made, changed }: { made: Date | null; changed: Date | null }, now = new Date()): OwnDays {
  const [first, last] = [within(made, now), within(changed, now)]
  // a file that was changed before it was made was copied, and the day of the copy says nothing about its text
  const isCopied = first !== null && last !== null && last < first
  return { ...(first !== null && !isCopied && { made: first }), ...(last !== null && { changed: last }), ...(isCopied && { made: last }) }
}

/** `D:20261212093000+01'00'`, with as many parts of it as somebody has written. */
const IN_PDF = /^\s*D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:(Z)|([+-])(\d{2})'?(\d{2})?'?)?/
/** Whatever is longer than this is no day. */
const MOST_IN_PDF = 100
export function timeInPdf(said: string): Date | null {
  if (said.length > MOST_IN_PDF) return null
  const [all, year, month = '01', day = '01', hour = '00', minute = '00', second = '00', , sign, hours = '00', minutes = '00'] = IN_PDF.exec(said) ?? []
  if (all === undefined) return null
  return timeIn(`${year}-${month}-${day}T${hour}:${minute}:${second}${sign === undefined ? 'Z' : `${sign}${hours}:${minutes}`}`)
}

const TIME = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/
export function timeIn(said: string): Date | null {
  const text = said.trim()
  if (!TIME.test(text)) return null
  // 30 February is no day, and not the 2 March either
  const day = new Date(`${text.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(day.getTime()) || !day.toISOString().startsWith(text.slice(0, 10))) return null
  const at = new Date(/T/.test(text) && !/(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? `${text}Z` : text)
  return Number.isNaN(at.getTime()) ? null : at
}

/** The day of an email stands in the head that its reader writes: behind the subject, among who wrote it to whom. */
const IN_MAIL = /^(?:# [^\n]*\n\n)?(?:- (?:From|To|Cc): [^\n]*\n)*- Date: (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) UTC(?:\n|$)/
export function timeOfMail(markdown: string): Date | null {
  const [, day, time] = IN_MAIL.exec(markdown) ?? []
  return day === undefined ? null : timeIn(`${day}T${time}Z`)
}
