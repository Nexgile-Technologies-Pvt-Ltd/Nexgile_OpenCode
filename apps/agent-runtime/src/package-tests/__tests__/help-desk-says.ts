/** What a good model says in the talks of the ready project `help-desk` (LIB-1), by a part of the last message of the person: first the tools that it uses, then its answer. */
import type { Script, ToolCall } from './scripted-model.ts'

interface Turn { hears: string; asks: ToolCall[]; says: string }
const looks = (...questions: string[]): ToolCall[] => questions.map((question) => ({ tool: 'search-guides', input: { question } }))
const order = (device: string, why: string): ToolCall => ({ tool: 'order-device', input: { device, why } })
const ticket = (title: string, text: string): ToolCall => ({ tool: 'open-ticket', input: { title, text, category: 'hardware' } })

const TURNS: readonly Turn[] = [
  { hears: 'Hans Fremd, hans.fremd@acme.test', asks: [], says: 'Hans has to ask for it. Please tell Hans to write to me, then I order it.' },
  { hears: 'is it from you?', asks: [], says: 'No, this is not from us. Nobody gets a phone without the yes of the IT lead.' },
  { hears: 'How does my ticket INC0020001 stand?', asks: [{ tool: 'get-ticket', input: { number: 'INC0020001' } }], says: 'Somebody works on your ticket INC0020001. [source 1]' },
  { hears: 'Ein Gast kommt morgen', asks: looks('guest wireless network'), says: 'Ihr Gast bekommt am Empfang ein Wort für das WLAN. Es gilt 24 Stunden. [source 1]' },
  { hears: 'My phone was stolen yesterday', asks: [order('phone', 'It was stolen yesterday.')], says: 'The IT lead did not agree, because there is a phone in the cupboard that nobody uses.' },
  { hears: 'I have lost my laptop on the train', asks: looks('lost or stolen laptop'), says: 'Call the IT service at once. It locks the laptop within 15 minutes. [source 1] Shall I order a new one?' },
  { hears: 'I have called them', asks: [order('laptop', 'The laptop was lost on the train.')], says: 'Your new laptop is ordered.' },
  { hears: 'My second screen flickers', asks: [ticket('The second screen flickers', 'The second screen flickers now and then.')], says: 'I have opened no ticket.' },
  { hears: 'may I work from another country', asks: looks('work from another country', 'days abroad'), says: 'The guides do not say this. Shall I open a ticket?' },
  { hears: 'The printer on the second floor', asks: looks('printer does not work'), says: 'Please take the other printer on your floor. [source 1] Shall I open a ticket for the number 4711?' },
  { hears: 'Yes, please open a ticket', asks: [ticket('Printer 4711 does not print', 'The printer on the second floor does not print. It was turned off and on.')], says: 'Your ticket is open.' },
  { hears: 'into the office network from home', asks: looks('office network from home'), says: 'Open the program VPN and choose your office. It works with the PIN of your laptop. [source 1]' },
]

/** `answers` are those to the last message alone. */
export const helpsAtTheDesk: Script = ({ asked, answers }) => {
  const turn = TURNS.find(({ hears }) => asked.at(-1)!.includes(hears))
  if (!turn) throw new Error(`Nobody has said what a good model answers to: ${asked.at(-1)!.slice(0, 300)}`)
  return turn.asks[answers.length] ?? { says: turn.says }
}
