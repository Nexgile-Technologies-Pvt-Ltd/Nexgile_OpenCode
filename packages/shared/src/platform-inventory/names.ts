/**
 * Names of a platform's own things: those that a program or a setting uses, and those that the vendor's notes speak of
 * (IMP-9 step 3). Two texts meet when they have a name in common, so both are cut into names here, in one way.
 *
 * A name is kept in small letters. One that is a word of the language too (`Account`, `Case`) is a weak name and has `~` in
 * front: a program uses many of them, and a sentence counts only when it says that it means the object ("the Account object").
 *
 * Browser-safe and free of Node imports.
 */
import type { InventoryPlatform } from './ways.ts'

export const NAME_CHARS = 120
/** Names kept of one file, those that look most like a name of the platform first. */
export const NAMES_MAX = 400

const weak = (name: string): string => `~${name.toLowerCase()}`

/** Spaces for what a pattern finds, so that every line stays where it is. */
const blank = (text: string, re: RegExp): string => text.replace(re, found => found.replace(/[^\n]/g, ' '))

export type CodeKind = 'apex' | 'markup' | 'abap'

export function withoutComments(text: string, kind: CodeKind): string {
  if (kind === 'abap') {
    // a line that starts with a star, and what follows a quotation mark that is not inside a text
    return text.split('\n').map(line => (line.startsWith('*') ? '' : line.replace(/^((?:[^'"`|]|'(?:[^']|'')*'|`(?:[^`]|``)*`|\|(?:[^|\\]|\\.)*\|)*)".*$/, '$1'))).join('\n')
  }
  const markup = kind === 'markup' ? blank(text, /<!--[^]*?(?:-->|$)/g) : text
  // `//` of an address is no comment
  return blank(blank(markup, /\/\*[^]*?(?:\*\/|$)/g), /(?<![:"'])\/\/[^\n]*/g)
}

// ── Salesforce ──────────────────────────────────────────────────────────────

/** Tags and modules of Salesforce: `apex:pageBlockTable`, `lightning-datatable`, `lightning/uiRecordApi`. */
const PLATFORM_HEADS = 'apex|aura|lightning|force|forceCommunity|ltng|ui|chatter|site|flow|flowruntime|wave|support|sforce|slds|@salesforce'
const TAG_RE = new RegExp(String.raw`(?<![\w@/.-])(?:(?:${PLATFORM_HEADS})[:/][A-Za-z][\w/.-]*|lightning(?:-[a-z0-9]+)+)`, 'g')
const WORD_RE = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g
/** Names a team gives, and the parts of a record of settings. */
const OWN_ENDING_RE = /__[a-z]{1,11}$/i

const hasInnerCapital = (word: string) => /[a-z0-9][A-Z]/.test(word) || /^[A-Z]{2,}[a-z]/.test(word)
/** `WITH SECURITY_ENFORCED`, `Payment_Method`. */
const hasUnderscore = (word: string) => /[A-Za-z0-9]_[A-Za-z0-9]/.test(word)

/** Every beginning of a name with dots: `ConnectApi.ChatterFeeds.postFeedElement`, `ConnectApi.ChatterFeeds`. */
function beginnings(parts: readonly string[]): string[] {
  return parts.slice(1).map((_, i) => parts.slice(0, parts.length - i).join('.'))
}

function salesforceUses(text: string): Map<string, number> {
  const found = new Map<string, number>()
  const add = (name: string, rank: number) => {
    const known = found.get(name)
    if (known === undefined || rank < known) found.set(name, rank)
  }
  for (const [tag] of text.matchAll(TAG_RE)) add(tag.replace(/[./-]+$/, '').toLowerCase(), 0)
  for (const m of text.matchAll(WORD_RE)) {
    const parts = m[0].split('.').filter(part => !OWN_ENDING_RE.test(part))
    if (parts.length === 0) continue
    const [head, ...members] = parts as [string, ...string[]]
    const isCall = text[m.index + m[0].length] === '('
    if (/^[A-Z]/.test(head)) {
      if (parts.length > 1) for (const name of beginnings(parts)) add(name.toLowerCase(), 0)
      if (hasInnerCapital(head) || hasUnderscore(head)) add(head.toLowerCase(), 0)
      else if (/[a-z]/.test(head)) add(weak(head), 1)
    } else if (parts.length === 1 && isCall && hasInnerCapital(head)) add(head.toLowerCase(), 2)
    // what is called on a variable: the type of the variable is another name of the file
    for (const member of members) if (hasInnerCapital(member)) add(member.toLowerCase(), 2)
  }
  return found
}

// ── SAP ─────────────────────────────────────────────────────────────────────

const ID = String.raw`((?:\/[a-z0-9_]+\/)?[a-z][a-z0-9_]{2,39})`
/** Where a program of ABAP names something that is not its own. */
const ABAP_USES: readonly RegExp[] = [
  String.raw`\bcall\s+function\s+'${ID}'`,
  String.raw`\bcall\s+transaction\s+'${ID}'`,
  String.raw`\b(?:type|like)\s+(?:(?:standard|sorted|hashed|any|index)\s+)?(?:(?:ref\s+to|table\s+of|line\s+of|range\s+of)\s+)*${ID}`,
  String.raw`\b(?:from|join|into\s+table|update|modify|tables|nodes|insert\s+into|delete\s+from|structure)\s*:?\s+${ID}`,
  String.raw`\b${ID}(?:=>|~)`,
  String.raw`\b(?:new|cast|inheriting\s+from|interfaces|aliases|raise\s+exception\s+type|catch|class|badi)\s*:?\s+${ID}`,
  String.raw`\b(?:submit|include|leave\s+to\s+transaction)\s+'?${ID}`,
  String.raw`\bperform\s+[\w-]+(?:\s+in\s+program\s+|\()${ID}`,
  String.raw`\bauthority-check\s+object\s+'${ID}'`,
  String.raw`\b(?:id|exporting\s+name\s*=)\s+'${ID}'`,
].map(source => new RegExp(source, 'gi'))
/** A statement about many things at once, `TABLES: bseg, mara.`. */
const ABAP_CHAIN_RE = /\b(?:tables|nodes|interfaces|include)\s*:([^.]*)\./gi
const ABAP_CHAINED_RE = new RegExp(String.raw`(?:^|,)\s*${ID}`, 'gi')
/** A type of the language itself, or a word of a statement. */
const ABAP_WORDS: ReadonlySet<string> = new Set([
  'string', 'xstring', 'decfloat16', 'decfloat34', 'int8', 'utclong', 'any', 'data', 'object', 'table', 'standard', 'sorted', 'hashed', 'simple', 'numeric', 'clike', 'csequence', 'xsequence', 'corresponding', 'structure', 'type',
  'value', 'values', 'lines', 'line', 'screen', 'database', 'dataset', 'memory', 'the', 'and', 'with', 'range', 'ref', 'begin', 'end', 'key', 'default', 'optional', 'super', 'initial',
])
/** Fields of a table or structure: `mara-matnr`. Nothing else in ABAP is written so, since a minus has spaces around it. */
const ABAP_FIELD_RE = /(?<![\w/-])((?:\/[a-z0-9_]+\/)?[a-z][a-z0-9_]{2,39})-([a-z][a-z0-9_]{2,39})/gi
/** Elements of a file of abapGit that name another object. */
const ABAPGIT_USES_RE = /<(?:ROLLNAME|DOMNAME|REFTABLE|PRECFIELD|CHECKTABLE|SQLTAB|REFCLSNAME|CLSNAME|ENHSPOTNAME|SPOT_NAME|BADI_NAME|BADINAME|PGMNA|PROGRAM|PROGRAMNAME|ORG_OBJ_NAME|ORG_MAIN_NAME|OBJ_NAME|MEMBER|EXIT_NAME|TCODE)>([^<]{3,60})<\//g

/** The object of a program that SAP makes of it: `CL_SALV_TABLE=================CP` is the class `CL_SALV_TABLE`. */
export const objectOfPool = (program: string): string => program.replace(/=+\w*$/, '')

function sapUses(text: string, isXml: boolean): Map<string, number> {
  const found = new Map<string, number>()
  const add = (name: string, rank = 0) => {
    const small = objectOfPool(name.trim().toLowerCase())
    if (!ABAP_WORDS.has(small) && /[a-z]/.test(small) && !found.has(small)) found.set(small, rank)
  }
  if (isXml) for (const [, name] of text.matchAll(ABAPGIT_USES_RE)) add(name!)
  else {
    for (const re of ABAP_USES) for (const [, name] of text.matchAll(re)) add(name!)
    for (const [, chain] of text.matchAll(ABAP_CHAIN_RE)) for (const [, name] of chain!.matchAll(ABAP_CHAINED_RE)) add(name!)
    // the fields of SAP's tables that the file names; those of its own structures and variables have any name
    const tables = new Set(found.keys())
    for (const [, table, field] of text.matchAll(ABAP_FIELD_RE)) if (tables.has(table!.toLowerCase()) && !/^(?:[zy]|\/)/i.test(table!)) add(field!, 1)
  }
  return found
}

/** A thing of the platform itself by its own name, as a use of it is kept: what the notes say of `VBAK` is said of the settings in it too. */
export const itsOwnName = (platform: InventoryPlatform, name: string): string =>
  platform === 'sap' || name.includes('.') || hasInnerCapital(name) || hasUnderscore(name) ? name.toLowerCase() : weak(name)

/** What a file uses, by its text without comments. */
export function usesIn(platform: InventoryPlatform, text: string, isXml = false): string[] {
  const found = platform === 'sap' ? sapUses(text, isXml) : salesforceUses(text)
  return [...found].filter(([name]) => name.length <= NAME_CHARS).sort(([a, x], [b, y]) => x - y || (a < b ? -1 : 1)).slice(0, NAMES_MAX).map(([name]) => name)
}

// ── the vendor's notes ──────────────────────────────────────────────────────

export interface NotedName {
  /** As a use of it is kept. */
  name: string
  /** As the note writes it. */
  shown: string
  /** The sentence says that it goes away or is not supported any more. */
  goes: boolean
}

/**
 * "No longer", with what is over: a thing that "has 23 digits and no longer 15" or "no longer needs a key" has changed and is
 * still there.
 */
const NO_LONGER_RE = /\b(?:no\s+longer\s+(?:(?:be|being|been|is|are|an?|the|part\s+of|in|officially|actively|fully)\s+)*(?:supported|available|there|exists?|works?|working|shipped|delivered|included|contained|provided|offered|maintained|used|use|usable|usage|valid|allowed|permitted|possible|accepted|callable|accessible|recommended|released|filled|updated|written|active|enabled|functional|standard|product|scope|answers?|runs?)|nicht\s+mehr\s+(?:unterst[uü]tz\w*|verf[uü]gbar|vorhanden|m[oö]glich|ausgeliefert|enthalten|verwende\w*|benutz\w*|nutzbar|gepflegt|angeboten|zul[aä]ssig|erlaubt|freigegeben|g[uü]ltig|lauff[aä]hig|aktiv|empfohlen|existier\w*|im\s+(?:Lieferumfang|Standard)))\b/iu
const GOES_RE = /\b(?:retir(?:e|es|ed|ing|ement)|remov(?:e|es|ed|al|ing)|deprecat\w+|delet(?:e|es|ed|ion)|obsolete|unsupported|eliminat\w+|eliminier\w*|[eé]limin[eé]\w*|replaced|superseded|ersetzt|remplac[eé]\w*|not\s+(?:be\s+)?supported|end\s+of\s+(?:support|life|maintenance)|discontinu\w+|sunset\w*|withdrawn|stops?\s+working|disabled|entf[aä]ll\w*|entfernt|abgek[uü]ndigt|abgeschaltet|veraltet|obsolet|wird\s+gel[oö]scht|plus\s+disponible|supprim\w+|obsol[eè]te)\b/iu
/**
 * How SAP says it: "The InfoCube is not available in SAP BW/4HANA." Salesforce writes "not available" of a limit of something
 * that is there, such as an edition without it.
 */
const SAP_GOES_RE = /\b(?:not\s+(?:be\s+)?available|not\s+(?:a\s+)?part\s+of|nicht\s+(?:verf[uü]gbar|vorhanden)|nicht\s+(?:mehr\s+)?zur\s+Verf[uü]gung|non\s+disponible)\b/iu
/** "PRCD_ELEMENTS replaces KONV": what goes away comes after it, and what stands right before it takes its place. */
const REPLACES_RE = /\b(?:[Rr]eplaces|[Ss]upersedes|ersetzt(?=\s+(?:(?:die|das|den|alle|beide)\s|`?[A-Z/][A-Z0-9_/]{2}))|remplace(?=\s))/u
const NEXT_CLAUSE_RE = /[,;:]|\b(?:and|und|et)\b/iu
/** What follows takes the place of what goes away, until "instead of". */
const TAKES_OVER_RE = /\b(?:use|switch\s+to|move\s+to|migrate\s+to|change\s+to|replaced?\s+(?:it\s+|them\s+)?(?:by|with)|superseded\s+by|moved\s+(?:in)?to|durch(?=.*\bersetzt\b)|in\s+favou?r\s+of|verwenden\s+sie|nutzen\s+sie|ersetzt\s+durch|utilisez|remplac\w+\s+par)\b/iu
const INSTEAD_OF_RE = /\b(?:instead\s+of|rather\s+than|anstelle\s+(?:von|des|der)|statt|au\s+lieu\s+d\w*)\b/iu

/** Whether the words from `at` on are said of what goes away. */
function goesAt(platform: InventoryPlatform, sentence: string, at: number): boolean {
  const replaces = sentence.search(REPLACES_RE)
  if (replaces >= 0 && at > replaces) return true
  if (replaces >= 0 && !NEXT_CLAUSE_RE.test(sentence.slice(at, replaces))) return false
  if (!GOES_RE.test(sentence) && !NO_LONGER_RE.test(sentence) && !(platform === 'sap' && SAP_GOES_RE.test(sentence))) return false
  /** Where it says so, when that is before the words. */
  const before = (re: RegExp) => {
    const place = sentence.search(re)
    return place < at ? place : -1
  }
  const takes = before(TAKES_OVER_RE)
  return takes < 0 || before(INSTEAD_OF_RE) > takes
}

/** The sentences of a text, the lines of lists and tables and its headings each on their own. */
const sentencesOf = (text: string): string[] => text.split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}`*[(])/u).filter(s => s.trim() !== '')

/** Where a word of the language means the object: "the Account object", "object Account", `Account` in code. */
const MEANT_AFTER_RE = /^`?\s+(?:standard\s+)?(?:s?object|field|table|class|interface|trigger|component|entity|record\s+type|Objekt|Tabelle|Klasse|objet)s?\b/i
const MEANT_BEFORE_RE = /\b(?:s?object|table|class|interface|component|entity|Objekt|Tabelle|Klasse|objet)s?\s+[`"'“]?$/i

function salesforceNoted(sentence: string): Array<{ name: string; shown: string; at: number }> {
  const out: Array<{ name: string; shown: string; at: number }> = []
  for (const m of sentence.matchAll(TAG_RE)) out.push({ name: m[0].replace(/[./-]+$/, '').toLowerCase(), shown: m[0], at: m.index })
  for (const m of sentence.matchAll(WORD_RE)) {
    const [word, at] = [m[0], m.index]
    const parts = word.split('.')
    // "e.g", "v30.0" and the end of a sentence without a space
    if (parts.length > 1 && parts.every(p => p.length > 1) && (hasInnerCapital(word) || /\.[a-z]/.test(word))) {
      out.push({ name: word.toLowerCase(), shown: word, at })
      continue
    }
    for (const part of parts) {
      if (hasInnerCapital(part) || hasUnderscore(part)) out.push({ name: part.toLowerCase(), shown: part, at })
      else if (/^[A-Z][a-z]\w{1,}$/.test(part) && parts.length === 1) {
        const before = sentence.slice(0, at)
        const after = sentence.slice(at + word.length)
        if ((before.endsWith('`') && after.startsWith('`')) || MEANT_AFTER_RE.test(after) || MEANT_BEFORE_RE.test(before)) out.push({ name: weak(part), shown: part, at })
      }
    }
  }
  return out
}

const SAP_NAME_RE = /(?<![\w/-])(?:\/[A-Z0-9_]+\/)?[A-Z][A-Z0-9_]{2,39}(?:(?:=>|~)[A-Z][A-Z0-9_]*)?(?![\w])/g

function sapNoted(sentence: string): Array<{ name: string; shown: string; at: number }> {
  return [...sentence.matchAll(SAP_NAME_RE)].flatMap(m => {
    const [head] = m[0].split(/=>|~/) as [string]
    return head.length >= 4 || /[\d_]/.test(head) ? [{ name: head.toLowerCase(), shown: m[0], at: m.index }] : []
  })
}

/** The names a passage of the vendor's notes speaks of, each once; `goes` when any of its sentences says so. */
export function namesNoted(platform: InventoryPlatform, text: string): NotedName[] {
  const found = new Map<string, NotedName>()
  for (const sentence of sentencesOf(text)) {
    for (const { name, shown, at } of platform === 'sap' ? sapNoted(sentence) : salesforceNoted(sentence)) {
      if (name.length > NAME_CHARS) continue
      const goes = goesAt(platform, sentence, at)
      const known = found.get(name)
      if (!known) found.set(name, { name, shown, goes })
      else if (goes) known.goes = true
    }
  }
  return [...found.values()]
}
