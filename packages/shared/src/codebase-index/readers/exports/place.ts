/**
 * How the evidence of a rule names an object of a platform's export (DBR-9), and how a place in such a file is told from one
 * in code. Browser-safe, and free of the readers: the web app needs only this much of them.
 */

const NAME_CHARS = 80
/** The longest text (REQUIREMENT_SOURCE_LIMITS.codeRoutineChars). */
const OBJECT_CHARS = 200

/** `Business rule "Large requests" (sys_script 8a…, export of 2026-11-03)`. `day`: null when the export does not say it. */
export function objectLabel(what: string, name: string, id: string, day: string | null | undefined): string {
  const rest = ` (${id}${day ? `, export of ${day}` : ''})`
  const most = Math.max(1, Math.min(NAME_CHARS, OBJECT_CHARS - what.length - rest.length - 3))
  const label = `${what} "${name.length > most ? `${name.slice(0, most - 1)}…` : name}"${rest}`
  return label.length > OBJECT_CHARS ? `${label.slice(0, OBJECT_CHARS - 1)}…` : label
}

/** The id in `objectLabel`; null for a text that is none, and for one that was too long to be kept whole. */
const LABEL_ID_RE = /" \((\S+ [^"]+?)(?:, export of \d{4}-\d\d-\d\d)?\)$/
export const objectIdOf = (label: string): string | null => LABEL_ID_RE.exec(label)?.[1] ?? null

const OBJECT_RE = /^\p{Lu}[^"]* "[^"]*" \(\S+ [^()]+(?:\)|…)$/u

/** The names ServiceNow gives its own files: an update set, the records of a table that starts with `sys`, and an application in Git. */
const SERVICENOW_FILE_RE = /(?:^|\/)sys(?:_|auto_|event_|rule_)[\w-]+\.xml$/i

/**
 * Whether lines of the file at `path` are lines of an export's words: the file itself has others, so a link to it names none,
 * and nothing of it is a routine. `object`: what the evidence says that they belong to (`objectLabel`), null when it says
 * nothing. Without it (a link in an answer) an `.xml` file is told by the name that ServiceNow gives it: a file that was
 * renamed is taken for code.
 */
export const isExportedPlace = (path: string, object?: string | null): boolean =>
  /\.(?:zip|tabu\.json)$/i.test(path) || (/\.xml$/i.test(path) && (object === undefined ? SERVICENOW_FILE_RE.test(path) : OBJECT_RE.test(object ?? '')))
