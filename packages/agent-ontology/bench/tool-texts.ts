/**
 * A model of made-up answers for the questions about the texts of tools (TOL-3, `src/better-texts`): it knows some short forms, writes
 * a question for a call, and chooses the tool whose words a question has. So "gets obj" is found by nobody and "Read the state of an order" is, as with a
 * real model, and the measure can be looked at and tested without a provider. Tests and the fake model of the local stack use it (`infra/dev/made-up-tool-texts.ts`).
 */
/** A short form, what it is, and what people say when they mean it. */
const KNOWN: Record<string, [thing: string, people?: string]> = {
  ord: ['order', 'purchase'], st: ['state', 'how far'], shp: ['parcel', 'package'], evt: ['stations', 'been so far'], ret: ['return', 'send back'], stk: ['stock', 'still available'], rsv: ['reservation', 'hold for me'], whs: ['warehouses', 'places where goods lie'],
  pmt: ['payment', 'money arrived'], dlv: ['delivery', 'bring it'], prc: ['price', 'how expensive'], cust: ['customer', 'client'], pts: ['bonus points', 'loyalty'], wty: ['warranty', 'guarantee'], msg: ['message', 'what they wrote'], itm: ['line', 'position'],
  cart: ['cart', 'basket'], slots: ['free times', 'when can it come'], slot: ['time', 'come on Friday'], rsn: ['reason'], qty: ['quantity'], amt: ['amount'], cur: ['currency'], sku: ['number of the article'], sn: ['serial number'], ts: ['time'], zip: ['postal code'], wh: ['warehouse'], pos: ['position'],
  auftrag: ['Auftrag', 'Bestellung'], auftraege: ['Aufträge', 'Bestellungen'], rng: ['Rechnung', 'Beleg'], kd: ['Kunde', 'Käufer'],
}
const VERBS: Record<string, string> = { GET: 'Read', POST: 'Create', PUT: 'Change', PATCH: 'Change', DELETE: 'Delete' }
/** How somebody asks for it. */
const ASKED: Record<string, string> = { GET: 'show me', POST: 'set up', PUT: 'correct', PATCH: 'correct', DELETE: 'throw out' }
const askedOf = (place: string): string => ASKED[/^[A-Z]+/.exec(place)?.[0] ?? 'GET'] ?? 'show me'
const GERMAN: Record<string, string> = { Read: 'Lies', Create: 'Lege an:', Change: 'Ändere', Delete: 'Lösche' }
/** Whoever asks for a round again finds other words of the fake than of the file, and no value. */
interface ShownCall { n: number; place: string; title: string | null; does: string; write: string[]; write_fields: string[] }

const partsOf = (place: string): string[] => place.replace(/^[A-Z]+ /, '').split('/').flatMap((part) => (part === '' || /^\{.*\}$/.test(part) || /^v\d+$/i.test(part) ? [] : part.split(/(?=[A-Z])|[-_. ]/))).map((part) => part.toLowerCase())
const versionOf = (place: string): string | null => /\/v(1)\//i.exec(place)?.[1] ?? null
const thingsOf = (place: string): string => partsOf(place).map((part) => KNOWN[part]?.[0] ?? part).join(' ')
const peopleOf = (place: string): string[] => partsOf(place).map((part) => KNOWN[part]?.[1] ?? part)

function textsFor({ n, place, write, write_fields: fields }: ShownCall, language: string, neighbours: ShownCall[]) {
  const isGerman = language === 'German'
  const verb = VERBS[/^[A-Z]+/.exec(place)?.[0] ?? 'GET'] ?? 'Read'
  const things = thingsOf(place)
  const old = versionOf(place) === null ? '' : isGerman ? ' aus dem alten System' : ' of the old system'
  const near = neighbours.find((one) => one.n !== n && partsOf(one.place)[0] === 'ret' && partsOf(place)[0] === 'ord')
  const has = (part: string): boolean => write.includes(part)
  return {
    n, title: has('title') ? `${isGerman ? GERMAN[verb] : verb} ${things}${old}` : null,
    when: has('when') ? (isGerman ? `Nimm es, wenn jemand nach ${things}${old} fragt.` : `Take it when somebody asks about the ${things}${old}.`) : null,
    ...(near && has('when_not') && { when_not: isGerman ? 'Nicht für Rücksendungen.' : 'Not for returns.', instead: near.n }),
    words: has('words') ? [...peopleOf(place), askedOf(place)] : [], from: ['place', 'fields'],
    fields: fields.map((field) => {
      const name = /[^.[\]]+(?=(?:\[\])?$)/.exec(field)?.[0].toLowerCase() ?? ''
      const known = KNOWN[name]?.[0]
      return name === 'id' ? { field, text: `The number of the ${thingsOf(place).split(' ')[0]}`, example: 'X-100' } : { field, text: known ? `The ${known}` : /^[a-z]{1,2}\d*$/.test(name) ? null : `The ${name}` }
    }),
  }
}

/** For how many words of a question a tool has one. */
function score(question: string, tool: { name: string; description: string | null; takes: string[] }): number {
  const has = `${tool.name} ${tool.description ?? ''}`.toLowerCase()
  return [...new Set(question.toLowerCase().split(/[^\p{L}\p{N}]+/u))].filter((word) => word.length > 2 && !['please', 'when', 'can'].includes(word) && has.includes(word)).length
}

/** The answer to a question about texts of tools, or null for every other question. `message`: the whole request. */
export function toolTextsAnswer(message: string): Record<string, unknown> | null {
  const kind = /You write the texts by which an AI agent chooses/.test(message) ? 'texts' : /You write what people say to an AI agent of a company/.test(message) ? 'questions' : /You are an AI agent of a company with tools\. For each question choose/.test(message) ? 'choice' : null
  if (kind === null) return null
  const from = message.indexOf('# What you read')
  const data = dataIn(from < 0 ? message : message.slice(from))
  if (!data) return null
  if (kind === 'texts') return { calls: data.calls.map((call: ShownCall) => textsFor(call, data.language, [...data.calls, ...data.neighbours])) }
  if (kind === 'questions') {
    return {
      questions: data.questions.map(({ n, call }: { n: number; call: number }) => {
        const { place } = data.calls[call - 1]
        return { n, question: `Please ${askedOf(place)}: ${peopleOf(place).join(', ')}${versionOf(place) === null ? '' : ', it was in the old system'}.` }
      }),
    }
  }
  return {
    choices: data.questions.map(({ n, question }: { n: number; question: string }) => {
      const best = data.tools.map((tool: { n: number; name: string; description: string | null; takes: string[] }) => ({ n: tool.n, score: score(question, tool) })).toSorted((a: { score: number }, b: { score: number }) => b.score - a.score)[0]
      return { n, tool: best && best.score > 0 ? best.n : null }
    }),
  }
}

/** The JSON in a text, from its first bracket to the one that closes it. */
function dataIn(text: string): any {
  const start = text.indexOf('{')
  if (start < 0) return null
  let [depth, isText] = [0, false]
  for (let at = start; at < text.length; at++) {
    const sign = text[at]
    if (isText) {
      if (sign === '\\') at++
      else if (sign === '"') isText = false
    } else if (sign === '"') isText = true
    else if (sign === '{') depth++
    else if (sign === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, at + 1))
      } catch {
        return null
      }
    }
  }
  return null
}
