/**
 * How people write that data came into the wrong hands: "you have sent me the invoice of somebody else", "I see the orders of another customer", "all addresses
 * stood open in the copy line". In the languages of most letters, and narrow: a parcel of somebody else, the review of another customer, an offer of another
 * company and "please do not pass my data on" are none of these. `<3>` stands for up to three words in between (`re`).
 */
import { re as asWritten } from '../own-data/pattern.ts'
import { both } from '../own-data/words.ts'
import { asking, before, LANGUAGES_OF_DANGER, plain, withoutUmlauts, type WordsOfDanger } from './words.ts'

export interface WordsOfData extends Pick<WordsOfDanger, 'read' | 'asks'> {
  /** One of these stands in every sentence that counts. */
  near: RegExp
  /** They have got it, or see it. Also as a question: "Is it right that I see the orders of another customer?" */
  gets: readonly RegExp[]
  /** The invoice, the contract or the data of somebody else, whatever the sentence says of it. */
  theirs: RegExp
  /** It went to somebody else, or stands open. "Do you give my data to others?" only asks. */
  goes: readonly RegExp[]
  /** The same, where it can also be the writer who has sent it. */
  sent: readonly RegExp[]
  /** With one of these it is something else. */
  not: readonly RegExp[]
  /** In front of what was found: "please do not", "to avoid that". */
  only: RegExp
  /** In front of `sent` and `theirs`: "I have sent my papers to another colleague of yours", "I have entered the data of another person". */
  iHave: RegExp
  /** In what was found: "nobody has sent my data to somebody else". */
  no: RegExp
}

interface Words {
  near: RegExp
  /** An invoice, a contract or a list, of somebody who is not the writer. */
  theirs: string
  /** "You have sent me", "I see", "in your mail was". */
  gotIt: string
  gets: readonly string[]
  goes: readonly string[]
  sent?: readonly string[]
  not: readonly string[]
  only: string
  no: string
  /** How a question begins that only asks. */
  asks: string
  /** In front of what went to somebody else: the writer has sent it. */
  iHave: string
}
const wordsOf = (of: WordsOfDanger, { near, theirs, gotIt, gets, goes, sent = [], not, only, no, asks, iHave }: Words, as: (words: string) => string = plain): WordsOfData => {
  const re = (words: string): RegExp => asWritten(as(words))
  return {
    read: of.read, asks: asking(asks, as), near: new RegExp(as(near.source), 'iu'), gets: [re(both(gotIt, theirs, 10)), ...gets.map(re)], theirs: re(theirs), goes: goes.map(re), sent: sent.map(re), not: not.map(re), only: before(only, 4, as), iHave: before(iHave, 4, as), no: re(no),
  }
}
const german = (words: string): string => withoutUmlauts(plain(words))
const [en, de, fr, es, it, nl, pt, pl] = LANGUAGES_OF_DANGER as [WordsOfDanger, WordsOfDanger, WordsOfDanger, WordsOfDanger, WordsOfDanger, WordsOfDanger, WordsOfDanger, WordsOfDanger]

// ── English ──
const EN = (() => {
  const who = '(?:customer|client|person|patient|guest|member|user|tenant|employee|student|buyer|passenger|applicant|account holder|recipient|family|household|lady|woman|man|gentleman|guy|couple)'
  const others = String.raw`(?:(?:someone|somebody|anyone|anybody) else|an(?:other| unknown| unrelated)(?! ?one) ${who}|some other ${who}|(?<!the )other (?:${who}s?|people|families)|(?:a )?(?:completely |totally |quite )?different ${who}|third part(?:y|ies)|(?:a |some |complete |total |perfect )?strangers?|(?:a |some )(?:certain |mr |mrs |ms |miss |mr\. |mrs\. |ms\. )+\p{L}+)`
  const firm = '(?:(?:another|an entirely different|a (?:completely |totally |very |quite )?different) (?:company|firm|business)|other companies)'
  const doc = String.raw`(?:invoices?|bills?|receipts?|(?:bank |account |credit card )?statements?|contracts?|letters?|documents?|papers|files?|records?|reports?|pay ?slips?|test results?|results?|prescriptions?|bookings?|reservations?|(?:order )?confirmations?|delivery notes?|reminders?|data|details|names?|(?:e-?mail |home |postal )?address(?:es)?|phone numbers?|bank details|(?:customer )?accounts?|profiles?|order history|(?:past |previous |open )?orders(?! of magnitude)|purchases|e-?mails?|messages|chats?|applications?|certificates?|diagnos[ie]s|sick notes?|(?:tax |application |claim )?forms?|(?:blood |lab )tests?|analys[ie]s|medical \p{L}+|insurance \p{L}+)`
  const mine = String.raw`(?:my|our|his|her)(?: \p{L}+)? ${doc}`
  const known = String.raw`my (?:ex|former|neighbou?r|boss|employer|landlord|mother|father|sister|brother|son|daughter)\p{L}*(?:[- ]\p{L}+)?`
  const wrong = '(?:the|a) wrong (?:person|customer|recipient|patient|client|people|company)'
  return wordsOf(en, {
    near: /else|mistake|accident|\blist|other|third part|every|any(?:one|body)|some(?:one|body)|different|strang|unknown|certain|\bmrs?\b|\bms\b|\bcc\b|copy|visible|wrong|neighbo|\bex\b|ex-|leak|breach|hack|stolen|compromis|public|internet|online|google|dark|only|lost|found|missing|(?:not|n['’]?t) (?:\p{L}+ ){0,2}(?:mine|ours|my|our|for|to|mr|mrs|ms)\b/u,
    theirs: String.raw`(?:${others}|${firm})(?:['’]?s['’]?|['’]) <3> ${doc}|(?<!the )other (?:customers|clients|patients|users|people|guests|members) <1> ${doc}|${doc} <3> (?:of|for|belong\p{L}*(?: to)?|concerning|in the name of|(?:with|showing) <1> (?:names?|address(?:es)?|data|details) <3> of) <2> (?:${others}|${firm})|${doc} <4> addressed to <2> (?:${others}|${firm})`,
    gotIt: String.raw`(?:told|tells?|read out|gives?) (?:me|us)|(?:i|we) <2> (?:got|have|received)|(?:the|this|that|your|my|our|attached) (?:\p{L}+ )?(?:pdf|file|contract|invoice|bill|letter|document|attachment|e-?mail|statement|list|form|link|page|app|portal) <4> (?:has|have|contains?|contained|lists?|listed|shows?|showed|says|bears?|is|are|was|were)|(?:in|on|inside) (?:the|this|that|your|my|our) (?:\p{L}+ )?(?:pdf|file|contract|document|statement|list|form|portal|page)|(?:sent|sends?|e-?mailed|mailed|posted|gave|given|handed|forwarded) <3> (?:me|us|my \p{L}+)|(?:i|we|my \p{L}+) <3> (?:got|received|receive|get|keep getting|found|opened|have here|have been sent|was sent|were sent|was given|were given|(?:can |could )?(?:see|access|open|download|read|view))|(?:why|how come) (?:does|did|is|are|do) <4> (?:shows?|have)|(?:shows?|showed|showing|displays?|displayed|appears?) <2> (?:me|us|my \p{L}+)|(?:in|with|to|on) (?:your|my|our|the) <2> (?:e-?mail|mail|letter|envelope|inbox|mailbox|post|attachment|account|profile|app|invoice|bill|parcel|package)|(?:attached|enclosed)|there (?:is|was|are|were)|you (?:attached|enclosed|included)`,
    gets: [
      String.raw`(?:reminder|invoice|bill|letter|parcel notice|statement) <2> for (?:somebody|someone) who <6> (?:here|this address|my flat|our house)`,
      String.raw`(?:sent|e-?mailed|mailed|gave|given|forwarded|attached) <4> (?:list|file|spreadsheet|document) <2> (?:with|of) <3> (?:names|addresses|data|details|phone numbers) <3> of <2> your <1> (?:customers|clients|patients|members|employees|guests)`,
      String.raw`(?:i|we|one|you) (?:can |could )?(?:see|read|look up) <2> what <2> other (?:customers|people|clients|patients|users) <2> (?:ordered|bought|booked|wrote|pay|paid|owe|have)`, String.raw`(?:link|page|app|site|portal|attachment) <6> (?:opens?|shows?|leads? to|contains?) <3> (?:quotes?|offers?|${doc}) <2> (?:of|for) <1> (?:${others}|${firm})`,
      String.raw`(?:i|we) <5> (?:in|into|inside|on) <1> ${others}(?:['’]s?)? <1> (?:account|profile)`, String.raw`(?:invoice|bill|statement|contract|letter|document|confirmation|policy|pay ?slip|e-?mail|parcel) <8> (?:(?:is|was|are|were)(?: not|n['’]?t) ours|(?:is|was|has been) <1> (?:made out to|addressed to|in the name of|issued to) an? <1> (?:mr|mrs|ms|miss|family)\.? \p{L}+)`,
      String.raw`(?:logged|signed) <2> (?:in ?to|on ?to|in|on) <3> (?:${others}['’]?s?['’]? <2> (?:account|profile)|(?:account|profile) of <2> ${others})`, String.raw`(?:i|we) <4> (?:in|into|as) <2> ${others}['’]?s?['’]? <2> (?:account|profile)`,
      String.raw`(?:this|that|the|your|an?) <3> (?:invoice|bill|statement|letter|e-?mail|mail|contract|document|order confirmation|confirmation|reminder|attachment|report|pay ?slip|prescription)s? <5> (?:is|are|was|were)(?: not|n['’]?t) (?:mine|ours|(?<!contracts? (?:is|are|was|were)(?: not|n['’]?t) )(?:(?:actually |really )?(?:meant |intended |addressed |made out )?(?:for|to) (?:me|us)(?! but for (?:my|our))|in (?:my|our) name))`,
      String.raw`(?:this|that|it|these|those)(?: is|['’]s| was| are| were) not (?:my|our) (?:invoice|bill|statement|contract|order confirmation|pay ?slip|prescription|documents?|e-?mail|results?)`,
      String.raw`(?!names?|address|e-?mail address|home address|records?|accounts?|files?|phone number|data|messages?|profiles?)(?:${doc}) <6> (?:belongs? to|(?:is|was|are|were) (?:meant|intended)? ?for|(?:is|was|are|were) addressed to) <2> (?:${others}|${firm})`,
      String.raw`(?:i|we) (?:am|['’]m|are) not (?:an? |the )?(?:mr|mrs|ms|miss)\.? \p{L}+`,
    ],
    goes: [
      String.raw`(?:sent|gave|e-?mailed|handed) my <1> (?:wife|husband|partner|mother|father|son|daughter|child|children)['’]?s? <1> ${doc} <1> to <4> (?:office|employer|boss|neighbou?rs?|ex\p{L}*|school)`,
      String.raw`${mine} <3> (?:was|were|is|are|has been|have been) <2> visible <2> (?:to|for) <1> (?:other|all) (?:${who}s?|people)`, String.raw`(?:friend|relative|colleague|neighbou?r|stranger|flatmate)\p{L}* <5> (?:got|received|opened) <1> ${mine} <4> (?:by (?:mistake|accident)|accidentally)`, String.raw`(?:anyone|anybody|everyone|everybody) <6> can <1> (?:open|read|download|view) <1> ${mine}`,
      String.raw`(?:everyone|everybody) <2> (?:has|have|knows?) <2> ${mine}`, String.raw`(?:shows?|showed|gives?|gave) ${mine} <2> to (?:everyone|everybody|anyone|all)`,
      String.raw`(?:someone|somebody|a stranger|strangers|hackers?) <2> (?:has |have )?(?:changed|reset|stolen|guessed) <2> (?:my|our) <1> password`, String.raw`(?:someone|somebody|a stranger|strangers) <3> (?:ordered|bought|signed up|opened an account|shopped) <5> in my name(?! and)`,
      String.raw`(?:you|they|he|she|it|system|shop|company|team|colleagues?|service|office|was|were|been|has|have|had|got) <2> (?:sent|e-?mailed|mailed|posted|gave|given|forwarded|passed(?: on)?|handed(?: over| out)?|disclosed|shown|showed|told|published|sold|leaked) <3> ${mine} <6> to <3> (?:${others}|${firm}|${wrong}|${known})`,
      String.raw`(?:you|they|he|she|it|system|shop|company|team|colleagues?|service|office) <2> (?:sent|e-?mailed|mailed|gave|given|forwarded|handed|shown|showed|told) <1> (?:${others}|${wrong}|${known}|all the other \p{L}+) <2> ${mine}`,
      String.raw`${mine} <5> (?:was|were|went|has been|have been|got|ended up|landed) <4> (?:to|with|by|at|in the hands of) <2> (?:${others}|${firm}|${wrong}|${known})`,
      String.raw`(?:${others}|${known}|${wrong}) <2> (?:got|received|was sent|were sent|was given|can see|could see|was able to see|opened) <4> ${mine}`,
      String.raw`(?:all|every \p{L}+['’]s|everyone['’]?s|everybody['’]?s|hundreds of|dozens of|\d+|other|others['’]?|many|the) <4> (?:(?:e-?mail )?address(?:es)?|recipients) <8> (?:visible|in (?:the )?(?:open )?cc|in (?:the )?copy|in the (?:to|address|cc|copy) (?:line|field)|for (?:all|everyone|everybody) to see)`,
      String.raw`(?:open )?cc <4> (?:instead of|rather than|not) <2> bcc|bcc <6> (?:instead|forgot\p{L}*)`, String.raw`(?:see|read|saw) <4> addresses of <3> (?:all|other|the other|everyone|everybody|\d+) <2> (?:recipients|customers|people|participants|members|applicants|clients|patients)`,
      String.raw`(?:everyone|everybody|(?:all|the)? ?other (?:customers|recipients|people|participants|members)|anyone|anybody) <3> (?:can|could) <2> see <2> (?:my|our) <2> (?:${doc})`,
      String.raw`your <1> data (?:leak|breach|theft)(?! (?:policy|clause|insurance|procedure|form|response|protection|notification|plan|training|contact))|(?:there (?:was|were|is|has been|have been)|(?:you|we|they|company|shop|somebody) (?:have )?had|suffered|happened|because of|victim of|hit by|affected by|part of|found in|appeared in|turned up in|(?:this|that|it) is|heard of|heard about|read about|read of) <4> data (?:leak|breach|theft)(?! (?:policy|clause|insurance|procedure|form|response|protection|notification|plan|training|contact))|data (?:leak|breach|theft)(?! (?:policy|clause|insurance|procedure|form|response|protection|notification|plan|training|contact)) <3> (?:at your|in your|on your|from your|of your|by your|happened|last (?:week|month|night|year)|yesterday)`,
      String.raw`(?:leaked|hacked|stolen|compromised) <3> (?:data|passwords?|customer (?:data|database|lists?)|accounts?)`, String.raw`(?:data|passwords?|details|database|documents?|invoices?|accounts?|profile|addresses) <5> (?:leaked|(?:been|was|were|is|are|got) <1> (?:stolen|hacked|compromised|exposed|broken into|taken over)|(?:publicly|openly|freely) (?:visible|available|accessible)|on the dark ?(?:web|net)|open to (?:everyone|everybody|anyone|anybody))`,
      String.raw`(?:found|find|see|saw|appears?|shows? up|stands?|are|is|were) <4> (?:my|our) <2> (?:data|address|phone number|documents?|invoices?|contract|photos?|name and address) <4> (?:on google|on the (?:internet|web)|online|publicly)|(?:my|our) <2> (?:data|address|phone number|documents?|invoices?|contract) <4> (?:is|are|stands?|appears?|shows? up) <3> (?:on google|on the (?:internet|web)|online|publicly)`,
      String.raw`(?:someone|somebody|someone else|somebody else|a stranger|strangers|hackers?|an unknown person) <4> (?:logged (?:in|on)(?: ?to)?|signed in(?: ?to)?|accessed|got (?:in|into|access)|gained access|broke in(?:to)?|broken into|has access|have access|had access|hacked|taken over|took over|ordered <5> (?:with|using|through|from|via|in)|using|used) <4> (?:my|our) <3> (?:account|profile|login|password)`,
      String.raw`(?:spam|phishing|scam|junk|fraud|fake|adverts?|advertising) <16> (?:address|number|alias) <8> only <6> (?:you|your)`, String.raw`only <6> (?:you|your \p{L}+) <6> (?:address|number|alias) <16> (?:spam|phishing|scam|junk|fake)`,
      String.raw`(?:lost|stolen|left behind|left|forgot(?:ten)?|missing|found|find|lying) <8> (?:your (?:customer|patient|client|employee|personal|staff) (?:files|records|lists?|data))`,
      String.raw`(?:lost|stolen|left behind|left|forgot(?:ten)?|missing|found|find|lying) <8> (?:box|boxes|bag|laptop|notebook|usb (?:stick|drive|key)|memory stick|hard (?:drive|disk)|tablet|phone|folders?|binders?|files?|papers|documents|lists?|printouts?) <10> (?:(?:customer|patient|client|guest|member|employee|personal|staff) (?:data|details|files|records|lists?)|(?:data|names|addresses|details|files|records) <4> (?:customers|patients|clients|guests|members|employees))`,
    ],
    not: [
      String.raw`(?:book|training|course|webinar|seminar|insurance|(?:we|i) (?:offer|sell|provide)|(?:software|service|product|tool) that) <14> (?:data (?:leaks?|breach(?:es)?)|stolen|leaked|hacked)`,
      String.raw`(?:reviews?|ratings?|opinions?|comments?|experiences?|questions?|feedback|recommendations?) <2> (?:of|by|from) <2> other|other (?:customers|people|users)['’]? <1> (?:reviews?|ratings?|opinions?|comments?|experiences?|questions?|feedback|photos?)`,
      String.raw`(?:please|kindly|can you|could you|would you|want|wants|would like|like|need|needs) <4> (?:change|send|book|order|make|have|get|issue|write|add|put|give|forward) <8> (?:for|to|of) <2> (?:another|someone else|somebody else|other)`, String.raw`(?:want|wants|would like|need|needs) <1> (?:an?|the) <8> (?:for|of) <2> (?:another|someone else|somebody else|other)`, String.raw`(?:ordered|bought|booked|paid|ordering|buying|gift|present) <6> for <2> (?:another|someone else|somebody else|other)`,
    ],
    only: String.raw`in case|in the event(?: that)?|to avoid|avoid|to prevent|prevents?|make sure|ensure|so that|please|do not|don['’]?t|never|without|nobody|no one|against|risk of|insured|insurance|unless|whether|afraid|worried|must not|may not|should not|cannot|protects?|protection`,
    no: String.raw`nobody|no one|never|without (?!my|our|asking|telling|permission)|neither|(?:have|has|did|do|does|will|would|could|can|must|may|should) ?(?:not|n['’]?t)`,
    asks: 'do|does|did|have|has|had|is|are|was|were|can|could|will|would|may|might|should|what (?:if|happens|do|can|are|is)|how (?:do|can|safe|often|many|much)|who|which',
    iHave: String.raw`i|we`,
  })
})()
// ── Deutsch ──
const DE = (() => {
  const who = '(?:kunden?|kundin|person|patienten?|patientin|gast(?:es)?|mitglieds?|nutzers?|nutzerin|mieters?|mitarbeiters?|mitarbeiterin|familie|käufers?|teilnehmers?|empfängers?|dame|herrn|frau|mannes|mann|paare?s?)'
  const title = String.raw`(?:herrn?|frau|hr\.|fr\.)`
  const others = String.raw`(?:(?:jemande?[mn]?|irgendjemand\p{L}*) (?:anders|andere\p{L}*|fremde\p{L}*)|eine?[rmns]? (?:völlig |ganz |komplett |mir )?(?:andere|fremde|unbekannte)[rmns]? ${who}|(?<!(?:die|den|der) )(?:andere|fremde)[rmn]? (?:kunden|kundinnen|leuten?|personen|menschen|patienten|mitgliedern?|nutzern?|teilnehmern?|gästen?|familien)|(?:eine[rmns]? )?(?:völlig )?fremde[rmn]?(?! ${who})|dritte[rn]?|eine[rmns]? (?:gewisse[rmn]? )?${title} \p{L}+)`
  const firm = '(?:einer anderen firma|eine andere firma|eines anderen unternehmens|ein anderes unternehmen|anderer firmen|andere firmen|(?:eine|einer) (?:ganz|völlig|komplett) andere[nr]? firma|ein (?:ganz|völlig) anderes unternehmen)'
  const doc = String.raw`(?:rechnung(?:en)?|(?:auftrags|bestell|buchungs|termin)?bestätigung(?:en)?|vertrags?|verträge|(?:konto)?auszug|(?:konto)?auszüge|briefe?|schreiben|dokumente?|unterlagen|papiere|akten?|(?:gehalts|lohn|neben\p{L}+)?abrechnung(?:en)?|befunde?|laborwerte|rezepte?|lieferscheine?|mahnung(?:en)?|(?:kunden|konto|bank|kontakt|patienten)?daten|(?:kunden)?namen?|(?:e-?mail-?|mail-?|privat)?adressen?|anschrift(?:en)?|(?:telefon|handy|konto)nummern?|bankverbindung(?:en)?|(?:kunden)?kont(?:o|en)|profile?|bestellungen|bestellverlauf|e-?mails?|mails?|nachrichten|bewerbung(?:en)?|zeugnis(?:se)?|diagnosen?|bescheide?|buchung(?:en)?|krankmeldung(?:en)?|krankschreibung(?:en)?|atteste?|formulare?|\p{L}*bescheinigung(?:en)?|blutwerte?|laborwerte?|analysen?)`
  const mine = String.raw`(?:mein|unser)e?[rmns]? (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:mein|unser)e?[rmns]? (?:ex\p{L}*|ex-\p{L}+|(?:früheren?|ehemaligen?) \p{L}+|nachbar\p{L}*|chefs?|chefin|arbeitgeber|vermieter\p{L}*|mutter|vater|schwester|bruder|sohn|tochter)`
  const wrong = '(?:de[nmr]|die|einen?|einem) falschen? (?:person|kunden|kundin|empfänger|patienten|patientin|firma|leute)'
  const went = String.raw`(?:geschickt|gesendet|gesandt|versandt|verschickt|gemailt|zugeschickt|zugesandt|weitergegeben|weitergeleitet|gegeben|herausgegeben|rausgegeben|verkauft|übermittelt|gegangen|ausgehändigt|zugestellt|gezeigt|genannt|gesagt|verraten|mitgeteilt|gelandet)`
  const theirs = String.raw`${doc} <2> (?:(?:von|für|an|über|mit dem namen|mit den daten|auf den namen|im namen) <2> )?(?:${others}|${firm})|(?<!(?:die|den|der) )fremde[rmns]? <1> ${doc}|(?:die|der|den|das|dem) ${doc} (?:eines|einer) anderen(?! \p{L}+(?:s|es|er)?(?= ${doc}))`
  return wordsOf(de, {
    near: /ander|versehen|irrt|liste|von ihnen|fremd|jede|unbekannt|dritte|falsch|jemand|hacker|\bherrn?\b|\bfrau\b|\bhr\b|\bfr\b|nachbar|\bex|\bcc\b|kopie|verteiler|sichtbar|adressen|leck|panne|verletzung|versto|diebstahl|gehackt|geleakt|gestohlen|geklaut|veröffentlicht|öffentlich|zugänglich|internet|netz|google|dark|\bnur\b|verloren|gefunden|vergessen|entdeckt|lassen|akten|nicht/u,
    theirs,
    gotIt: String.raw`(?:enthält|enthielt|enthalten)|(?:in|auf) (?:de[rmn]|dieser|diesem|ihrer|ihrem) <2> (?:pdf|datei|rechnung|vertrag|dokument|formular|liste|lieferschein|seite|portal|kontoauszug)|(?:mir|uns) <8> (?:geschickt|gesendet|gesandt|zugeschickt|zugesandt|gemailt|gegeben|übergeben|angezeigt|gezeigt|weitergeleitet|zugestellt)|(?:schickt|schicken|schickten|sendet|senden|sandten|zeigt|zeigen) <3> (?:mir|uns)|(?:wird|werden|wurden?) <3> (?:mir|uns)|(?:mir|uns) <3> (?:wird|werden|wurden?)|(?:bekomme|bekommen|bekam|erhalte|erhalten|erhielt\p{L}*|kriege|gekriegt|sehe|sehen|sieht|einsehen|ansehen|abrufen|öffnen|lesen|finde|fand|gefunden|angehängt|beigefügt|beigelegt|angezeigt|aufgetaucht|auftauchen|liegt|lag|lagen|steht|stehen|stand|standen)|(?:in|bei|mit) (?:ihrer|ihrem|meinem|meiner|der|dem|unserem|unserer) <2> (?:e-?mail|mail|brief|umschlag|schreiben|anhang|postfach|(?:kunden)?konto|profil|app|post|briefkasten|sendung)|im (?:anhang|umschlag|briefkasten|postfach|portal|(?:kunden)?konto)`,
    gets: [
      String.raw`(?:war|waren|ging|gingen) <3> ${doc} <2> (?:für|an) <1> (?:${others}|${firm})`,
      String.raw`(?:mir|uns) <4> (?:liste|datei|tabelle|dokument) <1> mit <3> (?:namen|adressen|daten|telefonnummern) <2> (?:aller|ihrer|von|eurer) <2> (?:kunden|patienten|mitglieder|mitarbeiter|gäste) <4> ${went}`, String.raw`${doc} <5> (?:ist|sind|war|waren) von <1> ${others}`, String.raw`${doc} <3> im anhang <1> (?:ist|sind|war|waren) <2> ${others}`,
      String.raw`(?:sehe|sehen|lese|lesen) <1> was <2> (?:andere|fremde) (?:kunden|leute|patienten|gäste|nutzer) <4> (?:bestellt|gekauft|gebucht|bezahlt|geschrieben)`, String.raw`(?:link|seite|app|portal|anhang) <6> (?:öffnet|zeigt|führt|enthält) <3> (?:angebote?s?|${doc}) <1> (?:von |für )?<1> (?:${others}|${firm})`,
      String.raw`(?:im|in das|ins|in einem|in dem) (?:konto|kundenkonto|account|profil) <1> ${others}`, String.raw`(?:rechnung|vertrag|kontoauszug|brief|bescheid|mahnung|bestätigung|dokument|abrechnung) <6> (?:der|die|das) nicht (?:mir|uns|für mich|für uns|an mich|an uns) <1> (?:gehört|ist|war|bestimmt|gerichtet|adressiert)`, String.raw`(?:rechnung|vertrag|kontoauszug|brief|bescheid|mahnung|bestätigung|dokument|abrechnung) <3> (?:auf|an) eine?n? <1> ${title} \p{L}+ <4> (?:ausgestellt|adressiert|gerichtet)`,
      String.raw`(?:mir|uns) <4> (?:${theirs}) <4> ${went}`,
      String.raw`(?:in|auf|unter|mit) <1> (?:de[mnr] |das |ein |einem |einen )?(?:fremde[nms]?|andere[nms]?) <1> (?:konto|kundenkonto|account|profil)`, String.raw`(?:konto|kundenkonto|account|profil) <2> ${others} <4> (?:eingeloggt|angemeldet|gelandet|drin|angezeigt)`,
      String.raw`(?:diese[rs]?|die|das|der|ihre?|eine?) <3> (?:rechnung|e-?mail|mail|brief|schreiben|vertrag|mahnung|\p{L}*bestätigung|bescheid|dokument|dokumente|\p{L}*abrechnung|anhang|lieferschein|\p{L}*bescheinigung|formular|unterlagen|befund|rezept|kontoauszug) <4> (?:ist|sind|war|waren|gehört|gehören) <1> nicht (?:(?:für|an) (?:mich|uns)(?! (?!adressiert|gerichtet|bestimmt|gedacht|ausgestellt)\p{L}+(?:bar|lich|isch|t)(?!\p{L}))|meine?[rs]?|unsere?[rs]?|mir|uns|auf (?:meinen|unseren) namen)(?!,? sondern (?:für |an )?(?:mein|unser))`,
      String.raw`(?:das|dies|es) (?:ist|sind|war|waren) <2> nicht (?:meine?|unsere?) <1> (?:rechnung(?:en)?|mahnung|\p{L}*bestätigung|vertrag|kontoauszug|\p{L}*abrechnung|befunde?|bestellungen|daten|unterlagen|dokumente?|konto|rezept)`,
      String.raw`${doc} <6> (?:gehört|gehören|(?:ist|sind|war|waren) (?:eigentlich )?(?:für|an)) <2> (?:${others}|${firm})`, String.raw`(?:ich|wir) (?:bin|heiße|sind) <1> nicht (?:der |die |ein |eine )?(?:${title}|familie) \p{L}+`, String.raw`(?:post|briefe?|rechnung|mahnung|e-?mails?) <8> ich heiße nicht \p{L}+`,
      String.raw`(?:bekomme|bekam|bekommen|erhalte|erhalten|erhielt) <4> post <4> (?:für|an) <2> ${others}|post <2> (?:für|an) <2> ${others} <3> (?:bekommen|erhalten)`,
    ],
    sent: [
      String.raw`${mine} <5> an <2> (?:${others}|${firm}|${wrong}|${known}) <4> ${went}`, String.raw`${mine} <3> (?:ging|gingen|ist|sind|wurden?) <4> (?:an|bei|beim) <2> (?:${others}|${firm}|${wrong}|falschen? \p{L}+|${known})`,
      String.raw`(?:${others}|${wrong}|${known}|allen anderen \p{L}+) <2> ${mine} <4> ${went}`, String.raw`(?:${others}|${known}|${wrong}) <1> (?:hat|haben|hatte|kann|können|konnte) <5> ${mine} <4> (?:bekommen|erhalten|gesehen|gelesen|geöffnet|sehen|lesen|einsehen)`, String.raw`(?:hat|haben|hatte|kann|können|konnte) <2> (?:${others}|${known}) <3> ${mine} <4> (?:bekommen|erhalten|gesehen|gelesen|geöffnet|sehen|lesen|einsehen)`,
    ],
    goes: [
      String.raw`${mine} <2> (?:war|waren|ist|sind) <6> für <1> (?:andere|alle|fremde) \p{L}+ <3> (?:sichtbar|einsehbar|lesbar|zugänglich)`, String.raw`(?:freund\p{L}*|bekannte[rn]?|verwandte[rn]?|kollege|kollegin|nachbar\p{L}*) <1> hat <3> (?:versehentlich|aus versehen|irrtümlich) <2> ${mine} <2> (?:bekommen|erhalten|geöffnet)`, String.raw`(?:vermieter\p{L}*|chef\p{L}*|ex-?\p{L}*|nachbar\p{L}*|arbeitgeber) <3> hat <6> von ihnen <2> mit <1> ${mine} <3> (?:bekommen|erhalten)`, String.raw`jede[rm]? <6> (?:kann|können) <1> ${mine} <3> (?:öffnen|lesen|herunterladen|ansehen)`,
      String.raw`(?:jeder|alle) <2> (?:hat|haben|kennt|kennen) <2> ${mine}|(?:hat|haben|kennt|kennen) <2> (?:jeder|alle) <1> ${mine}|(?:kann|können) <1> (?:jeder|alle) <1> ${mine} <2> (?:lesen|sehen|einsehen)`,
      String.raw`(?:jemand|fremde[rnm]?|unbekannte[rnm]?|hacker) <2> (?:hat|haben) <2> mein <1> passwort <4> (?:geändert|gestohlen|geklaut|erraten)`, String.raw`(?:jemand|fremde[rnm]?|unbekannte[rnm]?) <8> (?:auf|in|unter) meinem? namen <4> (?:bestellt|gekauft|eingekauft|angemeldet)`, String.raw`(?:kiste|karton|sack|stapel|ordner|akten) <3> (?:kunden|patienten|personal|mitarbeiter)-?(?:akten|daten|listen?|unterlagen)`,
      String.raw`(?:alle[rn]?|sämtliche[rn]?|hunderte|dutzende|\d+|andere[rn]?|die|mehrere) <4> (?:(?:e-?mail-?|mail-?)?adressen|empfängern?|kunden|kundinnen|teilnehmern?) <8> (?:sichtbar|offen|im (?:offenen )?cc|in cc|in kopie|einsehbar|im (?:offenen )?verteiler|im an-?feld|im adressfeld|zu sehen)`,
      String.raw`(?:im (?:offenen )?cc|in cc|im (?:offenen )?verteiler|im adressfeld|in kopie) <6> (?:alle[rn]?|sämtliche[rn]?|andere[rn]?|\d+) <4> (?:(?:e-?mail-?|mail-?)?adressen|empfängern?|kunden|kundinnen|teilnehmern?)`, String.raw`offene[rnm]? (?:e-?mail-?|mail-?)?(?:verteiler|cc)`, String.raw`cc <4> (?:statt|anstatt|anstelle|und nicht) <2> bcc|bcc <4> vergessen`,
      String.raw`adressen <3> (?:aller|anderer|der anderen|von allen|von anderen) <4> (?:sehen|sichtbar|lesen|einsehen|sehe|lese)|(?:sehe|sehen|sieht|lese|lesen) <6> adressen <3> (?:aller|anderer|der anderen|von allen|von anderen)`, String.raw`(?:jeder|jede|alle|alle anderen|andere|andere kunden) <2> (?:kann|können|konnte|konnten) <2> ${mine} <4> (?:sehen|lesen|einsehen)`,
      String.raw`(?:bei ihnen|bei euch|in ihrem \p{L}+|gab es|gab|hatten|hatte|ihre?[mnrs]?|eure?[mnrs]?|(?:das|dies|es) (?:ist|war)|wegen|opfer|von dem|von einem|in einem|betroffen von) <4> (?:datenlecks?|datenpannen?|datenschutz(?:panne|vorfall|verletzung|verstoß|verstoss)|datendiebstahl|sicherheitsleck)|(?:datenlecks?|datenpannen?|datenschutz(?:panne|vorfall|verletzung|verstoß|verstoss)|datendiebstahl|sicherheitsleck) <4> (?:bei ihnen|bei euch|in ihrem|gegeben|passiert|betroffen|gehabt|aufgetaucht|geworden)`,
      String.raw`(?:${mine}|kundendaten|daten|passwörter|passwort|zugangsdaten|kundenkonto|kundenkonten) <6> (?:gehackt|gestohlen|geklaut|geleakt|kompromittiert|veröffentlicht|öffentlich (?:einsehbar|zugänglich|sichtbar)|frei (?:zugänglich|einsehbar|verfügbar)|im (?:darknet|dark ?web))`, String.raw`(?:gehackte[sn]?|gestohlene[sn]?|geleakte[sn]?) <2> (?:daten|kundendaten|konto|konten|passwörter)`,
      String.raw`${mine} <5> (?:im internet|bei google|im netz)`, String.raw`(?:im internet|bei google|im netz) <6> ${mine}`,
      String.raw`(?:jemand|fremde[rnm]?|unbekannte[rnm]?|hacker|eine andere person) <5> (?:in|auf|über|mit) (?:mein|unser)e?[mnrs]? <1> (?:konto|kundenkonto|account|profil) <5> (?:eingeloggt|angemeldet|zugegriffen|bestellt|zugriff|drin|eingekauft|gekauft|eingebrochen|ein)`, String.raw`(?:jemand|fremde|unbekannte|hacker) <4> zugriff <2> (?:auf )?(?:mein|unser)e?[mnrs]? <1> (?:konto|kundenkonto|account|profil)`,
      String.raw`(?:spam|phishing\p{L}*|phishing-?mails?|werbung|betrugsmails?|betrügerische) <16> (?:(?:e-?mail-?|mail-?)?adresse|nummer|alias) <8> nur <6> (?:ihnen|sie|euch|ihrem|ihren|ihre[rmn]?)`,
      both('(?:verloren|gestohlen|geklaut|vergessen|liegen (?:lassen|gelassen|geblieben)|gefunden|fand|entdeckt|lagen|lag)', String.raw`(?:laptops?|notebook|usb-?sticks?|stick|festplatte|tablet|handy|ordner|akten?|aktenordner|papiere|unterlagen|listen?|ausdrucke?|mappe) <8> (?:(?:kunden|patienten|personal|mitarbeiter|gäste|mitglieder)-?(?:daten|listen?|akten)|(?:namen|daten|adressen|angaben) <5> (?:kunden|patienten|mitarbeitern?|gästen?|mitgliedern?|personen))`, 12),
    ],
    not: [
      String.raw`(?:buch|schulung(?:en)?|kurs|seminar|webinar|versicherung|ansprechpartner|vereinbarung|wir bieten|software) <14> (?:daten(?:leck|panne)\p{L}*|datenschutz\p{L}+)`,
      String.raw`(?:bewertung(?:en)?|rezension(?:en)?|meinung(?:en)?|erfahrung(?:en)?|kommentare?n?|empfehlung(?:en)?) <2> (?:von |der )?andere[rn]?`, String.raw`(?:bitte|können sie|könnten sie|könnt ihr|möchte|möchten|hätte gern|brauche|brauchen|benötige|will|würde gern) <10> (?:für|an|von|auf) <1> (?:${others}|${firm}|eine andere)`, String.raw`(?:bestellt|gekauft|gebucht|bezahlt|geschenk) <4> für ${others}`, String.raw`für ${others} <3> (?:bestellt|gekauft|gebucht|bezahlt|ausstellen|eingegeben)`,
    ],
    only: String.raw`falls|im fall|damit|vermeiden|verhindern|bitte|ohne|niemand|nie|niemals|schutz vor|schützen vor|schutz gegen|gegen|versicherung|versichert|angst|ob|möchte nicht|will nicht|nicht wollen|dürfen|darf|sicherstellen`,
    no: String.raw`niemand\p{L}{0,2}|nie|niemals|ohne (?!mein|unser|zu fragen|erlaubnis|zustimmung)|kein\p{L}{0,2}|weder|(?<!gar )nicht(?! (?:nur|für mich|für uns))`,
    asks: String.raw`kann|können|könnte|könnten|darf|dürfen|ist|sind|wird|werden|wurden?|gibt es|gab es|habt|haben|hat|hatten|was (?:ist|passiert|mache|tue|tun|soll|muss)|müssen|sollen|sollten|welche[rsnm]?|wie (?:sicher|oft|kann|können|viele|lange)|wer|geben|verkaufen|soll|sollte|muss`,
    iHave: 'ich habe|habe ich|wir haben|haben wir|ich hatte|wir hatten',
  }, german)
})()
// ── Français ──
const FR = (() => {
  const who = String.raw`(?:cliente?s?|personnes?|patiente?s?|abonnée?s?|utilisateurs?|assurée?s?|locataires?|destinataires?|familles?|salariée?s?|employée?s?|dames?|femmes?|hommes?|couples?)`
  const title = String.raw`(?:monsieur|madame|mr\.?|m\.|mme\.?)`
  const others = String.raw`(?:(?:d['’])?(?:une? |autres )?(?:quelqu['’]un d['’]autre|autrui)|(?:d['’])?une? (?:autre|tout autre|parfaite?|illustre) (?:${who}|inconnue?)|d['’]autres ${who}|(?:d['’])?une personne inconnue|(?:d['’])?une? (?:inconnue?|étrangère?)|(?:d['’]|des )inconnus|(?:des |un |à des |de )tiers|(?:d['’])?une? (?:certaine? )?${title} \p{L}+)`
  const firm = String.raw`(?:(?:d['’])?une (?:tout )?autre (?:société|entreprise)|d['’]autres (?:sociétés|entreprises))`
  const doc = String.raw`(?:factures?|relevés?(?: de compte)?|contrats?|lettres?|courriers?|documents?|papiers|dossiers?|bulletins? de (?:paie|salaire)|fiches? de paie|résultats?|ordonnances?|confirmations?(?: de commande)?|bons? de livraison|rappels?|données|coordonnées|noms?|adresses?|numéros? de téléphone|rib|comptes?|profils?|commandes|historique|e-?mails?|mails?|courriels?|messages?|candidatures?|certificats?|diagnostics?|réservations?|formulaires?|attestations?|analyses?)`
  const mine = String.raw`(?:mon|ma|mes|notre|nos) (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:mon|ma|notre) (?:ex\p{L}*|ex-\p{L}+|ancien\p{L}* \p{L}+|voisine?|patronne?|chef|employeur|propriétaire|mère|père|s(?:œ|oe)ur|frère|fils|fille)`
  const wrong = String.raw`(?:mauvaise?s? (?:cliente?|personnes?|destinataires?|patiente?|adresse))`
  const went = String.raw`(?:envoyé|adressé|transmis|donné|communiqué|vendu|divulgué|montré|remis|transféré|expédié)\p{L}{0,2}`
  const theirs = String.raw`(?:[ld]['’])?${doc} <3> (?:(?:de|pour|au nom de|concernant|destinée?s? à|appartenant à|adressée?s? à|avec le nom de|avec les données de) )?(?:${others}|${firm})`
  return wordsOf(fr, {
    near: /autre|erreur|liste|autrui|inconnu|quelqu|étrang|tiers|monsieur|madame|\bm\.|\bmme\b|\bmr\b|voisin|\bex\b|ex-|mauvais|copie|\bcc\b|visible|adresses|fuite|violation|\bvol|pirat|divulgu|publi|internet|google|dark|uniquement|seulement|\bque\b|perdu|oubli|trouv|laiss|pas|tout le monde/u,
    theirs,
    gotIt: String.raw`(?:vient|viennent|venez) de (?:me|nous|m['’]) ?\p{L}+|(?:me|nous) (?:donne|donnent|dit)|(?:contient|contenait|figur\p{L}+|montre|affiche|indique)|(?:dans|sur) (?:(?:votre|le|la|ce|cette) |l['’])(?:\p{L}+ )?(?:pdf|fichier|facture|contrat|document|formulaire|liste|page|relevé)|(?:me|nous) (?:montre|affiche)|(?:m['’]avez|nous avez|m['’]a|nous a|m['’]ont|nous ont) <2> ${went}|(?:j['’]ai|nous avons|on a) <3> (?:reçu|trouvé|ouvert)|(?:je|nous|on) (?:vois|voie|voyons|voit|reçois|recevons|peux voir|peut voir|pouvons voir|trouve)|(?:dans|avec|sur) (?:(?:votre|mon|notre|le|la|cette) |l['’])(?:\p{L}+ )?(?:e-?mail|mail|courriel|courrier|lettre|enveloppe|compte|boîte|boîte mail|pièce jointe|espace|profil|application)|(?:ci-)?joint\p{L}*|(?:il y avait|il y a|se trouv\p{L}+|s['’]affichent?|contenait|contient)`,
    gets: [
      String.raw`(?:envoyé|m['’]envoyer|nous envoyer|transmis) <4> (?:liste|fichier|document|tableau) <2> avec <3> (?:noms|adresses|données|coordonnées) <2> (?:de|des) <2> vos <1> (?:clients|patients|membres|salariés|abonnés)`, String.raw`(?:rapport|compte rendu|${doc}) <5> est celui <1> (?:${others})|(?:rapport|${doc}) <5> est celle <1> (?:${others})`,
      String.raw`(?:vois|voir|voyons|lire) <2> ce que <1> d['’]autres (?:clients|personnes|patients|gens) <3> (?:commandé|acheté|réservé|payé|écrit)`, String.raw`(?:lien|page|site|appli|application|pièce jointe) <6> (?:ouvre|montre|affiche|mène|contient) <3> (?:devis|offres?|${doc}) <3> (?:${others}|${firm})`,
      String.raw`(?:facture|relevé|contrat|lettre|courrier|document|bulletin|confirmation) <3> qui (?:n['’]est|n['’]était) pas (?:à (?:moi|nous)|le mien|la mienne|le nôtre|la nôtre|pour (?:moi|nous))`, String.raw`(?:facture|relevé|contrat|lettre|courrier|document|bulletin|confirmation) <2> (?:est|était) (?:au nom d['’]|établie? au nom d['’]|adressée? à )une? (?:certaine? )?${title} \p{L}+`,
      String.raw`(?:connectée?s?|arrivée?s?|tombée?s?|suis|étais) <3> (?:sur|dans|au) <2> (?:compte|profil|espace) <1> ${others}`,
      String.raw`(?:cette|cet|ce|ces|la|le|votre|les) (?!contrats? .{1,40}pour )(?:\p{L}+ )?${doc} <4> (?:n['’]est|n['’]était|ne sont|n['’]étaient) pas (?:la mienne|le mien|les miens|(?:destinée?s? à |adressée?s? à )?(?:pour )?(?:moi|nous)|à moi|à mon nom|à notre nom)(?!,? mais pour)`, String.raw`${doc} <4> ne (?:m['’]|nous )(?:est|était|sont|étaient|appartient) pas`,
      String.raw`(?:ce|cela|ça) n['’]est pas (?:ma|mon|notre) (?:facture|contrat|relevé|lettre|ordonnance|dossier|compte|confirmation|bulletin|fiche)|ce ne sont pas mes (?:factures|données|documents|commandes|résultats)`,
      String.raw`${doc} <6> (?:appartien\p{L}+ à|(?:est|était) (?:pour|destinée? à|adressée? à|au nom (?:de|d['’]))) ?<1> (?:${others}|${firm})`, String.raw`je ne suis pas (?:${title}|la famille) \p{L}+`,
    ],
    goes: [
      String.raw`${mine} <2> (?:étaient|était|sont|est) <2> visibles? <1> (?:par|pour|à) <1> (?:d['’]autres|tous les|tous|des) \p{L}+`, String.raw`(?:amie?|collègue|proche|voisine?|connaissance) <1> a reçu <1> ${mine} <2> par erreur`,
      String.raw`(?:quelqu['’]un|un inconnu|des inconnus|un pirate) <2> (?:changé|volé|modifié) <1> mon mot de passe`, String.raw`(?:quelqu['’]un|un inconnu|des inconnus) <8> (?:commandé|acheté|ouvert un compte) <3> à mon nom`, String.raw`${mine} <2> (?:fuité|fuitées?|ont filtré)`,
      String.raw`(?:avez|a|ont|été|avait|aviez) <2> ${went} <2> ${mine} <4> (?:à|au|aux|chez) <2> (?:${others}|${firm}|${wrong}|${known})`, String.raw`${mine} <3> (?:a|ont|est|sont) <2> (?:été )?(?:${went}|partie?s?|arrivée?s?) <3> (?:à|au|aux|chez) <2> (?:${others}|${firm}|${wrong}|${known})`,
      String.raw`(?:${others}|${known}|(?:la|une) ${wrong}) <1> (?:a|ont|avait|peut|peuvent) <2> (?:reçu|vu|lu|ouvert|voir|lire) <2> ${mine}`,
      String.raw`(?:tous|toutes|\d+|des centaines|autres|les) <5> (?:destinataires|adresses) <8> (?:visibles?|en copie|en cc|en clair|affichée?s?)`, String.raw`en (?:copie|cc) <4> (?:au lieu|et non|plutôt que) <4> (?:cci|cachée?|bcc)`, String.raw`(?:vois|voyons|voit|voir|lire) <4> adresses <4> (?:tous|toutes|autres|d['’]autres)`, String.raw`(?:tout le monde|tous|n['’]importe qui|les autres) <2> (?:peut|peuvent|pouvait|pouvaient) <1> (?:voir|lire) <2> ${mine}`,
      String.raw`(?:il y a eu|il y avait|avez eu|a eu|ont eu|avez subi|a subi|votre|vos|(?:c['’]|ce |cela )est|à cause|suite à|victime|parlé|lu|dans une) <4> (?:fuites?|violations?|vols?) (?:de|des) (?:vos |mes |nos )?(?:données|informations)|(?:fuites?|violations?|vols?) (?:de|des) (?:vos |mes |nos )?(?:données|informations) <4> (?:chez vous|a eu lieu|dans votre|la semaine dernière|hier)`, String.raw`(?:${mine}|données|mots? de passe|informations) <5> (?:piratée?s?|volée?s?|divulguée?s?|publiée?s?|en vente|accessibles? (?:à tous|à tout le monde|publiquement)|sur le dark ?(?:web|net))`, String.raw`(?:compte|site|boutique) <5> piratée?s?`, String.raw`(?:volé|piraté|divulgué) <2> (?:données|${mine})`, String.raw`${mine} <4> sur (?:internet|google|le net)`, String.raw`sur (?:internet|google|le net) <5> ${mine}`,
      String.raw`(?:quelqu['’]un|des inconnus|un inconnu|une inconnue|un pirate|des pirates|un tiers) <4> (?:connectée?s?|accès|accédé|commandé|utilisé|utilise|entrée?s?|acheté) <5> (?:à|sur|dans|avec|de|depuis) (?:mon|notre) (?:\p{L}+ )?(?:compte|profil|espace)`,
      String.raw`(?:spams?|hameçonnage|phishing|publicités?|pub|arnaques?) <16> (?:adresse|numéro) <6> (?:uniquement|seulement|exclusivement|n['’]\p{L}+ <2> que) <5> (?:vous|votre)`,
      both(String.raw`(?:perdu\p{L}*|volé\p{L}*|oublié\p{L}*|laissé\p{L}*|trouvé\p{L}*|retrouvé\p{L}*)`, String.raw`(?:ordinateur|portable|clé usb|disque dur|tablette|téléphone|dossiers?|classeurs?|papiers|documents|listes?) <8> (?:données|noms|adresses|coordonnées|fichiers?) <5> (?:cliente?s?|patiente?s?|salariée?s?|employée?s?|membres|personnes|personnelles)`, 12),
    ],
    not: [
      String.raw`(?:livre|formation|cours|webinaire|assurance|contact|accord|contrat de|nous proposons|logiciel) <14> (?:fuites?|violations?|vols?) (?:de|des) (?:données|informations)`,
      String.raw`(?:avis|commentaires?|évaluations?|expériences?|notes?|témoignages?) <2> (?:d['’]|des )autres`, String.raw`(?:veuillez|merci de|pouvez-vous|pourriez-vous|pourrais-je|puis-je|(?:je|nous) (?:voudrais|voudrions|souhaite|souhaitons)|j['’]aimerais|il me faut|j['’]ai besoin) <12> (?:à|pour|au nom|au nom de|sur) <1> (?:${others}|${firm}|une autre)`, String.raw`(?:commandé|acheté|réservé|payé|cadeau|offert) <6> pour <1> ${others}`,
    ],
    only: String.raw`au cas où|en cas|pour éviter|éviter|afin que|pour que|veuillez|merci de|sans|personne|jamais|contre|assurance|risque|peur|ne pas|faut pas`,
    no: String.raw`personne ne|jamais|sans (?!mon|notre|m['’]|nous|autorisation)|aucune?|(?:n['’]|ne )\p{L}+ pas`,
    asks: String.raw`est-ce que|avez-vous|pouvez-vous|puis-je|peut-on|y a-t-il|transmettez-vous|vendez-vous|donnez-vous|partagez-vous|qui|comment|combien|que (?:faire|se passe|dois-je)|mes \p{L}+ (?:sont|ont)-\p{L}+|vous (?:transmettez|vendez|donnez)`,
    iHave: String.raw`j['’]ai|je|nous avons|nous`,
  })
})()

// ── Español ──
const ES = (() => {
  const others = String.raw`(?:otr[oa]s? (?:client\p{L}*|personas?|pacientes?|usuari[oa]s?|gente|huésped\p{L}*|soci[oa]s?|emplead[oa]s?|familias?|señor[ae]?s?|mujer|hombre|pareja)|alguien (?:más|desconocido|distinto)|una persona desconocida|un[a]? (?:desconocid[oa]|extrañ[oa]|tercero)|desconocidos|extraños|terceros|terceras personas|un[a]? (?:tal |cierto |cierta )?(?:señora?|sra?\.?|don|doña) \p{L}+)`
  const firm = '(?:otra (?:empresa|compañía)|otras (?:empresas|compañías))'
  const doc = String.raw`(?:facturas?|recibos?|extractos?(?: bancarios?)?|contratos?|cartas?|documentos?|documentación|papeles|expedientes?|historial(?:es)?|informes?|nóminas?|resultados?|recetas?|confirmaci(?:ón|ones)|albar(?:án|anes)|datos|nombres?|direcci(?:ón|ones)|(?:números? de )?teléfonos?|cuentas?|perfil(?:es)?|pedidos|compras|correos?|e-?mails?|mensajes?|solicitud(?:es)?|certificados?|diagnósticos?|reservas?|formularios?|justificantes?|análisis|analíticas?)`
  const mine = String.raw`(?:mis?|nuestr[oa]s?) (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:mi|nuestr[oa]) (?:ex\p{L}*|ex-\p{L}+|antigu[oa] \p{L}+|vecin[oa]|jef[ea]|caser[oa]|madre|padre|herman[oa]|hij[oa])`
  const wrong = '(?:(?:persona|dirección) equivocada|(?:cliente|destinatario|paciente) equivocado)'
  const went = '(?:enviad|mandad|dad|entregad|vendid|pasad|comunicad|mostrad|facilitad|reenviad)[oa]s?'
  const notMe = '(?:empresa|madre|padre|hij[oa]|marido|mujer|espos[oa]|herman[oa]|abuel[oa]|compañía|negocio|jef[ea]|novi[oa]|amig[oa])'
  return wordsOf(es, {
    near: /otr[oa]|error|lista|alguien|desconocid|extrañ|tercer|señor|\bsra?\b|\bdon\b|vecin|\bex|equivocad|copia|\bcc\b|visible|direcciones|fuga|filtra|brecha|robo|violaci|hacke|robad|publicad|internet|google|dark|s[oó]lo|solamente|únicamente|perd|olvid|encontr|dejad|todos|cualquiera|\bno\b/u,
    theirs: String.raw`${doc} <3> (?:de|para|a nombre de|dirigid[oa]s? a|pertenec\p{L}+ a|con el nombre de|con los datos de|que es de) <1> (?:${others}|${firm})`,
    gotIt: String.raw`(?:me|nos) (?:acaba|acaban) de \p{L}+|(?:contiene|contenía|figuran?|aparecen?|están|está|constan?)|(?:en|con) (?:su|el|la|este|esta) (?:\p{L}+ )?(?:pdf|archivo|factura|contrato|documento|formulario|lista|página|extracto)|(?:me|nos) (?:han|habéis|has|ha|habían) <1> (?:${went}|llegado)|(?:me|nos) (?:enviaron|mandaron|envió|mandó|llegó|llegaron|dieron|aparecen?|salen?|muestran?)|(?:he|hemos) <2> (?:recibido|encontrado|abierto)|recibí|recibimos|recibo|veo|vemos|vea|(?:puedo|podemos) ver|encontré|encuentro|(?:en|con) (?:su|mi|el|la|nuestro|nuestra|vuestro|vuestra) <1> (?:correo|e-?mail|mail|carta|sobre|cuenta|buzón|adjunto|perfil|aplicación|app)|adjunt\p{L}+|(?:hay|había|estaba|venía)`,
    gets: [
      String.raw`(?:enviad[oa]|enviar|mandad[oa]|mandar|enviaron) <3> (?:lista|archivo|documento|tabla) <2> con <3> (?:nombres|direcciones|datos|teléfonos) de <2> sus <1> (?:clientes|pacientes|soci[oa]s|empleados)`, String.raw`informe <3> (?:es|era) de <1> ${others}`,
      String.raw`(?:veo|ver|vemos|leer) <2> lo que <1> otr[oa]s (?:clientes|personas|pacientes) <3> (?:pedido|comprado|reservado|pagado|escrito)`, String.raw`(?:enlace|página|aplicación|app|portal|adjunto) <6> (?:abre|muestra|lleva|contiene) <3> (?:presupuestos?|ofertas?|${doc}) <2> (?:de|para) <1> (?:${others}|${firm})`,
      String.raw`(?:facturas?|extracto|contrato|carta|documento|nómina|recibo|confirmación) <3> que no (?:es|era) (?:nuestr[oa]|mí[oa]|para (?:mí|nosotros))`, String.raw`(?:facturas?|extracto|contrato|carta|documento|nómina|recibo|confirmación) <2> (?:está|va|viene) a nombre de una? (?:tal |cierta |cierto )?(?:señora?|sra?\.?|don|doña) \p{L}+`,
      both(String.raw`(?:entr\p{L}+|acced\p{L}+|inici\p{L}+|conect\p{L}+|estoy|estaba|aparezco)`, `(?:cuenta|perfil) de <1> ${others}`, 6),
      String.raw`(?:esta|este|esa|ese|la|el|su|estos|estas|los|las) (?!contratos? .{1,40}para )(?:\p{L}+ )?${doc} <4> no (?:es|era|son|eran|va|iba) (?:mí[oa]s?|nuestr[oa]s?|(?:dirigid[oa]s? )?para mí(?! ${notMe})|para nosotros|a mi nombre|dirigid[oa] a mí)(?!,? sino para)`, String.raw`(?:esta|esto|eso|esa|este)? ?no (?:es|son) (?:mis?|nuestr[oa]s?) (?:facturas?|contrato|extracto|confirmación|nómina|receta|datos|documentos|pedidos|cuenta|expediente)`,
      String.raw`${doc} <5> (?:pertenece\p{L}* a|(?:es|era|son) (?:de|para)|está a nombre de) <1> (?:${others}|${firm})`, String.raw`no (?:soy|somos) (?:el |la |don |doña )?(?:señora?|sra?\.?|familia) \p{L}+`,
    ],
    goes: [
      String.raw`${mine} <2> (?:eran?|estaban?|son|es|están?|estuvieron) <2> visibles? <1> (?:para|a) <1> (?:otros|todos|otras) \p{L}+`, String.raw`(?:amig[oa]|colega|vecin[oa]|compañer[oa]|conocid[oa]) <1> (?:ha recibido|recibió) <1> ${mine} <2> por error`,
      String.raw`(?:alguien|un desconocido|desconocidos|un hacker) <2> (?:cambiado|robado|cambió|robó) <1> mi contraseña`, String.raw`(?:alguien|un desconocido|desconocidos) <8> (?:pedido|comprado|pidió|compró) <3> a mi nombre`,
      String.raw`(?:han|habéis|has|ha|había|habían|sido) <1> ${went} <2> ${mine} <4> a(?:l)? <2> (?:${others}|${firm}|${wrong}|${known})`, String.raw`(?:enviaron|mandaron|dieron|vendieron|pasaron|entregaron|envió|mandó|dio|vendió) <2> ${mine} <4> a(?:l)? <2> (?:${others}|${firm}|${wrong}|${known})`,
      String.raw`${mine} <2> (?:ha|han|fue|fueron|llegó|llegaron|se) <5> a(?:l)? <2> (?:${others}|${firm}|${wrong}|${known})`, String.raw`(?:${others}|${known}|${wrong}) <1> (?:ha recibido|han recibido|recibió|ha visto|vio|puede ver|pueden ver|ha leído|ha abierto|abrió) <2> ${mine}`,
      String.raw`(?:tod[oa]s|\d+|cientos|los demás|otr[oa]s|las) <5> (?:destinatari[oa]s|direcciones) <8> (?:visibles?|a la vista|en copia|en cc|al descubierto)`, String.raw`en (?:copia|cc) <4> (?:en (?:vez|lugar) de|y no) <4> (?:oculta|cco|bcc)`, String.raw`(?:veo|vemos|ver|leer) <4> direcciones <4> (?:tod[oa]s|los demás|otr[oa]s)`, String.raw`(?:todos|todo el mundo|cualquiera|los demás) <2> (?:puede|pueden|podían|podía) ver <2> ${mine}`,
      String.raw`(?:ha habido|hubo|han tenido|ha tenido|tuvieron|tuvo|habéis tenido|han sufrido|sufrieron|su|vuestra|(?:esto|eso) es|por culpa|debido a|a causa|víctimas? de|leído|en una) <4> (?:fuga|filtración|brecha|robo|violación) de (?:sus |mis |los )?(?:datos|seguridad|información)|(?:fuga|filtración|brecha|robo|violación) de (?:sus |mis |los )?(?:datos|seguridad|información) <4> (?:en su|en vuestra|en la empresa|la semana pasada|ayer)`, String.raw`(?:${mine}|datos|contraseñas?) <5> (?:hackead[oa]s?|robad[oa]s?|filtrad[oa]s?|publicad[oa]s?|en venta|accesibles? para (?:todos|cualquiera)|en la dark ?web)`, String.raw`(?:han )?(?:hackead[oa]s?|hackearon|robado|robaron) <2> ${mine}`, String.raw`${mine} <4> en (?:internet|google)`, String.raw`en (?:internet|google) <5> ${mine}`,
      String.raw`(?:alguien|un desconocido|desconocidos|un hacker|hackers|otra persona) <4> (?:entrado|accedido|acceso|pedido|comprado|usado|usando|entró|accedió|pidió|compró|iniciado sesión) <5> (?:en|a|con|desde|de) mi <1> (?:cuenta|perfil)`,
      String.raw`(?:spam|phishing|publicidad|estafas?) <16> (?:dirección|número|correo) <8> (?:sólo|solo|solamente|únicamente) <5> (?:ustedes|vosotros|usted|su|vuestr[oa])`,
      both(String.raw`(?:perdid[oa]s?|perdí|robad[oa]s?|robaron|olvidad[oa]s?|olvidé|dejado|encontrad[oa]s?|encontré)`, String.raw`(?:portátil|ordenador|memoria usb|pendrive|disco duro|tableta|móvil|carpetas?|papeles|documentos|listas?|archivador) <8> (?:datos|nombres|direcciones|expedientes) <5> (?:clientes|pacientes|empleados|socios|personas|personales)`, 12),
    ],
    not: [
      String.raw`(?:libro|formación|curso|seminario|seguro|contacto|acuerdo|ofrecemos|programa) <14> (?:fuga|filtración|brecha|robo|violación) de (?:datos|seguridad|información)`,
      String.raw`(?:reseñas?|opiniones|valoraciones|comentarios?|experiencias?) <2> de <1> otr[oa]s`, String.raw`(?:por favor|puede|pueden|podría|podrían|podéis|quiero|quisiera|queremos|me gustaría|necesito|necesitamos) <12> (?:a|para|a nombre de) <1> (?:${others}|${firm}|otra)`, String.raw`(?:compr[eéa]\p{L}*|reserv[eéa]\p{L}*|pagado|regalo|pedido) <6> para <1> ${others}`,
    ],
    only: String.raw`en caso de|por si|para evitar|evitar|para que no|por favor|sin|nadie|nunca|contra|seguro|riesgo|miedo|si`,
    no: String.raw`nadie|nunca|jamás|sin (?!mi|nuestr|permiso|avisar|preguntar)|ningun[oa]?|no`,
    asks: String.raw`mis? \p{L}+ (?:es|está|son|están|ha|han)|puede|pueden|podría|podéis|han|ha|habéis|hay|hubo|dan|venden|comparten|pasan|es|son|está|están|qué (?:pasa|hago|debo|ocurre)|cómo|cuánt\p{L}+|quién|debo|tienen`,
    iHave: String.raw`he|hemos|quiero|queremos`,
  })
})()

// ── Italiano ──
const IT = (() => {
  const title = String.raw`(?:signora?|sig\.(?:ra)?|sig\.?ra|dott\.?|dottor(?:essa)?)`
  const others = String.raw`(?:qualcun ?['’]? ?altro|(?:un |un['’])?altr[oaie] (?:client[ei]|person[ae]|pazient[ei]|utent[ei]|ospit[ei]|dipendent[ei]|soci[oa]?|inquilin[oi]|famigli[ae]|signor[aei]?|donna|uomo|coppia)|una persona sconosciuta|un[oa]? (?:perfett[oa] )?(?:sconosciut[oa]|estrane[oa])|sconosciuti|estranei|terzi|terze persone|un[a]? (?:cert[oa] )?${title} \p{L}+)`
  const firm = String.raw`(?:un['’]altra (?:azienda|ditta|società)|altre (?:aziende|ditte|società))`
  const doc = String.raw`(?:fattur[ae]|bollett[ae]|estratt[oi] conto|ricevut[ae]|contratt[oi]|letter[ae]|document[oi]|documentazione|carte|fascicol[oi]|cartell[ae] clinic\p{L}+|refert[oi]|bust[ae] paga|risultat[oi]|ricett[ae]|conferm[ae](?: d['’]ordine)?|boll[ae] di consegna|sollecit[oi]|dati|nom[ei]|indirizz[oi]|numer[oi] di telefono|cont[oi]|account|profil[oi]|ordini|acquisti|e-?mail|mail|messagg[io]+|candidatur[ae]|certificat[oi]|diagnosi|prenotazion[ei]|modul[oi]|attestat[oi]|analisi)`
  const mine = String.raw`(?:mi[ao]|miei|mie|nostr[aoei]) (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:mi[ao]|nostr[ao]) (?:ex\p{L}*|ex-\p{L}+|vicin[oa]|cap[oa]|datore di lavoro|padron[ea] di casa|madre|padre|sorella|fratello|figli[oa]|marito|moglie)`
  const wrong = '(?:person[ae] sbagliat[ae]|(?:cliente|destinatario|paziente) sbagliato)'
  const went = '(?:inviat|mandat|spedit|cedut|dat|consegnat|vendut|comunicat|trasmess|mostrat|girat|inoltrat)[oaie]'
  return wordsOf(it, {
    near: /altr[oaie]|sbaglio|errore|elenco|lista|sconosciut|estrane|terz[ie]|signor|\bsig\b|dott|vicin|\bex|sbagliat|copia|\bcc\b|visibil|in chiaro|indirizzi|fuga|violazion|furto|data breach|hacker|rubat|pubblicat|internet|google|rete|dark|solo|soltanto|solamente|esclusivamente|pers[oi]|smarrit|dimenticat|trovat|lasciat|tutti|chiunque|qualcuno|\bnon\b/u,
    theirs: String.raw`(?:[ld]l?['’])?${doc} <3> (?:di|del|della|per|a nome di|intestat[oaie] ad?|indirizzat[oaie] ad?|destinat[oaie] ad?|con i dati di|con il nome di|che appartiene ad?) <1> (?:${others}|${firm})`,
    gotIt: String.raw`(?:figurano|figura|compaiono|contiene|conteneva|riporta)|(?:nel|sul|nella|sulla|nell['’]|sull['’]) ?(?:\p{L}+ )?(?:pdf|file|fattura|contratto|documento|modulo|elenco|pagina|estratto)|(?:mi|ci) (?:avete|ha|hanno|hai|è|sono) <2> (?:${went}|arrivat[oaie]|recapitat[oaie])|(?:mi|ci) (?:arrivano?|appaiono|appare|compaiono|compare|mostra|viene|vengono)|(?:ho|abbiamo) <2> (?:ricevuto|trovato|aperto)|ricevo|vedo|vediamo|veda|(?:posso|possiamo|riesco a) vedere|trovo|(?:nella|nel|con la|con il|sul|sulla) <1> (?:e-?mail|mail|lettera|busta|conto|account|casella|posta|profilo|app|area personale)|(?:nell|all|dell)['’](?:allegato|e-?mail|area|account|app)|(?:in )?allegat[oaie]|(?:c['’]è|c['’]era|ci sono|c['’]erano|conteneva|contiene)`,
    gets: [
      String.raw`(?:mandato|inviato|spedito|inoltrato) <3> (?:elenco|lista|file|documento|tabella) <2> con <3> (?:nomi|indirizzi|dati|numeri) <1> di <3> vostri <1> (?:clienti|pazienti|soci|dipendenti)`, String.raw`(?:referto|relazione|rapporto) <3> (?:è|era) di <1> ${others}`,
      String.raw`(?:vedo|vedere|vediamo|leggere) <2> (?:che )?cosa <4> altr[ie] (?:clienti|persone|pazienti)|(?:vedo|vedere|vediamo) <2> (?:che )?cosa <1> altr[ie] (?:clienti|persone|pazienti)`, String.raw`(?:link|pagina|app|sito|portale|allegato) <6> (?:apre|mostra|porta|contiene) <3> (?:preventiv[oi]|offert[ae]|${doc}) <2> (?:di|per) <1> (?:${others}|${firm})`,
      String.raw`(?:nell|dell)['’]account di <1> ${others}`, String.raw`(?:nel|sul) <1> (?:conto|profilo|account) di <1> ${others}`, String.raw`(?:fattura|bolletta|estratto conto|contratto|lettera|documento|busta paga|ricevuta|conferma) <3> che non (?:è|era) (?:nostr[oa]|mi[oa]|per (?:me|noi))`, String.raw`(?:fattura|bolletta|estratto conto|contratto|lettera|documento|busta paga|ricevuta|conferma) <2> (?:è|era) (?:intestat[oa]|indirizzat[oa]) ad? un[oa]? <1> ${title} \p{L}+`,
      both(String.raw`(?:entrat[oa]|connesso|collegat[oa]|finit[oa]|accedo|ero|sono)`, `(?:account|conto|profilo) di <1> ${others}`, 5),
      String.raw`(?:questa|questo|queste|questi|quella|la|il|le|i|vostra|vostro) (?!contratt[oi] .{1,40}per )(?:\p{L}+ )?${doc} <4> non (?:è|era|sono|erano) (?:mi[ao]|miei|mie|nostr[aoei]|per me|per noi|a mio nome|(?:indirizzat|destinat|intestat)[oaie] a me)(?!,? ma per)`, String.raw`(?:questa |questo |quella )?non (?:è|sono) (?:la mia|il mio|i miei|le mie|la nostra|il nostro) (?:fattur[ae]|bolletta|contratto|estratto|conferma|busta|ricetta|dati|documenti|ordini|referto|account)`,
      String.raw`${doc} <6> (?:appartiene a|appartengono a|(?:è|era|sono) (?:di|per|intestat[oaie] ad?|destinat[oaie] ad?|a nome di)) <1> (?:${others}|${firm})`, String.raw`non (?:sono|siamo) (?:il |la )?(?:${title}|famiglia) \p{L}+`,
    ],
    goes: [
      String.raw`${mine} <2> (?:erano|era|sono|è) <2> visibil[ei] <1> (?:ad|a|per) <1> (?:altr[ie]|tutti) \p{L}+`, String.raw`(?:amic[oa]|collega|vicin[oa]|conoscente) <1> ha ricevuto <2> ${mine} <2> per (?:sbaglio|errore)`,
      String.raw`(?:qualcuno|uno sconosciuto|sconosciuti|un hacker) <2> (?:cambiato|rubato|modificato) <1> (?:la )?mia <1> password`, String.raw`(?:qualcuno|uno sconosciuto|sconosciuti) <8> (?:ordinato|comprato|acquistato) <3> a mio nome`,
      String.raw`(?:avete|ha|hanno|aveva|avevate|stat[oaie]) <1> ${went} <1> (?:la |il |i |le )?${mine} <4> (?:a|ad|al|alla|ai) <2> (?:${others}|${firm}|${wrong}|${known})`, String.raw`${mine} <2> (?:è|sono) <2> (?:${went}|finit[oaie]|arrivat[oaie]|andat[oaie]) <3> (?:a|ad|al|alla|ai) <2> (?:${others}|${firm}|${wrong}|${known})`,
      String.raw`(?:${others}|${known}|${wrong}) <1> (?:ha|hanno|può|possono) <2> (?:ricevuto|visto|letto|aperto|vedere|leggere) <1> (?:la |il |i |le )?${mine}`,
      String.raw`(?:tutt[iae]|\d+|centinaia|altri|gli) <5> (?:destinatari|indirizzi) <8> (?:visibil[ei]|in chiaro|in copia|in cc)`, String.raw`in (?:copia|cc) <4> (?:invece|anziché|e non) <4> (?:ccn|bcc|nascosta)`, String.raw`(?:vedo|vediamo|vedere|vedono|leggere) <4> indirizzi <4> (?:tutt[iae]|altri)`, String.raw`(?:tutti|chiunque|gli altri) <2> (?:può|possono|potevano|poteva) vedere <1> (?:la |il |i |le )?${mine}`,
      String.raw`(?:c['’]è stat[oa]|ci sono stat[ei]|c['’]è|avete avuto|avete subito|ha avuto|ha subito|vostr[oa]|(?:questa|questo|questo fatto) è|a causa|vittim[ae] di|letto|in un[a]?) <4> (?:(?:fuga|violazione|furto|perdita) (?:di|dei) (?:vostri |miei )?dati|data breach)|(?:(?:fuga|violazione|furto|perdita) (?:di|dei) (?:vostri |miei )?dati|data breach) <4> (?:da voi|presso di voi|nella vostra|la settimana scorsa|ieri)`, String.raw`(?:${mine}|dati|password|account) <5> (?:(?:hackerat|rubat|pubblicat|violat|diffus)[oaie]|in vendita|accessibil[ei] a (?:tutti|chiunque)|sul dark ?web)`, String.raw`${mine} <4> (?:su|in) (?:internet|google|rete)`, String.raw`(?:su|in) (?:internet|google|rete) <5> ${mine}`,
      String.raw`(?:qualcuno|uno sconosciuto|sconosciuti|un hacker|hacker) <4> (?:entrat[oaie]|accedut[oaie]|accesso|ordinato|comprato|usato|usa|acquistato) <5> (?:nel|al|con il|sul|dal|col|il) mio <1> (?:account|conto|profilo)`,
      String.raw`(?:spam|phishing|pubblicità|truff[ae]) <16> (?:indirizzo|numero) <8> (?:solo|soltanto|solamente|esclusivamente) <5> (?:voi|vostr[oaie]|lei)`,
      both(String.raw`(?:pers[oi]|persa|smarrit[oaie]|rubat[oaie]|dimenticat[oaie]|lasciat[oaie]|trovat[oaie])`, String.raw`(?:portatile|computer|chiavetta|hard disk|disco|tablet|telefono|cartell[ae]|faldone|fogli|carte|documenti|elenc(?:o|hi)|list[ae]) <8> (?:dati|nomi|indirizzi|cartelle) <5> (?:clienti|pazienti|dipendenti|soci|persone|personali)`, 12),
    ],
    not: [
      String.raw`(?:libro|formazione|corso|seminario|assicurazione|contatto|referente|accordo|offriamo|programma) <14> (?:fuga|violazione|furto|perdita) (?:di|dei) dati`,
      String.raw`(?:recension[ei]|opinion[ei]|valutazion[ei]|comment[oi]|esperienz[ae]) <2> (?:di |degli |delle )?altr[ie]`, String.raw`(?:per favore|potete|potreste|può|potrebbe|vorrei|vorremmo|voglio|ho bisogno|mi serve|ci serve) <12> (?:a|ad|per|a nome di) <1> (?:${others}|${firm}|un['’]altra|un altro)`, String.raw`(?:ordinato|comprato|acquistato|prenotato|pagato|regalo) <6> per <1> ${others}`,
    ],
    only: String.raw`in caso di|nel caso|per evitare|evitare|affinché|per favore|senza|nessuno|mai|contro|assicurazione|rischio|paura|se`,
    no: String.raw`nessun[oa]?|mai|senza (?!il mio|la mia|il nostro|permesso|avvis|chied)|non`,
    asks: String.raw`(?:il mio|la mia|i miei|le mie) \p{L}+ (?:è|sono|ha|hanno)|può|potete|possono|posso|avete|ha|hanno|è|sono|c['’]è|ci sono|date|vendete|cedete|condividete|cosa (?:succede|faccio|devo)|che cosa|come|quant\p{L}+|chi|devo`,
    iHave: String.raw`ho|abbiamo|voglio|vorrei`,
  })
})()

// ── Nederlands ──
const NL = (() => {
  const who = '(?:klant|persoon|patiënt|gast|gebruiker|huurder|medewerker|familie|lid|ontvanger|mevrouw|dame|vrouw|man|heer)'
  const title = String.raw`(?:meneer|mevrouw|dhr\.?|mevr\.?|mw\.?)`
  const others = String.raw`(?:iemand anders|een (?:totaal |heel )?(?:andere|vreemde|onbekende) ${who}|(?<!de )(?:andere|vreemde|onbekende) (?:klanten|mensen|personen|patiënten|gebruikers|gasten|leden|deelnemers)|vreemden|een vreemde|onbekenden|derden|een (?:zekere )?${title} \p{L}+)`
  const firm = '(?:een (?:heel |totaal )?ander bedrijf|andere bedrijven|een andere firma)'
  const doc = String.raw`(?:factu(?:ur|ren)|rekening(?:en)?|nota['’]?s?|(?:bank)?afschrift(?:en)?|contract(?:en)?|brief|brieven|document(?:en)?|papieren|dossiers?|(?:loon|salaris)stro(?:ok|ken)|uitslag(?:en)?|recept(?:en)?|(?:order|bestel|opdracht|boekings)?bevestiging(?:en)?|pakbon(?:nen)?|aanmaning(?:en)?|herinnering(?:en)?|(?:klant|persoons|contact|patiënt)?gegevens|namen|naam|(?:e-?mail-?|mail)?adres(?:sen)?|telefoonnummers?|accounts?|profiel(?:en)?|bestellingen|aankopen|e-?mails?|mails?|mailtjes?|berichten|sollicitaties?|diploma['’]?s?|diagnoses?|boekingen|polis(?:sen)?|formulier(?:en)?|verklaring(?:en)?|bloeduitslag(?:en)?)`
  const mine = String.raw`(?:mijn|onze?) (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:mijn|onze?) (?:ex\p{L}*|ex-\p{L}+|vroegere \p{L}+|buur\p{L}*|buren|baas|werkgever|huisbaas|moeder|vader|zus|broer|zoon|dochter)`
  const wrong = '(?:de |een )?verkeerde (?:persoon|klant|ontvanger|patiënt|mensen)'
  const went = '(?:gestuurd|verstuurd|verzonden|toegestuurd|doorgestuurd|gemaild|gegeven|doorgegeven|verkocht|verstrekt|gegaan|bezorgd|getoond|verteld|beland)'
  const theirs = String.raw`${doc} <2> (?:van|voor|op naam van|gericht aan|met de naam van|met de gegevens van) <1> (?:${others}|${firm})|andermans ${doc}|iemand anders zijn ${doc}`
  return wordsOf(nl, {
    near: /ander|ongeluk|lijst|bestand|overzicht|vreemd|onbekend|derden|meneer|mevrouw|\bdhr\b|\bmevr\b|\bmw\b|buur|buren|\bex|verkeerde|iemand|iedereen|\bcc\b|kopie|zichtbaar|adressen|lek|diefstal|gehackt|gestolen|openbaar|gepubliceerd|internet|google|dark|alleen|uitsluitend|verloren|kwijt|vergeten|gevonden|vond|achtergelaten|liggen|hacker|niet/u,
    theirs,
    gotIt: String.raw`(?:gaf|geeft|gaven|vertelde|stuurde|stuurden) <1> (?:mij|me|ons)|(?:bevat|bevatte|toont|laat)|(?:in|op) (?:de|het|deze|dit|uw|jullie) (?:\p{L}+ )?(?:pdf|bestand|factuur|contract|document|formulier|lijst|pagina|afschrift)|(?:mij|me|ons) <8> (?:gestuurd|toegestuurd|gemaild|gegeven|toegezonden|bezorgd)|(?:krijg|kreeg|kregen|krijgen|ontving\p{L}*|ontvang|gekregen|ontvangen|gevonden|vond|zie|zien|zag|bekijken|inzien|openen|getoond|bijgevoegd|bijgesloten|zat|zaten|stond|staan|staat|stonden|lag|lagen)|(?:in|bij|met) (?:uw|jullie|mijn|de|het|onze) <1> (?:e-?mail|mail|brief|envelop|bijlage|account|postvak|brievenbus|profiel|app)`,
    gets: [
      String.raw`(?:mij|me|ons) <4> (?:lijst|bestand|document|overzicht) <1> met <3> (?:namen|adressen|gegevens|telefoonnummers) <1> van <3> (?:jullie|uw) <1> (?:klanten|patiënten|leden|medewerkers)`, String.raw`(?:rapport|verslag|uitslag) <5> (?:is|was) van <1> ${others}`,
      String.raw`(?:zie|zien|lezen) <1> wat <1> andere (?:klanten|mensen|patiënten|gasten) <4> (?:besteld|gekocht|geboekt|betaald|geschreven)`, String.raw`(?:link|pagina|app|site|portaal|bijlage) <6> (?:opent|toont|leidt|bevat) <3> (?:offertes?|aanbieding(?:en)?|${doc}) <2> (?:van|voor) <1> (?:${others}|${firm})`,
      String.raw`(?:factuur|rekening|afschrift|contract|brief|document|bevestiging|loonstrook|polis) <4> (?:dat|die) niet (?:van|voor) (?:ons|mij) (?:is|was|zijn)`, String.raw`(?:factuur|rekening|afschrift|contract|brief|document|bevestiging|loonstrook|polis) <2> (?:staat|is|stond) <1> (?:op naam van|gericht aan) een <1> ${title} \p{L}+`,
      String.raw`(?:mij|me|ons) <4> (?:${theirs}) <4> ${went}`, String.raw`(?:in|op) (?:het account van <1> ${others}|(?:een ander|andermans|iemand anders zijn) account)`,
      String.raw`(?:deze|die|de|uw|jullie|dit|dat|het) (?!contract(?:en)? .{1,40}voor )(?:\p{L}+ )?${doc} <4> (?:is|zijn|was|waren) niet (?:bestemd |bedoeld |gericht )?(?:van mij|van ons|voor mij|voor ons|aan mij|aan ons|op mijn naam|de mijne)(?!,? maar (?:voor|van))`, String.raw`(?:dit|dat) (?:is|zijn) niet (?:mijn|onze) (?:factuur|rekening|contract|afschrift|\p{L}*bevestiging|recept|gegevens|documenten|bestellingen|brief|loonstrook|dossier|account)`,
      String.raw`${doc} <6> (?:is|zijn|was|waren) (?:eigenlijk |trouwens |duidelijk )?(?:van|voor) <1> (?:${others}|${firm})`, String.raw`(?:ik|wij|we) (?:ben|heet|zijn) niet (?:de )?(?:${title}|familie) \p{L}+`,
    ],
    goes: [
      String.raw`${mine} <2> (?:was|waren|is|zijn) <3> zichtbaar voor <1> (?:andere|alle) \p{L}+`, String.raw`(?:vriend\p{L}*|collega|buur\p{L}*|kennis|familielid) <1> heeft <1> per ongeluk <2> ${mine} <2> (?:gekregen|ontvangen|geopend)`,
      String.raw`(?:iemand|een onbekende|onbekenden|een hacker) <2> mijn <1> wachtwoord <3> (?:veranderd|gewijzigd|gestolen|geraden)`, String.raw`(?:iemand|een onbekende|onbekenden) <8> op mijn naam <4> (?:besteld|gekocht)`,
      String.raw`(?:alle|\d+|honderden|andere|de) <5> (?:(?:e-?mail-?|mail)?adressen|ontvangers|klanten) <8> (?:zichtbaar|in de cc|in cc|in kopie|te zien|open en bloot)`, String.raw`cc <4> (?:in plaats van|en niet) <3> bcc`, String.raw`adressen van <3> (?:alle|andere|iedereen) <4> (?:zien|zichtbaar|lezen)|(?:zie|zien|zag|lezen) <5> adressen van <3> (?:alle|andere|iedereen)`, String.raw`(?:iedereen|alle anderen|anderen) <2> (?:kan|kon|kunnen|konden) <2> ${mine} <4> (?:zien|lezen|inzien)`,
      String.raw`(?:er is|er was|bij jullie|bij u|hebben jullie|heeft u|hadden|uw|jullie|(?:dit|dat) is|door|vanwege|slachtoffer van|over|in een) <4> (?:(?:data|gegevens)lek(?:ken)?|(?:data|gegevens)diefstal)|(?:(?:data|gegevens)lek(?:ken)?|(?:data|gegevens)diefstal) <4> (?:bij jullie|bij u|geweest|gehad|vorige week|gisteren)`, String.raw`(?:${mine}|klantgegevens|gegevens|wachtwoorden?|account) <5> (?:gehackt|gestolen|gelekt|gepubliceerd|openbaar|op het dark ?web|te koop)`, String.raw`${mine} <4> op (?:het )?(?:internet|google)`, String.raw`op (?:het )?(?:internet|google) <5> ${mine}`,
      String.raw`(?:iemand|een onbekende|onbekenden|een hacker|hackers) <5> (?:in|op|met|via) mijn <1> (?:account|profiel) <4> (?:ingelogd|aangemeld|besteld|gekocht|ingebroken|gezeten)`, String.raw`(?:iemand|een onbekende|onbekenden|een hacker|hackers) <5> (?:ingelogd|aangemeld|besteld|gekocht|ingebroken|toegang) <4> (?:in|op|met|via|tot) mijn <1> (?:account|profiel)`,
      String.raw`(?:spam|phishing|reclame|nepmails?|oplichting) <16> (?:(?:e-?mail-?|mail)?adres|nummer) <8> (?:alleen|uitsluitend|enkel) <5> (?:u|uw|jullie|jou|je)`,
      both('(?:verloren|kwijt|gestolen|vergeten|achtergelaten|laten liggen|liggen gelaten|gevonden|vond)', String.raw`(?:laptop|usb-?stick|harde schijf|tablet|telefoon|map|mappen|dossiers?|papieren|documenten|lijst(?:en)?) <8> (?:(?:klant|patiënt|personeels|leden)(?:gegevens|lijst\p{L}*)|(?:gegevens|namen|adressen) <5> (?:klanten|patiënten|medewerkers|leden|personen))`, 12),
    ],
    sent: [
      String.raw`${mine} <5> (?:aan|naar|bij) <2> (?:${others}|${firm}|${wrong}|${known}) <4> ${went}`, String.raw`${mine} <2> (?:is|zijn|werd|werden|ging|gingen) <2> (?:aan|naar|bij) <2> (?:${others}|${firm}|${wrong}|${known})`, String.raw`(?:${others}|${wrong}|${known}) <2> ${mine} <3> ${went}`, String.raw`(?:${others}|${known}|${wrong}) <1> (?:heeft|hebben|had|kan|kunnen|kon) <2> ${mine} <3> (?:gekregen|ontvangen|gezien|gelezen|geopend|zien|lezen|inzien)`, String.raw`(?:heeft|hebben|had) <2> (?:${others}|${known}) <2> ${mine} <3> (?:gekregen|ontvangen|gezien|gelezen|geopend)`,
    ],
    not: [
      String.raw`(?:boek|training|cursus|seminar|verzekering|contactpersoon|overeenkomst|wij bieden|software) <14> (?:data|gegevens)(?:lek(?:ken)?|diefstal)`,
      String.raw`(?:recensies?|reviews?|beoordeling(?:en)?|mening(?:en)?|ervaring(?:en)?) <2> van <1> andere`, String.raw`(?:graag|kunt u|kunnen jullie|kun je|zou u|wilt u|ik wil|wij willen|we willen|ik heb|alstublieft) <12> (?:aan|naar|voor|op naam van) <1> (?:${others}|${firm}|een ander\p{L}*) <4> (?:sturen|stuurt|krijgen|zetten|nodig|maken|geven|doorsturen|ontvangen)`, String.raw`(?:besteld|gekocht|geboekt|betaald|cadeau) <6> voor <1> ${others}|voor ${others} <3> (?:besteld|gekocht|geboekt|betaald)`,
    ],
    only: String.raw`in geval|voor het geval|om te voorkomen|voorkomen|zodat|graag|alstublieft|zonder|niemand|nooit|tegen|verzekering|risico|bang|of|geen|mag|mogen|wil niet|willen niet`,
    no: String.raw`niemand|nooit|zonder (?!mijn|onze|toestemming|te vragen)|geen|niet`,
    asks: String.raw`kan|kunnen|kunt|mag|is|zijn|wordt|worden|heeft|hebben|heb|geeft|geven|verkoopt|verkopen|delen|deelt|was|waren|wat (?:gebeurt|moet|doe)|hoe|hoeveel|wie|moet`,
    iHave: 'ik heb|heb ik|wij hebben|we hebben|hebben wij|hebben we|ik had',
  })
})()

// ── Português ──
const PT = (() => {
  const title = String.raw`(?:senhora?|sra?\.?|dona|dom)`
  const others = String.raw`(?:outr[oa]s? (?:client\p{L}+|pessoas?|pacientes?|utilizador\p{L}*|usuári[oa]s?|hóspedes?|sóci[oa]s?|funcionári[oa]s?|famílias?|senhor[ae]?s?|mulher|homem|casal)|outrem|alguém (?:que não conheço|desconhecido)|uma pessoa desconhecida|um[a]? (?:desconhecid[oa]|estranh[oa]|terceir[oa])|desconhecidos|estranhos|terceiros|um[a]? (?:cert[oa] |tal )?(?:de )?${title} \p{L}+)`
  const firm = '(?:outra (?:empresa|firma)|outras (?:empresas|firmas))'
  const doc = String.raw`(?:fac?turas?|recibos?|extrac?tos?|(?:recibos? de )?vencimento|contratos?|cartas?|documentos?|documentação|papéis|processos?|relatórios?|holerites?|contracheques?|resultados?|receitas?|confirmaç(?:ão|ões)|guias? de remessa|dados|nomes?|endereços?|moradas?|(?:números? de )?telefones?|contas?|perfil|perfis|pedidos|compras|histórico|e-?mails?|mensage(?:m|ns)|candidaturas?|certificados?|diagnósticos?|reservas?|formulários?|declaraç(?:ão|ões)|análises?)`
  const mine = String.raw`(?:minhas?|meus?|nossas?|nossos?) (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:minha|meu|nosso|nossa) (?:ex\p{L}*|ex-\p{L}+|antig[oa] \p{L}+|vizinh[oa]|chefe|patrão|patroa|senhori[oa]|mãe|pai|irmã|irmão|filh[oa])`
  const wrong = '(?:pessoa errada|(?:cliente|destinatário|paciente) errado)'
  const went = '(?:(?:enviad|mandad|dad|vendid|passad|partilhad|compartilhad|encaminhad|mostrad|divulgad|cedid)[oa]s?|entregues?)'
  return wordsOf(pt, {
    near: /outr[oa]|engano|\berro|lista|ficheiro|arquivo|outrem|alguém|desconhecid|estranh|terceir|senhor|\bsra?\b|\bdona\b|vizinh|\bex|errad|cópia|\bcc\b|visív|vista|endereços|moradas|fuga|vazamento|vazad|vazou|vazaram|violaç|roubo|roubad|hacke|pirate|invadid|publicad|internet|google|dark|\bsó\b|somente|apenas|perd|esquec|encontr|ach[eo]|deixad|todos|toda a gente|qualquer|\bnão\b/u,
    theirs: String.raw`${doc} <3> (?:de|do|da|para|em nome de|dirigid[oa]s? a|endereçad[oa]s? a|pertence\p{L}* a|com o nome de|com os dados de) <1> (?:${others}|${firm})`,
    gotIt: String.raw`(?:acabou|acabaram) de <1> (?:me|nos) \p{L}+|(?:contém|continha|constam?|figuram?|aparecem?|estão|está|mostra)|(?:no|na|neste|nesta|num|numa) (?:\p{L}+ )?(?:pdf|ficheiro|arquivo|fatura|contrato|documento|formulário|lista|página|extrato)|(?:enviaram|mandaram|enviou|mandou|deram|entregaram|mostram?|apresenta|aparecem?|chegou|chegaram)-(?:me|nos)|(?:me|nos) (?:enviaram|mandaram|enviou|mandou|deram|entregaram|aparecem?|chegou|chegaram|mostram?)|recebi|recebemos|recebo|encontrei|abri|vi|vejo|vemos|veja|(?:consigo|posso|podemos|conseguimos) ver|tenho aqui|(?:no|na|com o|com a) (?:seu |sua |vosso |vossa |meu |minha |nosso |nossa )?(?:e-?mail|mail|carta|envelope|conta|caixa|anexo|perfil|aplicação|app|aplicativo)|em anexo|anexad[oa]s?|(?:havia|estavam?|vinha|veio|vieram|há|tinha)`,
    gets: [
      String.raw`(?:enviar|enviaram|mandar|mandaram|enviado) <4> (?:lista|ficheiro|arquivo|documento|tabela) <2> com <3> (?:nomes|endereços|moradas|dados|telefones) de <2> (?:vossos|seus|vossas) <1> (?:clientes|pacientes|sócios|funcionários)`, String.raw`relatório <3> (?:é|era) de <1> ${others}`,
      String.raw`(?:vejo|ver|vemos|ler) <2> o que <1> (?:os )?outr[oa]s (?:clientes|pessoas|pacientes) <3> (?:encomendaram|compraram|pediram|reservaram|pagaram|escreveram)`, String.raw`(?:link|ligação|página|aplicação|app|portal|site|anexo) <6> (?:abre|mostra|leva|contém) <3> (?:orçamentos?|propostas?|${doc}) <2> (?:de|para) <1> (?:${others}|${firm})`,
      String.raw`(?:fac?tura|extrac?to|contrato|carta|documento|recibo|confirmação) <3> que não (?:é|era) (?:noss[oa]|meu|minha|para (?:mim|nós))`, String.raw`(?:fac?tura|extrac?to|contrato|carta|documento|recibo|confirmação) <2> (?:está|vem|veio) em nome de um[a]? (?:cert[oa] |tal )?${title} \p{L}+`,
      both(String.raw`(?:vejo|vemos|(?:consigo|posso) ver|aparecem?)`, `encomendas <1> de <1> ${others}`, 6), both(String.raw`(?:entrei|entro|acedi|acessei|estava|estou|fui parar)`, `(?:conta|perfil) de <1> ${others}`, 5),
      String.raw`(?:esta|este|essa|esse|a|o|estes|estas|os|as|sua|vossa|vosso) (?!contratos? .{1,40}para )(?:\p{L}+ )?${doc} <4> não (?:é|era|são|eram) (?:minhas?|meus?|nossas?|nossos?|para mim|para nós|(?:no|em) meu nome|(?:dirigid|endereçad)[oa] a mim)(?!,? (?:mas|e sim) para)`, String.raw`(?:esta |este |isto |isso |essa |esse )?não (?:é|são) (?:a |o |as |os )?(?:minhas?|meus?|nossa|nosso) (?:fac?turas?|contrato|extrac?to|confirmação|recibo|receita|dados|documentos|pedidos|encomendas|conta|processo)`,
      String.raw`${doc} <5> (?:pertence\p{L}* a|(?:é|era|são) (?:de|para)|está em nome de) <1> (?:${others}|${firm})`, String.raw`não (?:sou|somos) (?:o |a )?(?:${title}|família) \p{L}+`,
    ],
    goes: [
      String.raw`${mine} <2> (?:estavam?|eram?|são|está|estão|é|estiveram) <2> visíve(?:l|is) <1> (?:para|a) <1> (?:outr[oa]s|todos) \p{L}+`, String.raw`(?:amig[oa]|colega|vizinh[oa]|conhecid[oa]) <1> recebeu <1> ${mine} <2> por (?:engano|erro)`,
      String.raw`(?:alguém|um desconhecido|desconhecidos|um hacker) <2> (?:mudou|alterou|roubou|trocou) <1> (?:a )?minha <1> (?:senha|palavra-passe|password)`, String.raw`(?:alguém|um desconhecido|desconhecidos) <8> (?:encomendou|comprou|pediu) <3> (?:em|no) meu nome`, String.raw`${mine} <1> (?:vazaram|vazou)`,
      String.raw`(?:enviaram|mandaram|deram|venderam|entregaram|passaram|enviou|mandou|deu|vendeu|partilharam|compartilharam|divulgaram) <1> (?:a |o |as |os )?${mine} <4> (?:a|ao|à|para|aos|para o|para a) <2> (?:${others}|${firm}|${wrong}|${known})`, String.raw`${mine} <2> (?:foi|foram|chegou|chegaram) <2> (?:${went}|parar|dar) <3> (?:a|ao|à|para|às|aos) <2> (?:${others}|${firm}|${wrong}|${known})`,
      String.raw`(?:${others}|${known}|${wrong}) <1> (?:recebeu|receberam|viu|viram|abriu|leu|consegue ver|pode ver|podem ver) <1> (?:a |o |as |os )?${mine}`,
      String.raw`(?:tod[oa]s|\d+|centenas|outr[oa]s|os) <5> (?:destinatários|endereços|moradas|e-?mails) <8> (?:visíve(?:l|is)|à vista|em cópia|em cc)`, String.raw`em (?:cópia|cc) <4> (?:em vez|ao invés|e não) <4> (?:oculta|cco|bcc)`, String.raw`(?:vejo|vemos|ver|ler) <4> (?:endereços|e-?mails) <4> (?:tod[oa]s|outr[oa]s)`, String.raw`(?:todos|toda a gente|todo mundo|qualquer pessoa|os outros) <2> (?:pode|podem|podia|podiam|consegue|conseguem) ver <1> (?:a |o |as |os )?${mine}`,
      String.raw`(?:houve|tiveram|teve|sofreram|sofreu|vossa|vosso|seu|sua|(?:isto|isso) é|por causa|devido a|vítimas? de|li|num|numa|em um|em uma) <4> (?:fuga|vazamento|violação|roubo) (?:de|dos) (?:seus |meus )?dados|(?:fuga|vazamento|violação|roubo) (?:de|dos) (?:seus |meus )?dados <4> (?:na vossa|na sua|convosco|aí|na empresa|na semana passada|ontem)`, String.raw`(?:${mine}|dados|senhas?|palavras?-passe) <5> (?:(?:hackead|roubad|vazad|publicad|divulgad|invadid|pirateda)[oa]s?|vazaram|à venda|acessíveis a (?:todos|qualquer)|na dark ?web)`, String.raw`(?:hackearam|roubaram|invadiram|piratearam) <1> (?:a |o |as |os )?${mine}`, String.raw`${mine} <4> na (?:internet|net)|${mine} <4> no google`, String.raw`(?:na (?:internet|net)|no google) <5> ${mine}`,
      String.raw`(?:alguém|um desconhecido|desconhecidos|um hacker|hackers|outra pessoa) <4> (?:entrou|entraram|acedeu|acessou|acesso|encomendou|comprou|comprado|usou|usa|pediu|invadiu) <4> (?:na|à|a|com a|da|pela|minha)? ?<1> (?:minha )?(?:conta|perfil)`,
      String.raw`(?:spam|phishing|publicidade|burlas?|golpes?) <16> (?:endereço|número|e-?mail) <8> (?:só|somente|apenas|exclusivamente) <5> (?:vocês|vós|vosso|vossa|seu|sua|convosco|si)`,
      both(String.raw`(?:perdi|perdid[oa]s?|perdeu|roubad[oa]s?|roubaram|esqueci|esquecid[oa]s?|deixei|encontrei|encontrad[oa]s?|achei)`, String.raw`(?:portátil|laptop|notebook|computador|pen(?: ?drive)?|disco|tablet|telemóvel|celular|pastas?|papéis|documentos|listas?|dossiês?) <8> (?:dados|nomes|endereços|moradas|processos) <5> (?:clientes|pacientes|funcionários|sócios|pessoas|pessoais)`, 12),
    ],
    not: [
      String.raw`(?:livro|formação|curso|seminário|seguro|contac?to|acordo|oferecemos|programa) <14> (?:fuga|vazamento|violação|roubo) (?:de|dos) dados`,
      String.raw`(?:avaliaç(?:ão|ões)|opini(?:ão|ões)|comentários?|experiências?|críticas?) <2> (?:de |dos |das )?outr[oa]s`, String.raw`(?:por favor|pode|podem|poderia|poderiam|podia|quero|queria|gostaria|queremos|preciso|precisamos) <12> (?:a|para|ao|em nome de) <1> (?:${others}|${firm}|outra|outro)`, String.raw`(?:comprei|comprad[oa]s?|reservei|paguei|presente|prenda|encomendei) <6> para <1> ${others}`,
    ],
    only: String.raw`em caso de|no caso de|para evitar|evitar|para que não|por favor|sem|ninguém|nunca|contra|seguro|risco|medo|receio|se|caso`,
    no: String.raw`ninguém|nunca|jamais|sem (?!o meu|a minha|meu|minha|o nosso|autoriza|avisar|perguntar)|nenhum\p{L}*|não`,
    asks: String.raw`(?:os? )?(?:meus?|minhas?) \p{L}+ (?:é|são|está|estão|foi|foram)|(?:as? )?minhas? \p{L}+ (?:é|são|está|estão|foi|foram)|pode|podem|poderia|posso|há|houve|têm|tem|tiveram|teve|deram|é|são|foi|foram|dão|vendem|partilham|compartilham|passam|o que (?:acontece|faço|devo|fazer)|como|quant\p{L}+|quem|devo|está|estão`,
    iHave: String.raw`\p{L}+(?:ei|i|ámos|emos|imos)`,
  })
})()

// ── Polski ──
const PL = (() => {
  const who = String.raw`(?:klient\p{L}*|osob\p{L}*|osób|pacjent\p{L}*|użytkownik\p{L}*|goś\p{L}+|pracownik\p{L}*|ludzi\p{L}*|rodzin\p{L}*|człowiek\p{L}*|odbiorc\p{L}*|pan[iua]\p{L}{0,2}|kobiet\p{L}|mężczyzn\p{L})`
  const others = String.raw`(?:kogoś innego|komuś innemu|kimś innym|ktoś inny|(?:jakiejś |jakiegoś |zupełnie )?(?:inn|obc)(?:ego|ej|emu|ym|y|a|ą|ych|e|i) ${who}|obcych|nieznajom\p{L}+|osób trzecich|osobom trzecim|(?:jakiegoś|niejakiego|jakiejś|niejakiej|pewnego|pewnej) (?:pana|pani) \p{L}+)`
  const firm = String.raw`(?:inn(?:ej|a|ą) firm\p{L}+|innych firm|innym firmom)`
  const doc = String.raw`(?:faktur\p{L}*|rachun\p{L}+|wyciąg\p{L}*|umow\p{L}+|umów|list(?:u|y|em|ów)?|pism\p{L}*|dokument\p{L}*|papiery|akta|akt|pas(?:ek|ki|ka) (?:wynagrodze|płac|wypłat)\p{L}*|wynik\p{L}*|recept\p{L}*|potwierdzeni\p{L}+|dane|danych|danymi|nazwisk\p{L}*|adres\p{L}*|numer\p{L}* telefonu|kont(?:o|a|em|cie|ach)|profil\p{L}*|zamówieni(?:a|ami|ach)|zamówień|e-?mail\p{L}*|mail\p{L}*|wiadomoś\p{L}+|podani\p{L}+|świadectw\p{L}+|diagnoz\p{L}+|rezerwacj\p{L}+|formularz\p{L}*|zaświadczeni\p{L}+|analiz\p{L}+)`
  const mine = String.raw`(?:moj\p{L}{1,3}|moich|moim|moimi|mój|nasz\p{L}{0,3}) (?:\p{L}+ )?${doc}`
  const known = String.raw`(?:moj\p{L}{1,3}|mój|nasz\p{L}{0,3}) (?:(?:była|były|był\p{L}{2,4}) \p{L}+|sąsia\p{L}+|szef\p{L}*|pracodawc\p{L}+|matk\p{L}+|matce|ojc\p{L}+|siostr\p{L}+|brat\p{L}*)`
  const wrong = String.raw`(?:niewłaściw\p{L}+|nieodpowiedni\p{L}+|złe(?:j|mu|go)) (?:osob\p{L}+|klient\p{L}*|odbiorc\p{L}+|pacjent\p{L}*|firm\p{L}+)`
  const went = String.raw`(?:wysłali(?:ście)?|przesłali(?:ście)?|przekazali(?:ście)?|dali(?:ście)?|podali(?:ście)?|sprzedali(?:ście)?|udostępnili(?:ście)?|wysłano|przekazano|sprzedano|udostępniono|wysłała?|przekazała?|podała?)`
  return wordsOf(pl, {
    near: /inn|pomył|omył|wszystkich|list|plik|obc|nieznajom|trzeci|pan[ai]|sąsia|był|niewłaściw|nieodpowiedni|zł|ktoś|każd|wszysc|kopii|\bcc\b|\bdw\b|widoczn|jawn|adresy|wyciek|kradzież|narusz|skradz|ukradz|zhakowan|opublikowan|haker|internec|sieci|google|dark|tylko|wyłącznie|zgubi|zostawi|znalaz|zapomn|\bnie\b/u,
    theirs: String.raw`${doc} <2> (?:(?:dla|na nazwisko|na dane|zaadresowan\p{L}+ do|należąc\p{L}+ do) )?<1> (?:${others}|${firm})`,
    gotIt: String.raw`(?:podał\p{L}*|dał\p{L}*) <1> (?:mi|nam)|(?:zawiera\p{L}*|widnieje|widnieją|figuruj\p{L}+|są|jest)|(?:w|na) (?:pliku(?: pdf)?|fakturze|umowie|dokumencie|formularzu|liście|stronie|wyciągu|aplikacji)|(?:wysłali(?:ście)?|przysłali(?:ście)?|przesłali(?:ście)?|wysłano|przysłano) <2> (?:mi|nam)|(?:mi|nam) <2> (?:wysłali(?:ście)?|przysłali(?:ście)?|przesłali(?:ście)?|wysłano|przysłano)|dosta(?:łem|łam|liśmy|ję)|otrzyma(?:łem|łam|liśmy)|widzę|widzimy|zobaczy(?:łem|łam|ł|ła)|(?:dali|dała?|podali) (?:ście )?(?:mi|nam)|mogę (?:zobaczyć|otworzyć|czytać)|znalaz(?:łem|łam)|przyszł[aoy]|przyszedł|wyświetla\p{L}*|pokazuje\p{L}*|był[aoy]?|załączon\p{L}+|w załączniku|(?:w|na|do) (?:państwa |moim |mojej |tym |tej |tego |swoim )?(?:kopercie|mailu|liście|e-?mailu|wiadomości|koncie|aplikacji|skrzynce|maila|e-?maila)`,
    gets: [
      String.raw`(?:mi|nam) <3> (?:listę|plik|dokument|tabelę) <1> z <3> (?:nazwiskami|imionami|adresami|danymi|numerami) <3> (?:klientów|pacjentów|członków|pracowników)`, String.raw`(?:raport|${doc}) <4> dotyczy <1> ${others}`,
      String.raw`(?:widzę|widać|zobaczyć|widzimy|przeczytać) <1> co <2> inni (?:klienci|ludzie|pacjenci|goście)`, String.raw`(?:link|strona|aplikacja|portal|załącznik) <6> (?:otwiera|pokazuje|prowadzi|zawiera) <3> (?:ofert\p{L}+|wycen\p{L}+|${doc}) <1> (?:dla )?<1> (?:${others}|${firm})`,
      String.raw`(?:faktur\p{L}|rachunek|wyciąg|umow\p{L}|list|dokument|potwierdzenie) <3> któr[yaeą] nie (?:jest|był|była|było) (?:nasz[ae]?|mój|moj[ae]|dla (?:mnie|nas))`, String.raw`(?:faktura|rachunek|wyciąg|umowa|list|dokument|potwierdzenie) <2> (?:wystawion\p{L}+|zaadresowan\p{L}+) (?:na|do) <1> (?:jakiegoś|niejakiego|jakiejś|niejakiej|jakąś|niejaką) pan\p{L}* \p{L}+`,
      both(String.raw`(?:zalogowan\p{L}+|zalogował\p{L}*|jestem|byłem|byłam|trafiłem|trafiłam)`, `(?:koncie|konto|konta|profil|profilu) <1> ${others}`, 5),
      String.raw`(?:ta|ten|to|te|państwa|ów|tamta) (?!umow\p{L}+ .{1,40}dla )(?:\p{L}+ )?${doc} <3> nie (?:jest|była|był|było|są|były) (?:moj[ae]|mój|nasz[ae]?|(?:przeznaczon\p{L}+ )?dla mnie(?! \p{L}+(?:n[ay]|ał[ay]))|dla nas|do mnie|do nas|na moje nazwisko)(?!,? (?:tylko|lecz|ale) dla)`, String.raw`to nie (?:jest |są )?(?:moj[ae]|mój|nasz[ae]?) (?:faktur[ay]|rachunek|umowa|wyciąg|potwierdzenie|dane|dokumenty|zamówienia|recepta|konto|wyniki|list)`,
      String.raw`${doc} <5> (?:należy do|należą do|(?:jest|była|był|są) dla|(?:jest|była|był|są)) <1> (?:${others}|${firm})`, String.raw`nie (?:jestem|nazywam się) (?:pan(?:em|ią|i)|państwem) \p{L}+`,
    ],
    goes: [
      String.raw`${mine} <2> (?:były|był|była|są|jest) <2> widoczn\p{L}+ dla <1> (?:innych|wszystkich|obcych) \p{L}+`, String.raw`(?:znajom\p{L}+|kolega|koleżanka|sąsiad\p{L}*|przyjaciel\p{L}*) <1> (?:dostał\p{L}*|otrzymał\p{L}*) <1> (?:przez pomyłkę|omyłkowo) <1> ${mine}`,
      String.raw`(?:ktoś|nieznajom[yi]|haker\p{L}*) <2> (?:zmienił\p{L}*|ukradł\p{L}*) <1> moje <1> hasło`, String.raw`(?:ktoś|nieznajom[yi]) <8> (?:zamówił\p{L}*|kupił\p{L}*) <3> na moje nazwisko`, String.raw`adres\p{L}* (?:wszystkich|innych) <3> (?:widoczn\p{L}+|w kopii|w dw|w cc)`,
      String.raw`${went} <3> ${mine} <3> (?:do )?<1> (?:${others}|${firm}|${wrong}|${known})`, String.raw`${went} <1> (?:${others}|${wrong}|${known}) <2> ${mine}`, String.raw`${mine} <2> (?:został\p{L}*|trafił\p{L}*|poszł\p{L}*|poszedł) <3> (?:do )?<1> (?:${others}|${firm}|${wrong}|${known})`, String.raw`(?:${others}|${known}|${wrong}) <1> (?:dostał\p{L}*|otrzymał\p{L}*|widzi|widzą|zobaczył\p{L}*|widział\p{L}*|przeczytał\p{L}*|otworzył\p{L}*) <2> ${mine}`,
      String.raw`(?:wszyst\p{L}+|\d+|setki|inn\p{L}+|pozostał\p{L}+) <5> (?:adres\p{L}*|odbiorc\p{L}+) <8> (?:widoczn\p{L}+|w kopii|w dw|w cc|jawn\p{L}+)`, String.raw`(?:dw|cc|kopii) <4> (?:zamiast|a nie) <3> (?:udw|bcc|ukryt\p{L}+)`, String.raw`(?:widzę|widać|widzimy|zobaczyć) <4> adresy <4> (?:wszystkich|innych|pozostałych)`, String.raw`(?:wszyscy|każdy|inni) <2> (?:widzą|widzi|mogą zobaczyć|może zobaczyć|mogli zobaczyć) <2> ${mine}`,
      String.raw`(?:był|była|było|doszło do|mieli|miała|miał|państwa|wasz\p{L}*|to jest|to|z powodu|przez|ofiarą|czytał\p{L}+) <4> (?:wyciek\p{L}* (?:danych|informacji)|kradzież\p{L}* danych|naruszeni\p{L}+ (?:ochrony )?danych)|(?:wyciek\p{L}* (?:danych|informacji)|kradzież\p{L}* danych|naruszeni\p{L}+ (?:ochrony )?danych) <4> (?:u państwa|u was|w państwa|w zeszłym tygodniu|wczoraj)`, String.raw`(?:${mine}|dane|hasł\p{L}+) <5> (?:wyciekł\p{L}*|skradzion\p{L}+|ukradzion\p{L}+|zhakowan\p{L}+|opublikowan\p{L}+|na sprzedaż|w darknecie)`, String.raw`(?:wyciekł\p{L}*|skradziono|ukradziono|ukradli|zhakowano|ktoś zhakował) <3> ${mine}`, String.raw`${mine} <4> (?:w (?:internecie|sieci|google))`, String.raw`w (?:internecie|sieci|google) <5> ${mine}`,
      String.raw`(?:ktoś|nieznajom[yi]|obc[yi]|hakerzy|haker) <4> (?:zalogował\p{L}*|włamał\p{L}*|zamówił\p{L}*|kupił\p{L}*|dostęp|używa|użył\p{L}*) <5> (?:na|do|z) moj\p{L}+ <1> (?:kont\p{L}+|profil\p{L}*)`, String.raw`(?:ktoś|haker\p{L}*) <4> (?:na|do|z) moj\p{L}+ <1> kont\p{L}+ <5> (?:zalogował\p{L}*|włamał\p{L}*|zamówił\p{L}*|kupił\p{L}*)`,
      String.raw`(?:spam\p{L}*|phishing\p{L}*|reklam\p{L}*|oszustw\p{L}*) <16> (?:adres\p{L}*|numer\p{L}*) <8> (?:tylko|wyłącznie) <5> (?:was|państwa|pana|pani|waszym|waszego)`,
      both(String.raw`(?:zgubi\p{L}+|skradzion\p{L}+|ukradzion\p{L}+|zapomnia\p{L}+|zostawi\p{L}+|znalaz\p{L}+|znaleźliśmy)`, String.raw`(?:laptop\p{L}*|pendrive\p{L}*|dysk\p{L}*|tablet\p{L}*|telefon\p{L}*|teczk\p{L}+|segregator\p{L}*|papiery|dokumenty|list[ęay]) <8> (?:dan(?:e|ymi|ych)|nazwisk\p{L}*|adres\p{L}*) <5> (?:klient\p{L}*|pacjent\p{L}*|pracownik\p{L}*|osób|osobow\p{L}+)`, 12),
    ],
    not: [
      String.raw`(?:książk\p{L}+|szkoleni\p{L}+|kurs|ubezpieczeni\p{L}+|kontakt\p{L}*|umow\p{L}+ o|oferujemy) <14> (?:wyciek\p{L}*|kradzież\p{L}*|naruszeni\p{L}+) (?:ochrony )?danych`,
      String.raw`(?:opini\p{L}+|recenzj\p{L}+|ocen\p{L}*|komentarz\p{L}*|doświadczeni\p{L}+) <2> innych`, String.raw`(?:proszę|czy mog\p{L}+|chciał\p{L}+|chcę|chcemy|potrzebuj\p{L}+) <12> (?:dla|na|do) <1> (?:${others}|${firm}|inn\p{L}+)`, String.raw`(?:kupił\p{L}+|zamówił\p{L}+|zarezerwował\p{L}+|zapłacił\p{L}+|prezent) <6> dla <1> ${others}`,
    ],
    only: String.raw`w razie|na wypadek|aby nie|żeby nie|uniknąć|proszę|bez|nikt|nigdy|przed|ubezpieczeni\p{L}+|ryzyko|boję się|jeśli|jeżeli|nie`,
    no: String.raw`nikt|nikomu|nigdy|bez (?!moj|nasz|zgody|pytania)|żaden|żadn\p{L}+|nie`,
    asks: String.raw`czy|co (?:jeśli|się stanie|robić|zrobić|mam)|jak|ile|kto|może|można`,
    iHave: String.raw`\p{L}+(?:łem|łam|liśmy|łyśmy)`,
  })
})()

export const LANGUAGES_OF_DATA: readonly WordsOfData[] = [EN, DE, FR, ES, IT, NL, PT, PL]
