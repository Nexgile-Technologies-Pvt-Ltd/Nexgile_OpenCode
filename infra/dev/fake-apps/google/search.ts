/**
 * The search of the made-up Gmail (BAS-3, #1982): https://support.google.com/mail/answer/7190 with the differences of
 * https://developers.google.com/workspace/gmail/api/guides/filtering
 *
 * An operator that Gmail does not know is looked for as a word, as Gmail does. What this one leaves out stands in the guide.
 */
import { momentOf } from '../clock.ts'

export interface Searchable {
  from: string
  to: string
  cc: string
  bcc: string
  subject: string
  text: string
  /** Names of the files. */
  files: readonly string[]
  /** Ids of labels, and the names of those that a person made. */
  labels: readonly string[]
  list: string
  messageId: string
  date: number
  size: number
}
type Test = (mail: Searchable, me: string) => boolean

const DAY = 86_400_000
const wordsIn = (text: string): string[] => text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+(?:[.'][\p{L}\p{N}]+)*/gu) ?? []
/** The words one after another, whole ones: `invoice` does not find `invoices`. */
function holds(text: string, asked: string): boolean {
  const [words, looked] = [wordsIn(text), wordsIn(asked)]
  if (looked.length === 0) return true
  return words.some((_, i) => looked.every((word, j) => words[i + j] === word))
}
const address = (text: string, asked: string, me: string) => (asked.toLowerCase() === 'me' ? text.toLowerCase().includes(me) : asked.includes('@') ? text.toLowerCase().includes(asked.toLowerCase()) : holds(text, asked))
/** "All dates used in the search query are interpreted as midnight on that date in the PST timezone", or seconds. */
function dayOf(text: string): number | null {
  if (/^\d{9,}$/.test(text)) return Number(text) * 1000
  const found = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(text)
  const turned = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text)
  const [year, month, day] = found ? [found[1], found[2], found[3]] : turned ? [turned[3], turned[1], turned[2]] : []
  return year ? momentOf(Date.UTC(Number(year), Number(month) - 1, Number(day)), 'America/Los_Angeles') : null
}
const labelNamed = (label: string) => label.toLowerCase().replace(/[\s/]+/g, '-')
const sizeIn = (text: string): number => Number.parseInt(text, 10) * ({ k: 1024, m: 1024 * 1024 }[/([km])b?$/i.exec(text)?.[1]?.toLowerCase() ?? ''] ?? 1)

export function searchOf(query: string, now: number): { test: Test; anywhere: boolean } {
  let anywhere = false
  const tokens = query.match(/[({})]|-(?=[({\w"])|(?:[a-z_]+:)?"[^"]*"|(?:[^\s(){}"])+/gi) ?? []
  let at = 0

  function operator(name: string, value: string): Test | null {
    switch (name) {
      case 'from': return (m, me) => address(m.from, value, me)
      case 'to': return (m, me) => address(`${m.to}, ${m.cc}, ${m.bcc}`, value, me)
      case 'cc': return (m, me) => address(m.cc, value, me)
      case 'bcc': return (m, me) => address(m.bcc, value, me)
      case 'subject': return m => holds(m.subject, value)
      case 'list': return m => m.list.toLowerCase().includes(value.toLowerCase())
      case 'filename': return m => m.files.some(f => f.toLowerCase() === value.toLowerCase() || f.toLowerCase().endsWith(`.${value.toLowerCase().replace(/^\./, '')}`) || holds(f, value))
      case 'rfc822msgid': return m => m.messageId.replace(/[<>]/g, '') === value.replace(/[<>]/g, '')
      case 'has':
        if (value.toLowerCase() === 'attachment') return m => m.files.length > 0
        if (/^(youtube|drive|document|spreadsheet|presentation)$/i.test(value)) return m => ({ youtube: /youtube\.com|youtu\.be/, drive: /drive\.google\.com/, document: /docs\.google\.com\/document/, spreadsheet: /docs\.google\.com\/spreadsheets/, presentation: /docs\.google\.com\/presentation/ })[value.toLowerCase() as 'drive'].test(m.text)
        if (/^(no)?userlabels$/i.test(value)) return m => m.labels.some(l => !/^[A-Z_]+$/.test(l)) !== /^no/i.test(value)
        return null
      case 'in':
      case 'label':
      case 'is':
      case 'category': {
        const asked = labelNamed(name === 'category' ? `category_${value === 'primary' ? 'personal' : value}` : value)
        if (['anywhere', 'trash', 'spam'].includes(asked)) anywhere = true
        if (asked === 'anywhere') return () => true
        if (asked === 'read') return m => !m.labels.includes('UNREAD')
        const known = { drafts: 'draft', sentmail: 'sent' }[asked] ?? asked
        return m => m.labels.some(l => labelNamed(l) === known)
      }
      case 'after':
      case 'newer':
      case 'before':
      case 'older': {
        const day = dayOf(value)
        return day === null ? null : name === 'after' || name === 'newer' ? m => m.date >= day : m => m.date < day
      }
      case 'older_than':
      case 'newer_than': {
        const found = /^(\d+)([hdmy])$/i.exec(value)
        if (!found) return null
        const since = now - Number(found[1]) * { h: DAY / 24, d: DAY, m: 30 * DAY, y: 365 * DAY }[found[2]!.toLowerCase() as 'd']
        return name === 'newer_than' ? m => m.date >= since : m => m.date < since
      }
      case 'size':
      case 'larger': return m => m.size > sizeIn(value)
      case 'smaller': return m => m.size < sizeIn(value)
      default: return null
    }
  }
  const everywhere = (asked: string): Test => m => [m.subject, m.text, m.from, m.to, m.cc, ...m.files].some(text => holds(text, asked))

  function one(): Test {
    const token = tokens[at++]!
    if (token === '-') {
      const test = one()
      return (m, me) => !test(m, me)
    }
    if (token === '(' || token === '{') {
      const test = list(token === '{')
      at++
      return test
    }
    const found = /^([a-z0-9_]+):(.*)$/is.exec(token)
    if (!found) return everywhere(token)
    let value = found[2]!.replace(/^"(.*)"$/s, '$1')
    // `subject:(dinner movie)`: each word on its own
    if (value === '' && tokens[at] === '(') {
      const inner: string[] = []
      for (at++; at < tokens.length && tokens[at] !== ')'; at++) inner.push(tokens[at]!)
      at++
      const either = inner.includes('OR')
      const tests = inner.filter(word => !/^(OR|AND)$/.test(word)).map(word => operator(found[1]!.toLowerCase(), word.replace(/^"(.*)"$/s, '$1')) ?? everywhere(word))
      return either ? (m, me) => tests.some(t => t(m, me)) : (m, me) => tests.every(t => t(m, me))
    }
    value = value.trim()
    return operator(found[1]!.toLowerCase(), value) ?? everywhere(token.replace(':', ' '))
  }
  function list(either: boolean): Test {
    /** Groups that all have to hold; within one of them, one is enough (`OR` binds closer than a blank). */
    const groups: Test[][] = []
    let joined = false
    while (at < tokens.length && tokens[at] !== ')' && tokens[at] !== '}') {
      if (/^OR$/.test(tokens[at]!)) {
        joined = groups.length > 0
        at++
        continue
      }
      if (/^AND$/.test(tokens[at]!)) {
        at++
        continue
      }
      const test = one()
      if (joined) groups.at(-1)!.push(test)
      else groups.push([test])
      joined = false
    }
    return either ? (m, me) => groups.some(g => g.some(t => t(m, me))) : (m, me) => groups.every(g => g.some(t => t(m, me)))
  }
  const tests: Test[] = []
  while (at < tokens.length) {
    tests.push(list(false))
    at++
  }
  return { test: (m, me) => tests.every(t => t(m, me)), anywhere }
}
