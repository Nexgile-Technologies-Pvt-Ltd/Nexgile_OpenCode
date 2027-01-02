/**
 * "You find the label attached", in a letter that has nothing with it. Mail programs have looked for this for twenty years, because people forget it too.
 * What somebody else has attached, or attached to an earlier letter, is not meant, and neither is "please attach a photo".
 */
import { sentencesOf } from '../claims/sentences.ts'
import { HELLO } from './gaps.ts'

interface InLanguage {
  /** Says that something goes along with this letter. */
  says: RegExp
  /** In the same sentence: it speaks of another letter, or of what the other one sends. */
  other: RegExp
}

const PAPER = 'label|invoice|document|documents|form|file|files|copy|copies|pdf|receipt|contract|offer|quote|quotation|report|letter|list|overview|picture|pictures|photo|photos|screenshot|statement|terms|certificate|ticket|voucher|summary|agenda|minutes|brochure|catalogue|catalog|presentation|spreadsheet|drawing|plan|schedule|confirmation|agreement|order'
const LANGUAGES: readonly InLanguage[] = [
  {
    says: new RegExp(
      String.raw`\b(?:(?:find|see|review|check|sign)\b[^.!?;]{0,120}\b(?:attached|enclosed)|(?:find|see|in|open|check|review) (?:the |our |my )?(?:attachments?|enclosures?)\b|(?:i|we)(?:['’](?:ve|m|re)| have| am| are)?(?: also| just| now)? (?:attach(?:ed|ing)?|enclos(?:ed|e|ing))\b|(?:attached|enclosed),? (?:please|you|is|are|find|herewith)\b|attached to (?:this|the present) (?:e-?mail|message|letter|reply)|(?:${PAPER})\b[^.!?;:,]{0,70}? (?:is|are) (?:also |now )?(?:attached|enclosed)\b(?! (?:to (?!this|the (?:e-?mail|message|letter))|with|by|on|at))|(?:the|our|my|an?) (?:attached|enclosed) (?:\w+ ){0,2}(?:${PAPER})\b)`,
      'iu',
    ),
    other: /\byou(?:['’]ve| have| had)?(?: already| kindly)? (?:sent|attached|enclosed|uploaded|forwarded|provided|submitted|gave)\b|\byour (?:attach|e-?mail|message|letter|last|request|photo|picture|form|file)|\battach(?:ed|es)? (?:great |much |some |no |little )?(?:importance|value|weight|significance|conditions?)|\bstrings attached|\b(?:last|previous|earlier|first|separate|other|another|next) (?:e-?mail|message|letter)|\b(?:with|has|have|had) (?:no|nothing|not)\b[^.!?]{0,20}attach|\b(?:not|n['’]t|without|cannot|unable)\b[^.!?]{0,30}\b(?:attach|enclos)/iu,
  },
  {
    // "in der Anlage" is a place in a factory too
    says: /(?<!\p{L})(?:anbei|beiliegend|beigefügt|beigelegt|angehängt|angehangen|im anhang|in den anhängen|als (?:anhang|anlage)|(?:in|siehe) der (?:anlage|beilage) (?:finden|erhalten|senden|schicken|übersenden|übermitteln)|(?:finden|erhalten) sie [^.!?]{0,60}in der (?:anlage|beilage)|hängen? (?:ich|wir) [^.!?]{0,80}(?<!\p{L})an|(?:ich|wir) hängen? [^.!?]{0,80}(?<!\p{L})an|(?:liegt|liegen) (?:\p{L}+ ){0,3}bei(?= ?[.!?]|$)|(?:hängt|hängen) (?:dieser (?:e-?mail|mail|nachricht) )?an(?= ?[.!?]|$)|(?:füge|fügen|lege|legen) (?:ich|wir) [^.!?]{0,80}(?<!\p{L})bei|(?:ich|wir) (?:füge|fügen|lege|legen) [^.!?]{0,80}(?<!\p{L})bei)(?!\p{L})/iu,
    other: /(?<!\p{L})(?:ihre[rmns]?|deine[rmns]?|ihr|dein) (?:\p{L}+ )?(?:anhang|anhänge|anlage|e-?mail|mail|nachricht|schreiben|anfrage|foto|bild)|(?<!\p{L})(?:sie|du|ihr) (?:uns |mir )?(?:haben|hast|hatten|habt|geschickt|gesendet)|(?:haben|hast|hatten) (?:sie|du)(?!\p{L})|von (?:ihnen|dir)(?!\p{L})|(?<!\p{L})bitte (?:\p{L}+ ){0,5}(?:an|bei|anhängen|beifügen|mitschicken|mitsenden)(?!\p{L})|(?<!\p{L})(?:letzten|vorigen|vorherigen|früheren|ersten|nächsten|separaten) (?:e-?mail|mail|nachricht)|(?<!\p{L})(?:kein(?:e[nrm]?)?|nicht|ohne|leider) (?:\p{L}+ ){0,3}(?:anhang|anhänge|anlage|angehängt|beigefügt)|anhang (?:des|der|zum|zu (?:dem|unserem)) (?:vertrag|gesetz|verordnung|richtlinie|handbuch)/iu,
  },
  {
    says: /(?<!\p{L})(?:ci-joint(?:e|s|es)?|ci-annexé(?:e|s|es)?|en (?:pièces? jointes?|annexe|attaché)|pièce jointe|(?:je|nous) (?:vous )?(?:joins|joignons)|document joint|fichier joint)(?!\p{L})/iu,
    other: /(?<!\p{L})(?:votre|vos|ton) (?:\p{L}+ )?(?:pièce|e-?mail|courriel|message|photo|demande)|(?<!\p{L})vous (?:nous |m['’])?(?:avez|aviez)|veuillez (?:nous )?(?:joindre|envoyer|ajouter)|(?:dernier|précédent|premier) (?:e-?mail|courriel|message)|(?<!\p{L})(?:sans|aucune) pièce|ne [^.!?]{0,30} (?:joins|joignons)|(?:mail|courriel|message) (?:précédent|d['’]hier)/iu,
  },
  {
    says: /(?<!\p{L})(?:(?:le |les |se )?adjunt(?:o|amos|a|an)(?!\p{L})|(?:archivo|documento|fichero) adjunto|adjunt[oa]s? (?:encontrará|encontrarás|a este|a esta)|(?:en el|ver el|vea el) adjunto|anexo (?:encontrará|a este))/iu,
    other: /(?<!\p{L})(?:su|tu|sus) (?:correo|mensaje|adjunto|foto|solicitud|carta)|que (?:nos |me )?(?:envió|adjuntó|mandó|has enviado|ha enviado)|(?<!\p{L})(?:por favor|favor de)[, ]+(?:\p{L}+ )?adjunte|(?:último|anterior|primer) (?:correo|mensaje)|(?:correo|mensaje) anterior|(?<!\p{L})(?:sin|ningún) adjunto|no (?:se )?adjunt/iu,
  },
  {
    says: /(?<!\p{L})(?:in allegato|(?:le |vi )?(?:allego|alleghiamo)|allegat[oaie] (?:a questa|trova|troverà|alla presente)|(?:il|la|i) (?:\p{L}+ )?allegat[oai](?!\p{L}))/iu,
    other: /(?<!\p{L})(?:sua|vostra|tua|suo|vostro) (?:e-?mail|mail|messaggio|allegato|foto|richiesta)|che (?:ci |mi )?(?:ha|avete|hai) (?:inviato|allegato|mandato)|(?:ultima|precedente) (?:e-?mail|mail)|(?:mail|messaggio) precedente|(?<!\p{L})(?:senza|nessun) allegat|(?<!\p{L})(?:la prego di|prego|per favore) alleg/iu,
  },
  {
    says: /(?<!\p{L})(?:bijgevoegd|bijgesloten|(?:in de|als|zie) bijlage|(?:hierbij )?(?:voeg|stuur) ik [^.!?]{0,60}(?:toe|mee)(?!\p{L}))/iu,
    other: /(?<!\p{L})(?:uw|jouw|je) (?:\p{L}+ )?(?:e-?mail|mail|bericht|bijlage|foto)|(?<!\p{L})(?:u|je|jij) (?:ons |mij )?(?:heeft|hebt|had)|(?:vorige|laatste|eerdere) (?:e-?mail|mail|bericht)|(?<!\p{L})(?:geen|zonder) bijlage/iu,
  },
  {
    says: /(?<!\p{L})(?:(?:segue |seguem )?em anexo|(?:segue|seguem|encontra-se) (?:o |a |os |as )?[^.!?]{0,30}anex[oa]s?|(?:anexo|anexei|anexamos|anexado) (?:o|a|os|as|ao|neste|nesta)(?!\p{L})|(?:arquivo|ficheiro|documento) (?:em )?anexo)(?!\p{L})/iu,
    other: /(?<!\p{L})(?:seu|sua|teu|tua) (?:\p{L}+ )?(?:e-?mail|mensagem|anexo|foto|pedido)|que (?:nos |me )?(?:enviou|anexou|mandou)|(?:último|anterior) (?:e-?mail)|e-?mail anterior|(?<!\p{L})(?:sem|nenhum) anexo|por favor,? anexe/iu,
  },
  { says: /(?<!\p{L})(?:w załączniku|w załączeniu|załączam|załączamy)(?!\p{L})/iu, other: /(?:pana|pani|twoj|państwa) (?:\p{L}+ )?(?:mail|wiadomo|załącznik)|bez załącznik|poprzedni/iu },
  { says: /(?<!\p{L})(?:bifogat|bifogad|bifogar|vedhæftet|vedhæfter|vedlagt|vedlegger|se bilaga|liitteenä|ohessa)(?!\p{L})/iu, other: /(?<!\p{L})(?:ditt|din|ert|er|deres|dit) (?:\p{L}+ )?(?:mail|mejl|e-post|meddelande|besked|bilaga)|(?:utan|uden|uten) (?:bilaga|vedhæft|vedlegg)|(?:förra|tidigare|sidste|forrige)/iu },
  { says: /添付(?:いたしました|しました|いたします|します|しております|しています|の(?:ファイル|書類|ラベル|資料))|(?:随函附上|附件(?:中|是|为|里)|见附件|请查收附件|已附上)|(?:첨부(?:합니다|했습니다|드립니다|해 드|된 파일|파일을 확인))/u, other: /お客様(?:が|の)[^。]{0,20}添付|添付して(?:ください|いただ)|您(?:的|发来的|提供的)[^。]{0,10}附件|고객님(?:이|께서)[^.]{0,20}첨부/u },
]

/** The same words in a letter that comes in (`../not-came`). What is said of the other one there is somebody else than here. */
export const SAYS_ATTACHED: readonly RegExp[] = LANGUAGES.map(({ says }) => says)

/** "Dear Ada," ends in no full stop, so it stands in the sentence of the next line. */
export const GREETING = new RegExp(String.raw`^\s*(?:${HELLO})(?![\p{L}])[^\n]{0,80}\n\s*`, 'u')

/** The sentences that say that something is with this letter. */
export function speaksOfAttachments(text: string): Array<{ start: number; end: number }> {
  return sentencesOf(text).flatMap(({ start, end }) => {
    const sentence = text.slice(start, end)
    return LANGUAGES.some(({ says, other }) => says.test(sentence) && !other.test(sentence)) ? [{ start: start + (GREETING.exec(sentence)?.[0].length ?? 0), end }] : []
  })
}
