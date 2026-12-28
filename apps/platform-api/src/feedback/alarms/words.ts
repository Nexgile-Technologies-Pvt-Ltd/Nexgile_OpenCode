/** The words of an alarm as feedback (BTN-4): the item's title and text, made of what hide.ts lets through. */
import { cutTo, FEEDBACK_LIMITS } from '@nexgile/platform-client'
import { hideIn, labelLine, safeLink } from './hide.ts'
import type { Alarm } from './read.ts'

export const NAMELESS = 'Alarm without a name'
export const MANY = 'Many alarms at once'

export const ALARM_WORDS = { nameChars: 200, titleChars: FEEDBACK_LIMITS.titleChars, textChars: 4000, labels: 30, labelChars: 200, severityChars: 40 } as const

/** What is kept of an alarm: nothing in it names a server, a person or a credential. */
export interface AlarmWords {
  title: string
  body: string
  /** The words of this one time, which the item shows beside the first ones when they changed. */
  text: string | null
  name: string | null
  service: string | null
  environment: string | null
  severity: string | null
  link: string | null
}

const line = (value: string | null, max: number): string | null => (value && cutTo(hideIn(value).replace(/\s+/g, ' ').trim(), max)) || null
/** Small letters and digits only, to see whether one text names another. */
const bare = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

export function titleOf(service: string | null, summary: string | null, name: string | null): string {
  const words = summary ?? name
  if (!words) return cutTo(service ? `${service}: alarm without a name` : NAMELESS, ALARM_WORDS.titleChars)
  return cutTo(service && !bare(words).includes(bare(service)) ? `${service}: ${words}` : words, ALARM_WORDS.titleChars)
}

export function wordsOf(a: Alarm): AlarmWords {
  const name = line(a.name, ALARM_WORDS.nameChars)
  const service = line(a.service, ALARM_WORDS.nameChars)
  const environment = line(a.environment, ALARM_WORDS.nameChars)
  const severity = line(a.severity, ALARM_WORDS.severityChars)
  const text = a.text ? cutTo(hideIn(a.text).trim(), ALARM_WORDS.textChars) || null : null
  // an alarm with a text and no other words is called by the text's first line
  const summary = line(a.summary, ALARM_WORDS.titleChars) ?? (name ? null : line(text?.split('\n').find((l) => l.trim()) ?? null, ALARM_WORDS.titleChars))
  const title = titleOf(service, summary, name)
  const facts = [
    ...(name && !title.includes(name) ? [`alarm: ${name}`] : []),
    ...(service ? [`service: ${service}`] : []),
    ...(environment ? [`environment: ${environment}`] : []),
    ...(severity ? [`severity: ${severity}`] : []),
  ]
  const labels = a.labels.slice(0, ALARM_WORDS.labels).map(([k, v]) => {
    const l = labelLine(k, v, ALARM_WORDS.labelChars)
    return `${l.key}: ${l.value}`
  })
  const more = a.labels.length - labels.length
  const parts = [
    summary && summary !== title ? summary : null,
    text && text !== summary ? text : null,
    [...facts, ...labels, ...(more > 0 ? [`and ${more} more labels`] : [])].join('\n'),
  ].filter(Boolean)
  return { title, body: cutTo(parts.join('\n\n') || title, FEEDBACK_LIMITS.bodyChars), text, name, service, environment, severity, link: safeLink(a.link) }
}
