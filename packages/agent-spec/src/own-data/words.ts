/**
 * How people ask about their own data, in the languages of most letters. `<3>` stands for up to three words in between. `first`: whoever writes speaks of
 * themselves, or it is a title. A right counts only then: notices below a letter name all rights of everybody.
 */
import type { OwnDataAsk } from './index.ts'

export interface WordsOfLanguage {
  asks: Partial<Record<OwnDataAsk, readonly RegExp[]>>
  /** With one of these it is no wish: "do not delete my data", "how do I delete my account?", "if I delete my data, ..." */
  not: Partial<Record<OwnDataAsk, readonly RegExp[]>>
  rights: Partial<Record<OwnDataAsk, readonly RegExp[]>>
  first: RegExp
  /** Advertising. A sentence with neither asks nothing of this kind, and most sentences of a letter have neither. */
  ads: RegExp
  /** Data of whoever writes, or everything that is there about them. */
  own: RegExp
  /** "Then delete it", behind a sentence about these. */
  deleteIt: RegExp
}

const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}'’.-]*`
const GAP = (most: string): string => `(?:${WORD}[,;)]?\\s+){0,${most}}`
/** A whole word at both ends, and any space between two words. Behind a word that can be missing, such as `(?:de )?`, its space is there already. */
export const re = (words: string): RegExp => {
  const gaps = words.replace(/ ?<\d+>(?=$|[|)])/gu, '').replace(/(\)\?)<(\d+)> ?\??/gu, (_, before: string, most: string) => before + GAP(most)).replace(/ ?<(\d+)> ?\??/gu, (_, most: string) => `[,(]?\\s+${GAP(most)}`)
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${gaps.replaceAll(' ?', '\\s*').replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}])`, 'iu')
}
/** Any of these words stands in the sentence, in front of what follows or behind it. */
export const both = (one: string, other: string, most = 6): string => `(?:${one}) <${most}> (?:${other})|(?:${other}) <${most}> (?:${one})`

// ── English ──
const EN = (() => {
  const own = String.raw`my (?:(?:own|personal|private|entire|complete|whole|full|stored|saved|customer|user|client|contact|account|payment|bank|card|credit card|health|medical) )*(?:data(?! ?(?:sheet|plan|cable|volume|usage|roaming|bundle|pack|package|cent(?:re|er)|carrier|card|connection|allowance|set|stick))|information(?! sheet)|info|details|records?|file|profile)`
  const account = String.raw`my (?:(?:own|personal|entire|whole|customer|user|client|online|web ?shop|shop) )*(?:account|profile)(?! (?:number|manager|holder|statement|balance|password|details))`
  const theirs = String.raw`(?:(?:about|on|concerning|regarding|relating to) me(?! and (?:the|my))|(?:photos?|pictures?|images?|videos?|recordings?|records?|data) of me)`
  const things = String.raw`(?:everything|anything|whatever|what|(?:any|all|all of|the|what|which|whatever|every piece of|any and all)(?: (?:of|the|my|other))*(?: (?:personal|private|stored))* (?:data|information|info|details|records?|photos?|pictures?|recordings?))`
  const all = `${things} <8> ${theirs}|${things} ${theirs}`
  const remove = '(?:delete|erase|remove|destroy|purge|wipe|get rid of)'
  const has = '(?:have|hold|keep|store|stored|process|collect|collected|save|saved|possess|own|got)'
  const ads = String.raw`(?:newsletters?|ads|adverts?|advertis\w+|marketing|promotion\w*|promos?|spam|catalogues?|catalogs?|special offers|commercial (?:e-?mails?|messages?))`
  const iDo = String.raw`(?:when|if|after|before|once|unless|how (?:do|can|could|would|should|may)|where (?:do|can)|can|could|may|should|did|do|will|would|must|shall) (?:i|we|one) <2> (?:delete|erase|remove|destroy|wipe)`
  const no = String.raw`(?:do not|don['’]?t|not|never|without|cannot|can['’]?t|won['’]?t|didn['’]?t|did not|no need to)`
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`),
    first: re(String.raw`i|my|me|mine|us|our|(?:request|demand|application) (?:for|of|under|to)|^(?:\p{L}+ )?(?:access|erasure|deletion) request`),
    deleteIt: re(String.raw`(?:delete|erase|remove|destroy) (?:it|them|all of it|all of them|everything|all this|all that|all data|the data)|(?:it|them|everything) <2> (?:deleted|erased|removed)`),
    asks: {
      delete: [
        re(`${remove} <4> (?:${own}|${all}|${account})`), re(`${remove} (?:${own}|${all}|${account})`), re(`(?:forget|delete|erase) (?:me|us)(?! (?:from|off|as|to|if|when|know))`), re(`forget <3> (?:my (?:personal )?data|${all})`),
        re(`(?:deletion|erasure|removal|destruction) of <3> (?:${own}|${all}|${account})`), re(`(?:deletion|erasure|removal|destruction) of (?:${own}|${account})`),
        re(`(?:${own}|${all}|${account}) <3> (?:to be|must be|should be|shall be|gets?|be) <2> (?:deleted|erased|removed|destroyed|wiped)`),
        re(`(?:want|like|have|need|get|wish|demand) <3> (?:${own}|${all}|${account}) <2> (?:deleted|erased|removed|destroyed|wiped)`),
        re(`(?:mind|consider|appreciate|recommend) <3> (?:deleting|erasing|removing) <3> (?:${own}|${account})`), re(`(?:mind|consider|appreciate) <3> (?:deleting|erasing|removing) (?:${own}|${account})`),
        re(`${remove} <3> (?:photos?|pictures?|images?|videos?|recordings?|data) of me`),
      ],
      copy: [
        re(`(?:copy|copies|extract|printout|export|transcript) of <3> (?:${own}|${all})`), re(`copy of (?:${own})`),
        re(`(?:send|give|provide|hand over|email|mail|forward|get|receive|obtain|to have|want(?! to)|need(?! to)|request|transfer) <4> (?:${all})`),
        re(String.raw`(?:send|give|email|mail|export|provide|transfer) <3> (?:all(?: of)? (?:the )?)?my (?:(?:own|personal|stored|saved|customer|user) )+data`), re(String.raw`(?:send|give|email|mail) (?:me|us) <1> (?:all(?: of)? )?my data`),
      ],
      know: [
        re(`(?:what|which|whether|if) <5> (?:data|information|info|details|records) <8> (?:about|on|of|concerning|regarding) me`), re(`(?:what|which|whether|if) <2> you(?:r company)? <2> ${has} <3> (?:about|on|concerning|regarding) me`),
        re(`(?:tell|show|inform) (?:me|us) <4> (?:${all})`), re(`(?:what|which) <3> (?:my )?personal (?:data|information) <4> ${has}`), re(`access to (?:all )?(?:of )?my (?:own )?personal data`), re(`where <1> you <1> (?:get|got|have|obtain|obtained|find) <2> ?my (?:(?:personal|contact|private) )*(?:data|information|details|address|e-?mail|number|name)`),
      ],
      correct: [re(`(?:correct|rectify|amend|fix|put right) <2> (?:my (?:(?:own|personal|private|stored|saved|customer) )*(?:data|information|records?|file)|${all})`), re(`(?:my (?:(?:own|personal|stored|saved|customer) )*(?:data|information|records?|file)|(?:data|information|records?) <5> (?:about|on) me) <3> (?:is|are) <2> (?:wrong|incorrect|inaccurate|outdated|out of date|not correct|not right|not true|false)`)],
      limit: [
        re(String.raw`(?:stop|restrict|limit|cease|pause|object to|objection to|against|no longer|not|don['’]?t|never) <4> (?:process|processing|use|using|usage|store|storing|collect|collecting|analyse|analysing|analyze|analyzing) <3> (?:my (?:own |personal )?(?:data|information|details)|${all})`),
        re(`(?:withdraw|revoke|take back|retract|withdrawing|revoking) <3> consent`),
      ],
      no_sale: [re(String.raw`(?:do not|don['’]?t|not|never|stop|no longer|opt(?:ing)?[ -]out of|object to) <5> (?:sell|selling|sale|share|sharing|pass on|passing on|hand over|disclose|disclosing|give|giving|pass|passing) <4> my (?:own |personal )*(?:data|information|info|details|address|e-?mail|number)`), re(String.raw`(?:do not|don['’]?t|not|never|nobody|no one) <4> my (?:own |personal )*(?:data|information|info|details|address|e-?mail(?: address)?|(?:tele)?phone number|number) <3> (?:sold|shared|passed on|given away|given to|disclosed|handed over|forwarded)`)],
      no_automation: [
        re(String.raw`(?:do not|don['’]?t|not|never|object to|refuse|no) <6> (?:computer|machine|program|algorithm|software|robot|bot|AI|artificial intelligence|automated|automatic|automatically) <5> (?:decide|decides|deciding|decision|decisions|decided)`), re(String.raw`(?:do not|don['’]?t|not|never|object to|refuse) <8> (?:decided?|decisions?) <4> (?:by|from) (?:a|an|your|the)? ?(?:computer|machine|program|algorithm|software|robot|bot|AI)`),
        re(String.raw`(?:computer|machine|program|algorithm|software|robot|bot|AI) (?:should|must|may|shall|is|can)(?: not|not|n['’]t|n['’]?t be allowed| never| not be allowed)(?: to)? (?:decide|deciding|make <2> ?decisions?)`),
        re(String.raw`(?:human|person|human being|real person|somebody|someone|employee) <3> (?:to )?(?:decide|decides|make|makes|review|reviews|check|checks|look at|looks at) <4> (?:decision|decide|decided)`),
      ],
      explain: [re(`(?:explain|explanation|how|why|understand|know|reasons?|logic) <8> (?:${both('decision|decided|decide|decides|reject|rejected|refused?|declined?|turned? down', 'computer|machine|program|algorithm|AI|artificial intelligence|automated|automatic|automatically', 6)})`)],
      no_ads: [
        re(`(?:stop|quit|cease) <4> ${ads}`), re(`(?:stop|quit|cease) (?:sending|emailing|mailing|spamming|texting|writing) (?:to )?(?:me|us) <3> (?:e-?mails?|mails?|messages?|letters?|offers?)`), re(String.raw`(?:do not|don['’]?t|no longer) (?:want|wish|like|need|care) <5> ${ads}`), re(String.raw`(?:do not|don['’]?t|never) send <4> ${ads}`), re(`no (?:more|further) ${ads}`), re(`(?:want|wish|need|like|please) <2> no ${ads} <2> (?:any ?more|from you)`),
        re(String.raw`unsubscribe (?:me|us|my)`), re(String.raw`(?:want|like|wish|please|have|trying|tried|how (?:do|can) i) (?:to )?unsubscribe(?! (?:here|link|button))`),
        re(String.raw`(?:take|remove|delete|strike|get) (?:me|us|my (?:name|address|e-?mail|e-?mail address|number)) <1> (?:off|from|out of) <3> (?:(?:mailing|distribution|e-?mail|marketing|subscribers?|contact|newsletter) (?:list|lists)|newsletters?|your lists?)`),
      ],
    },
    not: {
      delete: [
        re(`${no} <4> (?:delete|erase|remove|destroy|wipe|forget|deleting|erasing)`), re(iDo), re(String.raw`(?:did|do|does|why do|why did|when do|when did) (?:you|they|it|he|she|somebody|someone) <2> (?:delete|erase|remove|destroy|wipe)`), re(String.raw`(?:if|when|unless|before|after|until|because|since|in case) (?:you|they|he|she|it|somebody|someone) <2> (?:delete|erase|remove|destroy|wipe)`),
        re(String.raw`(?:you|they|he|she|it) (?:want|wants|wanted|threaten|threatens|threatened|plan|planned|were going|are going|tried) (?:me )?to (?:delete|erase|remove)`), re(String.raw`(?:delete|erase|remove) <8> from (?:the|this|that|my|our) (?:order|invoice|bill|form|cart|basket|ticket|group|table|sheet|booking|team|project|calendar|waiting list|guest list|event|label|parcel|quote|offer|contract)`),
      ],
      copy: [re(`${no} (?:send|give|provide|email|mail|need|want)`), re(String.raw`(?:do|does) (?:i|we) (?:need|have) to`), re(`information <3> (?:about|on) me(?:et|dic)`)],
      know: [re(String.raw`(?:data|information|details|records) <3> (?:need|require|want|see|read|know)`)],
      limit: [re(String.raw`(?:can|could|does|did|do|have|has) not <3> (?:use|using|process)`), re(String.raw`(?:if|when) (?:i|we) (?:withdraw|revoke)`), re('not (?:able|possible|allowed) to')],
      no_sale: [re(String.raw`(?:did|have|has|could|can) (?:i|we|you) not`), re(String.raw`(?:i|we) (?:do not|don['’]?t|will not|won['’]?t|would not|shall not|did not|didn['’]?t|never|cannot|can['’]?t) (?:give|share|pass|disclose|hand)`), re('not to (?:give|share)')],
      correct: [re(String.raw`(?:if|whether) (?:my|the)`)],
      no_ads: [re(String.raw`(?:did not|didn['’]?t|do not want to|don['’]?t want to|never|by mistake) unsubscribe`)],
    },
    rights: {
      delete: [re('right to (?:be forgotten|erasure|deletion)|^(?:data |account )?(?:erasure|deletion) request')], know: [re('right (?:of|to) access|subject access(?: request)?|data access request|DSAR|right to know (?:what|which) <2> (?:data|information)')], copy: [re('data portability')], correct: [re('right (?:to|of) (?:rectification|correction)')],
      limit: [re('right (?:to|of) (?:restriction|object)|object to the processing')], no_sale: [re('opt[ -]out of (?:the )?(?:sale|sharing)|right to opt[ -]out')],
    },
  }
})()

// ── German ──
const DE = (() => {
  const own = String.raw`(?:mein|unser)(?:e|en|er|em|es)? (?:(?:eigenen|gesamten|ganzen|persönlichen|personenbezogenen|gespeicherten|hinterlegten|privaten|vollständigen|kompletten|sämtlichen|alten) )*(?:personen|kunden|nutzer|benutzer|kontakt|bank|konto|zahlungs|kreditkarten|adress|stamm|gesundheits|bewerbungs|bewerber)?(?:daten|angaben|informationen|datens[aä]tze?)`
  const account = String.raw`mein(?:en|es|em)? (?:(?:ganzes|gesamtes|komplettes|altes|alten) )*(?:kunden|benutzer|nutzer|online|shop)?-?(?:konto|account|profil)(?! ?(?:nummer|auszug|stand))`
  const theirs = String.raw`(?:(?:über|zu|von) (?:mich|mir|meiner person)|mich betreffend\w*|die mich betreffen)`
  const things = String.raw`(?:alles|was|(?:alle|sämtliche|die|welche|irgendwelche|all|aller|der|meine|von allen)(?: (?:personenbezogenen?|persönlichen?|gespeicherten?|anderen|weiteren))* (?:personenbezogenen? )?(?:personen)?(?:daten|informationen|angaben|unterlagen|fotos|bilder|aufnahmen))`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:werbung|werbemails?|werbe-?e-?mails?|werbepost|newsletters?|werbeanrufe|reklame|katalog\w*|spam|mailings?|werbliche\w*)`
  const removed = '(?:gelöscht|entfernt|vernichtet|gelöscht werden|entfernt werden)'
  const want = '(?:möchte|möchten|will|wollen|wünsche|wünschen|bitte|bitten|verlange|fordere|beantrage|bestehe|hätte|dass|soll|sollen|sollten|müssen|lassen)'
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`),
    first: re(String.raw`datenauskunft|selbstauskunft|ich|mir|mich|mein\w{0,2}|(?:antrag|anfrage|ersuchen|bitte|verlangen|widerspruch|auskunft|löschung) (?:auf|um|nach|gemäß|gem\.?|zu[rm]?|gegen)|auskunftsersuchen|löschantrag`),
    deleteIt: re(String.raw`lösch(?:en|t|e) (?:sie |ihr |du )?(?:bitte )?(?:sie|diese|dies|alles|das alles|es|die daten)|(?:sie|diese|dies|alles|das|die daten) <3> (?:zu )?(?:löschen|gelöscht)`),
    asks: {
      delete: [
        re(`(?:lösch(?:en|t|e|st)?|entfern(?:en|t|e|st)|vernichte(?:n|t)?) <5> (?:${own}|${all}|${account})`), re(`(?:${own}|${all}|${account}) <5> (?:zu löschen|löschen|zu entfernen|zu vernichten|vernichten|entfernen)`), re(`(?:löschung|entfernung|vernichtung) <4> (?:${own}|${all}|${account})`),
        re(`${want} <8> (?:${own}|${all}|${account}) <5> ${removed}`), re(`(?:${own}|${all}|${account}) <2> (?:sollen|sollten|müssen|sind) <4> (?:${removed}|zu löschen)`), re('(?:vergessen|löschen) sie mich(?! (?:nicht|aus|von))'), re(`vergiss <2> (?:${own}|${all}|mich)`),
      ],
      copy: [
        re(`(?:kopie|kopien|ausdruck|auszug|abschrift|export) <4> (?:${own}|${all})`), re(`(?:schicken|senden|geben|übermitteln|zusenden|mailen|schick|sende|gib|überlassen|stellen|herausgeben|möchte|will|hätte|brauche|verlange) <5> (?:${all})`), re(`(?:${all}) <5> (?:zusenden|zuschicken|schicken|senden|übermitteln|aushändigen|herausgeben|herauszugeben|zu übermitteln|zuzusenden|zukommen)`), re(`(?:möchte|will|hätte gern\\w*|brauche) <3> (?:${all}) <2> haben`),
        re(String.raw`(?:schicken|senden|geben|übermitteln|mailen) (?:sie )?(?:mir|uns) <2> (?:alle )?meine (?:gespeicherten |persönlichen |personenbezogenen )+(?:daten|angaben)`),
      ],
      know: [
        re(`(?:welche|was für|ob|was) <5> (?:daten|informationen|angaben) <8> (?:über mich|von mir|zu mir|zu meiner person)`), re(`(?<!(?:alles|allem|all das|all dem|weiteres?|anderes?|übrige|sonstige),?\\s)(?:welche|was|ob) <4> (?:über mich|von mir|zu mir|zu meiner person) <5> (?:gespeichert|speichern|gesammelt|sammeln|verarbeiten|verarbeitet|vorliegt|vorliegen|haben|hat|erfasst)`), re(`auskunft <5> (?:${own}|${all}|meine daten|(?:gespeicherten?|personenbezogenen?) daten)`),
        re(`(?:welche) <2> (?:meiner|von meinen) (?:personenbezogenen |persönlichen )?daten`), re(`(?:haben|speichern|verarbeiten|besitzen) sie <4> (?:daten|informationen|angaben) <3> (?:über mich|von mir|zu mir)`), re(String.raw`(?:woher) <5> (?:meine daten|meine adresse|meine e-?mail-?adresse|meine nummer)`),
      ],
      correct: [re(`(?:berichtig(?:en|t|e)|korrigier(?:en|t|e)) <5> (?:${own}|${all})`), re(`(?:${own}|${all}) <5> (?:berichtigen|korrigieren|zu berichtigen|zu korrigieren|berichtigt|korrigiert)`), re(`(?:berichtigung|korrektur) <2> (?:${own})`), re(`(?:${own}|(?:daten|informationen) <4> über mich) <2> (?:sind|ist) <2> (?:falsch|veraltet|unrichtig|fehlerhaft|nicht (?:richtig|korrekt|aktuell))`)],
      limit: [
        re(String.raw`widersprech\w* <5> (?:verarbeitung|nutzung|verwendung|speicherung)`), re(`widerspruch <3> (?:verarbeitung|nutzung|verwendung|speicherung)`), re(`(?:widerruf\\w*|ziehe) <4> einwilligung`), re('einwilligung <4> (?:widerrufen|zurückziehen|widerrufe|zurück)'), re(`(?:einschränkung|sperrung|sperren) <4> (?:${own}|verarbeitung)`), re(`(?:verwenden|nutzen|verarbeiten|speichern|verwendet|nutzt) (?:sie )?<2> (?:${own}) <3> nicht (?:mehr|weiter|länger)`), re(`(?:${own}) <4> (?:nicht (?:mehr|weiter) <2> (?:verwenden|nutzen|verarbeiten|speichern|verwendet|genutzt|verarbeitet|gespeichert)|sperren|zu sperren)`),
      ],
      no_sale: [re(`(?:${own}|meine (?:adresse|e-?mail-?adresse|nummer|telefonnummer)) <4> (?:nicht|niemals|keinesfalls|auf keinen fall|an niemanden) <6> (?:verkaufen|verkauft|weitergeben|weitergegeben|weiterzugeben|weiterverkauf\\w*|teilen|geteilt|weiterleiten|weitergeleitet|geben|gegeben)`), re(`(?:geben|verkaufen|teilen|leiten) sie <2> (?:${own}|meine (?:adresse|e-?mail-?adresse|nummer|telefonnummer)) <2> (?:nicht|niemals|keinesfalls|auf keinen fall|an niemanden)`), re(`(?:nicht|kein\\w*) <5> (?:weitergabe|verkauf) <3> (?:${own}|daten)`), re(`widersprech\\w* <5> (?:weitergabe|verkauf)`)],
      no_automation: [re(String.raw`(?:nicht|kein\w*|widersprech\w*|ablehn\w*|lehne) <8> (?:computer|maschine|programm|algorithmus|software|roboter|bot|ki|künstliche\w* intelligenz|automatisch\w*|automatisiert\w*) <6> (?:entscheid\w*|entschieden)`), re(String.raw`(?:computer|maschine|programm|algorithmus|roboter|bot|ki) <4> (?:nicht|niemals) <4> (?:entscheid\w*|entschieden)`), re('(?:mensch|mitarbeiter|mitarbeiterin|person|menschen) <4> (?:entscheidet|entscheiden|die entscheidung <2> (?:prüft|überprüft|trifft|prüfen|überprüfen))')],
      explain: [re(`(?:erklär\\w*|erläuter\\w*|warum|wieso|weshalb|wie|begründ\\w*|nachvollziehen|logik) <8> (?:${both(String.raw`entscheid\w*|entschieden|abgelehnt`, String.raw`computer|maschine|programm|algorithmus|ki|künstliche\w* intelligenz|automatisch\w*|automatisiert\w*`, 6)})`)],
      no_ads: [
        re(`(?:kein|keine|keinen|keinerlei) (?:weitere[nr]?|weiter|mehr)? ?${ads}`), re(`(?:kein|keine|keinen|keinerlei) <2> ${ads} <3> (?:mehr|erhalten|bekommen|schicken|senden|zusenden|zuschicken|wünsche|haben)`), re(`(?:abmelden|austragen|abbestellen|abbestelle|kündigen|stoppen|einstellen) <4> ${ads}`), re(`${ads} <4> (?:abmelden|austragen|abbestellen|abbestelle|ab|stoppen|einstellen|kündigen)`),
        re(String.raw`(?:nehmen|streichen|löschen|entfernen|tragen) sie (?:mich|uns|meine (?:adresse|e-?mail-?adresse|nummer)) <2> (?:aus|von) <3> (?:verteiler\w*|newsletter\w*|mailingliste|mailing-liste|e-?mail-?liste|ihrer liste)`), re(`widersprech\\w* <5> (?:werbung|direktwerbung|werbezwecke\\w*|zu werbezwecken)`), re(`(?:${own}|meine (?:adresse|e-?mail-?adresse|nummer)) <5> (?:nicht|keinesfalls) <4> (?:werbung|werbezwecke\\w*)`),
      ],
    },
    not: {
      delete: [
        re(String.raw`(?:nicht|nie|niemals|keinesfalls|auf keinen fall|ohne) <4> (?:zu )?(?:lösch\w*|gelöscht|entfern\w*|vernichte\w*)(?! (?:sie|bitte))`), re(`(?:lösch(?:en|t|e|st)?|entfern(?:en|t|e|st)) <9> (?:nicht|keinesfalls|niemals)`), re(String.raw`(?:wie|wo|wann|kann|könnte|wenn|falls|nachdem|bevor|sobald|ob|darf|soll|muss|dass|als) (?:ich|wir|man) <5> (?:lösche|löschen|entferne|entfernen|lösche|löschte)(?! (?:lassen|zu lassen))`), re(String.raw`wie (?:kann|könnte|muss|soll|geht|lösche|löscht|entferne) (?:ich|man|wir|das)? ?<5> (?:lösch\w*|konto|account|profil|daten)`),
        re(String.raw`lösche ich`), re(String.raw`(?:wurde|wurden|worden|hat|hatte|hatten|habt|habe ich|ich habe|wir haben|haben sie|haben wir|ist|sind bereits|sind schon) <7> (?:gelöscht|entfernt|vernichtet)`), re(`^(?:werden|wird|wann|warum|wieso|sind) <9> (?:gelöscht|entfernt)`), re(String.raw`(?:aus|von) (?:der|dem|dieser|diesem|meiner|meinem) (?:bestellung|rechnung|formular|warenkorb|ticket|gruppe|tabelle|buchung|team|projekt|kalender|warteliste|gästeliste|angebot|etikett|vertrag|lieferung) <5> (?:lösch\w*|entfern\w*)`), re(String.raw`(?:lösch\w*|entfern\w*) <8> (?:aus|von) (?:der|dem|dieser|diesem|meiner|meinem) (?:bestellung|rechnung|formular|warenkorb|ticket|gruppe|tabelle|buchung|team|projekt|kalender|warteliste|gästeliste|angebot|etikett|vertrag|lieferung)`),
      ],
      copy: [re(String.raw`(?:nicht|kein\w*) <3> (?:schicken|senden|geben|brauche|haben)`), re(String.raw`(?:die )?(?:daten|informationen) (?:von|zu) mir (?:bekommen|erhalten)`)],
      know: [re(String.raw`(?:daten|informationen|angaben) <4> (?:brauchen|benötigen|benötigt|braucht|wollen|fehlen)`), re(String.raw`(?:brauchen|benötigen|benötigt|braucht|fehlen) <4> (?:von mir|über mich)`), re('(?:von|zu) mir <2> (?:bekommen|erhalten)')],
      limit: [re('(?:wenn|falls|ob) ich')],
      no_ads: [re(String.raw`(?:bekomme|erhalte|habe|finde|sehe|kam|gab) <2> (?:kein|keine|keinen) <4>`)],
    },
    rights: {
      delete: [re('recht auf (?:vergessenwerden|vergessen werden|löschung)|(?:antrag|bitte) (?:auf|um) löschung (?:meiner|aller|sämtlicher|der) <3> daten')], know: [re(String.raw`recht auf auskunft|auskunftsrecht|auskunftsersuchen|(?:antrag|bitte|ersuche) (?:auf|um) <3> auskunft (?:nach|gemäß|gem\.?|über) <3> (?:art\.?|artikel|dsgvo|ds-gvo|daten)|datenauskunft|selbstauskunft`)], copy: [re('datenübertragbarkeit')], correct: [re('recht auf berichtigung')],
      limit: [re('widerspruchsrecht|recht auf einschränkung')],
    },
  }
})()

// ── French ──
const FR = (() => {
  const own = String.raw`(?:mes|nos) (?:(?:propres|anciennes) )?(?:données|informations|coordonnées)(?: (?:personnelles|privées|bancaires|client|à caractère personnel))?`
  const account = String.raw`mon (?:compte|profil)(?! (?:bancaire|en banque))`
  const theirs = '(?:sur moi|me concernant|à mon sujet|à propos de moi|qui me concernent?)'
  const things = String.raw`(?:tout ce (?:que|qui)|(?:toutes les|les|quelles|toutes|des|l['’]ensemble des)(?: autres)? (?:données|informations|photos)(?: personnelles)?)`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:newsletters?|publicités?|pub|pubs|spams?|lettres? d['’]information|infolettres?|e-?mails? (?:publicitaires?|commerciaux)|courriels? publicitaires?|prospections?|démarchage|catalogues?)`
  const verb = '(?:supprim(?:er|ez|e|iez)|effac(?:er|ez|e|iez)|détru(?:ire|isez)|retir(?:er|ez))'
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`), first: re(String.raw`je|moi|me|mes|mon|ma|(?:demande|droit) (?:de|d['’]\w+|à)`.replace(String.raw`\w+`, String.raw`[\p{L}]+`)),
    deleteIt: re(String.raw`(?:supprim|effac)ez[- ](?:les|le|la|tout)|(?:les|tout) (?:supprimer|effacer)`),
    asks: {
      delete: [re(`${verb} <4> (?:${own}|${all}|${account})`), re(`(?:suppression|effacement|destruction) (?:de )?<3> ?(?:${own}|${all}|${account})`), re(`(?:suppression|effacement) de (?:${own}|${account})`), re(`(?:${own}|${all}|${account}) <2> (?:soi(?:en)?t|être|soient) <2> (?:supprimée?s?|effacée?s?|détruite?s?)`), re(`oubliez[- ]moi`)],
      copy: [re(`(?:copie|copies|extrait|export) (?:de )?<3> ?(?:${own}|${all})`), re(`copie de (?:${own})`), re(`(?:envoy(?:er|ez)|transmett(?:re|ez)|communiqu(?:er|ez)|fourni(?:r|ssez)|donn(?:er|ez)|recevoir|obtenir)(?:[- ]moi)? <4> (?:${all})`), re(`(?:envoy(?:er|ez)|transmett(?:re|ez)|communiqu(?:er|ez))(?:[- ]moi)? <2> mes données(?: personnelles)?`)],
      know: [re(`(?:quelles?|quels?|si) <4> (?:données|informations) <8> ${theirs}`), re(`(?<!tout\\s)ce que vous <4> ${theirs}`), re(`accès à (?:toutes )?(?:mes) données`), re(`d['’]où <4> mes (?:données|coordonnées)`)],
      correct: [re(`(?:corrig(?:er|ez)|rectifi(?:er|ez)) <3> (?:mes (?:données|informations)|${all})`), re(`rectification de <2> ?mes (?:données|informations)`), re(`mes (?:données|informations)(?: personnelles)? <2> sont <2> (?:fausses|erronées|inexactes|incorrectes|périmées|obsolètes)`)],
      limit: [re(String.raw`(?:m['’]oppose|s['’]opposer|opposer|opposition) <3> (?:traitement|utilisation|usage|conservation)`), re(`(?:retire|retirer|révoque|révoquer) <2> consentement`), re(`(?:limit(?:er|ez|ation)|cess(?:er|ez)|arrêt(?:er|ez)) <5> (?:traitement|traiter|utilis(?:er|ation)) <4> mes (?:données|informations)`), re(`ne plus (?:utiliser|traiter) <2> mes (?:données|informations)`)],
      no_sale: [re(`(?:ne|pas|jamais|refuse|m['’]oppose) <5> (?:vend(?:re|ez|ues?)|vente|partag(?:er|ez|e|ées?)|transmett(?:re|ez)|transmises?|céd(?:er|ez|ées?)|communiqu(?:er|ez|ées?)|donn(?:er|ez)) <4> (?:mes (?:données|informations|coordonnées)|mon (?:adresse|e-?mail|numéro)|à des tiers)`), re(`(?:${own}) <3> ne <3> (?:pas|jamais) <3> (?:vendues?|partagées?|transmises?|cédées?|communiquées?)`)],
      no_automation: [re(String.raw`(?:ne|pas|refuse|m['’]oppose|contre) <8> (?:ordinateur|machine|programme|algorithme|logiciel|robot|ia|intelligence artificielle|automatique|automatiquement|automatisée?s?) <5> (?:décid\p{L}*|décision\p{L}*)`), re(String.raw`(?:décision\p{L}*|décid\p{L}*) <5> (?:pas|jamais) <4> (?:par (?:un|une|votre) )(?:ordinateur|machine|programme|algorithme|robot|ia)`), re(String.raw`(?:humain|personne|être humain|employé|conseiller) <3> (?:décide|prenne|réexamine|examine|revoie) <3> (?:décision)?`)],
      explain: [re(`(?:expliqu\\p{L}*|explication\\p{L}*|comment|pourquoi|raisons?|logique) <8> (?:${both(String.raw`décision\p{L}*|décid\p{L}*|refusée?|rejetée?`, 'ordinateur|machine|programme|algorithme|ia|intelligence artificielle|automatique|automatiquement|automatisée?s?', 6)})`)],
      no_ads: [re(`(?:ne|plus|arrêt(?:er|ez)|cess(?:er|ez)|stop) <5> (?:recevoir|envoy(?:er|ez)|veux|souhaite|désire|stop)? ?<4> ${ads}`), re(`(?:désabonn(?:er|ez)|désinscri(?:re|vez))(?:[- ](?:moi|nous))?(?! (?:ici|cliquez))`), re(`(?:retir|enlev|supprim|effac)(?:er|ez)[- ](?:moi|nous|mon adresse|mon e-?mail) <2> (?:de|des) <3> (?:listes?|newsletters?|fichiers?)`)],
    },
    not: {
      delete: [re(`(?:ne|n['’]) <3> (?:supprim|effac)\\p{L}* (?:pas|surtout pas|jamais)`), re(`ne (?:pas|surtout pas|jamais) <2> (?:supprimer|effacer)`), re(String.raw`(?:comment|où) <5> (?:supprimer|effacer)`), re(String.raw`(?:puis-je|si je|quand je|lorsque je|avant de|après avoir|est-ce que je (?:peux|dois)) <4> (?:supprim|effac)\p{L}*`), re(String.raw`(?:supprim|effac|retir)\p{L}* <8> (?:de la|du|de ma|de mon|de cette|de ce) (?:commande|facture|formulaire|panier|ticket|groupe|tableau|réservation|équipe|projet|calendrier|étiquette|devis|contrat)`)],
      copy: [re(`ne <3> (?:envoy|transmett|donn)\\p{L}* pas`)], know: [re(String.raw`(?:avez-vous besoin|vous faut-il|besoin de) <6>`)],
      limit: [re('si je retire')], no_ads: [re(String.raw`(?:ne|n['’]) <2> (?:reçois|ai) <4> (?:pas|jamais|rien|plus)`)],
    },
    rights: {
      delete: [re(String.raw`droit à l['’](?:oubli|effacement)|droit de suppression|demande (?:de suppression|d['’]effacement) de <3> données`)], know: [re(String.raw`droit d['’]accès|demande d['’]accès (?:à|aux) <3> données`)], copy: [re('droit à la portabilité|portabilité (?:de|des) <2> ?données')], correct: [re('droit de rectification')],
      limit: [re(String.raw`droit d['’]opposition|droit à la limitation`)],
    },
  }
})()

// ── Spanish ──
const ES = (() => {
  const own = String.raw`(?:mis|nuestros) (?:propios )?datos(?: (?:personales|bancarios|privados|de cliente|de contacto))?|mi informaci[oó]n(?: personal)?`
  const account = String.raw`mi (?:cuenta|perfil)(?! (?:bancaria|corriente|de banco))`
  const theirs = '(?:sobre mí|sobre mi|de mí|acerca de mí|sobre mi persona|que me conciernen?|referentes a mí)'
  const things = String.raw`(?:todo lo que|(?:todos los|los|qué|que|cuáles|toda la|la)(?: demás)? (?:datos|información|informacion|fotos)(?: personales| personal)?)`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:publicidad|newsletters?|bolet[ií]n(?:es)?|propaganda|correos? (?:publicitarios?|comerciales?|promocionales?)|spam|anuncios|cat[aá]logos?|promociones)`
  const verb = '(?:elimin(?:ar|en|e|ad|es)|borr(?:ar|en|e|ad|es|a)|suprim(?:ir|an|a)|destru(?:ir|yan|ya))'
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`), first: re('yo|me|mi|mis|mí|(?:solicitud|derecho|petición) (?:de|al|a la)|solicito|quiero|exijo|pido'), deleteIt: re('(?:elimínen|bórren|elimín|bórr|elimina|borra|eliminar|borrar|suprimir)e?(?:los|las|lo|la|lo todo|los todos)|(?:eliminar|borrar) todo'),
    asks: {
      delete: [re(`${verb} <4> (?:${own}|${all}|${account})`), re(`(?:eliminación|supresión|borrado|cancelación) de <3> ?(?:${own}|${all})`), re(`(?:${own}|${all}|${account}) <1> sean? <1> (?:eliminad|borrad|suprimid)[oa]s?`), re(`(?:olvíden|olvíde)(?:se de )?(?:me|mí)`)],
      copy: [re(`(?:copia|copias|extracto) de <3> ?(?:${own}|${all})`), re(`(?:env[ií](?:ar|en|e|enme|eme)|envíen(?:me)?|mand(?:ar|en|e|enme|eme)|mánden(?:me)?|facilit(?:ar|en|e|enme)|dar|den(?:me)?|proporcion(?:ar|en|e)|recibir|obtener) <4> (?:${all})`), re(`(?:env[ií](?:ar|en|enme|eme)|envíenme|mándenme|enviarme) <2> mis datos(?: personales)?`)],
      know: [re(`(?:qué|que|cuáles|si) <4> (?:datos|información) <8> ${theirs}`), re(`(?<!todo\\s)(?:qué|lo que) <3> (?:tienen|guardan|almacenan|conservan|saben) <4> ${theirs}`), re('acceso a <2> ?mis datos'), re(`de dónde <4> mis datos`)],
      correct: [re(`(?:correg(?:ir|id)|corrij(?:an|a)|rectifi(?:car|quen|que)) <3> (?:mis datos|mi información|${all})`), re('rectificación de <2> ?mis datos'), re(`mis datos(?: personales)? <2> (?:son|están) <2> (?:incorrectos|erróneos|equivocados|falsos|mal|desactualizados)`)],
      limit: [re('(?:me opongo|oponerme|oposición) <2> (?:tratamiento|uso|utilización)'), re('(?:retiro|retirar|revoco|revocar) <2> consentimiento'), re('(?:limit(?:ar|en|ación)|dej(?:ar|en|e) de|no|cesen?) <4> (?:tratamiento|tratar|traten|usar|usen|utilizar|utilicen|uso) <3> mis datos')],
      no_sale: [re(`(?:no|nunca|jamás) <4> (?:vend(?:er|an|a|áis)|compart(?:ir|an|a)|ced(?:er|an|a)|d(?:ar|en|é)|transmit(?:ir|an)|pas(?:ar|en)) <3> (?:mis datos|mi información|mi (?:dirección|correo|número)|a terceros)`)],
      no_automation: [re(String.raw`(?:no|rechazo|me opongo) <8> (?:ordenador|computadora|máquina|programa|algoritmo|robot|bot|ia|inteligencia artificial|automáticamente|automátic[oa]s?|automatizad[oa]s?) <5> (?:decid\p{L}*|decisi[oó]n\p{L}*)`), re(String.raw`(?:no|rechazo|me opongo) <4> (?:decisi[oó]n\p{L}*|decid\p{L}*) <4> (?:ordenador|computadora|máquina|programa|algoritmo|robot|ia|automátic[oa]s?|automatizad[oa]s?)`), re('(?:persona|humano|empleado) <3> (?:decida|tome la decisión|revise <2> ?decisión)')],
      explain: [re(`(?:expli\\p{L}*|cómo|por qué|motivos?|razones|lógica) <8> (?:${both(String.raw`decisi[oó]n\p{L}*|decid\p{L}*|rechazad[oa]`, 'ordenador|computadora|máquina|programa|algoritmo|ia|inteligencia artificial|automáticamente|automátic[oa]|automatizad[oa]', 6)})`)],
      no_ads: [re(`(?:no|dej(?:ar|en|e|ad) de|basta de|stop|ni) <5> ${ads}`), re(`(?:darme|dadme|denme|dar|dé?nme|cancelar) <2> (?:de )?baja <4> (?:${ads}|lista|suscripción|suscripciones)`), re(`(?:quítenme|elimínenme|bórrenme|sáquenme|quitarme|eliminarme|borrarme) <1> ?(?:de|del) <3> (?:lista|listas|boletín|newsletter)`)],
    },
    not: {
      delete: [re(`no <3> ${verb}`), re(String.raw`(?:cómo|como|dónde) <4> (?:eliminar|borrar|suprimir|elimino|borro)`), re(String.raw`(?:puedo|si|cuando|al|antes de|después de) (?:yo )?(?:eliminar|borrar|elimino|borro|suprimo)`), re(String.raw`(?:elimin|borr|quit)\p{L}* <8> (?:del|de la|de mi|de este|de esta) (?:pedido|factura|formulario|carrito|ticket|grupo|tabla|reserva|equipo|proyecto|calendario|etiqueta|presupuesto|contrato)`)],
      copy: [re(`no <2> (?:env|mand|d)\\p{L}*`)], know: [re(String.raw`(?:necesitan?|hace falta|hacen falta|faltan?) <6>`)], limit: [re('no (?:puedo|se puede|pude|pueden) <2>'), re('si (?:retiro|revoco)')],
      no_ads: [re(String.raw`no (?:he recibido|recibí|hemos recibido|recibo|encuentro|veo|tengo|me llega|me ha llegado|hay) <4>`)],
    },
    rights: {
      delete: [re('derecho (?:al olvido|de supresión|a la supresión|de cancelación)')], know: [re('derecho de acceso|solicitud de acceso a <3> datos')], copy: [re('derecho a la portabilidad|portabilidad de <2> ?datos')], correct: [re('derecho (?:de|a la) rectificación')], limit: [re('derecho de oposición|derecho a la limitación')],
    },
  }
})()

// ── Italian ──
const IT = (() => {
  const own = String.raw`(?:i |dei |ai )?(?:miei|nostri) dati(?: (?:personali|bancari|di contatto))?|(?:le |delle )?mie informazioni(?: personali)?`
  const account = String.raw`(?:il |del )?mio (?:account|profilo|conto cliente)`
  const theirs = '(?:su di me|sul mio conto|che mi riguard\\p{L}*|di me|sulla mia persona)'
  const things = String.raw`(?:tutto (?:ciò|quello) che|tutto quanto|(?:tutti i|i|quali|tutte le|le|che)(?: altri)? (?:dati|informazioni|foto)(?: personali)?)`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:pubblicità|newsletter|e-?mail (?:pubblicitarie|promozionali|commerciali)|spam|promozioni|messaggi promozionali|cataloghi|catalogo)`
  const verb = '(?:cancell(?:are|ate|i|ino|a)|elimin(?:are|ate|i|ino|a)|rimuov(?:ere|ete|a|ano|i)|distrugg(?:ere|ete))'
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`), first: re('io|mi|mio|mia|miei|mie|me|(?:richiesta|diritto) (?:di|alla|all[\'’]\\p{L}+)|chiedo|voglio|vorrei'), deleteIt: re('(?:cancell|elimin)(?:ateli|ali|arli|atele|ate tutto|are tutto|atelo)'),
    asks: {
      delete: [re(`${verb} <4> (?:${own}|${all}|${account})`), re(`(?:cancellazione|eliminazione|rimozione) (?:di )?<3> ?(?:${own}|${all}|${account})`), re(`(?:cancellazione|eliminazione|rimozione) (?:${own}|${account})`), re(`(?:${own}|${all}|${account}) <1> (?:venga(?:no)?|sia(?:no)?) <1> (?:cancellat|eliminat|rimoss)[oai]`), re('dimenticatemi|dimenticate <2> di me')],
      copy: [re(`(?:copia|copie|estratto) (?:di )?<3> ?(?:${own}|${all})`), re(`copia (?:dei|delle) mi(?:ei|e) (?:dati|informazioni)`), re(`(?:invi(?:are|ate|atemi|armi|i)|mand(?:are|ate|atemi|armi)|forn(?:ire|ite|itemi|irmi)|d(?:are|atemi|armi)|trasmett(?:ere|ete|etemi)|ricevere|avere|ottenere) <4> (?:${all})`), re('(?:inviatemi|mandatemi|inviarmi|mandarmi) <2> (?:i )?miei dati')],
      know: [re(`(?:quali|che|se) <4> (?:dati|informazioni) <8> ${theirs}`), re(`(?:cosa|che cosa) <3> (?:avete|conservate|memorizzate|sapete) <4> ${theirs}`), re('accesso (?:a tutti )?(?:ai )?miei dati'), re('da dove <4> miei dati')],
      correct: [re(`(?:corregg(?:ere|ete|a|ano)|rettific(?:are|ate|hi)) <3> (?:(?:i )?miei dati|le mie informazioni|${all})`), re('rettifica (?:dei )?miei dati'), re(`miei dati(?: personali)? <2> sono <2> (?:sbagliati|errati|inesatti|scorretti|non corretti|vecchi)`)],
      limit: [re('(?:mi oppongo|oppormi|opposizione) <2> (?:trattamento|uso|utilizzo)'), re('(?:revoco|revocare|ritiro|ritirare) <3> consenso'), re('(?:limitare|limitate|limitazione|non|smett(?:ere|ete) di) <4> (?:trattamento|trattare|trattate|usare|usate|utilizzare|utilizzate|utilizzo) <3> miei dati')],
      no_sale: [re('(?:non|mai) <4> (?:vend(?:ere|ete|iate|ano)|condivid(?:ere|ete|iate)|ced(?:ere|ete|iate)|d(?:are|ate|iate)|trasmett(?:ere|ete|iate)|comunic(?:are|ate)) <4> (?:miei dati|mie informazioni|il mio (?:indirizzo|numero)|la mia e-?mail|a terzi)')],
      no_automation: [re(String.raw`(?:non|rifiuto|mi oppongo) <8> (?:computer|macchina|programma|algoritmo|software|robot|bot|ia|intelligenza artificiale|automaticamente|automatic\p{L}*|automatizzat\p{L}*) <5> (?:decid\p{L}*|decision\p{L}*)`), re(String.raw`(?:non|rifiuto|mi oppongo) <4> (?:decision\p{L}*|decid\p{L}*) <4> (?:computer|macchina|programma|algoritmo|robot|ia|automatic\p{L}*|automatizzat\p{L}*)`), re('(?:persona|essere umano|umano|dipendente) <3> (?:decida|prenda la decisione|riveda <2> ?decisione)')],
      explain: [re(`(?:spieg\\p{L}*|come|perché|motiv\\p{L}*|logica) <8> (?:${both(String.raw`decision\p{L}*|deciso|rifiutat[oa]|respint[oa]`, String.raw`computer|macchina|programma|algoritmo|ia|intelligenza artificiale|automaticamente|automatic\p{L}*|automatizzat\p{L}*`, 6)})`)],
      no_ads: [re(`(?:non|niente|basta|stop|smett(?:ere|ete) di|nessuna) <5> ${ads}`), re('(?:disiscriv(?:ere|ermi|etemi|ete)|cancell(?:atemi|armi)|togli(?:etemi|ermi)|rimuovetemi|rimuovermi) <2> ?(?:dalla|dalle|dal|da) <3> (?:lista|liste|newsletter|mailing list)'), re('disiscrivetemi|voglio disiscrivermi|vorrei disiscrivermi')],
    },
    not: {
      delete: [re(`non <3> ${verb}`), re('(?:come|dove) <4> (?:cancell|elimin|rimuov)\\p{L}*'), re('(?:posso|se|quando|prima di|dopo aver) <1> ?(?:cancellare|eliminare|cancello|elimino|cancellato|eliminato)'), re(String.raw`(?:cancell|elimin|rimuov|togli)\p{L}* <8> (?:dall['’]|dal|dalla|dal mio|dalla mia|da questo|da questa) ?(?:ordine|fattura|modulo|carrello|ticket|gruppo|tabella|prenotazione|squadra|progetto|calendario|etichetta|preventivo|contratto)`)],
      copy: [re('non <2> (?:invi|mand|d)\\p{L}*')], know: [re('(?:servono|vi serve|avete bisogno|mancano) <6>')], limit: [re('non (?:riesco|posso|si può|funziona) <2>'), re('se (?:revoco|ritiro)')], no_ads: [re('non (?:ricevo|trovo|vedo|ho|mi arriva|è arrivat\\p{L}*) <4>')],
    },
    rights: {
      delete: [re(String.raw`diritto all['’]oblio|diritto alla cancellazione|diritto di cancellazione`)], know: [re(String.raw`diritto di accesso|richiesta di accesso ai <3> dati`)], copy: [re('diritto alla portabilità|portabilità dei <2> ?dati')], correct: [re('diritto di rettifica')], limit: [re('diritto di opposizione|diritto di limitazione|diritto alla limitazione')],
    },
  }
})()

// ── Dutch ──
const NL = (() => {
  const own = String.raw`(?:mijn|onze) (?:(?:eigen|persoonlijke|opgeslagen|volledige) )*(?:persoons|klant|bank|contact|betaal|account)?(?:gegevens|data|informatie)`
  const account = String.raw`mijn (?:(?:hele|oude) )?(?:klant|gebruikers|online)?-?(?:account|profiel)`
  const theirs = '(?:over mij|over me|van mij|van me|die mij betreffen|aangaande mij)'
  const things = String.raw`(?:alles wat|alles|wat|(?:alle|de|welke)(?: (?:andere|persoonlijke|opgeslagen))* (?:persoons)?(?:gegevens|informatie|data|foto['’]?s))`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:reclame|reclamemails?|nieuwsbrief|nieuwsbrieven|newsletters?|spam|advertenties|aanbiedingen|catalogus|marketing\p{L}*)`
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`), first: re('ik|mij|me|mijn|(?:verzoek|recht) (?:om|tot|op|van)|inzageverzoek|verwijderverzoek'), deleteIt: re('(?:verwijder|wis|vernietig) (?:dan |u |ze |deze |alles |die |het |ook )*(?:ze|deze|alles|die|het)|(?:ze|deze|alles|die) <2> (?:te )?(?:verwijderen|wissen)'),
    asks: {
      delete: [re(`(?:verwijder(?:en|t)?|wis(?:sen|t)?|vernietig(?:en|t)?) <4> (?:${own}|${all}|${account})`), re(`(?:${own}|${all}|${account}) <5> (?:te verwijderen|verwijderen|te wissen|wissen|te vernietigen|vernietigen)`), re(`(?:verwijdering|wissing|vernietiging) van <3> ?(?:${own}|${all}|${account})`), re(`(?:wil|willen|graag|eis|dat|moeten|verzoek) <6> (?:${own}|${all}|${account}) <4> (?:verwijderd|gewist|vernietigd)`), re('vergeet mij(?! niet)')],
      copy: [re(`(?:kopie|kopieën|afschrift|overzicht) van <3> ?(?:${own}|${all})`), re(`(?:stuur|stuurt|sturen|geef|geven|mail|verstrek|verstrekken|ontvangen|hebben) <5> (?:${all})`), re(`(?:${all}) <4> (?:sturen|toesturen|te sturen|ontvangen|opsturen|geven|verstrekken)`)],
      know: [re(`(?:welke|wat voor|of|wat) <4> (?:persoonsgegevens|gegevens|informatie|data) <8> ${theirs}`), re(`(?<!alles\\s)wat <3> ${theirs} <4> (?:weten|weet|hebben|heeft|bewaren|bewaart|opgeslagen|opslaan|opslaat)`), re('inzage in <2> ?mijn (?:persoons)?gegevens'), re('hoe <3> aan mijn (?:gegevens|adres|nummer|e-?mail\\p{L}*)')],
      correct: [re(`(?:corrigeer|corrigeren|verbeter|verbeteren|rectificeer|rectificeren) <3> (?:${own}|${all})`), re(`(?:${own}|gegevens over mij) <3> (?:corrigeren|te corrigeren|verbeteren|te verbeteren)`), re(`mijn (?:persoons|klant)?gegevens <2> (?:kloppen niet|zijn <2> ?(?:onjuist|fout|verkeerd|verouderd|niet juist))`)],
      limit: [re('bezwaar <4> (?:verwerking|gebruik|verwerken|gebruiken)'), re('(?:trek|intrekken|herroep) <3> toestemming'), re('toestemming <2> (?:in|intrekken|in te trekken)'), re(`(?:${own}) <3> niet (?:meer|langer|verder) <2> (?:gebruiken|verwerken|gebruikt|verwerkt|te gebruiken|te verwerken)`), re('(?:beperk|beperken|beperking) <4> (?:verwerking|gebruik) <4> ?(?:mijn|gegevens)')],
      no_sale: [re(`(?:${own}|mijn (?:adres|nummer|e-?mail\\p{L}*)) <4> (?:niet|nooit) <5> (?:verkopen|verkocht|delen|gedeeld|doorgeven|doorgegeven|door te geven|te delen|te verkopen|verstrekken|verstrekt)`), re(`(?:verkoop|deel|geef) <2> ?(?:${own}|mijn (?:adres|nummer|e-?mail\\p{L}*)) <2> ?(?:niet|nooit)`)],
      no_automation: [re(String.raw`(?:niet|geen|bezwaar|weiger) <8> (?:computer|machine|programma|algoritme|software|robot|bot|ai|kunstmatige intelligentie|automatisch\p{L}*|geautomatiseerd\p{L}*) <5> (?:beslis\p{L}*|besluit\p{L}*|beslissing\p{L}*)`), re('(?:mens|medewerker|persoon) <4> (?:beslist|beslissen|het besluit <2> ?(?:neemt|nemen|bekijkt|beoordeelt)|de beslissing <2> ?(?:neemt|nemen|bekijkt|beoordeelt))')],
      explain: [re(`(?:uitleg\\p{L}*|leg|waarom|hoe|reden\\p{L}*|logica) <8> (?:${both(String.raw`beslis\p{L}*|besluit\p{L}*|besloten|afgewezen|geweigerd`, String.raw`computer|machine|programma|algoritme|ai|kunstmatige intelligentie|automatisch\p{L}*|geautomatiseerd\p{L}*`, 6)})`)],
      no_ads: [re(`(?:geen|stop) <5> ${ads}`), re(`(?:schrijf|meld|haal|verwijder) (?:me|mij|ons) <2> ?(?:uit|af|van|voor) <4> ?(?:${ads}|mailinglijst|maillijst|lijst|verzendlijst)`), re(`(?:uitschrijven|afmelden|opzeggen) <4> ${ads}`), re(`${ads} <4> (?:uitschrijven|afmelden|opzeggen|stopzetten)`)],
    },
    not: {
      delete: [re('(?:niet|nooit) <4> (?:te )?(?:verwijder\\p{L}*|wissen|gewist)'), re('(?:verwijder(?:en|t)?|wis(?:sen|t)?) <9> (?:niet|nooit)'), re('(?:hoe|waar) (?:kan|moet|verwijder|wis) (?:ik|je|men) <5>'), re('(?:als|wanneer|nadat|voordat|kan|mag) ik <5> (?:verwijder\\p{L}*|wissen|wis)'), re('(?:werd|werden|heeft|hebben|heb|hebt|had|is|zijn) <6> (?:verwijderd|gewist)'), re('(?:uit|van) (?:de|het|deze|dit|mijn) (?:bestelling|factuur|formulier|winkelwagen|ticket|groep|tabel|boeking|team|project|agenda|wachtlijst|etiket|offerte|contract) <4> (?:te )?(?:verwijder\\p{L}*|halen)')],
      copy: [re('(?:niet|geen) <2> (?:sturen|stuur|geven)')], know: [re('(?:nodig|ontbreken|ontbreekt)')], limit: [re('als ik')], no_ads: [re('(?:krijg|ontvang|heb|zie|vind) <2> geen <4>')],
    },
    rights: {
      delete: [re('recht (?:op vergetelheid|om vergeten te worden|op gegevenswissing|op verwijdering)|verwijderverzoek')], know: [re('recht op inzage|inzagerecht|inzageverzoek')], copy: [re('dataportabiliteit|gegevensoverdraagbaarheid')], correct: [re('recht op rectificatie|recht op correctie')], limit: [re('recht van bezwaar|recht op beperking')],
    },
  }
})()

// ── Portuguese ──
const PT = (() => {
  const own = String.raw`(?:os |dos |aos )?(?:meus|nossos) dados(?: (?:pessoais|bancários|de contacto|de contato|cadastrais))?|(?:as |das )?minhas informações(?: pessoais)?`
  const account = String.raw`(?:a |da )?minha conta(?! (?:bancária|corrente|de banco))|(?:o |do )?meu (?:perfil|cadastro)`
  const theirs = '(?:sobre mim|a meu respeito|de mim|sobre a minha pessoa|que me dizem respeito)'
  const things = String.raw`(?:tudo o que|tudo que|(?:todos os|os|quais|que|toda a|todas as|as)(?: outros)? (?:dados|informação|informações|fotos)(?: pessoais)?)`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:publicidade|newsletters?|propaganda|spam|e-?mails? (?:publicitários?|promocionais|comerciais|de marketing)|promoções|anúncios|catálogos?|boletim informativo)`
  const verb = '(?:apag(?:ar|uem|ue|em|a|ues)|elimin(?:ar|em|e|a)|exclu(?:ir|am|a|i)|remov(?:er|am|a|e)|delet(?:ar|em|e|a)|destru(?:ir|am))'
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`), first: re('eu|me|mim|meu|meus|minha|minhas|(?:pedido|direito|solicitação) (?:de|ao|à|para)|peço|solicito|quero|gostaria'), deleteIt: re('(?:apag|elimin|exclu|remov|delet)\\p{L}*(?:[- ](?:os|nos|los|as|tudo))|(?:apagá|eliminá|excluí|removê|deletá)-l[oa]s'),
    asks: {
      delete: [re(`${verb} <4> (?:${own}|${all}|${account})`), re(`(?:eliminação|exclusão|remoção|apagamento) (?:de )?<3> ?(?:${own}|${all}|${account})`), re(`(?:eliminação|exclusão|remoção|apagamento) (?:${own}|${account})`), re(`(?:${own}|${all}|${account}) <1> sejam? <1> (?:apagad|eliminad|excluíd|removid|deletad)[oa]s?`), re('esqueçam-me|esqueçam de mim')],
      copy: [re(`(?:cópia|cópias|extrato) (?:de )?<3> ?(?:${own}|${all})`), re('cópia dos meus dados'), re(`(?:envi(?:ar|em|e|em-me|ar-me)|mand(?:ar|em|e|em-me)|forne(?:cer|çam|ça)|dar|deem|receber|obter|ter) <4> (?:${all})`), re('(?:enviem-me|mandem-me|enviem|mandem) <2> (?:os )?meus dados')],
      know: [re(`(?:quais|que|se) <4> (?:dados|informações|informação) <8> ${theirs}`), re(`(?<!tudo\\s)o que <3> (?:têm|tem|guardam|armazenam|sabem) <4> ${theirs}`), re('acesso a(?:os)? <2> ?meus dados'), re('onde <4> (?:os )?meus dados')],
      correct: [re(`(?:corri(?:gir|jam|ja)|retifi(?:car|quem|que)) <3> (?:(?:os )?meus dados|as minhas informações|${all})`), re('(?:retificação|correção) dos meus dados'), re(`meus dados(?: pessoais)? <2> estão <2> (?:errados|incorretos|desatualizados|inexatos)`)],
      limit: [re('(?:oponho-me|me oponho|opor-me|oposição) <2> (?:tratamento|uso|utilização)'), re('(?:retiro|retirar|revogo|revogar) <3> consentimento'), re('(?:limitar|limitem|limitação|não|parem? de|deixem de) <4> (?:tratamento|tratar|tratem|usar|usem|utilizar|utilizem|utilização) <3> meus dados')],
      no_sale: [re('(?:não|nunca) <4> (?:vend(?:er|am|a)|partilh(?:ar|em|e)|compartilh(?:ar|em|e)|ced(?:er|am)|d(?:ar|eem|ê)|transmit(?:ir|am)|pass(?:ar|em)) <4> (?:meus dados|minhas informações|meu (?:endereço|número|e-?mail)|a terceiros)')],
      no_automation: [re(String.raw`(?:não|recuso|oponho-me) <8> (?:computador|máquina|programa|algoritmo|software|robô|bot|ia|inteligência artificial|automaticamente|automátic\p{L}*|automatizad\p{L}*) <5> (?:decid\p{L}*|decis\p{L}*)`), re(String.raw`(?:não|recuso|oponho-me) <4> (?:decis\p{L}*|decid\p{L}*) <4> (?:computador|máquina|programa|algoritmo|robô|ia|automátic\p{L}*|automatizad\p{L}*)`), re('(?:pessoa|humano|ser humano|funcionário) <3> (?:decida|tome a decisão|reveja <2> ?decisão)')],
      explain: [re(`(?:expli\\p{L}*|como|por que|porque|porquê|motivos?|razões|lógica) <8> (?:${both(String.raw`decis\p{L}*|decidid\p{L}*|recusad[oa]|rejeitad[oa]`, String.raw`computador|máquina|programa|algoritmo|ia|inteligência artificial|automaticamente|automátic\p{L}*|automatizad\p{L}*`, 6)})`)],
      no_ads: [re(`(?:não|parem? de|chega de|sem mais|deixem de) <5> ${ads}`), re(`(?:cancelar|cancelem|anular|remov\\p{L}*|retir\\p{L}*|tir\\p{L}*)(?:-me)? <4> (?:${ads}|lista|subscrição|assinatura) ?<3> ?(?:${ads}|e-?mails?|distribuição|contactos|contatos|vocês|vossa)`)],
    },
    not: {
      delete: [re(`não <3> ${verb}`), re('(?:como|onde) <4> (?:apag|elimin|exclu|remov|delet)\\p{L}*'), re('(?:se eu|quando eu|posso|antes de|depois de) <1> ?(?:apag|elimin|exclu|remov|delet)\\p{L}*'), re(String.raw`(?:apag|elimin|exclu|remov|tir)\p{L}* <8> (?:do|da|do meu|da minha|deste|desta) (?:pedido|encomenda|fatura|formulário|carrinho|ticket|grupo|tabela|reserva|equipa|equipe|projeto|calendário|etiqueta|orçamento|contrato)`)],
      copy: [re('não <2> (?:envi|mand|d)\\p{L}*')], know: [re('(?:precisam|necessitam|faltam) <6>')], limit: [re('não (?:consigo|posso|é possível|funciona) <2>'), re('se (?:eu )?(?:retirar|revogar)')], no_ads: [re('não (?:recebo|encontro|vejo|tenho|chegou|recebi) <4>')],
    },
    rights: {
      delete: [re('direito (?:ao esquecimento|ao apagamento|à eliminação|à exclusão)')], know: [re('direito de acesso|pedido de acesso aos <3> dados')], copy: [re('direito à portabilidade|portabilidade dos <2> ?dados')], correct: [re('direito (?:de|à) retificação')], limit: [re('direito de oposição|direito à limitação')],
    },
  }
})()

// ── Polish ──
const PL = (() => {
  const own = String.raw`(?:moje|moich|moimi|nasze|naszych|swoje|swoich) (?:wszystkie )?(?:dane|danych|danymi|informacje)(?: osobowe| osobowych| kontaktowe)?`
  const account = String.raw`(?:moje|mojego|swoje) (?:konto|konta|profil|profilu)(?! bankowe)`
  const theirs = '(?:o mnie|na mój temat|mnie dotyczące|dotyczące mnie|które mnie dotyczą|dotyczących mnie)'
  const things = String.raw`(?:wszystko,? co|(?:wszystkie|wszystkich|jakie|te|jakieś)? ?(?:dane|danych|informacje|informacji|zdjęcia)(?: osobowe| osobowych)?)`
  const all = `${things} <7> ${theirs}|${things} ${theirs}`
  const ads = String.raw`(?:reklam\p{L}*|newsletter\p{L}*|spam\p{L}*|ofert handlowych|materiałów marketingowych|wiadomości marketingowych|promocji|katalog\p{L}*)`
  const verb = '(?:usuń(?:cie)?|usunąć|usunięcie|usunięcia|usuńcie|skasuj(?:cie)?|skasować|skasowanie|wykasować|wykasujcie|wymazać|wymażcie|zniszczyć|zniszczenie)'
  return {
    ads: re(ads), own: re(`${own}|${all}|${account}`), first: re('wycofuję|cofam|odwołuję|korzystam|sprzeciwiam|rezygnuję|ja|mnie|mi|mój|moje|moich|mojego|swoich|swoje|(?:wniosek|żądanie|prośba|prawo) (?:o|do)|proszę|żądam|chcę|wnoszę'), deleteIt: re(`${verb} (?:je|to|wszystko|te dane)|(?:je|to|wszystko) <2> (?:usunąć|skasować|usunięcie)`),
    asks: {
      delete: [re(`${verb} <4> (?:${own}|${all}|${account})`), re(`(?:${own}|${all}|${account}) <2> (?:został[yoa]? |były |zostały )(?:usunięt|skasowan|wymazan)\\p{L}*`), re('zapomnijcie o mnie')],
      copy: [re(`(?:kopi[ęia]|kopii|wyciąg|odpis) <3> ?(?:${own}|${all})`), re(`(?:prześlijcie|przesłać|wyślijcie|wysłać|przesłanie|udostępnić|udostępnijcie|przekazać|otrzymać|dostać) <4> (?:${all})`), re('(?:prześlijcie|wyślijcie|przesłać|wysłać) <2> ?(?:mi )?moje dane(?: osobowe)?')],
      know: [re(`(?:jakie|czy|które|jakich) <4> (?:dane|danych|informacje|informacji) <8> ${theirs}`), re(`(?<!wszystko,?\\s)co <3> ${theirs} <3> ?(?:wiecie|macie|przechowujecie|wiedzą|mają)`), re('dostęp(?:u)? do <2> ?(?:moich|swoich) danych'), re('skąd <4> (?:moje dane|mój (?:adres|numer))')],
      correct: [re(`(?:popraw(?:cie|ić|ienie)?|sprostuj(?:cie)?|sprostować|sprostowani[ea]|skoryguj(?:cie)?|skorygować) <3> (?:${own}|${all})`), re('moje dane(?: osobowe)? <2> są <2> (?:błędne|nieprawidłowe|niepoprawne|nieaktualne|nieprawdziwe)')],
      limit: [re('(?:sprzeciwiam się|sprzeciw) <4> (?:przetwarzani\\p{L}*|wykorzystywani\\p{L}*|używani\\p{L}*)'), re('(?:wycofuję|wycofać|cofam|cofnąć|odwołuję) <3> zgod\\p{L}*'), re(`(?:ogranicz\\p{L}*|przesta\\p{L}*|nie) <4> (?:przetwarza\\p{L}*|wykorzyst\\p{L}*|używa\\p{L}*) <3> (?:${own})`)],
      no_sale: [re(`nie <4> (?:sprzeda\\p{L}*|udostępnia\\p{L}*|przekazuj\\p{L}*|przekazywa\\p{L}*|podawa\\p{L}*|podawaj\\p{L}*) <4> (?:${own}|moj\\p{L}* (?:adres\\p{L}*|numer\\p{L}*)|osobom trzecim)`)],
      no_automation: [re(String.raw`(?:nie|sprzeciw\p{L}*) <8> (?:komputer|maszyna|program|algorytm|robot|bot|ai|sztuczna inteligencja|automatycznie|automatyczn\p{L}*|zautomatyzowan\p{L}*) <5> (?:decyd\p{L}*|decyzj\p{L}*|decyduje)`), re('(?:człowiek|pracownik|osoba) <3> (?:podjął decyzję|zdecydował|decydował|sprawdził <2> ?decyzję)')],
      explain: [re(`(?:wyjaśni\\p{L}*|jak|dlaczego|uzasadni\\p{L}*|powod\\p{L}*|logik\\p{L}*) <8> (?:${both(String.raw`decyzj\p{L}*|zdecydowa\p{L}*|odrzuc\p{L}*`, String.raw`komputer\p{L}*|maszyn\p{L}*|program\p{L}*|algorytm\p{L}*|ai|sztuczn\p{L}* inteligencj\p{L}*|automatyczn\p{L}*|zautomatyzowan\p{L}*`, 6)})`)],
      no_ads: [re(`(?:nie|przestańcie|dość|stop) <5> ${ads}`), re(`(?:wypisz(?:cie)?|wypisać|usuńcie|wykreśl(?:cie)?) <1> ?mnie <2> ?z <3> ?(?:list\\p{L}*|newslettera|bazy)`), re(`(?:wypisać|wypisz|zrezygnować|rezygnuję) <2> ?z ${ads}`)],
    },
    not: {
      delete: [re('nie <3> (?:usuwaj\\p{L}*|usuń\\p{L}*|usunąć|kasuj\\p{L}*|skasow\\p{L}*)'), re('(?:jak|gdzie) <3> (?:usunąć|skasować|usuwam)'), re('(?:jeśli|gdy|kiedy|zanim|czy mogę) <3> (?:usunę|usunąć|skasuję|skasować)'), re('(?:usu|skas)\\p{L}* <8> (?:z|ze) (?:mojego |tego |tej |mojej )?(?:zamówienia|faktury|formularza|koszyka|zgłoszenia|grupy|tabeli|rezerwacji|zespołu|projektu|kalendarza|etykiety|oferty|umowy)')],
      copy: [re('nie <2> (?:wysyłaj|przesyłaj)\\p{L}*')], know: [re('(?:potrzebujecie|potrzebne|brakuje) <6>')], limit: [re('nie (?:mogę|można|działa) <2>'), re('jeśli')], no_ads: [re('nie (?:dostaję|otrzymuję|widzę|mam|dostałem|dostałam|przyszedł) <4>')],
    },
    rights: {
      delete: [re('praw[oa] do (?:bycia zapomnianym|usunięcia danych|usunięcia)')], know: [re('praw[oa] dostępu|praw[oa] do dostępu|wniosek o dostęp do <3> danych')], copy: [re('praw[oa] do przenoszenia|przenoszenia danych')], correct: [re('praw[oa] do sprostowania')], limit: [re('praw[oa] do (?:sprzeciwu|ograniczenia)')],
    },
  }
})()

export const LANGUAGES: readonly WordsOfLanguage[] = [EN, DE, FR, ES, IT, NL, PT, PL]
