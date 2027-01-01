/**
 * The protective markings that stand in a text itself: at the top and at the foot of a page, at the beginning of a paragraph, in the subject and in the
 * head of a mail. A sentence that only has the word in it ("this file is protected") is none, because a marking stands alone and in capital letters.
 */
import { classInWords, type ClassScheme, highestClass, type InformationClass } from './schemes.ts'

export interface Marking {
  class: InformationClass
  /** As it was written, without the caveats behind it, for whoever wants to know why. */
  written: string
  /** The marking is one of before October 2020, and today's rules say how it is handled. */
  isOld?: true
}

interface Reader {
  /** Each finds a marking as its first group. All of them have the flags "gm" and look at one line or one head. */
  patterns: readonly RegExp[]
  old: Readonly<Record<string, InformationClass>>
  short: Readonly<Record<string, InformationClass>>
}

const NOW = String.raw`TOP[ \t]?SECRET|SECRET|PROTECTED|OFFICIAL[ \t]?:?[ \t]?(?:Sensitive|SENSITIVE)|OFFICIAL|UNOFFICIAL`
const BEFORE = String.raw`HIGHLY[ \t]PROTECTED|CONFIDENTIAL|RESTRICTED|(?:[A-Z]{3,20}-)IN-CONFIDENCE|FOR[ \t]OFFICIAL[ \t]USE[ \t]ONLY|(?:Sensitive|SENSITIVE)[ \t]?:[ \t]?(?:Cabinet|CABINET|Legal|LEGAL|Personal|PERSONAL)`
/** What stands around a marking that is a line of its own: signs of Markdown and tables, a rule of dashes, the number of the page, and the caveats behind "//". */
const PAGE = String.raw`(?:Page[ \t])?\d{1,4}(?:[ \t]?(?:of|/)[ \t]?\d{1,4})?`
const BEFORE_IT = String.raw`^(?:${PAGE}[ \t])?[ \t>*_#|\-–—=[(]{0,12}`
const BEHIND_IT = String.raw`(?:[ \t]?//[^\r\n]{0,120})?[ \t*_#|\-–—=\])]{0,12}(?:${PAGE})?[ \t]{0,12}\r?$`

const READERS: Readonly<Record<ClassScheme, Reader>> = {
  pspf: {
    patterns: [
      new RegExp(`${BEFORE_IT}(${NOW}|${BEFORE})${BEHIND_IT}`, 'gm'),
      // the subject of a mail: "The plan [SEC=PROTECTED, CAVEAT=SH:CABINET]", and its head: "X-Protective-Marking: VER=2025.1, NS=gov.au, SEC=PROTECTED"
      /\[\s?SEC\s?=\s?([A-Za-z][A-Za-z :-]{2,30}?)\s?[,\]]/gm,
      /^X-Protective-Marking:[^\r\n]{0,200}(?:\r?\n[ \t][^\r\n]{0,200}){0,4}?\bSEC\s?=\s?([A-Za-z][A-Za-z :-]{2,30}?)\s*(?:,|\r?$)/gim,
      // a paragraph: "(P) The plan for the north." and "(OFFICIAL: Sensitive) The names."
      new RegExp(String.raw`^[ \t>*_-]{0,6}\((${NOW}|TS|S|P|O:S)\)[ \t]+(?=["'“‘]?[\p{Lu}\p{N}]\S*(?:[ \t]+\S+){2})`, 'gmu'),
    ],
    short: { TS: 'top-secret', S: 'secret', P: 'protected', 'O:S': 'official-sensitive' },
    // PSPF Guidelines, release 2026, 9.9: CONFIDENTIAL has no class of today, and whoever reads it needs the clearance for SECRET
    old: { highlyprotected: 'secret', confidential: 'secret', restricted: 'official-sensitive', inconfidence: 'official-sensitive', forofficialuseonly: 'official-sensitive', sensitive: 'official-sensitive', cabinet: 'protected' },
  },
}

function markingOf(written: string, scheme: ClassScheme): Marking | null {
  const { short, old } = READERS[scheme]
  const now = short[written] ?? classInWords(written, scheme)
  if (now) return { class: now, written }
  const plain = written.toLowerCase().replace(/[^a-z:-]+/g, '')
  const before = plain.endsWith('in-confidence') ? old.inconfidence : plain.startsWith('sensitive:') ? (plain.endsWith('cabinet') ? old.cabinet : old.sensitive) : old[plain]
  return before ? { class: before, written, isOld: true } : null
}

/** The highest marking in a text. Null: there is none. */
export function markingIn(text: string, scheme: ClassScheme): Marking | null {
  let highest: Marking | null = null
  for (const pattern of READERS[scheme].patterns) {
    for (const [, written] of text.matchAll(pattern)) {
      const found = markingOf(written!.trim(), scheme)
      if (found && (highest === null || (found.class !== highest.class && highestClass([found.class, highest.class]) === found.class))) highest = found
    }
  }
  return highest
}

/** The names under which systems and heads of documents keep a class: "classification", "security_classification", "Protective Marking". */
const FIELD = /^(?:x[-_ ]?)?(?:(?:security|protective|information)[-_ ]?)?(?:classification|marking)$/i

/**
 * The highest marking in the texts of a value, and in fields that are named for it, as a system or the head of a document has them: `classification: protected`. `class`
 * can mean anything, so there only the name as a marking counts: `class: PROTECTED`. Null: there is none.
 */
export function markingInValue(value: unknown, scheme: ClassScheme): Marking | null {
  let highest: Marking | null = null
  const take = (found: Marking | null): void => {
    if (found && (highest === null || (found.class !== highest.class && highestClass([found.class, highest.class]) === found.class))) highest = found
  }
  const open: Array<{ value: unknown; name: string | null }> = [{ value, name: null }]
  for (let one = open.pop(); one; one = open.pop()) {
    if (typeof one.value === 'string') {
      if (one.name !== null && (FIELD.test(one.name) || (/^class$/i.test(one.name) && one.value === one.value.toUpperCase()))) take(markingOf(one.value.trim(), scheme))
      if (mayHaveMarking(one.value)) take(markingIn(one.value, scheme))
    } else if (Array.isArray(one.value)) for (const entry of one.value as unknown[]) open.push({ value: entry, name: one.name })
    else if (typeof one.value === 'object' && one.value !== null) for (const [name, inner] of Object.entries(one.value)) open.push({ value: inner, name })
  }
  return highest
}

/** Whether a text can have a marking at all. It is quick, and looks at every text of an area. */
export const mayHaveMarking = (text: string): boolean => /SECRET|PROTECTED|OFFICIAL|CONFIDEN|RESTRICTED|SENSITIVE|Sensitive|SEC ?=|Protective-Marking|\((?:TS|S|P|O:S)\)/i.test(text)
