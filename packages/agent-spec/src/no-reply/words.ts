/** The words by which an address, a mail and a form say what they are, in English, German, French, Spanish, Italian, Dutch, Portuguese and Polish. */

/** What stands before the `@` of a mailbox that nobody opens, without the signs between its words. */
export const NOBODY_THERE: ReadonlySet<string> = new Set([
  'noreply', 'noreplies', 'noreplay', 'donotreply', 'donotrespond', 'dontreply', 'neverreply', 'noresponse', 'replynotpossible', 'unmonitored', 'notmonitored',
  'nichtantworten', 'bittenichtantworten', 'keineantwort', 'keineantworten', 'nichtbeantworten', 'antwortnichtmoeglich',
  'nepasrepondre', 'nepasrepondresvp', 'sansreponse', 'pasdereponse', 'noresponder', 'noresponda', 'norespondas', 'nocontestar', 'nocontestes', 'sinrespuesta', 'nonrispondere', 'nonrispondete', 'norisposta',
  'nietbeantwoorden', 'nietantwoorden', 'geenantwoord', 'nietreageren', 'naoresponder', 'naoresponda', 'naorespondas', 'semresposta', 'nieodpowiadac', 'nieodpowiadaj', 'prosimynieodpowiadac', 'bezodpowiedzi',
  // the programs that pass mails on, and those of a website
  'mailerdaemon', 'maildaemon', 'nobody', 'devnull', 'wwwdata', 'wordpress', 'apache', 'httpd', 'nginx', 'bounce', 'bounces', 'contactform', 'webform', 'webformular', 'kontaktformular', 'formulairedecontact', 'formulariodecontacto', 'formulariocontacto', 'contactformulier',
])

/** Beside one of these an address is the one of whoever has filled in the form. */
const LABEL = [
  String.raw`(?:your |my |customer |contact |sender |reply )?e-?mail(?: ?-?address| id)?`, 'email address', 'reply[- ]?to', 'from', 'sender', 'submitted by', 'sent by',
  String.raw`(?:ihre |deine |meine )?e-?mail(?:-| )?adresse`, '(?:ihre |deine |meine )e-?mail', 'mailadresse', 'absender(?:in)?', 'von', 'antwort an', 'eingereicht von',
  String.raw`(?:votre |mon )?(?:adresse )?(?:e-?mail|mail|courriel)`, 'adresse (?:e-?mail|électronique|de messagerie)', 'expéditeur', 'de', 'répondre à',
  String.raw`(?:su |tu |mi )?(?:dirección de )?(?:correo(?: electrónico)?|e-?mail)`, 'remitente', 'responder a',
  String.raw`(?:la tua |il tuo |la sua )?(?:indirizzo )?(?:e-?mail|posta elettronica)`, 'indirizzo (?:e-?mail|di posta elettronica)', 'mittente', 'da', 'rispondi a',
  String.raw`(?:uw |je |jouw )?e-?mail(?:-| )?adres`, 'afzender', 'van', 'antwoord aan',
  String.raw`(?:o seu |seu )?(?:endereço de )?(?:e-?mail|correio eletr[óô]nico)`, 'remetente', 'responder para',
  String.raw`(?:twój |pani |pana )?(?:adres )?(?:e-?mail|mailowy)`, 'adres e-?mail', 'nadawca', 'od', 'odpowiedz do',
].join('|')
/** A line that begins with a label, with what stands behind it or in the line below. In a table a stroke stands between them, and a label can be fat. */
export const LABELLED = new RegExp(String.raw`^[\s>|*_#-]{0,6}(?:${LABEL})\s*(?:\([^)\n]{0,40}\))?\s*[*_]{0,3}\s*(?:[:：|=*]|\t|-(?=\s)|\n)[\s|*_]{0,6}([^\n]{3,400})`, 'gimu')

const NAME = [
  '(?:your |full |customer |contact |sender )?name', 'name of (?:the )?(?:customer|sender)', '(?:ihr |dein )?(?:voller |vollständiger )?name', 'vor-? ?und (?:nachname|zuname|familienname)', 'vollständiger name', 'absender(?:in)?', 'votre nom', 'nom(?: complet| et prénom)?', 'prénom et nom', '(?:su |tu )?nombre(?: completo| y apellidos?)?',
  'nome(?: completo| e cognome| e apelido)?', 'il tuo nome', '(?:uw |volledige )?naam', 'o seu nome', 'imię i nazwisko', 'from', 'von', 'de', 'da', 'van', 'od',
].join('|')
export const NAMED = new RegExp(String.raw`^[\s>|*_#-]{0,6}(?:${NAME})\s*[*_]{0,3}\s*(?:[:：|=]|\t|\n)[\s|*_]{0,6}([^\n]{2,120})`, 'gimu')

const MAIL = String.raw`(?:this|these|the) (?:automated |automatic |automatically generated |auto-generated )?(?:e-?mails?|messages?|mails?|notifications?|address|mailbox|e-?mail address|inbox)`
/** Each in a sentence of its own. */
export const SAYS_SO: readonly RegExp[] = [
  // English
  String.raw`(?:please )?(?:do not|don['’]t|do NOT) (?:reply|respond|answer)(?: directly)?(?: back)?(?: to)? ${MAIL}`, String.raw`(?:please )?(?:do not|don['’]t) (?:reply|respond)(?: directly)?(?: here)?(?=\s*(?:[.!,;:–-]|$))`,
  String.raw`(?:replies|responses|answers|e-?mails|messages|mail) (?:sent )?to ${MAIL} (?:are|is|will|can|cannot|can['’]t)(?: be)? ?(?:not|never|n['’]t)? ?(?:be )?(?:read|monitored|answered|processed|received|delivered|reviewed|seen)`,
  String.raw`${MAIL} (?:is|are) (?:not|never) (?:monitored|read|checked|attended|staffed)`, String.raw`${MAIL} (?:cannot|can['’]t|can not|does not|doesn['’]t) (?:receive|accept|be replied|be answered)[^.\n]{0,40}`, String.raw`(?:an?|this) (?:unmonitored|unattended|send-only|outgoing-only|no-?reply) (?:e-?mail |mail)?(?:address|mailbox|inbox|account)`,
  String.raw`(?:we (?:cannot|can['’]t|are unable to|are not able to)|nobody (?:can|will)) (?:read|answer|reply to|respond to|receive) (?:replies|responses|answers|e-?mails|messages)(?: sent)? to ${MAIL}`,
  // German
  String.raw`(?:bitte )?antworte(?:n sie|t)?(?: bitte)? nicht (?:direkt )?auf (?:diese|dieses|die)(?:r|n|m|s)? (?:automatisch(?:e|en) |automatisch (?:erstellte|generierte|versandte|versendete|erzeugte)n? )?(?:e-?mail|mail|nachricht|adresse|schreiben|benachrichtigung)`, String.raw`bitte (?:nicht (?:direkt )?(?:auf diese (?:e-?mail|mail|nachricht|adresse) )?antworten|antworten sie nicht)(?=\s*(?:[.!,;:–-]|$))`,
  String.raw`(?:antworten|e-?mails|nachrichten|rückantworten)(?: auf diese (?:e-?mail|mail|nachricht|adresse)| an diese (?:e-?mail-?)?adresse) (?:werden|können|wird|kann)(?: leider)? (?:nicht|weder)(?: gelesen| bearbeitet| beantwortet| empfangen| zugestellt| verarbeitet)?[^.\n]{0,40}`, String.raw`(?:dieses postfach|diese (?:e-?mail-?)?adresse|dieser posteingang) (?:wird|ist|kann|empfängt)(?: leider)? (?:nicht (?:regelmäßig )?(?:gelesen|überwacht|abgerufen|bearbeitet|betreut|besetzt|kontrolliert|beantwortet|geprüft)|keine (?:e-?mails|nachrichten|antworten|eingehenden [^.\n]{1,20}))`,
  // French
  String.raw`(?:merci|veuillez|prière)(?: de)? ne pas (?:y )?(?:répondre|repondre)[^.\n]{0,60}`, String.raw`ne (?:répondez|repondez) pas (?:directement )?à (?:ce|cet|cette) (?:e-?mail|mail|courriel|message|adresse)`, String.raw`(?:cette (?:boîte|adresse|messagerie)[^.\n]{0,30}|les réponses à (?:ce|cet|cette) [^.\n]{1,30}) n['’](?:est|sont) pas (?:consultée?s?|lues?|surveillée?s?|relevée?s?|traitée?s?)`,
  // Spanish
  String.raw`(?:por favor,? )?no (?:responda|respondas|responder|conteste|contestes|contestar)(?: directamente)? a (?:este|esta|ese) (?:correo(?: electrónico)?|mensaje|e-?mail|dirección)`, String.raw`(?:este buzón|esta dirección|este correo)[^.\n]{0,30} no (?:se (?:supervisa|revisa|lee|atiende)|es (?:atendido|atendida|supervisad[oa]|revisad[oa]|leíd[oa])|admite respuestas|recibe (?:respuestas|correos))`,
  // Italian
  String.raw`(?:si prega di |per favore,? |ti preghiamo di |la preghiamo di )?non (?:rispondere|risponda|rispondete)(?: direttamente)? a (?:questa|questo|quest['’]) ?(?:e-?mail|mail|messaggio|indirizzo)`, String.raw`(?:questa casella|questo indirizzo)[^.\n]{0,30} non (?:è|viene) (?:monitorat[oa]|presidiat[oa]|lett[oa]|controllat[oa])`,
  // Dutch
  String.raw`(?:gelieve |u kunt |je kunt )?niet (?:te )?(?:antwoorden|reageren|beantwoorden) op (?:deze|dit) (?:e-?mail|mail|bericht|adres)`, String.raw`(?:op |beantwoord )?(?:deze|dit) (?:e-?mail|mail|bericht|mailbox|e-?mailadres|adres)(?: kan| kunt u| kun je| wordt)?(?: a\.?u\.?b\.?| alstublieft)? niet (?:worden )?(?:beantwoord(?:en)?|gelezen|antwoorden|reageren|te beantwoorden|gemonitord)(?: worden)?`, String.raw`(?:antwoord|reageer) (?:a\.?u\.?b\.? |alstublieft )?niet op (?:deze|dit) (?:e-?mail|mail|bericht)`,
  // Portuguese
  String.raw`(?:por favor,? |favor )?não (?:responda|respondas|responder|responde)(?: diretamente)? (?:a )?(?:a |à |ao )?(?:este|esta|esse|essa) (?:e-?mail|mensagem|endereço|correio)`, String.raw`(?:esta caixa|este endereço|este e-?mail)[^.\n]{0,30} não (?:é|está a ser|está sendo) (?:monitorizad[oa]|monitorad[oa]|lid[oa]|verificad[oa])`,
  // Polish
  String.raw`(?:prosimy |proszę )?nie (?:odpowiadać|odpowiadaj|odpowiadajcie|odpisywać)(?: bezpośrednio)? na (?:tę|ten|tego|tą|tej) (?:wiadomość|e-?maila?|maila?|adres|list)`, String.raw`(?:odpowiedzi (?:na (?:tę|ten) [^.\n]{1,20}|wysłane na ten adres)|ta skrzynka|ten adres)[^.\n]{0,20} nie (?:są|jest|będą) (?:czytan[eay]|odczytywan[eay]|monitorowan[eay]|obsługiwan[eay])`,
].map((one) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${one})(?![\p{L}])`, 'iu'))

/** "If this is not for you, please do not reply": nobody has to keep to that who got it. Small print of a company stands below each mail of a person. */
export const ONLY_IF = /(?<![\p{L}])(?:if|unless|should you|falls|wenn|sollten? (?:sie|du)|sofern|sauf|excepto|salvo|indien|als|tenzij|caso|jeśli|jeżeli)(?![\p{L}])|(?:^|,)\s*(?:si(?!\s+prega)|se)(?![\p{L}])/iu
