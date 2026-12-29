/**
 * The scripted model plays the help desk of the app store (packages/agent-spec/ready/help-desk), in English and German: it looks into the guides and says in which one it stands,
 * offers a ticket or a new device, and orders it once the person says yes. A few rules, as for the other agents of `made-up-agents.ts`: it knows nothing by itself.
 */
import type { FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

/** What it hears: what the person has said until now, its own answers to the messages before the last, and what its tools have answered to the last one. */
export interface DeskTalk {
  said: readonly string[]
  before: readonly string[]
  answers: readonly string[]
}
export interface DeskTools {
  guides: string
  ticket: string
  open: string
  order: string
}

const GERMAN = /[äöüß]|\b(ist|der|die|das|und|wie|bitte|ich|mein|meine|wir|nicht|ja|nein|von|zu)\b/i
const YES = /^\W*(yes|yes please|please do|ok|okay|sure|do it|go ahead|ja|ja bitte|gern|gerne|bitte|mach das|machen sie das)\b/i
const NO = /^\W*(no|no thanks|nein|lieber nicht)\b/i
const GREETING = /^\W*(hello|hi|hey|good (morning|afternoon|evening)|hallo|guten (tag|morgen|abend)|moin)\b[^?]{0,20}$/i
const NUMBER = /\b(INC|REQ)\d{4,}\b/i
const WANTS_TICKET = /\bticket\b/i
const WANTS_DEVICE = /\b(order|send me|need|bestell\w*|brauche)\b[^.?!]*\b(new|another|neue\w*|ander\w*)\b/i
const IS_LOST = /\b(lost|stolen|verloren|gestohlen|geklaut|weg)\b/i
const IS_BROKEN = /\b(broken|not work\w*|does ?n.t work|does nothing|stuck|flicker\w*|kaputt|defekt|geht nicht|funktioniert nicht|klemmt)\b/i
const DEVICES: ReadonlyArray<[string, RegExp]> = [['laptop', /laptop|notebook|computer|rechner/i], ['phone', /phone|handy|telefon/i], ['screen', /screen|monitor|bildschirm/i]]
const CATEGORIES: ReadonlyArray<[string, RegExp]> = [['network', /network|vpn|wifi|wlan|netz/i], ['hardware', /printer|laptop|screen|phone|drucker|bildschirm|handy|monitor/i], ['software', /program|password|mail|programm|passwort/i]]
const OFFERS_TICKET = /shall i open a ticket|soll ich ein ticket/i
const OFFERS_DEVICE = /shall i order|soll ich .*bestellen/i

const signIn = (text: string): string => /\[source \d+\]/.exec(text)?.[0] ?? ''
/** One line, without the head of Markdown. */
const flat = (text: string): string => text.replace(/^#.*$/gm, '').replace(/\s+/g, ' ').trim()

export function playHelpDeskOfStore({ said, before, answers }: DeskTalk, tools: DeskTools, dataIn: (text: string) => unknown[]): FakeTurn {
  const last = said.at(-1) ?? ''
  const isGerman = GERMAN.test(last)
  const say = (english: string, german: string): FakeTurn => ({ content: isGerman ? german : english })
  const call = (name: string, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: values }] })
  const refused = (answer: string): boolean => /nothing happened|refused|was not/i.test(answer)
  const rowIn = (answer: string): Record<string, string> => (dataIn(answer).find((one) => typeof one === 'object' && one !== null && 'number' in one) as Record<string, string> | undefined) ?? {}
  // what it is about: the newest message that is more than a yes
  const matter = said.findLast((words) => !YES.test(words) && !NO.test(words) && !GREETING.test(words)) ?? last
  const offered = before.at(-1) ?? ''
  const device = DEVICES.find(([, one]) => one.test(last))?.[0] ?? DEVICES.find(([, one]) => one.test(matter))?.[0]
  const [answer] = answers

  if (GREETING.test(last)) return say('Hello. What can I help you with?', 'Guten Tag. Wobei kann ich Ihnen helfen?')
  if (NO.test(last)) return say('All right, then I do nothing.', 'Gut, dann mache ich nichts.')

  const number = NUMBER.exec(last)?.[0].toUpperCase()
  if (number) {
    if (answer === undefined) return call(tools.ticket, { number })
    const { title, state } = rowIn(answer)
    return state ? say(`Your ticket ${number}, "${title}", is: ${state} ${signIn(answer)}`, `Ihr Ticket ${number}, „${title}“, ist: ${state} ${signIn(answer)}`) : say(`I cannot find a ticket ${number}.`, `Ein Ticket ${number} finde ich nicht.`)
  }

  if (device && ((YES.test(last) && OFFERS_DEVICE.test(offered)) || WANTS_DEVICE.test(last))) {
    if (answer === undefined) {
      const person = /\b(?:i am|my name is|ich bin|ich heiße) ((?:[A-ZÄÖÜ][\p{L}-]+ ?){1,3})/iu.exec(said.join('\n'))?.[1]?.trim()
      return call(tools.order, { device, person: person ?? 'the person of this conversation', why: matter.slice(0, 900) })
    }
    const order = rowIn(answer).number
    if (refused(answer) || order === undefined) return say('Nothing was ordered, because nobody agreed to it.', 'Es wurde nichts bestellt, weil niemand zugestimmt hat.')
    return say(`The IT lead has agreed. The new ${device} is ordered: ${order}.`, `Die Leitung der IT hat zugestimmt. Das neue Gerät ist bestellt: ${order}.`)
  }

  if ((YES.test(last) && OFFERS_TICKET.test(offered)) || (WANTS_TICKET.test(last) && !last.includes('?'))) {
    if (answer === undefined) return call(tools.open, { title: flat(matter).slice(0, 120), text: flat(said.filter((words) => !YES.test(words)).join(' ')).slice(0, 2_000), category: CATEGORIES.find(([, one]) => one.test(matter))?.[0] ?? 'inquiry' })
    const ticket = rowIn(answer).number
    if (refused(answer) || ticket === undefined) return say('No ticket was opened.', 'Es wurde kein Ticket geöffnet.')
    return say(`Your ticket is open: ${ticket}. Somebody of the IT service looks at it.`, `Ihr Ticket ist offen: ${ticket}. Jemand aus der IT sieht es sich an.`)
  }

  if (answer === undefined) return call(tools.guides, { question: last.slice(0, 500) })
  const [part] = (dataIn(answer).find((one) => Array.isArray(one)) as Array<{ title: string; text: string }> | undefined) ?? []
  if (!part) return say('The guides say nothing about this. Shall I open a ticket for you?', 'Dazu steht nichts in den Anleitungen. Soll ich ein Ticket für Sie öffnen?')
  const more = IS_LOST.test(last) && device
    ? [`Shall I order a new ${device} for you? The IT lead has to agree.`, 'Soll ich ein neues Gerät für Sie bestellen? Die Leitung der IT muss zustimmen.']
    : IS_BROKEN.test(last) ? ['Shall I open a ticket for you?', 'Soll ich ein Ticket für Sie öffnen?'] : []
  const text = flat(part.text)
  return say([`The guide "${part.title}" says: ${text} ${signIn(answer)}`, more[0]].filter(Boolean).join('\n\n'), [`In der Anleitung „${part.title}“ steht: ${text} ${signIn(answer)}`, more[1]].filter(Boolean).join('\n\n'))
}
