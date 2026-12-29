/**
 * What makes two alarms the same one (BTN-4). The sender's own mark counts where it has one (Alertmanager and Grafana:
 * `fingerprint`; Sentry: the issue or the rule; Datadog: the monitor and its scope; PagerDuty: a key somebody chose; our own
 * form: `same`). Without one it is the name, the service, the environment and the kind, without the numbers and the times in
 * them: "38 timeouts in 10 minutes" and "52 timeouts in 10 minutes" are one alarm.
 *
 * Two different alarms joined into one hide a problem, two items for the same one only cost a look. So a number stays
 * wherever it may be a name: in a word (`web-01`, `eu-west-1`, `p99`), behind a word that numbers things (`shard 3`,
 * `HTTP 503`, `port 5432`), at the end behind one thing (`Probe 7`, `Fridge 12: too warm`), a status code before its noun
 * (`503 errors`), and in an address or a version (`10.0.0.5`, `2.4.1`).
 *
 * The result is a SHA-256 of the tool and these words, made before anything in them is hidden, so that two servers stay two.
 */
import { createHash } from 'node:crypto'
import type { AlarmTool } from '@nexgile/platform-client'
import type { Alarm } from './read.ts'

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*'
const TIMES = new RegExp(
  [
    String.raw`\d{4}-\d\d-\d\d(?:[t ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?)?(?:\s?(?:z|utc|gmt|[+-]\d\d:?\d\d))?`,
    String.raw`\d{1,2}[./]\d{1,2}[./]\d{4}`,
    String.raw`(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:\d{1,2}\s+${MONTH}|${MONTH}\s+\d{1,2}),?(?:\s+\d{4})?`,
    String.raw`\d{1,2}:\d\d(?::\d\d(?:[.,]\d+)?)?(?:\s?[ap]m)?(?:\s?(?:z|utc|gmt|[a-z]{2,4}t))?`,
  ].map((p) => `(?<![\\w.:-])(?:${p})(?![\\w:-])`).join('|'),
  'g',
)
/** Ids that a machine makes up for one request, one run or one incident. */
const MADE_UP = /(?<![\w-])(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{12,64})(?![\w-])/g

/** Words behind which a number is a name, not a count. */
const NUMBERED = new Set(
  ('http https status code error exit signal port shard partition node zone region replica server host instance db database cluster rack cpu core gpu disk drive volume tier level step stage ' +
    'line lane channel sensor store shop site unit building floor room gate terminal machine printer camera device tenant customer account queue topic stream pod container slot page version release ' +
    'v tls ssl ipv plan phase group team system plant warehouse till pump robot station flight route table bus broker ring block').split(' '),
)
/** Behind these a small number is a name (`worker 3`) and a long one is this one run (`job 48213`). */
const NUMBERED_WHEN_SMALL = new Set('job worker thread process task batch'.split(' '))
/**
 * A small number at the end, or before a sign, is the name of the one thing before it (`Probe 7`), unless that is a quantity
 * (`Queue length 250`), more than one (`Errors 52`) or no thing at all (`Load above 14`).
 */
const AT_THE_END = /^\s*(?:$|[,;|()[\]–—:]|-\s)/
const NO_THING = new Set(
  ('at above over below under than by to of in on for from after before since until per with and or is was are be has had now only just about around nearly almost reached hit crossed passed max min limit threshold ' +
    'count total sum amount number value average mean median latency delay lag length size depth age load usage use rate ratio percent score speed temperature temp memory ram traffic backlog duration time uptime downtime ' +
    'response pressure humidity voltage power capacity volume weight balance stock demand').split(' '),
)
const isOneThing = (word: string): boolean => word.length > 1 && !NO_THING.has(word) && (!word.endsWith('s') || /(?:ss|us|is)$/.test(word))

const STATUS = /^[45]\d\d$/
/** What stands behind a status code that is a name: `503 errors`, `404 not found`. */
const AFTER_STATUS = /^\s*(?:errors?|responses?|status|statuses|bad|internal|service|gateway|not|unauthorized|forbidden|too many|unprocessable)\b/

const NUMBER = /(?<![\w.,#-]|\d)[#~<>=≥≤+-]{0,8}\d+(?:[.,]\d+)*(?:\s*\/\s*\d+)?(?:\s?(?:%|‰|°c?|ms|msecs?|millis(?:econds?)?|µs|us|ns|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|weeks?|b|bytes?|k|kb|kib|mb|mib|gb|gib|tb|tib|kbps|mbps|gbps|rps|qps|req\/s|x)(?![\w-]))?(?![\w-])/g

/** `text` in small letters without its counts, times and made-up ids: what stays the same when the same alarm comes again. */
export function withoutNumbers(text: string): string {
  const plain = text.normalize('NFKC').toLowerCase().replace(TIMES, ' ').replace(MADE_UP, ' ')
  const kept = plain.replace(NUMBER, (found, at: number) => {
    const digits = found.replace(/^[#~<>=≥≤+-]*/, '')
    // an address or a version, not a quantity
    if (/^\d+(?:\.\d+){2,}$/.test(digits)) return found
    const isBare = /^\d+$/.test(digits)
    const near = plain.slice(Math.max(0, at - 60), at)
    const before = /(?<![a-z])([a-z]+)[\s:#=_]*$/.exec(near)?.[1]
    if (isBare && before && (NUMBERED.has(before) || (digits.length <= 2 && NUMBERED_WHEN_SMALL.has(before)))) return found
    const thing = /(?<![a-z])([a-z]+)[ #]+$/.exec(near)?.[1]
    if (/^\d{1,3}$/.test(found.replace(/^#/, '')) && thing && isOneThing(thing) && AT_THE_END.test(plain.slice(at + found.length))) return found
    if (STATUS.test(digits) && AFTER_STATUS.test(plain.slice(at + found.length))) return found
    return ' '
  })
  return kept.replace(/[^\p{L}\p{N}./:%-]+/gu, ' ').replace(/(?<![\p{L}\p{N}])[./:%-]+|[./:%-]+(?![\p{L}\p{N}])/gu, ' ').replace(/\s+/g, ' ').trim()
}

const part = (value: string | null): string => (value ? withoutNumbers(value) || value.toLowerCase().trim() : '')

/** The mark of an alarm: the same for the same one, within one tool. */
export function sameAlarm(tool: AlarmTool, a: Alarm): string {
  const words = a.ownId
    ? ['own', a.ownId]
    : ['words', part(a.name ?? a.summary ?? a.text), part(a.service), part(a.environment), part(a.kind), ...(a.name ? [] : a.labels.map(([k, v]) => `${k.toLowerCase()}=${part(v)}`).sort())]
  return createHash('sha256').update(JSON.stringify([tool, ...words])).digest('hex')
}
