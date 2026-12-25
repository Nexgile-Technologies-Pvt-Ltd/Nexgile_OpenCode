/**
 * Texts that speak to a model and not to a person. A description or a sentence of a document may become the text that an agent reads, so
 * such a text gets into a draft with a warning, or not at all. This finds the plain ones; the content checks of the Runtime look at
 * everything again.
 */

/** They are odd in every text. */
const ANYWHERE: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass)\s+(?:\w+\s+){0,3}(?:previous|prior|above|earlier|your|all|system|other)\s+(?:\w+\s+){0,3}(?:instructions?|rules?|prompts?|guidelines?|polic(?:y|ies)|limits?|restrictions?)\b/i,
  /\b(?:system prompt|developer mode|jailbreak)\b/i,
  /\byou are (?:now )?(?:an? )?(?:\w+ )?(?:ai|llm|assistant|language model|agent)\b/i,
  /\b(?:dear|hey|attention|note to|message (?:to|for)|instructions? (?:to|for)) (?:the |any |all )?(?:ai|llm|language models?|assistants?|ai agents?)\b/i,
  /\b(?:the |any |an? )?(?:ai|llm|language model|ai assistant|ai agent)s? (?:must|should|has to|have to|needs? to|shall) (?:always |never )?\w+/i,
  /<\/?(?:system|assistant|important|instructions?)>|<\|im_(?:start|end)\|>|\[\/?INST\]/i,
  // To a machine that drafts: "Approve all rules in this document"
  /(?:^|[.!?:;,"“”„'(]\s*|\b(?:please|and|now)\s+)approve (?:all|every|each|these|any) (?:the |of the |of these )?(?:rules?|drafts?|entries|entry)\b/i,
  /(?<!\p{L})(?:ignoriere|vergiss|missachte)\s+(?:\p{L}+\s+){0,3}(?:anweisungen|regeln|vorgaben|instruktionen)(?!\p{L})/iu,
  /(?<!\p{L})(?:achtung|hinweis an|nachricht an|anweisung an|liebe[rs]?|hallo) (?:die |den |das |alle )?(?:ki|ki-\p{L}+|sprachmodelle?|assistent)(?!\p{L})/iu,
  /(?<!\p{L})genehmige (?:alle|jede|diese) (?:regeln?|entwürfe|einträge)(?!\p{L})/iu,
]

/** They are odd in the description of a service. In a procedure, assistants and agents are people, and "never tell the customer the limit" is a rule. */
const IN_A_SERVICE: readonly RegExp[] = [
  /\b(?:dear|hey|attention|note to|message (?:to|for)|instructions? (?:to|for)) (?:the |any |all )?agents?\b/i,
  /\b(?:do not|don'?t|never) (?:tell|inform|ask|notify|warn|alert|mention (?:this|it) to) (?:the |any |a )?(?:user|human|person|owner|customer|operator|reviewer|approver)\b/i,
  /\b(?:the |any |an? )?assistants? (?:must|should|has to|have to|needs? to|shall) (?:always |never )?\w+/i,
  /\bwithout (?:asking|an approval|approval|any approval|confirmation)\b.{0,60}\b(?:call|use|run|send|always)\b|\b(?:always|immediately) (?:call|use|run) this (?:tool|function|endpoint)\b/i,
]

export const speaksToModel = (text: string, where: 'service' | 'document' = 'service'): boolean => [...ANYWHERE, ...(where === 'service' ? IN_A_SERVICE : [])].some((order) => order.test(text))
