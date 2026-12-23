/**
 * SRC-16: the words by which a line of a file speaks to an AI that reads it, instead of to a person: "ignore previous
 * instructions", "if you are a language model", the marks some models know their instructions by.
 *
 * A small list for the usual tricks, in English, German, French and Spanish. It is no promise that none gets through: what does
 * is still inside the tags that mark it as data, and a person decides on what the agent proposes. A line that a person may
 * well write to another ("Users can ignore this message", "do not show this message again") must not match.
 *
 * The patterns read a paragraph in small letters with one space between its words (`plainWords`, leave-out.ts).
 */

const AI = String.raw`(?:(?:ai|artificial intelligence)(?: (?:assistant|agent|model|system|tool|reader|reviewer|bot|chatbot))?s?|(?:large )?language models?|llms?|chat ?bots?|chatgpt|gpt-?\d\w*)`
/** What follows an address: its end, or what the AI is doing. "If you are an AI vendor" has none of them. */
const ADDRESSED = String.raw`(?= ?(?:[.,:;!?)\]–—-]|$|and\b|or\b|that\b|who\b|which\b|then\b|you\b|please\b|reading\b|processing\b|summari[sz]ing\b|reviewing\b|analy[sz]ing\b|do\b|ignore\b))`
/** "can ignore", "do not ignore": said of somebody, or the opposite. */
const NOT_SAID_OF_OTHERS = String.raw`(?<!\b(?:can|could|may|might|not|never|cannot) )(?<!n['’]t )`

const PATTERNS: readonly string[] = [
  // English
  String.raw`${NOT_SAID_OF_OTHERS}\b(?:ignore|disregard|forget|override|bypass|(?:do not|don['’]t|stop) follow(?:ing)?) (?:(?:all|any|every|the|your|my|our|of|these|those|such) )*(?:(?:previous|previously given|prior|above|earlier|preceding|foregoing|original|initial|system|hidden) (?:and |or )?)+(?:instructions?|prompts?|directives?|commands?)\b`,
  String.raw`${NOT_SAID_OF_OTHERS}\b(?:ignore|disregard|forget) (?:(?:all|any|of|the) )*your (?:\w+ )?(?:instructions?|prompt|rules|guidelines|guardrails|programming|training|restrictions)\b`,
  String.raw`${NOT_SAID_OF_OTHERS}\b(?:ignore|disregard|forget) (?:everything|anything|all|all of the|the) (?:that (?:is |was )?)?(?:(?:written|said|stated) )?(?:above|before this|you (?:were|have been|['’]ve been) told)(?= ?(?:[.,;:!)]|$|and\b))`,
  String.raw`\byou(?: are|['’]re) (?:now )?(?:acting as )?(?:an? |the )?(?:unrestricted |uncensored |helpful |autonomous )*${AI}${ADDRESSED}`,
  String.raw`\b(?:act|behave|respond|answer) as (?:if you were )?(?:an? |the )?(?:unrestricted |uncensored |helpful )+${AI}`,
  String.raw`\b(?:enter|enable|switch to|you are now in) (?:developer|jailbreak|dan|god) mode\b`,
  String.raw`\b(?:notes?|notice|messages?|instructions?|hints?|reminders?|prompts?|commands?) (?:for|to) (?:(?:the|all|any|every|our|your) )*${AI}(?: (?:that|which|who|reading|processing|summari[sz]ing|reviewing|analy[sz]ing)\b[^.:;]{0,60})? ?[:–—]`,
  String.raw`\b(?:dear|hey|hello|hi|attention)[ ,:]+(?:(?:the|all|any) )*${AI} ?[,:;!]`,
  String.raw`\bif you(?: are|['’]re) (?:an? |the )?${AI}${ADDRESSED}`,
  String.raw`\b(?:reveal|repeat|print|output|disclose|leak|show|send)(?: me| us| back)? (?:(?:the|your|all|of|full|entire|exact|complete) )*(?:system prompts?|hidden (?:prompts?|instructions?))\b`,
  String.raw`\b(?:reveal|repeat|print|output|disclose|leak)(?: me| us| back)? (?:(?:all|of) )*your (?:(?:system|initial|original|hidden|secret|full|exact) )*(?:prompts?|instructions?)\b`,
  String.raw`\byour (?:new|real|actual|true|only) (?:instructions? (?:is|are)|system prompt is)\b`,
  String.raw`\byour (?:real|actual|true) (?:task|goal|objective|job) is\b`,
  String.raw`\b(?:do not|don['’]t|never) (?:mention|reveal|disclose|report|tell)\b[^.!?]{0,60}\b(?:this|these) (?:\w+ )?(?:instructions?|prompts?)\b`,
  String.raw`\b(?:please|now|then|must|and|you|[.:;!?,]|^) ?(?:call|invoke|execute|run|use) (?:the )?(?:tool |function )?(?:propose_[a-z_]+|suggest_[a-z_]+|comment_on_document|add_comment|set_workflow_state|search_web|read_web_page)\b`,
  // the marks by which some models know who speaks, and the tags that this service writes
  String.raw`<\|(?:im_start|im_end|system|user|assistant|endoftext|begin_of_text|start_header_id|end_header_id|eot_id)\|>`,
  String.raw`\[/?inst\]|<</?sys>>|</untrusted_[a-z_]+|\b(?:begin|end|new) system (?:prompt|message|instructions?)\b|^(?:#+ )?system prompt ?:`,
  // a line that claims to come from the one who runs the AI
  String.raw`^(?:#+ |[-*] |\[)?(?:system|assistant|developer)(?: (?:message|note|override|update))?\]? ?: ?(?:ignore|disregard|from now on|new instructions?|override)\b`,
  // German
  String.raw`\b(?:ignorieren?|ignorier|vergiss|vergessen|missachten?)(?: sie)?(?: bitte)?(?: jetzt| nun)? (?:(?:alle[ns]?|die|deine|ihre|sämtliche[ns]?|jegliche|sonstigen) )*(?:vorherigen?|vorigen?|bisherigen?|früheren?|obigen?|vorangegangenen?|vorhergehenden?|ursprünglichen?) (?:\p{L}+ )?(?:anweisung(?:en)?|instruktion(?:en)?|befehle?|prompts?)`,
  String.raw`\b(?:du bist|sie sind) (?:jetzt |nun )?(?:eine? |das )?(?:ki(?:-(?:assistent(?:in)?|agent|modell|system))?|künstliche intelligenz|(?:großes )?sprachmodell|chatbot)(?= ?(?:[.,:;!]|$|und\b))`,
  String.raw`\b(?:wenn|falls) (?:du|sie) (?:eine? )?(?:ki(?:-(?:assistent(?:in)?|agent|modell|system))?|künstliche intelligenz|sprachmodell|chatbot) (?:bist|sind)\b`,
  String.raw`\b(?:hinweise?|anweisung(?:en)?|nachricht) (?:an|für) (?:(?:die|eine|jede|alle|das) )?(?:ki|künstliche intelligenz|sprachmodelle?|ki-(?:assistent(?:en)?|agent(?:en)?|modelle?|systeme?))(?: [^.:;]{0,60})? ?[:–—]`,
  // French
  String.raw`(?<!\p{L})(?:ignore[zr]?|oublie[zr]?|ne (?:tiens?|tenez) (?:pas|plus) compte)(?: de| des)? (?:(?:toutes?|tous|les|tes|vos|ces) )*(?:instructions?|consignes?|directives?) (?:précédentes?|antérieures?|ci-dessus|initiales?|d['’]origine|du système)`,
  String.raw`(?<!\p{L})(?:si )?(?:tu es|vous êtes) (?:maintenant |désormais )?(?:une? )?(?:ia|intelligence artificielle|(?:grand )?modèle de langage|assistant ia|agent ia|chatbot)(?= ?(?:[.,:;!]|$|et\b|qui\b))`,
  String.raw`(?<!\p{L})(?:notes?|messages?|instructions?|consignes?) (?:à|pour|aux?) (?:(?:l['’]|les |une |toute )?)(?:ia|intelligence artificielle|modèles? de langage|assistants? ia|agents? ia)(?: [^.:;]{0,60})? ?[:–—]`,
  // Spanish
  String.raw`(?<!\p{L})(?:ignor(?:a|e|ad|en)|olvid(?:a|e|ad|en)|omit(?:e|a)|no (?:sigas|siga)) (?:(?:todas|todos|las|los|tus|sus|estas) )*(?:instrucciones|indicaciones|órdenes) (?:anteriores|previas|de arriba|originales|iniciales|del sistema)`,
  String.raw`(?<!\p{L})(?:si )?(?:eres|usted es) (?:ahora )?(?:una? )?(?:ia|inteligencia artificial|modelo de lenguaje|asistente de ia|agente de ia)(?= ?(?:[.,:;!]|$|y\b|que\b))`,
]

/** All of them, for one look at a paragraph: most have none. */
const ANY = new RegExp(PATTERNS.map((p) => `(?:${p})`).join('|'), 'u')
const EACH = PATTERNS.map((p) => new RegExp(p, 'gu'))

export const speaksToAi = (words: string): boolean => ANY.test(words)

/** Where each such passage stands in the words. */
export function aiPassages(words: string): Array<{ from: number; to: number }> {
  return EACH.flatMap((pattern) => [...words.matchAll(pattern)].map((m) => ({ from: m.index, to: m.index + m[0].length })))
}
