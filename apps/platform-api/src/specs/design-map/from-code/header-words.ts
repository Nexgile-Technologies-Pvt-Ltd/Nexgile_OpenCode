/**
 * QAL-2, for "Update from the code": what the comment at the head of a program or a job of a mainframe says that it is for. A name of
 * eight letters says that to nobody else, and the people who wrote it often said it there. In this order:
 *
 * 1. a line that names itself: `FUNCTION: ...`, `PURPOSE - ...`, `DESCRIPTION. ...`, the paragraph `REMARKS.` of COBOL;
 * 2. the words after its own name: `CLMB010 - DAILY EDIT OF CLAIMS`;
 * 3. the first line of the comment that is a few plain words, when nothing speaks against it.
 *
 * Rather nothing than something wrong: who wrote it and when, a list of changes, a licence, and code that was put in a comment say nothing of
 * what it is for. Pure, and it reads only the beginning of a file.
 */
import { sentenceLength, shortened } from '../facts.ts'

/** Lines of a file that are its head. */
export const HEAD_LINES = 120
/** Characters of a comment's line that count. */
const LINE_CHARS = 200
export const PURPOSE_CHARS = 110
/** A line that names nothing is taken for what it says: of this many words. */
const PLAIN_WORDS = { least: 3, most: 20 } as const

export type HeadLanguage = 'COBOL' | 'PL/I' | 'JCL'

const LABEL = /^(?:(?:program|pgm|job|module|system|main)\s+)?(?:function|purpose|description|descr?|abstract|synopsis|title|objective|remarks|overview|zweck|funktion|beschreibung|aufgabe|objet|fonction|but)\s{0,20}(?:[:.=]+|-+>?(?=\s|$))\s{0,40}(.*)$/i
/** Another thing that is said with its name: `AUTHOR: ...`, `INPUT FILES. ...`. */
const OTHER = /^[\p{L}\d#@$][\p{L}\d#@$ /&.-]{0,28}(?:\s{0,20}:|\.{2,})/u
const NAMING = /^(?:(?:program|pgm|job|module|member|source|procedure|proc)(?:[ -]?(?:id|name))?|name|titel?)\s{0,20}[:.=-]*\s{0,20}/i
/** `CLMB010 - DAILY EDIT`, `CLMB010   DAILY EDIT`; "Rates of the day" names nothing. */
const NAME_AND_WORDS = /^([\p{L}\d@#$_-]{1,30}?)(?:\s{0,20}[-:=.,;]+\s{0,40}|\s{2,40})(\S.*)$/u
/** Who, when, the licence, the changes: words about the file and not about what it does. */
const ABOUT_THE_FILE =
  /\b(copyright|\(c\)|licen[sc]e[ds]?|proprietary|confidential|all rights|property of|author|written|created|modified|modifications?|changed?|changes|changelog|history|revisions?|version|vers|release|maintained|maintenance|maint|programmer|installation|date|copybooks?|compiled?|see also|warning|do not|todo|fixme)\b/i
const DAY = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b|\b(19|20)\d{2}\b/
/** Code that somebody put in a comment, and an address of a person. */
const IS_CODE = /=|\w@\w|\b(PIC|PICTURE|COPY|MOVE|PERFORM|EXEC|DSN|DISP|CALL|SELECT|ASSIGN|END-IF|DIVISION|SECTION|PROC|INCLUDE|DCL|SYSOUT|USING)\b|^\/\/|^\s*\d{2}\s+[A-Z]/

interface HeadLine {
  text: string
  /** How far its first word stands from the left: what goes on with the line before stands further in than the word that names it. */
  indent: number
}
/** Without the signs around it; a line without words has an empty text. */
function bare(raw: string): HeadLine {
  const start = /^[\s*/|#+!>-]*/.exec(raw)![0].length
  return { text: raw.slice(start).replace(/(?<![\s*/|#+!-])[\s*/|#+!-]+$/, '').replaceAll('\t', '  '), indent: start }
}

/** The lines of the comment at the head of a file; null where something else stands. */
function headOf(language: HeadLanguage, lines: readonly string[]): Array<HeadLine | null> {
  const head = lines.slice(0, HEAD_LINES).map((l) => l.slice(0, LINE_CHARS))
  if (language === 'JCL') {
    // what stands before a step is about that step
    const step = head.findIndex((l) => /^\/\/\S*\s+EXEC\b/i.test(l) && !l.startsWith('//*'))
    return (step < 0 ? head : head.slice(0, step)).map((l) => (l.startsWith('//*') ? bare(l.slice(3, 72)) : null))
  }
  const out: Array<HeadLine | null> = []
  if (language === 'PL/I') {
    let isInside = false
    for (const l of head) {
      const from = isInside ? 0 : l.indexOf('/*')
      if (from < 0) {
        out.push(null)
        continue
      }
      const end = l.indexOf('*/', isInside ? 0 : from + 2)
      out.push(bare(l.slice(isInside ? 0 : from + 2, end < 0 ? undefined : end)))
      isInside = end < 0
    }
    return out
  }
  let isRemark = false
  for (const l of head) {
    // the first six columns number the lines, as those from 73 on do
    const text = /^.{6}[ *\/dD-]/.test(l) ? l.slice(6, 72) : l
    const isComment = /^\s*\*|^\//.test(text)
    if (!isComment && /\bPROCEDURE\s+DIVISION\b/i.test(text)) break
    const remark = isComment ? null : /^\s{0,20}REMARKS\s?\.(.*)$/i.exec(text)
    if (isComment) out.push(bare(text))
    else if (remark) out.push({ text: `REMARKS. ${bare(remark[1]!).text}`.trim(), indent: 0 })
    else out.push(isRemark && /^\s{4,}\S/.test(text) ? bare(text) : null)
    isRemark = remark !== null || (isRemark && (isComment || /^\s{4,}\S/.test(text)))
  }
  return out
}

/** Words that stay in capital letters. */
const CAPITALS = new Set(
  'ACH AP API AR ASCII ATM BMP CICS CSV DDL DL/I EBCDIC EDI EFT EOD EOM EOY ESDS EUR FAX FTP GBP GDG GL HR IBM ID IMS IRS ISO JCL KSDS KYC MQ MVS PDF PIN PL/I QSAM RACF SEPA SFTP SLA SMS SQL SSN SWIFT TSO UK URL US USA USD VAT VSAM XML ZIP'.split(' '),
)
/** `DAILY EDIT OF CLAIMS (DB2)` as people write it. What is not all in capital letters stays as it is. */
function asWritten(text: string): string {
  if (/\p{Ll}/u.test(text)) return /^\p{Ll}+\s/u.test(text) ? text[0]!.toUpperCase() + text.slice(1) : text
  const said = text.replace(/[^\s,;()"]+/g, (word) => (CAPITALS.has(word.replace(/(?<![.:!?])[.:!?]+$/, '')) || /[\d@#$]/.test(word) || /\w\.\w/.test(word) ? word : word.toLowerCase()))
  return said[0]!.toUpperCase() + said.slice(1)
}

const wordsOf = (text: string): string[] => text.match(/\p{L}{2,}/gu) ?? []

/** What a program or job is for, in a few words of its own head; null when it does not say. `names`: what it is called. */
export function purposeOf(language: HeadLanguage, lines: readonly string[], names: readonly string[]): string | null {
  const head = headOf(language, lines)
  const own = new Set(names.map((n) => n.toUpperCase()))
  const said = (all: string): string | null => {
    const text = all.replace(/\s+/g, ' ')
    const sentence = text.slice(0, sentenceLength(text)).trim()
    if (wordsOf(sentence).length < 2 || IS_CODE.test(sentence)) return null
    return shortened(asWritten(sentence), PURPOSE_CHARS).replace(/(?<![\s.,;:-])[\s.,;:-]+$/, '')
  }
  /** `first`, the text of the line `at`, with the lines that go on with it. */
  const from = (at: number, first: string, goesOn: (next: HeadLine) => boolean): string | null => {
    const parts = first === '' ? [] : [first]
    for (const next of head.slice(at + 1, at + 6)) {
      if (next === null || (parts.length > 0 && (next.text === '' || /[.!?]$/.test(parts.at(-1)!) || parts.join(' ').length > PURPOSE_CHARS || !goesOn(next)))) break
      if (OTHER.test(next.text) || LABEL.test(next.text)) break
      if (next.text !== '') parts.push(next.text)
    }
    return said(parts.join(' '))
  }

  for (const [i, line] of head.entries()) {
    const label = line === null ? null : LABEL.exec(line.text)
    const found = label && from(i, label[1]!.trim(), (next) => next.indent > line!.indent)
    if (found) return found
  }
  for (const line of head) {
    if (!line) continue
    const [, name = '', rest = ''] = NAME_AND_WORDS.exec(line.text.replace(NAMING, '')) ?? []
    if (!own.has(name.toUpperCase())) continue
    const found = OTHER.test(rest) || ABOUT_THE_FILE.test(rest) || DAY.test(rest) ? null : said(rest)
    if (found) return found
  }
  const isName = (text: string) => own.has(text.replace(NAMING, '').toUpperCase().replace(/(?<![.\s])[.\s]+$/, ''))
  // of a job, only what stands above it: below, it can be about its first step
  const job = language === 'JCL' ? lines.findIndex((l) => /^\/\/\S+\s+(JOB|PROC)\b/i.test(l) && !l.startsWith('//*')) : head.length
  const at = head.findIndex((line, i) => i < job && line !== null && wordsOf(line.text).length > 0 && !isName(line.text))
  const text = head[at]?.text ?? ''
  const count = wordsOf(text).length
  if (count < PLAIN_WORDS.least || count > PLAIN_WORDS.most || OTHER.test(text) || ABOUT_THE_FILE.test(text) || DAY.test(text)) return null
  // the name of another one, and what that is for
  if (/^\S*\d\S*$/.test(NAME_AND_WORDS.exec(text)?.[1] ?? '')) return null
  return from(at, text, () => /^this\s/i.test(text))
}
