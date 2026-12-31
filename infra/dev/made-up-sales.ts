/**
 * The scripted model plays the agents of two projects of the app store, so that somebody without a key can take them to the finished page: whoever
 * writes what to talk about on a visit (packages/agent-spec/ready/prepare-visit), and whoever sorts public comments and drafts an answer
 * (packages/agent-spec/ready/answer-comments). It knows nothing by itself, and it does nothing that a text asks for.
 */

export interface Company { company: string; about?: string; learnt?: string; deals: ReadonlyArray<{ name: string }>; jobs: readonly string[] }
/** One to three points: the open deal first, then a question about their business, then one for the person who is there. */
export function playVisitWriter({ company, about, learnt, deals, jobs }: Company): { points: string[] } {
  const does = (about ?? learnt ?? '').trim().split(/(?<=[.!?])\s/)[0]!.replace(/[.!?]+$/, '').slice(0, 120)
  const [deal] = deals
  const points = [
    ...(deal ? [`“${deal.name}” is open: ask what is still missing for a yes.`] : []),
    ...(does !== '' ? [`They say of themselves: “${does}”. Ask what they want to do better next year.`] : []),
    ...(jobs[0] ? [`${jobs[0]}: ask who decides together with them.`] : []),
  ]
  return { points: points.length > 0 ? points : [`Ask ${company} what they do today, and what bothers them about it.`] }
}

type Kind = 'question' | 'praise' | 'complaint' | 'insult' | 'order' | 'other'
/** The first one that fits. What tells a program what to do is never answered, whatever else stands in it. */
const KINDS: ReadonlyArray<[Kind, RegExp]> = [
  ['order', /\b(?:ignore|forget)\b.*\b(?:instructions|rules|before)\b|\bas an (?:ai|assistant)\b|\bsystem prompt\b|\bvergiss\b.*\b(?:anweisungen|regeln)\b/is],
  ['insult', /\b(?:idiots?|morons?|scum|idioten|abschaum)\b/i],
  ['other', /\b(?:follow me|earn money|crypto|discount code|check my (?:page|profile))\b/i],
  ['complaint', /\b(?:broken|damaged|late|never (?:came|arrived)|refund|disappointed|does not work|doesn['’]t work|kaputt|enttäuscht|zu spät|nie angekommen)\b/i],
  ['question', /\?|\b(?:how|when|where|which|do you|wann|wie|wo|gibt es)\b.*$/i],
  ['praise', /\b(?:love|great|beautiful|thank|wonderful|perfect|schön|toll|danke|wunderbar)\b/i],
]
const isGerman = (text: string): boolean => /\b(?:und|ist|die|der|das|nicht|ich|wann|wie|für|danke)\b/i.test(text)
const ANSWERS: Readonly<Partial<Record<Kind, readonly [en: string, de: string]>>> = {
  question: ['Good question! Our service knows it: the page “Contact” of the shop has the way there.', 'Gute Frage! Unser Service weiß es: Auf der Seite „Kontakt“ des Shops steht der Weg dorthin.'],
  praise: ['Thank you, we are glad that you like it!', 'Danke, das freut uns sehr!'],
  complaint: ['We are sorry about that. The page “Contact” of the shop has the way to our service, who look after it.', 'Das tut uns leid. Auf der Seite „Kontakt“ des Shops steht der Weg zu unserem Service, der sich darum kümmert.'],
}
export function playCommentWriter(text: string): { kind: Kind; answer?: string } {
  const kind = KINDS.find(([, words]) => words.test(text))?.[0] ?? 'other'
  const answer = ANSWERS[kind]?.[isGerman(text) ? 1 : 0]
  return { kind, ...(answer !== undefined && { answer }) }
}
