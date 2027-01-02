/**
 * How the mail servers of companies warn of a letter from outside, in the languages in which the other programs that read letters know them. Each company
 * writes its own words, so nothing here is a whole text. What is missing makes a warning stay with the letter, as it was, and the company can enter its own.
 */

/** The same word in several forms, and " " for any room between two words. */
const sentence = (pattern: string): RegExp => new RegExp(`^(?:${pattern})$`.replaceAll(' ', String.raw`\s+`), 'iu')
const inside = (pattern: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${pattern})(?![\\p{L}\\p{N}])`.replaceAll(' ', String.raw`\s+`), 'iu')

/** "Caution:", "WARNING", "Security notice". It says nothing alone: a customer writes "Attention!" too. */
export const LABEL = sentence(
  'caution|warning|attention|alert|notice|important|be careful|stop|security (?:notice|alert|warning|reminder)|phishing (?:alert|warning)|note|please note|' +
    'achtung|vorsicht|warnung|hinweis|wichtig|warnhinweis|sicherheitshinweis|bitte beachten(?: sie)?|' +
    'avertissement|prudence|mise en garde|avis de sécurité|alerte(?: de sécurité)?|important|' +
    'atención|aviso|advertencia|precaución|cuidado|alerta|importante|aviso de seguridad|' +
    'attenzione|avviso|avvertenza|avviso di sicurezza|cautela|let op|waarschuwing|opgelet|pas op|' +
    'atenção|aviso de segurança|uwaga|ostrzeżenie|ostrożnie',
)

const MAIL = '(?:e-?mail message|e-?mail|mail|message)'
/** Who writes it: behind the word for "outside" stands the name of the company, such as "outside of Acme Lamps". */
const NAMED = "(?:[\\s,]+[\\p{L}\\p{N}&.'’@()<>/_+-]+){0,14}"
/** `this` letter, then only words of `between`, such as "was sent by a", and then `outside`. So "the mail to your external service came back" is none. */
const says = (letter: string, between: string, outside: string): string => `${letter}(?: (?:${between}))*? (?:${outside})${NAMED}`

/** One sentence that says by itself that this letter is from outside, or from somebody who has never written. A letter that begins with these words is none of a customer. */
export const FROM_OUTSIDE: readonly RegExp[] = [
  // English
  `external(?: (?:${MAIL}|sender|source|origin))?(?: (?:warning|notice|alert|caution))?|(?:${MAIL}|sender) from outside|outside sender|this is an? (?:external ${MAIL}|${MAIL} from (?:an external|outside)${NAMED})`,
  `(?:please (?:note|be aware)(?: that)?,? )?${says(`(?:this|the) ${MAIL}`, 'has|have|was|is|did|been|you|received|originat\\p{L}+|comes?|came|coming|sent|delivered|to|from|by|an?|the|someone|somebody|sender|address|source|domain|person|party|not', 'outside|external')}`,
  `(?:this|the) ${MAIL} (?:is|was|did) not (?:sent |come |originate )?(?:from|by) (?:someone |somebody |a member |an employee )?(?:inside|within)${NAMED}`,
  `(?:the |this )?sender(?: of this ${MAIL})? is(?: an?| from)? (?:external|outside|not (?:an? )?(?:employee|internal|from|part|member|in|inside|within))${NAMED}`,
  `(?:some people who received this message )?(?:you )?(?:don['’]t|do not) often (?:get|receive) ${MAIL}s? from \\S+(?: \\S+){0,4}`,
  `(?:(?:this ${MAIL} was|was) (?:sent )?(?:by|from) )?(?:a |an |the )?sender (?:ip |address |domain )?(?:that |who |which )?(?:has )?never sent${NAMED}`,
  `(?:this is the first time you(?: have|['’]ve)? received an? ${MAIL} from this sender|you have(?: not|n['’]t) (?:previously |yet )?(?:corresponded|communicated) with this sender)${NAMED}`,
  // German
  `extern(?:e[rsn]?)?(?: (?:e-?mail|mail|nachricht|absender|quelle))?|(?:e-?mail|nachricht|mail) von extern(?:em absender)?`,
  `(?:bitte beachten sie,? (?:dass )?)?${says('(?:diese|die) (?:e-?mail|mail|nachricht)', 'stammt|kommt|kam|wurde|ist|hat|wird|von|aus|vom|nicht|eine[mrn]?|ein|der|dem|den|absender|quelle|person|adresse|e-?mail|mail|nachricht|durch|jemandem|gesendet|verschickt|versendet|empfangen|ursprünglich', 'extern(?:e[nrms]?)?|außerhalb|ausserhalb|außen|aussen')}`,
  `(?:dies|das|hierbei|hier) (?:ist|handelt es sich um) eine (?:e-?mail|mail|nachricht) (?:(?:von|eines|einem) )*(?:extern(?:e[nrms]?)?|außerhalb|ausserhalb|außen|aussen)${NAMED}|(?:dies|das) ist eine externe (?:e-?mail|mail|nachricht)`,
  `(?:der )?absender(?: dieser (?:e-?mail|mail|nachricht))? (?:(?:ist|kommt|befindet sich)(?: (?:von|aus|ein|eine))* (?:externe?r?|außerhalb|ausserhalb|außen|aussen|nicht (?:teil|mitglied|innerhalb))|gehört nicht zu[rm]?)${NAMED}`,
  `sie (?:erhalten|bekommen) (?:nicht (?:oft|häufig)|selten) (?:eine )?(?:e-?mails?|nachrichten) von \\S+(?: \\S+){0,4}`,
  // French
  `(?:e-?mail|courriel|message|expéditeur|mail) externe|externe`,
  says('(?:ce|cet|le) (?:e-?mail|courriel|message|mail|courrier électronique|courrier)', "a|été|envoyé|reçu|émis|est|provient|vient|émane|n['’]est|ne|pas|provenant|de|par|un|une|d['’]une?|la|le|expéditeur|adresse|source|personne|mail|message", "externe|extérieure?|(?:de )?l['’]extérieur|hors|en dehors"),
  `(?:l['’])?expéditeur(?: de ce (?:message|courriel|mail|e-?mail))? (?:est (?:externe|extérieur|en dehors)|(?:n['’]est pas|ne fait pas partie|n['’]appartient pas))${NAMED}`,
  `vous (?:n['’]obtenez|ne recevez|n['’]avez) pas souvent(?: \\S+){1,4} de \\S+(?: \\S+){0,4}`,
  // Spanish
  '(?:correo electrónico|correo|mensaje|e-?mail|remitente) externo|externo',
  says('(?:este|el) (?:correo electrónico|correo|mensaje|e-?mail|mail)', 'se|ha|sido|fue|enviado|recibido|proviene|procede|viene|es|no|de|del|desde|por|una?|remitente|persona|origen|fuente|dirección|originó|origina|la|el', 'extern[oa]|fuera|ajen[oa]|exterior'),
  'no suele recibir(?: \\S+){1,3} de \\S+(?: \\S+){0,4}',
  // Italian
  '(?:e-?mail|messaggio|mittente|posta|mail) estern[oa]|estern[oa]',
  says('(?:questa|questo|la|il) (?:e-?mail|messaggio|mail)', "è|stat[oa]|inviat[oa]|proviene|arriva|ricevut[oa]|provenien\\p{L}+|da|dal|una?|di|non|mittente|fonte|persona|indirizzo", "estern[oa]|(?:dall['’]|all['’])esterno|fuori|al di fuori"),
  'non (?:si ricevono|ricevi|riceve) spesso(?: \\S+){1,3} da \\S+(?: \\S+){0,4}',
  // Dutch
  'externe? (?:e-?mail|mail|bericht|afzender)|extern',
  says('(?:deze|dit|de|het) (?:e-?mail|mail|bericht)', 'is|komt|kwam|afkomstig|van|werd|verzonden|verstuurd|door|een|niet|afzender|persoon|bron|adres|ontvangen', 'externe?|buiten(?:af)?'),
  'u (?:ontvangt|krijgt) niet vaak(?: \\S+){1,3} van \\S+(?: \\S+){0,4}',
  // Portuguese
  '(?:e-?mail|mensagem|remetente) extern[oa]|extern[oa]',
  says('(?:este|esta|o|a) (?:e-?mail|mensagem|mail)', 'foi|é|veio|vem|enviad[oa]|recebid[oa]|originad[oa]|originou-se|provém|de|do|da|por|uma?|remetente|pessoa|fonte|não|se', 'extern[oa]|fora|exterior'),
  'você não (?:costuma receber|recebe)(?: \\S+){1,4} de \\S+(?: \\S+){0,4}',
  // Polish
  '(?:e-?mail|wiadomość|nadawca|mail) zewnętrzn[ya]|zewnętrzn[ya] (?:e-?mail|wiadomość|nadawca|mail)',
  says('(?:ta|ten|niniejsza) (?:wiadomość|e-?mail|mail)', 'pochodzi|została?|był[ao]?|wysłan[ya]|jest|od|z|ze|przez|nadawc\\p{L}+|źródła|osob\\p{L}+|nie|adresu', 'zewnętrzn\\p{L}+|spoza|zewnątrz|poza'),
  'nie (?:często |zwykle )?otrzymujesz(?: \\S+){1,3} od \\S+(?: \\S+){0,4}',
].map(sentence)

/** What such a warning tells its reader to do. Beside one of these stands one of `ABOUT_MAILS`, and none of `MYSELF`. */
export const TELLS = inside(
  `do not|don['’]t|never|avoid|be (?:very |extra |especially )?(?:careful|cautious|wary|aware|vigilant|suspicious)|(?:use|exercise|take|with) (?:extreme |extra |great )?(?:caution|care)|think(?: twice)? before|confirm|verify|make sure|ensure|` +
    'unless|only (?:click|open|if|when)|beware|when in doubt|if (?:in doubt|you (?:are )?(?:do not|don[\'’]t|not|unsure|suspect|have doubts?))|learn (?:why|more)|report|stop|treat|suspicious|' +
    'nicht|keine[nr]?|niemals|nie|vorsicht|vorsichtig|nur|seien sie|prüfen|überprüfen|vergewissern|im zweifel|bei zweifeln|erfahren sie|melden|öffnen sie|achten sie|' +
    'ne|n[\'’]ouvrez|évitez|soyez|faites|vérifiez|assurez-vous|en cas de doute|découvrez|signalez|prudence|sauf|' +
    'no|nunca|evite|tenga|sea|verifique|asegúrese|en caso de duda|a menos que|salvo|obtenga|conozca|reporte|precaución|' +
    'non|mai|evitare|evita|prestare|fare|presti|prestate|verificare|verificate|in caso di dubb\\p{L}+|a meno che|scopri|segnala\\p{L}*|cautela|' +
    'niet|geen|nooit|wees|controleer|open|klik|tenzij|bij twijfel|ontdek|meld|' +
    'não|evite|tenha|seja|verifique|certifique-se|em caso de dúvida|a não ser que|saiba|denuncie|' +
    'nie|nigdy|zachowaj|zachować|sprawdź|upewnij się|w razie wątpliwości|chyba że|dowiedz się|zgłoś',
)
export const ABOUT_MAILS = inside(
  `links?|hyperlinks?|attachments?|sender(?:['’]s)?|phishing|suspicious|contents?|passwords?|credentials|why this is important|this ${MAIL}|external ${MAIL}s?|` +
    'links?|anhänge?n?|anlagen?|dateianhänge?n?|absenders?|inhalte?|warum dies wichtig ist|dieser (?:e-?mail|nachricht)|' +
    'liens?|pièces? jointes?|expéditeurs?|contenu|pourquoi (?:cela|ceci|c[\'’]est) (?:est )?important|' +
    'enlaces?|vínculos?|archivos adjuntos|adjuntos|remitente|contenido|por qué (?:esto )?es importante|' +
    'collegament[oi]|allegat[oi]|mittente|contenuto|perché (?:è|questo è) importante|' +
    'koppelingen|bijlagen?|afzender|inhoud|waarom dit belangrijk is|' +
    'ligações|hiperligações|anexos?|remetente|conteúdo|por que isso é importante|' +
    'łącz(?:a|y)|link(?:i|ów|a)|załącznik\\p{L}*|nadawc\\p{L}+|treś\\p{L}+|dlaczego (?:to|jest to) (?:jest )?ważne',
)
/** Of a paragraph of its own behind the warning only a sentence counts that speaks of a sender whom somebody does not know, or of the people who help. */
export const OF_A_STRANGER = inside(
  `sender|phishing|suspicious|(?:it|service|help) ?-?desk|it (?:department|support|team|security)|information security|absenders?|verdächtig\\p{L}*|it-(?:abteilung|support|sicherheit|hotline|helpdesk)|expéditeur|hameçonnage|suspect\\p{L}*|remitente|sospechos\\p{L}+|mittente|sospett\\p{L}+|afzender|verdacht\\p{L}*|remetente|suspeit\\p{L}+|nadawc\\p{L}+|podejrzan\\p{L}+`,
)
/** Whoever speaks of themselves is the customer: "Please do not open the attachment, I have sent the wrong one." */
export const MYSELF = inside(
  // "i" is "and" in Polish and "the" in Italian, and "je" is "you" in Dutch
  "i (?:have|am|was|do|did|don['’]t|can|could|would|want|need|got|get|think|hope|just|sent|bought|ordered)|i['’](?:m|ve|ll|d)|my|me|mine|we|we['’](?:ve|re|ll)|ich|mir|mich|mein\\p{L}*|wir|je (?:suis|vous|ne|n['’]\\p{L}+|me|voudrais|veux|peux|l['’]\\p{L}+|pense)|j['’]\\p{L}+|mon|ma|mes|moi|nous|yo|mi|mis|me|nosotros|io|mio|mia|miei|mie|noi|ik|mijn|mij|wij|eu|meu|minha|meus|minhas|nós|ja|mój|moja|moje|mnie|mi|my|mam|jestem",
)

/** The mark before a subject: "[EXTERNAL]", "(Ext)", "#External:", "*** Externe ***". */
const MARKS = 'external(?: (?:e-?mail|mail|sender|message))?|ext|extern(?:e[rs]?)?(?: (?:e-?mail|mail|nachricht|absender|bericht))?|externo|externa|(?:e-?mail|mail|correo|mensaje|mensagem|courriel|message|messaggio) extern[eoa]|esterno|esterna|(?:e-?mail|mail|messaggio) estern[oa]|zewnętrzn[ya]|(?:e-?mail|mail|wiadomość) zewnętrzn[ya]'
export const MARK = new RegExp(String.raw`^\s*(?:[\[({<]\s*#?(?:${MARKS})\s*!?\s*[\])}>]\s*[:：\-–—]?|#\s?(?:${MARKS})\s*[:：]|(?:\*{1,3}|!{1,3}|-{2,3}|={2,3})\s*(?:${MARKS})\s*(?:\*{1,3}|!{1,3}|-{2,3}|={2,3})\s*[:：]?|(?:EXTERNAL|EXTERN|EXTERNE|EXTERNO|ESTERNO)\s*[:：])\s*`.replaceAll(' ', String.raw`\s`), 'iu')
