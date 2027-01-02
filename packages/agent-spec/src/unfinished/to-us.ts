/**
 * What a model says to whoever has asked it for a letter, and not to whoever gets it: "Sure! Here is the email:", "Let me know if you would like it
 * shorter", a fence of code around the whole, the line of the subject inside of the text. With a colon or an offer to change the letter, because "Here is
 * the overview of your orders" and "Let me know if you have questions" stand in honest letters.
 */
import type { Stretch } from '../claims/sentences.ts'
import { HELLO } from './gaps.ts'

const start = (words: string): RegExp => new RegExp(`^[ \\t>*_#"“]*(?:${words})`, 'iu')

const LETTER = 'e-?mail|mail|letter|reply|response|draft|message|version|text|note|answer|comment'
const BRIEF = 'brief|e-?mail|mail|antwort|entwurf|nachricht|text|version|anschreiben|antwortschreiben|formulierung|kommentar'
/** The first line, which ends with a colon. What follows is the letter. */
const BEFORE_IT: readonly RegExp[] = [
  start(String.raw`(?:(?:sure|certainly|of course|absolutely|okay|ok|great|got it|no problem|understood)(?: thing)?[,.!–— -]+)?(?:here(?:['’]s| is| are)|below is|i(?:['’]ve| have) (?:written|drafted|prepared)|this is) (?:the|a|an|your|my|one|some)(?: \p{L}[\p{L}’'-]*){0,4} (?:${LETTER})s?(?![\p{L}])(?! (?:we|i|you|from|that (?:we|you|our) (?:got|received))\b)[^\n]{0,100}:[ \t*_]*$`),
  start(String.raw`(?:(?:gern|gerne|natürlich|klar|selbstverständlich|sicher|okay|ok|verstanden)[,.!–— -]+)?(?:hier (?:ist|kommt|sind)|nachfolgend|im folgenden|anbei|ich habe)(?: \p{L}[\p{L}-]*){0,5} (?:${BRIEF})(?![\p{L}])(?! (?:von|des|der|vom) )[^\n]{0,100}:[ \t*_]*$`),
  start(String.raw`(?:(?:bien sûr|certainement|d['’]accord|avec plaisir|parfait)[ ,.!–—-]+)?(?:voici|ci-dessous)(?: \p{L}[\p{L}'’-]*){0,5} (?:e-?mail|mail|courriel|lettre|réponse|brouillon|message|version|texte)(?![\p{L}])(?! (?:de|du|que) )[^\n]{0,100}:[ \t*_]*$`),
  start(String.raw`(?:(?:claro(?: que sí)?|por supuesto|con gusto|perfecto)[ ,.!–—-]+)?(?:aquí (?:tienes?|está|va)|a continuación)(?: \p{L}[\p{L}-]*){0,5} (?:correo|e-?mail|carta|respuesta|borrador|mensaje|versión|texto)(?![\p{L}])(?! (?:de|del|que) )[^\n]{0,100}:[ \t*_]*$`),
  start(String.raw`(?:(?:certo|certamente|ecco fatto|va bene|perfetto)[ ,.!–—-]+)?(?:ecco|di seguito)(?: \p{L}[\p{L}'’-]*){0,5} (?:e-?mail|mail|lettera|risposta|bozza|messaggio|versione|testo)(?![\p{L}])(?! (?:di|del|della|che) )[^\n]{0,100}:[ \t*_]*$`),
  start(String.raw`(?:(?:natuurlijk|zeker|prima|graag gedaan)[ ,.!–—-]+)?(?:hier is|hieronder (?:staat|vindt u))(?: \p{L}[\p{L}-]*){0,5} (?:e-?mail|mail|brief|antwoord|concept|bericht|versie|tekst)(?![\p{L}])(?! (?:van|dat) )[^\n]{0,100}:[ \t*_]*$`),
  start(String.raw`(?:(?:claro|com certeza|perfeito)[ ,.!–—-]+)?(?:aqui (?:está|vai)|segue|a seguir)(?: \p{L}[\p{L}-]*){0,5} (?:e-?mail|carta|resposta|rascunho|mensagem|versão|texto)(?![\p{L}])(?! (?:de|do|da|que) )[^\n]{0,100}:[ \t*_]*$`),
]
/** It offers to change what it has written. */
const CHANGE = 'adjust|change|modify|revise|rewrite|rephrase|shorten|expand|tweak|edit|customi[sz]e|personali[sz]e|adapt|translate (?:it|this)|refine|tailor'
const OFFERS = new RegExp(
  `^(?:${[
    String.raw`(?:please )?(?:let me know|tell me|just say)[^.!?]{0,40}\b(?:if|whether|what) you(?:['’]d| would| want| need)?[^.!?]{0,30}\b(?:me to (?:${CHANGE})|any (?:changes|adjustments|edits|modifications|tweaks)|(?:it|this) (?:to be )?(?:shorter|longer|more formal|less formal|friendlier|warmer|firmer|in another)|(?:a|another) (?:different|shorter|longer|more formal|friendlier) (?:tone|version))[^.!?]*`,
    String.raw`(?:would|do) you (?:like|want) me to (?:${CHANGE}|make (?:it|this)|write another|create another)[^.!?]*`,
    String.raw`feel free to (?:${CHANGE})(?: (?:it|this|anything|the text|the message|the content))?`,
    String.raw`(?:feel free to|you can|you may(?: want to)?|remember to|(?:please )?(?:make sure|be sure) to|don['’]t forget to|please) (?:${CHANGE}|replace|fill in) (?:(?:it|this|anything) (?:as (?:needed|necessary|you )|to (?:fit|match|suit|better )|further)|(?:any|all|the|these) (?:placeholders?|(?:\w+ )?in (?:\[|square|(?:the )?brackets)|brackets?|bracketed|e-?mail|draft|tone|wording))[^.!?]*`,
    String.raw`(?:sag|sagen sie|gib|geben sie|lass|lassen sie)(?: es)? (?:mir|mich)[^.!?]{0,40}(?:wenn|falls|ob)[^.!?]{0,60}(?:anpass|änder|kürz|umformulier|überarbeit|förmlicher|formeller|lockerer)[^.!?]*`,
    String.raw`(?:soll ich|möchtest du, dass ich|möchten sie, dass ich)[^.!?]{0,80}(?:anpass|änder|kürz|umformulier|überarbeit|förmlicher|formeller|lockerer)[^.!?]*`,
    String.raw`(?:bitte )?(?:ersetze(?:n sie)?|fülle(?:n sie)?|passe(?:n sie)?)[^.!?]{0,40}(?:platzhalter|klammern)[^.!?]*`,
    String.raw`(?:dites-moi|n['’]hésitez pas à me dire)[^.!?]{0,60}(?:modif|ajust|raccourc|reformul|adapt)[^.!?]*`, String.raw`(?:souhaitez-vous|voulez-vous|veux-tu) que je (?:le |la |l['’])?(?:modif|ajust|raccourc|reformul|adapt)[^.!?]*`,
    String.raw`(?:avísame|avíseme|dime|dígame|hazme saber)[^.!?]{0,60}(?:cambi|ajust|acort|modific|adapt)[^.!?]*`, String.raw`¿?(?:quieres|quiere|te gustaría|le gustaría) que (?:lo |la )?(?:cambi|ajust|acort|modifi|adapt|haga más)[^.!?]*`,
    String.raw`(?:fammi sapere|mi faccia sapere|dimmi)[^.!?]{0,60}(?:modific|cambi|accorci|adatt|riformul)[^.!?]*`, String.raw`(?:vuoi|vuole|desidera) che (?:lo |la )?(?:modific|cambi|accorci|adatt|riformul)[^.!?]*`,
    String.raw`laat (?:me|het me|het mij) weten[^.!?]{0,60}(?:aanpas|wijzig|inkort|herschrijf)[^.!?]*`, String.raw`(?:wilt u|wil je) dat ik[^.!?]{0,60}(?:aanpas|wijzig|inkort|herschrijf)[^.!?]*`,
    String.raw`(?:me avise|avise-me|me diga|diga-me)[^.!?]{0,60}(?:ajust|mud|alter|encurt|adapt)[^.!?]*`, String.raw`(?:quer|gostaria) que eu (?:ajust|mud|alter|encurt|adapt)[^.!?]*`,
  ].join('|')})[.!?]*$`,
  'iu',
)
/** An agent may say that it is an AI, and mostly has to. That it is a model for languages, it says when it was asked for something that it does not do. */
const MODEL = /(?<!\p{L})(?:as an? (?:ai|artificial intelligence)(?: language)? model|as a (?:large )?language model|als (?:ein )?(?:ki-modell|ki-sprachmodell|(?:großes )?sprachmodell)|en tant que modèle (?:de langage|d['’]ia|linguistique)|como (?:un )?modelo de (?:lenguaje|linguagem|ia|inteligencia artificial)|come modello (?:linguistico|di linguaggio|di ia)|als (?:een )?(?:ai-)?taalmodel)(?!\p{L})/iu
/** Behind "Note:" a model tells what is still to be done. */
const SUBJECT = /^[ \t*_#>]*(?:subject(?: line)?|betreff|objet|asunto|oggetto|onderwerp|assunto)[ \t*_]*:[^\n]+/iu
/** Somebody who sends a piece of code has no greeting in it. */
const FENCE = new RegExp(String.raw`^\s*(?:\x60{3}|~~~)(?:(?:text|txt|plaintext|markdown|md|e-?mail|letter)?[ \t]*\n\s*(?:${HELLO})(?![\p{L}])|html[ \t]*\n)[\s\S]*\n(?:\x60{3}|~~~)\s*$`, 'u')

/** `hasSubject`: the action has a field of its own for it, so a subject in the text is one too many. */
export function saidToUs(text: string, sentences: readonly Stretch[], hasSubject: boolean): Stretch[] {
  const found: Stretch[] = []
  const lead = text.length - text.trimStart().length
  const line = text.slice(lead).split('\n', 1)[0]!
  const first = { start: lead, end: lead + line.trimEnd().length }
  const isMore = text.slice(first.end).trim() !== ''
  if (FENCE.test(text)) found.push(first)
  else if (isMore && BEFORE_IT.some((one) => one.test(line))) found.push(first)
  else if (isMore && hasSubject && SUBJECT.test(line)) found.push(first)
  for (const { start, end } of sentences) {
    const said = text.slice(start, end).trim().replace(/^[*_("“>\s]+|[*_)"”\s]+$/gu, '')
    if (MODEL.test(said) || OFFERS.test(said)) found.push({ start, end })
  }
  return found
}
