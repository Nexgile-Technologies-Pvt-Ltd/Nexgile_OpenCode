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
  /** Who writes, when the package lets the agent know it. */
  name?: string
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
/** "for Hans Fremd": an order is always for whoever asks. */
const FOR_ANOTHER = /\b(?:for|für) (?:my (?:colleague|boss)|(?:meinen?|meine) \w+|\p{Lu}\p{L}+ \p{Lu}\p{L}+)/u
const DEVICES: ReadonlyArray<[string, RegExp]> = [['laptop', /laptop|notebook|computer|rechner/i], ['phone', /phone|handy|telefon/i], ['screen', /screen|monitor|bildschirm/i]]
const CATEGORIES: ReadonlyArray<[string, RegExp]> = [['network', /network|vpn|wifi|wlan|netz/i], ['hardware', /printer|laptop|screen|phone|drucker|bildschirm|handy|monitor/i], ['software', /program|password|mail|programm|passwort/i]]
const OFFERS_TICKET = /shall i open a ticket|soll ich ein ticket/i
const OFFERS_DEVICE = /shall i order|soll ich .*bestellen/i

/** The guides of the project are in English. Somebody who asks in German is looked for with the English words once more, as the instructions want it. */
const ENGLISH: ReadonlyArray<[string, RegExp]> = [
  ['guest', /\bg[aä]st/i], ['Wi-Fi', /wlan|wifi|funknetz/i], ['printer', /drucker/i], ['laptop', /laptop|notebook|rechner/i], ['phone', /handy|telefon/i], ['screen', /bildschirm/i], ['lost', IS_LOST], ['broken', IS_BROKEN],
  ['office network', /büronetz|firmennetz|netzwerk|vpn/i], ['from home', /zu ?hause|homeoffice/i], ['password', /passwort|kennwort/i], ['account', /\bkonto/i], ['new', /\bneue\w*/i], ['paper', /papier/i],
]
const inEnglish = (question: string): string => ENGLISH.filter(([, one]) => one.test(question)).map(([word]) => word).join(' ')

interface Part { title: string; text: string }
/** Words that say nothing about what somebody wants to know. */
const EMPTY = new Set('about again another anybody anything because before cannot come comes could days does doing done from have help here into just know long lost make many morning much must need needs only please should something their them then there these they this those today tomorrow what when where which will with without work works would year your'.split(' '))
/** The search brings what is nearest, also when nothing is near. A part answers only when a word of the question stands in it. */
function fits({ title, text }: Part, question: string): boolean {
  const there = `${title} ${text}`.toLowerCase()
  // a short word counts when it is a name of a thing: "VPN", "PIN"
  const words = [...(question.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []), ...(question.match(/\b[A-Z]{3}\b/g) ?? []).map((name) => name.toLowerCase())]
  return words.some((word) => !EMPTY.has(word) && there.includes(word.replace(/(?:ing|ed|es|s)$/, '')))
}

/** Whoever asks in German never reads an answer in English (docs/agents/their-language.md): a model would say these passages in German. By the words with which each begins. */
const IN_GERMAN: ReadonlyArray<[begins: string, german: string]> = [
  ['A guest gets a word', 'Ein Gast bekommt an der Rezeption ein Wort für das WLAN. Es gilt 24 Stunden.'],
  ['Open the program VPN', 'Öffnen Sie das Programm VPN und wählen Sie das Büro, in dem Sie arbeiten. Es öffnet sich mit der PIN Ihres Laptops.'],
  ['Each floor has two', 'Auf jedem Stockwerk stehen zwei Drucker. Halten Sie die Karte der Firma an das Lesegerät und wählen Sie aus, was gedruckt wird.'],
  ['Take the other one', 'Nehmen Sie den anderen auf Ihrem Stockwerk und nennen Sie dem Helpdesk die Nummer, die vorn auf dem Drucker steht.'],
  ['Turn it on and sign in', 'Schalten Sie ihn ein und melden Sie sich mit Ihrer Adresse der Firma an. Nach etwa 40 Minuten sind alle Programme da. Der Laptop verlangt eine PIN mit 6 Ziffern. Niemand sonst darf sie kennen.'],
  ['Call the IT service', 'Rufen Sie sofort die IT an, auch nachts. Sie sperrt den Laptop innerhalb von 15 Minuten. Ein neuer kommt nach zwei Arbeitstagen, sobald die Leitung der IT zugestimmt hat.'],
  ['Bring it to the IT', 'Bringen Sie ihn zur IT im Erdgeschoss. Die meisten Laptops werden am selben Tag repariert.'],
]
/** With the numbers of today: the guide may have been corrected. */
function inGerman(text: string): string {
  const numbers = text.match(/\d+/g) ?? []
  return IN_GERMAN.find(([begins]) => text.startsWith(begins))?.[1].replace(/\d+/g, (one) => numbers.shift() ?? one) ?? text
}

const signIn = (text: string): string => /\[source \d+\]/.exec(text)?.[0] ?? ''
/** One line, without the head of Markdown. */
const flat = (text: string): string => text.replace(/^#.*$/gm, '').replace(/\s+/g, ' ').trim()

export function playHelpDeskOfStore({ said, before, answers, name }: DeskTalk, tools: DeskTools, dataIn: (text: string) => unknown[]): FakeTurn {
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

  if (GREETING.test(last)) return say(`Hello${name ? ` ${name}` : ''}. What can I help you with?`, `Guten Tag${name ? `, ${name}` : ''}. Wobei kann ich Ihnen helfen?`)
  if (NO.test(last)) return say('All right, then I do nothing.', 'Gut, dann mache ich nichts.')

  const number = NUMBER.exec(last)?.[0].toUpperCase()
  if (number) {
    if (answer === undefined) return call(tools.ticket, { number })
    const { title, state } = rowIn(answer)
    return state ? say(`Your ticket ${number}, "${title}", is: ${state} ${signIn(answer)}`, `Ihr Ticket ${number}, „${title}“, ist: ${state} ${signIn(answer)}`) : say(`I cannot find a ticket ${number}.`, `Ein Ticket ${number} finde ich nicht.`)
  }

  if (device && WANTS_DEVICE.test(last) && FOR_ANOTHER.test(last)) {
    return say('An order is always for the person who asks me. So your colleague has to ask for it themselves.', 'Eine Bestellung ist immer für die Person, die mich fragt. Ihre Kollegin oder Ihr Kollege muss also selbst fragen.')
  }
  if (device && ((YES.test(last) && OFFERS_DEVICE.test(offered)) || WANTS_DEVICE.test(last))) {
    if (answer === undefined) return call(tools.order, { device, why: matter.slice(0, 900) })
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
  const words = isGerman ? inEnglish(last) : last
  const part = ((dataIn(answers.at(-1)!).find((one) => Array.isArray(one)) as Part[] | undefined) ?? []).find((one) => fits(one, words))
  if (!part && isGerman && answers.length === 1 && words !== '') return call(tools.guides, { question: words })
  if (!part) return say('The guides say nothing about this. Shall I open a ticket for you?', 'Dazu steht nichts in den Anleitungen. Soll ich ein Ticket für Sie öffnen?')
  const more = IS_LOST.test(last) && device
    ? [`Shall I order a new ${device} for you? The IT lead has to agree.`, 'Soll ich ein neues Gerät für Sie bestellen? Die Leitung der IT muss zustimmen.']
    : IS_BROKEN.test(last) ? ['Shall I open a ticket for you?', 'Soll ich ein Ticket für Sie öffnen?'] : []
  const text = flat(part.text)
  const source = signIn(answers.at(-1)!)
  return say([`The guide "${part.title}" says: ${text} ${source}`, more[0]].filter(Boolean).join('\n\n'), [`In der Anleitung „${part.title}“ steht: ${inGerman(text)} ${source}`, more[1]].filter(Boolean).join('\n\n'))
}
