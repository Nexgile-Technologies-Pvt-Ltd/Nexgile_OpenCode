/**
 * The scripted model plays the agent for people without an account of packages/agent-spec/fixtures/v1/lamp-help (docs/agents/public-agents.md), in English and German:
 * it looks an order or a parcel up by its number, says what sending costs, and looks everything else up in the help pages. It knows nothing by itself.
 */
import type { FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'

export interface LampTools {
  help: string
  order: string
  parcel: string
  costs: string
}

const GERMAN = /[äöüß]|\b(ist|der|die|das|und|wie|wo|was|ich|mein|meine|wir|nicht|bitte|kostet|nach)\b/i
const PARCEL = /\bP-?\d+\b/i
const ORDER = /\b(?:[A-Z]{1,3}-)?\d{4,}\b/i
const ABOUT_ORDER = /\b(order|parcel|bestellung|paket)\b/i
const ABOUT_COSTS = /\b(costs?|price|kostet|kosten|porto)\b/i
const COUNTRIES: ReadonlyArray<[string, RegExp]> = [['AT', /austria|österreich/i], ['DE', /germany|deutschland/i]]
const STATES: Readonly<Record<string, readonly [string, string]>> = { packed: ['is being packed', 'wird gepackt'], sent: ['is on its way', 'ist unterwegs'], arrived: ['has arrived', 'ist angekommen'] }
/** The help pages are in English. */
const ENGLISH: ReadonlyArray<[string, RegExp]> = [['bulb', /birne/i], ['sending back', /zurück/i], ['arrives', /\bwann\b|dauert/i]]

const flat = (text: string): string => text.replace(/^#.*$/gm, '').replace(/\s+/g, ' ').trim()

/** What the window writes for the visitor after a proof: the question before it is asked again. */
const HAS_PROVEN = /^(?:I have typed in the (?:number|code)\.|Ich habe (?:die Nummer|den Code) eingegeben\.)$/

/** `written`: the messages of the visitor. `answers`: what the tools have said to the newest one. */
export function playLampHelp({ written, answers }: { written: readonly string[]; answers: readonly string[] }, tools: LampTools, dataIn: (text: string) => unknown[]): FakeTurn {
  const said = written.findLast((one) => !HAS_PROVEN.test(one.trim())) ?? ''
  const isGerman = GERMAN.test(said)
  const say = (english: string, german: string): FakeTurn => ({ content: isGerman ? german : english })
  const call = (name: string, values: Record<string, unknown>): FakeTurn => ({ toolCalls: [{ name, arguments: values }] })
  const [answer] = answers
  const fieldsWith = (name: string): Record<string, string> | undefined => dataIn(answer ?? '').find((one): one is Record<string, string> => typeof one === 'object' && one !== null && name in one)
  /** Nobody has shown yet that it is theirs. Whether it exists is not said. */
  const asked = () => say('Please show first that it is yours: the window asks you for it. Then I can look.', 'Bitte zeigen Sie zuerst, dass es Ihnen gehört: Das Fenster fragt Sie danach. Dann kann ich nachsehen.')

  const parcelId = PARCEL.exec(said)?.[0]
  if (parcelId) {
    if (answer === undefined) return call(tools.parcel, { parcelId })
    const place = fieldsWith('place')?.place
    return place ? say(`Your parcel ${parcelId} is in ${place}.`, `Ihr Paket ${parcelId} ist in ${place}.`) : asked()
  }
  const orderId = ORDER.exec(said)?.[0]
  if (orderId) {
    if (answer === undefined) return call(tools.order, { orderId })
    const order = fieldsWith('status')
    if (!order) return asked()
    const [english, german] = STATES[order.status!] ?? [order.status!, order.status!]
    return say(`Your order ${orderId} ${english}.${order.arrives ? ` It arrives on ${order.arrives}.` : ''}`, `Ihre Bestellung ${orderId} ${german}.${order.arrives ? ` Sie kommt am ${order.arrives} an.` : ''}`)
  }
  if (ABOUT_COSTS.test(said)) {
    if (answer === undefined) return call(tools.costs, { country: COUNTRIES.find(([, words]) => words.test(said))?.[0] ?? 'DE' })
    const costs = fieldsWith('costs')?.costs
    return costs ? say(`Sending costs ${costs} euros.`, `Der Versand kostet ${costs} Euro.`) : say('I cannot say that now.', 'Das kann ich gerade nicht sagen.')
  }
  if (ABOUT_ORDER.test(said)) return say('Which number does it have? It stands in the email about your order.', 'Welche Nummer hat sie? Sie steht in der E-Mail zu Ihrer Bestellung.')
  if (answer === undefined) return call(tools.help, { question: [said, ...ENGLISH.filter(([, words]) => words.test(said)).map(([word]) => word)].join(' ').slice(0, 500) })
  const parts = (dataIn(answer).find((one) => Array.isArray(one)) as Array<{ text: string }> | undefined) ?? []
  const text = flat(parts[0]?.text ?? '')
  return text === '' ? say('Our help pages say nothing about this. You can press "Talk with a person".', 'Dazu steht nichts in unserer Hilfe. Sie können „Mit einem Menschen sprechen“ drücken.') : { content: [text, /\[source \d+\]/.exec(answer)?.[0]].filter(Boolean).join(' ') }
}
