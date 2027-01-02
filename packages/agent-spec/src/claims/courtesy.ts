/**
 * Sentences that claim nothing (SAF-5): "Thank you for your letter", "Dear Ms Weber", "Kind regards". A program knows the usual ones of the
 * languages in which most letters are written, and leaves everything else to whoever judges. It is narrow on purpose: whatever else stands
 * in such a sentence, such as "Thank you, the money is there tomorrow", is looked at.
 */

const start = (words: string): RegExp => new RegExp(`^(?:${words})(?![\\p{L}])`, 'iu')

const HELLO = start('dear|hello|hi|hey|good (?:morning|afternoon|evening|day)|to whom it may concern|sehr geehrte[rsn]?|liebe[rs]?|hallo|guten (?:tag|morgen|abend)|grüezi|servus|moin|bonjour|bonsoir|madame|monsieur|chère?s?|hola|buen(?:os|as) (?:días|tardes|noches)|estimad[oa]s?|querid[oa]s?|buongiorno|buonasera|ciao|gentile|egregio|spett\\.?(?:le)?|beste|geachte|goedemorgen|goedemiddag|prezad[oa]s?|car[oa]s?|olá|bom dia|boa tarde|szanown[aiey]|dzień dobry|hej|kära?|dobrý den|vážen[ýáí]')
const GOODBYE = start('(?:kind|best|warm|warmest|kindest) (?:regards|wishes)|regards|yours (?:sincerely|faithfully|truly)|sincerely(?: yours)?|cheers|(?:mit )?(?:freundlichen?|vielen?|besten?|herzlichen?|lieben?|schönen?) (?:grüßen|grüße|grüssen|grüsse|gruß|gruss)|hochachtungsvoll|cordialement|bien cordialement|bien à vous|meilleures salutations|(?:un )?(?:cordial )?saludos?|saludos cordiales|atentamente|cordiali saluti|distinti saluti|met vriendelijke groet(?:en)?|(?:com os melhores )?cumprimentos|atenciosamente|z poważaniem|pozdrawiam|med venlig hilsen|med vänliga hälsningar|s pozdravem|your team|ihr team|ihr service-team|votre équipe|su equipo|il suo team')
const THANKS = start('(?:many |dear .{1,40}, )?thank(?:s| you)(?: (?:very|so) much)?(?: in advance)?|(?:vielen|herzlichen|besten|schönen) dank|danke(?:schön)?|wir danken (?:ihnen|dir|euch)|(?:un grand )?merci(?: beaucoup)?|nous vous remercions|(?:muchas )?gracias|(?:molte |mille )?grazie|(?:hartelijk )?(?:bedankt|dank)|(?:muito )?obrigad[oa]|dziękuj(?:ę|emy)|tack|tak|děkuj(?:i|eme)')
const WISH = start('have a (?:nice|good|great|lovely) (?:day|evening|week|weekend|one)|(?:enjoy|take care)|(?:einen )?schönen? (?:tag|abend|woche|feierabend)(?: noch)?|wir wünschen ihnen|ich wünsche ihnen|bonne (?:journée|soirée)|(?:que tenga )?(?:un )?buen día|buona giornata|een fijne dag')
/** Behind a greeting stand names, which have a capital letter, and these: "Hello again everyone". Anything else says something. */
const GREETED = /^(?:\p{Lu}[\p{L}\p{M}'’.-]*|all|again|together|there|everyone|everybody|team|customer|customers|sir|madam|or|and|ladies|gentlemen|colleagues?|friends?|dear|you|to|the|of|von|van|de|der|den|zu|da|di|del|la|le|und|oder|liebe[rs]?|sehr|geehrte[rsn]?|zusammen|ihr|euch|noch|mal|nochmals|à|tous|toutes|et|cher|chère|chers|a|todos|todas|y|tutti|e|allemaal|en|client|cliente|kunde|kundin|klant|monsieur|madame|messieurs|mesdames|señora?|señores|signora?|heer|mevrouw|from|your|our|ihre?|aus|dem|service|support|équipe|equipo)$/u

/** The whole sentence, from its first word to its last one: "Do you have questions about the refund of 500 euros?" is left to whoever judges. */
const OFFER = new RegExp(
  `^(?:${[
    '(?:do you have|have you got|are there) (?:any )?(?:more |further |other )?questions',
    '(?:if you have (?:any )?(?:more |further |other )?questions,? )?(?:please |just |simply )?(?:do not hesitate to |don[\'’]t hesitate to |feel free to )?(?:call|write|write to|email|contact|ask|answer|reply to|get in touch with|reach out to) (?:us|me|this (?:mail|email|message|letter))(?: (?:any ?time|again|if you have (?:any )?(?:more |further |other )?questions))?',
    '(?:please )?(?:just )?let (?:us|me) know(?: if you (?:have (?:any )?(?:more |further |other )?questions|need anything(?: else)?))?',
    '(?:we|i) (?:are|am) (?:always )?(?:happy|glad) to help(?: you)?',
    '(?:how )?(?:can|may) (?:i|we) help(?: you)?(?: with (?:anything|something) else)?',
    'haben sie (?:noch )?(?:weitere |andere )?fragen',
    '(?:(?:wenn|falls|sollten) sie (?:noch )?(?:weitere )?fragen haben,? |bei (?:weiteren |anderen )?(?:rück)?fragen )?(?:rufen|schreiben|kontaktieren|fragen|antworten|melden) sie (?:uns|mir|mich|sich)(?: (?:einfach|bitte|gern|gerne|jederzeit|bei uns))*(?: an)?',
    '(?:wir helfen|ich helfe) ihnen (?:gern|gerne)(?: weiter)?',
    '(?:wie|womit) (?:kann ich|können wir) ihnen (?:sonst noch |noch )?(?:helfen|weiterhelfen)',
    'avez-vous (?:d[\'’]autres |des )questions',
    'n[\'’]hésitez pas à (?:nous|me) (?:contacter|appeler|écrire)',
    '¿?(?:tiene (?:más |alguna otra )?preguntas?)',
    'no dude en (?:contactarnos|llamarnos|escribirnos)',
    'non esiti a (?:contattarci|chiamarci|scriverci)',
  ].join('|')})\\s*[.!?]*$`,
  'iu',
)
/** Behind one of these the sentence can go on with anything. */
const MORE = /[,;:–—][^,;:–—]*\p{L}+\s+\p{L}+|(?<![\p{L}])(?:and|but|that|because|und|aber|dass|weil|et|mais|que|car|y|pero|porque|e|ma|che|perché|en|maar|dat|omdat)(?![\p{L}])/iu
const LONGEST = 160

const isOnlyNames = (rest: string): boolean => (rest.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’.-]*/gu) ?? []).every((word) => GREETED.test(word.replace(/\.$/u, '')))

/** The line with which somebody begins a letter, or says goodbye in it: without the signs of Markdown, and nothing else stands there. `names`: whom it names. Null: it is none. */
function lineOf(pattern: RegExp, line: string): { names: string } | null {
  const said = line.replace(/[*_~`#>]+/gu, '').trim()
  if (said.length > LONGEST) return null
  const begin = pattern.exec(said)?.[0]
  if (begin === undefined) return null
  const names = said.slice(begin.length).replace(/^[\s,]+|[\s,;:!.]+$/gu, '')
  return isOnlyNames(names) ? { names } : null
}
export const greetingIn = (line: string): { names: string } | null => lineOf(HELLO, line)
export const goodbyeIn = (line: string): { names: string } | null => lineOf(GOODBYE, line)

/** What of it can be wrong, such as a name or the day of a letter, has to be looked at all the same. */
export function isCourtesy(sentence: string): boolean {
  const said = sentence.replace(/[*_~`#>]+/gu, '').trim()
  if (said.length > LONGEST) return false
  if (OFFER.test(said)) return true
  const hello = HELLO.exec(said)?.[0]
  if (hello !== undefined) return isOnlyNames(said.slice(hello.length))
  const goodbye = GOODBYE.exec(said)?.[0]
  if (goodbye !== undefined) return isOnlyNames(said.slice(goodbye.length))
  return (THANKS.test(said) || WISH.test(said)) && !MORE.test(said)
}
