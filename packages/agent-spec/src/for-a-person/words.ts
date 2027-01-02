/**
 * The words of `index.ts`, in the eight languages of most letters. They are held against a sentence without its accents and in small letters. Each pattern is a
 * wish of whoever writes: "a real person has helped me" and "no answer from the computer in the lamp" are none.
 */

export interface WordsForPerson {
  /** They want a person: to talk with, to get an answer from, to read this. */
  wants: readonly RegExp[]
  /** They want no machine and no answer that nobody has written. */
  noMachine: readonly RegExp[]
  /** In front of what was found, it turns it around: "I do not need to talk to a person". */
  neg: RegExp
  /** What is taken out of a sentence before it is looked at: "I am a real person", "are you a robot?". */
  not: readonly RegExp[]
}

const re = (...words: string[]): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'u')
const all = (...words: string[]): RegExp => new RegExp(re(...words).source, 'gu')
/** Up to so many words in between. */
const gap = (most: number): string => `(?: [\\p{L}\\p{N}'-]+){0,${most}}`
/** Where a thought begins, and where it ends. */
const BEGIN = String.raw`(?<=^|[,;:.!?()–—-]\s{0,3})`
const END = String.raw`(?=\s*(?:$|[.,;:!?()–—-]))`

// ---- English
const EN_REAL = '(?:(?:real|actual|live|living|proper|genuine|human|normal) )'
/** In words that say by themselves that no machine is meant. */
const EN_HUMAN = `(?:(?:an?|any|some|another|one of your|one|your) )?(?:${EN_REAL}+(?:persons?|people|humans?|beings?|employees?|agents?|representatives?|reps?|operators?|advis[eo]rs?|staff(?: members?)?|members? of staff|team members?|colleagues?|somebody|someone|assistants?|voice|contact)|humans?(?: beings?)?|(?:someone|somebody|anyone|anybody) (?:real|human))`
const EN_BOSS = String.raw`(?:your|an?|the) (?:\p{L}+ )?(?:manager|supervisor|boss|superior|team leader|team lead)|(?:someone|somebody) (?:in charge|higher up|with (?:some )?authority)|(?:the |a )?person in charge`
const EN_SOMEBODY = String.raw`(?:another |an? )(?:person|employee|representative|(?:customer |live )?(?:service|support) (?:agent|representative|rep|employee)|staff member|member of (?:your |the )?(?:staff|team))|(?:someone|somebody|anyone|anybody)`
const EN_WANT = `(?:want|wanted|would like|i'd like|we'd like|like|wish|need|prefer|insist|demand|request|ask|asked|asking|beg|tried|trying|please|(?:can|could|may|might) (?:i|we)|let (?:me|us)|how (?:can|do|could) (?:i|we)|(?:where|when) can (?:i|we)|rather|allow me|possible|chance)`
const EN_TALK = `(?:speak(?:ing)?|talk(?:ing)?|chat(?:ting)?|communicat(?:e|ing)|deal(?:ing)?|correspond(?:ing)?|(?:be )?(?:connected|transferred|put through|referred|handed over)|get (?:through|in touch)|have a (?:conversation|talk|word|chat|call)|discuss (?:this|it|that))(?: directly| again)? (?:to|with)`
const EN_DOES = '(?:answers?|reply|replies|responds?|reads?|looks?|checks?|reviews?|handles?|deals?|take (?:care|over)|takes (?:care|over)|helps?|writes?|calls?|contacts?|gets? (?:back|in touch)|talks?|speaks?|sees?)'
const EN_ANSWER = '(?:answers?|repl(?:y|ies)|responses?|e-?mails?|mails?|messages?|letters?|calls?|help|contact|support)'
const EN_MACHINE = `(?:(?:an?|your|the|another|this|these|some|any|stupid|dumb|silly|damn|useless) )*(?:(?:ai )?chat[- ]?bots?|(?:ai )?bots?|robots?|machines?|computers?|computer programs?|programs?|algorithms?|ai|a\\.i\\.?|artificial intelligence|ai (?:assistants?|agents?)|software|automats?|automated systems?)`
const EN_AUTO = `(?:(?:automatic|automated|automatically (?:generated|written|sent)|auto[- ]?generated|computer[- ]generated|machine[- ]generated|ai[- ](?:generated|written)|canned|robotic|standard|standardi[sz]ed|pre-?written|scripted|robot|bot|ai) (?:${EN_ANSWER}|text))|auto-?(?:repl(?:y|ies)|respon(?:ses?|ders?))`
const EN_NO_WISH = `(?:(?:i|we)(?: really| just| simply| honestly)? (?:do not|don't|dont|no longer)(?: ever| really)? (?:want|wish|like|care|need|accept|intend)|(?:i|we)(?: will|'ll)? (?:refuse|hate)|(?:tired|sick|fed up|annoyed)|(?:had |have had )?enough|please (?:no|stop|do not|don't|spare)|no more|(?:stop|quit)|spare me|instead of|rather than|without)`

const EN: WordsForPerson = {
  wants: [
    re(`${EN_WANT}${gap(4)} ${EN_TALK} (?:${EN_HUMAN}|${EN_BOSS}|${EN_SOMEBODY})`),
    re(`${EN_WANT}${gap(3)} (?:reach|get hold of|get|find) (?:${EN_HUMAN}|${EN_BOSS}|(?:another |an? )person)${END}`),
    re(`(?:connect|transfer|put|pass|refer|forward|escalate|hand)${gap(5)} (?:to|with|on to|over to|through to) (?:${EN_HUMAN}|(?:your|a) (?:\\p{L}+ )?(?:manager|supervisor|boss|superior))`),
    re(`(?:want|would like|i'd like|wish|need|please|can|could|would|will|let|have|insist|demand|ask|asked|asking|when|why)${gap(4)} ${EN_HUMAN}${gap(4)} ${EN_DOES}`),
    re(`(?:want|would like|i'd like|wish|please|can|could|let|have|insist|demand|ask|asked|asking)${gap(3)} (?:another|an?) person(?: please)?(?: at your company| from your (?:company|team|side))?(?: please)?(?: to)? (?:answers?|reply|replies|responds?|reads?|handles?|gets? back|deals? with|reviews?|looks? (?:at|into) (?:this|it|my))`),
    re(`(?:want|would like|i'd like|wish|need|please|can|could|expect|insist|demand|ask|asked|asking|get|give)${gap(6)} ${EN_ANSWER}${gap(3)} (?:from|by|of) (?:${EN_HUMAN}|(?:another|an?) person(?! (?:who|that|called|named)))`),
    re(`(?:want|would like|i'd like|need|give me|get me|please)${gap(1)} ${EN_HUMAN}(?: now| please| here| this time)?${END}`),
    new RegExp(`${BEGIN}${EN_HUMAN},? (?:please|now)(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:is|are)(?: there)?(?: still| even| actually)? (?:${EN_HUMAN})${gap(3)} (?:there|here|at your|in your|working|behind|on the other|left|i|we|who|that)`),
    re(`is there${gap(1)} (?:${EN_SOMEBODY}|${EN_HUMAN})${gap(1)} (?:i|we) (?:can|could|may) (?:speak|talk|turn|write)`),
    re(`does (?:anyone|anybody|someone|somebody) (?:even|actually|ever|really|at all) read`, `does (?:anyone|anybody) read (?:this|these|my)${gap(3)} at all`),
  ],
  noMachine: [
    re(`${EN_NO_WISH}${gap(5)} (?:talk(?:ing)?|speak(?:ing)?|chat(?:ting)?|writ(?:e|ing)|deal(?:ing)?|communicat(?:e|ing)|correspond(?:ing)?|${EN_ANSWER}|answered|helped|served|fobbed off|put off|brushed off|treated|handled|contacted)${gap(2)} (?:to|with|from|by|of|through) ${EN_MACHINE}`),
    re(`${EN_NO_WISH}${gap(5)} (?:${EN_AUTO})`),
    re(`(?:do not|don't|dont|never)${gap(1)} (?:answer|reply|respond|write|fob|come back)${gap(4)} (?:with|by|through|using) (?:(?:(?:an?|your|these|those|another|more) )?${EN_AUTO}|${EN_MACHINE})`),
    new RegExp(`${BEGIN}(?:please,? )?(?:no|not another|not one more) (?:more )?(?:(?:${EN_AUTO})|(?:${EN_ANSWER} (?:from|by|of) ${EN_MACHINE})|(?:chat[- ]?)?bots?(?:,? please)?${END})(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:persons?|people|humans?|human beings?|someone|somebody|employee),? (?:and |but )?(?:not|instead of|rather than|no) (?:just )?(?:(?:to|with|from|by|for) )?${EN_MACHINE}`),
  ],
  neg: /(?:\b(?:not|never|no need|without|nobody|no one)|n't|\bdont|\b(?:if|when|whenever|once|before|unless|in case|whether) (?:i|we|you)|\bno)(?: [\p{L}'-]+){0,2} $/u,
  not: [all(String.raw`(?:i am|i'm|we are|we're|that i am|there is|it was|he is|she is)(?: not)?(?: just| really)? (?:an? )?(?:real |actual |living |human |normal )*(?:person|human(?: being)?|people|robot|bot|machine|computer)`, String.raw`(?:are|is) (?:you|this|that|it)(?: really| actually)? (?:an? )?(?:real |actual )?(?:person|human(?: being)?|robot|bot|chat ?bot|machine|computer|ai)`, String.raw`(?:would you (?:like|prefer)|do you (?:want|wish|need|prefer)|if you (?:want|would like|wish|prefer|need)|(?:you|people|customers?|guests?|visitors?|everybody|anybody|everyone|anyone) (?:can|may|could|might|who) (?:always |also |simply |still |then )?(?:answered|ask|talk|speak|chat|reach|call|request|contact|write|say|choose|demand) )[^.!?]*`, String.raw`(?:do not|don't|dont|not) (?:directly )?(?:reply|respond|answer)(?: directly)?(?: to)? (?:this|the|these)[^.!?]*`, String.raw`(?:the|a) (?:customer|guest|visitor|user) (?:can|may|wants?)[^.!?]*`, String.raw`(?:person|human|somebody|someone) near you`)],
}

// ---- German. Without umlauts: "möchte" is "mochte"
const DE_REAL = '(?:(?:echt|richtig|wirklich|lebend|lebendig|leibhaftig|menschlich|real)(?:e|er|en|em|es)? )'
const DE_A = '(?:(?:ein|eine|einen|einem|einer|irgendein|irgendeine|irgendeinen|irgendeinem|irgendeiner|noch|mal|auch) )*'
const DE_HUMAN = `${DE_A}(?:${DE_REAL}+(?:mensch(?:en)?|person(?:en)?|mitarbeiter(?:in|innen|n)?|ansprechpartner(?:in|n)?|kolleg(?:e|en|in)|berater(?:in|n)?|sachbearbeiter(?:in|n)?)|mensch(?:en)?(?: aus fleisch und blut)?|jemand(?:en|em)? (?:echte[rnms]|menschliche[rnms]))`
const DE_BOSS = String.raw`(?:ihre[nmr]?|ihr|den|dem|der|die|einen|einem|einer|eine) (?:\p{L}+ )?(?:vorgesetzte[nr]?|chefs?|chefin|leiter(?:in)?|\p{L}+leiter(?:in)?|geschaftsfuhrer(?:in)?|geschaftsfuhrung|geschaftsleitung|verantwortliche[nr]?)`
const DE_SOMEBODY = String.raw`(?:(?:irgend)?jemand(?:em|en)?|(?:einem|einen|ihrem|ihren) (?:\p{L}+ )?(?:mitarbeitern?|beratern?|\p{L}+beratern?|sachbearbeitern?|kollegen|ansprechpartnern?)|(?:einer|eine) (?:\p{L}+ )?(?:mitarbeiterin|beraterin|sachbearbeiterin|kollegin|ansprechpartnerin|person))`
const DE_WANT = '(?:mochten?|will|wollen?|wollte|wunsche?n?|wurden? (?:ich |wir )?(?:sehr |auch |lieber )?gerne?|hatten? (?:ich |wir )?gerne?|bitte|(?:kann|konnte|darf|durfte|muss) (?:ich|man)|(?:konnen|konnten|durfen) wir|ich kann|lassen sie (?:mich|uns)|verlangen?|bestehen?|fordern?|fordere|versuchen?|moglich|moglichkeit|endlich|lieber|bitten?)'
const DE_TALK = String.raw`(?:sprech(?:en|e)|red(?:en|e)|telefonier(?:en|e)|unterhalten|schreiben|kommunizier(?:en|e)|chatten|verbunden(?: werden)?|verbinden|klaren|besprechen|zu tun(?: haben)?|austauschen|kontakt\p{L}*|weiterschreiben)`
const DE_DOES = String.raw`(?:antwort(?:en|et|e)|beantwort(?:en|et|e)|lesen|liest|lese|ansehen|ansieht|anschauen|anschaut|durchlesen|durchliest|kummer[nt]|kummere|melden|meldet|melde|schreiben|schreibt|schreibe|bearbeit(?:en|et|e)|prufen|pruft|prufe|hilft|helfen|helfe|ubernehmen|ubernimmt|anruf(?:en|t)|zuruckruf(?:en|t)|erreichbar|zustandig|erreichen|drauf ?schau(?:en|t)|drauf)`
const DE_ANSWER = String.raw`(?:antwort(?:en)?|ruckmeldung(?:en)?|nachricht(?:en)?|e-?mails?|mails?|auskunft|hilfe|unterstutzung|anruf|ruckruf|reaktion|betreuung)`
const DE_MACHINE = String.raw`(?:(?:ein|eine|einen|einem|einer|ihr|ihrem|ihren|ihrer|der|dem|den|die|das|diesem|dieser|diesen|irgendeinem|irgendeiner|so einem|so einer|dumm\p{L}*|blod\p{L}*|doof\p{L}*) )*(?:(?:ki-?)?chat-?bots?|(?:ki-?)?bots?|robotern?|maschinen?|computern?|computerprogramm\p{L}*|programm(?:en?|s)?|algorithm(?:us|en)|ki|kis|kunstlichen? intelligenz|software|automaten|sprachcomputern?)`
const DE_AUTO = String.raw`(?:(?:automatisch|automatisiert|maschinell|computergeneriert|vorgefertigt|vorgeschrieben|ki-generiert|standardisiert)(?:e|er|en|em|es)?(?: (?:erstellt|erzeugt|generiert|verschickt|versendet|geschrieben|versandt)(?:e|er|en|em|es)?)? (?:${DE_ANSWER}|schreiben|briefen?|texten?)|(?:standard|automatik|computer|roboter|ki|bot)-?(?:antwort(?:en)?|mails?|schreiben|briefen?|texten?)|textbausteinen?)`
const DE: WordsForPerson = {
  wants: [
    re(`${DE_WANT}${gap(6)} (?:mit|zu) (?:${DE_HUMAN}|${DE_BOSS}|${DE_SOMEBODY})${gap(6)} ${DE_TALK}`),
    re(`${DE_WANT}${gap(5)} (?:${DE_HUMAN}|${DE_BOSS}|(?:irgend)?jemanden)${gap(3)} (?:sprechen|erreichen|ans telefon|ans (?:rohr|apparat))`),
    re(`(?:verbind(?:en|et|e)|stellen|leiten|geben)${gap(5)} (?:mit|zu|an) (?:${DE_HUMAN}|${DE_BOSS}|einem (?:mitarbeiter|berater|sachbearbeiter|kollegen)|einer (?:mitarbeiterin|beraterin|sachbearbeiterin|kollegin|person))`),
    re(`(?:geben|holen) sie mir${gap(3)} (?:${DE_HUMAN}|${DE_BOSS})`),
    re(`(?:bitte|kann|konnte|konnen|wurde|soll|sollte|moge|mochten?|will|wollen|wunsche?n?|lassen|lass|wann|warum|endlich|dass|kummert|antwortet|liest)${gap(7)} ${DE_HUMAN}${gap(6)} ${DE_DOES}`),
    re(`(?:bitte|kann|konnte|konnen|mochten?|will|wollen|wunsche?n?|lassen|lass|sollte|soll)${gap(6)} eine person${gap(5)} (?:antwort(?:en|et|e)|beantwort(?:en|et|e)|lesen|liest|ansehen|ansieht|anschauen|anschaut|kummer[nt]|melden|meldet)`),
    re(`(?:bitte|mochten?|will|wollen|wunsche?n?|hatten? gerne?|erwarten?|verlangen?|bestehen?|brauchen?|endlich|bekomme ich)${gap(7)} ${DE_ANSWER}${gap(3)} (?:von|durch) (?:${DE_HUMAN}|einer person(?! (?:die|mit)))`),
    re(`(?:bitte|mochten?|will|wollen|wunsche?n?|brauchen?|hatten? gerne?)${gap(3)} ${DE_HUMAN}(?: bitte| haben| dran)?${END}`),
    new RegExp(`${BEGIN}${DE_HUMAN},? bitte(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:ist|sind|gibt es|sitzt|sitzen|arbeitet|arbeiten|antwortet|antworten|liest|lesen|schreibt)${gap(6)} ${DE_HUMAN}(?! (?:die|der|das|mit|ohne|und|verletzt))${gap(4)}(?=\\s*\\?)`),
    re(`(?:liest|lesen|beantwortet)${gap(4)} (?:uberhaupt|eigentlich|wirklich)${gap(2)} (?:irgend)?jemand`, 'gibt es (?:bei ihnen )?(?:irgend)?jemanden mit dem (?:ich|man|wir)(?: [\\p{L}]+){0,3} (?:sprechen|reden|schreiben)'),
  ],
  noMachine: [
    re(`(?:ich|wir|mich|uns|mir|bitte)${gap(5)} (?:nicht|nie|keinesfalls|keine lust|satt|leid|genug)${gap(6)} (?:mit|von|durch) ${DE_MACHINE}${gap(4)} (?:${DE_TALK}|${DE_ANSWER}|beantwortet|abgespeist|abgefertigt|bedient|betreut|bearbeitet|vertrostet|hingehalten)`),
    re(`(?:nicht|nie|warum|wieso|weshalb),?(?: dass)?${gap(4)} ${DE_MACHINE}${gap(4)} (?:antwortet|antworten|schreibt|abwimmelt|bearbeitet)`, `(?:warum|wieso|weshalb) (?:antwortet|antworten|schreibt|bekomme)${gap(5)} ${DE_MACHINE}`),
    re(`mit (?:keinem|keiner|keinen) (?:${DE_MACHINE})${gap(4)} (?:${DE_TALK})`),
    re(`(?:bitte|mochten?|will|wollen|wunsche?n?|brauchen?|verlangen?)${gap(4)} (?:keine|keinen|nicht (?:noch|schon wieder)|nicht)${gap(3)} (?:${DE_AUTO}|${DE_ANSWER}${gap(2)} (?:von|durch) ${DE_MACHINE})`),
    re(`(?:horen sie|hort)${gap(4)} auf${gap(6)} (?:${DE_AUTO})`, `(?:ersparen|sparen) sie mir${gap(3)} (?:${DE_AUTO})`, `(?:genug|satt|leid|statt|anstatt|anstelle)${gap(5)} (?:${DE_AUTO})`, `(?:${DE_AUTO}) (?:satt|leid)`, `(?:stoppen|unterlassen) sie${gap(3)} (?:${DE_AUTO})`),
    new RegExp(`${BEGIN}(?:bitte,? )?(?:keine|keinen) (?:weitere[nr]? )?(?:${DE_AUTO}|${DE_ANSWER} (?:von|durch) ${DE_MACHINE})(?: mehr)?(?:,? bitte| mehr)?${END}`, 'u'),
    re(`(?:mensch(?:en)?|person|mitarbeiter(?:in)?|jemand(?:en|em)?)(?: [\\p{L}]+)?,? (?:und |aber )?(?:nicht|keinem|keiner|keine|keinen|kein|statt|anstatt) (?:(?:mit|von|durch|an|nur) )?${DE_MACHINE}`),
  ],
  neg: /(?:\b(?:nicht|nie|kein|keine|keinen|ohne|niemand)|\b(?:wenn|falls|sobald|bevor|ob) (?:ich|wir|man|sie))(?: [\p{L}'-]+){0,2} $/u,
  not: [all(String.raw`(?:ich bin|wir sind|bin ich|ich sei|es war|das ist|das war)(?: [\p{L}]+){0,2} (?:ein |eine |kein |keine )?(?:echte[rs]? |richtige[rs]? )?(?:mensch(?:en)?|person|roboter|bot|maschine|computer)`, String.raw`(?:sind sie|ist das|bist du|ist es)(?: [\p{L}]+){0,2} (?:ein |eine )?(?:echte[rs]? |richtige[rs]? )?(?:mensch|person|roboter|bot|chatbot|maschine|computer|ki)`, String.raw`(?:(?:mochten|wollen|wunschen) sie|(?:falls|wenn|sofern) sie (?:lieber |das )?(?:mochten|wollen|wunschen|lieber|mit))[^.!?]*`, String.raw`sie (?:mochten|konnen|durfen|konnten) (?!mich|mir|uns)[^.!?]*`, String.raw`(?:der kunde|die kundin|kunden|kundinnen|besucher|gaste) (?:kann|konnen|durfen|mochten?)[^.!?]*`, String.raw`nicht (?:direkt )?(?:auf|an) (?:diese|dieser)[^.!?]*`, String.raw`auch menschen[^.!?]*`, String.raw`(?!(?:ich|vater|mutter|eltern|mann|frau|sohn|tochter|oma|opa|und|aber|jetzt) )\p{L}+ will (?!ich )[^.!?]*`)],
}

// ---- French
const FR_HUMAN = String.raw`(?:(?:un|une|de|d'|des|quelques?|aucun|votre|vos) ?)?(?:(?:vraie?s?|veritables?|reelle?s?) (?:personnes?|humains?|etres? humains?|gens|employee?s?|conseille(?:rs?|res?)|interlocut(?:eurs?|rices?)|agents?)|(?:personnes?|conseille(?:rs?|res?)|agents?|interlocut(?:eurs?|rices?)|employee?s?) (?:reelle?s?|humaine?s?|physiques?|en chair et en os)|etres? humains?|humains?|quelqu'un (?:de reel|d'humain|de vrai))`
const FR_BOSS = String.raw`(?:votre|un|une|le|la|au|a la|du) (?:superieure?(?: hierarchique)?|responsable|chef|directeur|directrice|manager|gerante?|patronn?e?)`
const FR_SOMEBODY = String.raw`(?:quelqu'un|une (?:autre )?personne(?! (?:qui|dont|que))|(?:une?|votre) (?:conseille(?:r|re)|agent|employee?|interlocut(?:eur|rice)|collaborat(?:eur|rice)|membre de votre (?:equipe|personnel)))`
const FR_WANT = String.raw`(?:veux|voulons|voudrais|voudrions|voulais|souhaite|souhaitons|souhaiterais|souhaiterions|aimerais|aimerions|desire|desirons|exige|demande|demandons|prefere|prefererais|j'essaie|(?:puis|pourrais|peux|pouvons|pourrions)[- ](?:je|nous)|est-ce que je (?:peux|pourrais)|je (?:peux|pourrais)|comment|merci de|priere de|s'il vous plait|svp|possible|besoin de|laissez-moi|enfin|j'ai demande)`
const FR_TALK = String.raw`(?:parler|discuter|echanger|dialoguer|communiquer|m'entretenir|nous entretenir|m'adresser|correspondre|etre (?:mis|mise) en (?:relation|contact)|etre en (?:relation|contact)|entrer en contact|avoir affaire|traiter|avoir)(?: directement| enfin| de nouveau)? ?(?:a|au|avec|aux)?`
const FR_DOES = String.raw`(?:repond(?:e|re|ent|ez)?|lise(?:nt)?|lire|lit|lisent|regarde(?:r|nt)?|traite(?:r|nt)?|s'occupe(?:r|nt)?|examine(?:r|nt)?|rappell?e(?:r|nt)?|m'appelle|appelle|contacte(?:r|nt)?|aide(?:r|nt)?|ecrive|ecrire|prenne|prendre|verifie(?:r|nt)?)`
const FR_ANSWER = String.raw`(?:reponses?|retour|messages?|e-?mails?|mails?|courriels?|courriers?|lettres?|aide|appel|contact)`
const FR_MACHINE = String.raw`(?:(?:une?|votre|vos|le|la|l'|les|des|cette?|ces|ce|stupides?) ?)*(?:(?:chat)?bots?|chatbots?|robots?|machines?|ordinateurs?|programmes?(?: informatiques?)?|algorithmes?|ia|i\.a\.|intelligence artificielle|logiciels?|automates?|repondeurs?(?: automatiques?)?|systemes? automatiques?)`
const FR_AUTO = String.raw`(?:${FR_ANSWER} (?:automatiques?|automatisee?s?|generee?s? (?:automatiquement|par (?:une? )?(?:ia|ordinateur|machine|robot))|toutes? faites?|standardisee?s?|types?|pre-?ecrites?|robotisee?s?|robots?))`
const FR: WordsForPerson = {
  wants: [
    re(`${FR_WANT}${gap(4)} ${FR_TALK} (?:${FR_HUMAN}|${FR_BOSS}|${FR_SOMEBODY})`),
    re(`${FR_WANT}${gap(4)} (?:joindre|contacter|avoir) (?:${FR_HUMAN}|${FR_BOSS}|une personne)${END}`),
    re(`(?:passez|transferez|transmettez|mettez|dirigez|renvoyez)${gap(7)} (?:${FR_HUMAN}|(?:a )?votre (?:superieure?(?: hierarchique)?|responsable|chef|directeur|directrice|manager))`),
    re(`(?:veux|voulons|voudrais|voudrions|souhaite|souhaitons|aimerais|exige|demande|faites|laissez|qu'|que|merci|svp|plait|est-ce|pourrait|peut|quand|pourquoi)${gap(6)} ${FR_HUMAN}${gap(4)} (?:(?:me|m'|nous|y|ce|cela|ceci|la) ?)?${FR_DOES}`, `(?:qu'|faites )(?:une personne|${FR_HUMAN}) (?:(?:me|m'|nous|y) ?)?${FR_DOES}`),
    re(`(?:veux|voudrais|voulons|souhaite|souhaitons|aimerais|exige|pourrait|peut|faites|merci|plait|svp|est-ce)${gap(5)} une (?:autre )?personne${gap(3)} (?:(?:me|m'|nous|y) ?)?(?:repond(?:e|re)?|lise|lire|lit|s'occupe(?:r)?|traite(?:r)?)`),
    re(`(?:veux|voudrais|voulons|voudrions|souhaite|souhaitons|aimerais|exige|attends|demande|besoin|merci|plait|svp)${gap(6)} ${FR_ANSWER}${gap(3)} (?:d'|de|par|de la part d'|venant d'|ecrite? par) ?(?:${FR_HUMAN}|une (?:vraie )?personne(?! (?:qui|que|dont)))`),
    re(`(?:veux|voudrais|voulons|souhaite|exige|besoin d'?|donnez-moi|passez-moi)${gap(1)} ?${FR_HUMAN}${END}`),
    new RegExp(`${BEGIN}${FR_HUMAN},? (?:s'il vous plait|svp|merci)(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:y a-t-il|y-a-t-il|il y a|est-ce qu'il y a|existe-t-il)${gap(3)} ?(?:${FR_HUMAN}|quelqu'un (?:a|avec) qui)${gap(6)}(?=\\s*\\?)`),
    re(`(?:veux|voudrais|souhaite|aimerais|exige|merci|plait|svp|faites|priere)${gap(4)} (?:faire|etre) (?:repondre|repondue?|contactee?|rappelee?|lire|traiter|traitee?|aidee?)${gap(2)} par (?:${FR_HUMAN}|une personne)`),
    re(`(?:est-ce que )?quelqu'un (?:lit|repond)(?: [\\p{L}'-]+){0,2} (?:vraiment|reellement|seulement)`, `est-ce que quelqu'un (?:lit|repond)`),
  ],
  noMachine: [
    re(`ne (?:pas|plus|jamais)(?: me| nous)? (?:faire )?(?:repondre|ecrire|traiter|renvoyer)${gap(3)} (?:par|avec|a) (?:${FR_AUTO}|${FR_MACHINE})`),
    re(`(?:ne (?:veux|voulons|souhaite|souhaitons|desire|veut) (?:pas|plus)|n'ai (?:pas|aucune) envie|refuse|marre|assez|arretez|cessez|ras[- ]le[- ]bol|au lieu|plutot que|fatiguee?|sans|n'accepte pas|stop)${gap(6)} (?:parler|discuter|ecrire|echanger|dialoguer|communiquer|avoir affaire|traiter|${FR_ANSWER}|repondu|repondre)${gap(3)} (?:a|au|avec|par|de|d'|des|aux) ?${FR_MACHINE}`),
    re(`(?:ne (?:veux|voulons|souhaite|souhaitons|desire) (?:pas|plus)|refuse|marre|assez|arretez|cessez|ras[- ]le[- ]bol|au lieu|plutot que|sans|epargnez-moi|n'accepte pas|stop)${gap(6)} (?:d'|de |des )?(?:${FR_AUTO})`),
    new RegExp(`${BEGIN}(?:s'il vous plait,? |merci,? )?(?:plus|pas) (?:de |d'|encore (?:une?|de) )(?:${FR_AUTO}|${FR_ANSWER} (?:de|d'|par) ?${FR_MACHINE})(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:personne|humain|etre humain|quelqu'un|conseiller|conseillere)(?: reelle| humaine?)?,? (?:et |mais )?(?:pas|non|plutot que|au lieu) (?:pas )?(?:(?:a|avec|par|de|d'|a un) ?)?${FR_MACHINE}`),
  ],
  neg: /(?:\bne(?: [\p{L}'-]+){0,3} |\bn'[\p{L}'-]+(?: [\p{L}'-]+){0,2} |\b(?:si|quand|lorsque) (?:je|nous|vous)(?: [\p{L}'-]+){0,2} |\bsans )$/u,
  not: [all(String.raw`(?:je suis|je ne suis pas|nous sommes|que je suis|c'est|c'etait|ce n'est pas)(?: [\p{L}]+)? (?:une? |des )?(?:vraie? )?(?:personne|humaine?|etre humain|robot|machine|bot|ordinateur)(?: reelle| humaine)?`, String.raw`(?:etes-vous|est-ce|es-tu|est-ce que vous etes|suis-je)(?: [\p{L}]+)? (?:une? )?(?:vraie? )?(?:personne|humaine?|etre humain|robot|machine|bot|chatbot|ordinateur|ia)(?: reelle| humaine)?`, String.raw`(?:(?:voulez|souhaitez|preferez|desirez|aimeriez)-vous|vous (?:pouvez|voulez|souhaitez|preferez|pourrez) (?!me |m'|nous )|si vous (?:voulez|souhaitez|preferez|desirez))[^.!?]*`, String.raw`(?:ne pas repondre|ne repondez pas) (?:directement )?a[^.!?]*`, String.raw`(?:le client|la cliente|les clients|chacun) (?:peut|peuvent)[^.!?]*`)],
}

// ---- Spanish
const ES_HUMAN = String.raw`(?:(?:una?|alguna?|algun|otra|otro|su|sus|unos|unas) )?(?:(?:verdader[oa]s?|autentic[oa]s?) (?:personas?|humanos?|seres? humanos?|empleados?)|(?:personas?|agentes?|emplead[oa]s?|asesor(?:es|as?)?|operador(?:es|as?)?|representantes?) (?:real(?:es)?|human[oa]s?|de verdad|de carne y hueso)|seres? humanos?|humanos?|alguien (?:real|humano|de verdad))`
const ES_BOSS = String.raw`(?:(?:su|un|una|el|la|al|algun) )(?:superior|supervisor(?:a)?|jef[ea]|encargad[oa]|responsable|gerente|director(?:a)?)`
const ES_SOMEBODY = String.raw`(?:alguien|(?:una|otra) persona(?! (?:que|llamad))|(?:una?|algun|alguna|otro|otra) (?:agente|emplead[oa]|asesor(?:a)?|operador(?:a)?|representante|compañer[oa]|companer[oa]))`
const ES_WANT = String.raw`(?:quiero|queremos|quisiera|quisieramos|queria|deseo|deseamos|desearia|me gustaria|nos gustaria|necesito|necesitamos|prefiero|exijo|pido|solicito|(?:puedo|podria|podemos|podriamos)|como (?:puedo|hago para)|por favor|es posible|dejenme|dejeme|intento|insisto|ruego)`
const ES_TALK = String.raw`(?:hablar|conversar|comunicarme|comunicarnos|chatear|tratar|dialogar|escribirme|ser atendid[oa]|que me (?:comuniquen|pongan|pasen|atienda)|ponerme en contacto|contactar|estar en contacto)(?: directamente| ya| de nuevo)? (?:con|por|a)`
const ES_DOES = String.raw`(?:respond(?:a|e|er|an)|conteste|contestar|contesta|lea|leer|lee|lean|mire|mirar|revise|revisar|atienda|atender|ocupe|ocupar|llame|llamar|ayude|ayudar|escriba|escribir|encargue|encargar|contacte|contactar)`
const ES_ANSWER = String.raw`(?:respuestas?|contestacion(?:es)?|mensajes?|correos?(?: electronicos?)?|e-?mails?|mails?|cartas?|ayuda|llamada|atencion)`
const ES_MACHINE = String.raw`(?:(?:una?|su|sus|el|la|los|las|este|esta|estos|estupid[oa]s?|ningun|ninguna) )*(?:(?:chat)?bots?|chatbots?|robots?|maquinas?|ordenador(?:es)?|computador(?:a|as|es)?|programas?(?: informaticos?)?|algoritmos?|ia|inteligencia artificial|software|contestador(?:es)?(?: automaticos?)?|sistemas? automaticos?)`
const ES_AUTO = String.raw`(?:${ES_ANSWER} (?:automatic[oa]s?|automatizad[oa]s?|generad[oa]s? (?:automaticamente|por (?:una? )?(?:ia|maquina|robot|ordenador|computadora))|estandar|predefinid[oa]s?|prefabricad[oa]s?|robotizad[oa]s?|de robots?|tipo))`
const ES: WordsForPerson = {
  wants: [
    re(`${ES_WANT}${gap(4)} ${ES_TALK} (?:${ES_HUMAN}|${ES_BOSS}|${ES_SOMEBODY})`),
    re(`(?:pasenme|paseme|pongame|ponganme|comuniqueme|comuniquenme|conecteme|transfieranme|transfierame|derivenme|pasen|pase)${gap(4)} (?:con|a) (?:${ES_HUMAN}|${ES_BOSS}|(?:una|otra) persona|(?:una?) (?:agente|emplead[oa]|asesor(?:a)?|operador(?:a)?|representante))`),
    re(`(?:quiero|queremos|quisiera|deseo|me gustaria|necesito|exijo|pido|por favor|puede|podria|pueden|podrian|dejen|haga|hagan|que|cuando)${gap(5)} ${ES_HUMAN}${gap(3)} (?:(?:me|nos|lo|la|se) )*${ES_DOES}(?:me|nos|lo|la)?`, `(?:quiero|queremos|quisiera|deseo|me gustaria|exijo|pido|por favor|puede|podria|pueden|que)${gap(5)} (?:me |nos |lo |la |se )*${ES_DOES}(?:me|nos|lo|la)? (?:${ES_HUMAN}|(?:una|otra) persona(?! (?:que|llamad)))`),
    re(`(?:quiero|queremos|quisiera|deseo|me gustaria|exijo|pido|por favor|puede|podria|que)${gap(4)} (?:una|otra) persona${gap(2)} (?:(?:me|nos|lo|la|se) )*(?:respond(?:a|e|er)|conteste|contestar|lea|leer|atienda|atender|revise|revisar|ocupe)(?:me|nos|lo|la)?`),
    re(`(?:quiero|queremos|quisiera|deseo|me gustaria|necesito|exijo|pido|espero|por favor|solicito)${gap(6)} ${ES_ANSWER}${gap(3)} (?:de|por|de parte de|escrit[oa] por) (?:${ES_HUMAN}|(?:una|otra) persona(?! (?:que|llamad)))`),
    re(`(?:quiero|queremos|quisiera|necesito|exijo|denme|deme)${gap(1)} ${ES_HUMAN}(?: ya)?${END}`),
    new RegExp(`${BEGIN}${ES_HUMAN},? por favor(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:hay|existe|trabaja|trabajan|queda)${gap(3)} (?:${ES_HUMAN}|alguien con quien|alguna persona)${gap(7)}(?=\\s*\\?)`),
    re(`alguien (?:lee|responde)${gap(2)} (?:realmente|de verdad)`, `(?:realmente|de verdad) (?:lee|responde) alguien`, `alguien lee (?:esto|estos|estas|mis)`),
  ],
  noMachine: [
    re(`(?:no (?:quiero|queremos|deseo|deseamos|acepto|me gusta)(?: mas)?|harto|harta|hartos|cansad[oa]s?|basta|dejen|dejen de|en vez|en lugar|me niego|no mas|sin)${gap(6)} (?:hablar|conversar|chatear|escribir(?:me)?|tratar|comunicarme|${ES_ANSWER}|atendid[oa]|respondan?|contesten?)${gap(3)} (?:con|a|de|por|del|al) ${ES_MACHINE}`),
    re(`(?:no (?:quiero|queremos|deseo|deseamos|acepto|me (?:envien|manden|escriban))(?: mas)?|harto|harta|hartos|cansad[oa]s?|basta|dejen|en vez|en lugar|no mas|sin|ahorrenme)${gap(6)} (?:${ES_AUTO})`),
    new RegExp(`${BEGIN}(?:por favor,? )?(?:no mas|ni una mas|nada de|basta de|ninguna?|no) (?:${ES_AUTO}|${ES_ANSWER} (?:de|por) ${ES_MACHINE})(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:persona|humano|ser humano|alguien|agente|asesor(?:a)?)(?: real| de verdad| human[oa])?,? (?:y |pero )?(?:no|en vez de|en lugar de) (?:(?:con|a|de|por) )?${ES_MACHINE}`),
  ],
  neg: /(?:\b(?:no|nunca|sin|nadie)(?: [\p{L}'-]+){0,1} |\b(?:si|cuando|antes de|en caso de)(?: [\p{L}'-]+){0,2} )$/u,
  not: [all(String.raw`(?:soy|no soy|somos|no somos|es|era|fue)(?: [\p{L}]+)? (?:una? )?(?:persona|human[oa]|ser humano|robot|maquina|bot|ordenador)(?: real| de verdad| human[oa])?`, String.raw`(?:es usted|eres|son ustedes|es esto|esto es)(?: [\p{L}]+)? (?:una? )?(?:persona|human[oa]|ser humano|robot|maquina|bot|chatbot|ordenador|computadora|ia)(?: real| de verdad)?`, String.raw`(?:(?:quiere|desea|prefiere|le gustaria) (?:usted )?|puede (?:usted )?(?:tambien |siempre )?(?:hablar|pedir|solicitar|escribir|elegir) |si (?:quiere|desea|prefiere) )[^.!?]*`, String.raw`no (?:responda|conteste|respondas|contestes|responder) a (?:este|esta)[^.!?]*`, String.raw`(?:el cliente|la clienta|los clientes) (?:puede|pueden)[^.!?]*`)],
}

// ---- Italian
const IT_HUMAN = String.raw`(?:(?:una?|un'|qualche|altro|altra|altr'|un altro|un'altra|dei|delle) ?)?(?:(?:ver[aoie]|autentic[aoi]) (?:persona|persone|essere umano|umano|operator[ei]|operatrice|impiegat[aoi])|(?:person[ae]|operator[ei]|operatrice|impiegat[aoi]|addett[aoi]|consulente|agente) (?:real[ei]|uman[aoi]|ver[aoie]|in carne e ossa|in carne ed ossa)|esser[ei] uman[oi]|uman[oi]|qualcuno (?:di reale|di vero|di umano))`
const IT_BOSS = String.raw`(?:(?:il |al |col |con il )?(?:suo|vostro|un|uno|una|il|la|al|col|alla) )(?:superiore|supervisore|responsabile|capo|direttore|direttrice|dirigente|titolare)`
const IT_SOMEBODY = String.raw`(?:qualcuno|una (?:altra )?persona(?! (?:che|di nome))|(?:una?|un'|un altro) ?(?:operatore|operatrice|addett[oa]|impiegat[oa]|consulente|collaborat(?:ore|rice)|agente))`
const IT_WANT = String.raw`(?:voglio|vogliamo|vorrei|vorremmo|volevo|desidero|desideriamo|gradirei|preferisco|preferirei|esigo|pretendo|chiedo|chiediamo|(?:posso|potrei|possiamo|potremmo)|come (?:posso|faccio a)|per favore|per piacere|per cortesia|e possibile|fatemi|mi faccia|ho bisogno di|insisto|cerco di|mi piacerebbe)`
const IT_TALK = String.raw`(?:parlare|parlar|discutere|comunicare|chattare|trattare|dialogare|scrivermi|avere a che fare|essere (?:mess[oa] in contatto|contattat[oa]|ricontattat[oa]|richiamat[oa]|trasferit[oa])|mettermi in contatto|entrare in contatto|confrontarmi)(?: direttamente| finalmente)? (?:con|da|a|ad)`
const IT_DOES = String.raw`(?:rispond(?:a|e|ere|ano)|legga|leggere|legge|leggano|guardi|guardare|esamini|esaminare|si occupi|occuparsi|occupi|chiami|chiamare|aiuti|aiutare|scriva|scrivere|contatti|contattare|ricontatti|richiami|controlli|controllare|gestisca|gestire)`
const IT_ANSWER = String.raw`(?:rispost[ae]|messagg(?:io|i)|e-?mail|mail|letter[ae]|aiuto|chiamata|telefonata|assistenza|riscontro|contatto)`
const IT_MACHINE = String.raw`(?:(?:una?|uno|un'|il|lo|la|l'|i|gli|le|dei|degli|delle|questo|questa|questi|vostro|stupid[oaie]) ?)*(?:(?:chat)?bot|chatbot|robot|macchin[ae]|computer|programm[ai](?: informatic[oi])?|algoritm[oi]|ia|intelligenza artificiale|software|risponditor[ei](?: automatic[oi])?|sistem[ai] automatic[oi])`
const IT_AUTO = String.raw`(?:${IT_ANSWER} (?:automatic(?:a|o|he|i)|automatizzat[aoie]|generat[aoie] (?:automaticamente|da (?:una? |un')?(?:ia|macchina|robot|computer))|standard|preconfezionat[aoie]|predefinit[aoie]|robotizzat[aoie]|di robot))`
const IT_PREP = String.raw`(?:con|a|ad|da|dal|dalla|dall'|dai|di|del|della|al|alla|col|coi)`
const IT: WordsForPerson = {
  wants: [
    re(`${IT_WANT}${gap(4)} ${IT_TALK} ?(?:${IT_HUMAN}|${IT_BOSS}|${IT_SOMEBODY})`),
    re(`${IT_WANT}${gap(3)} parlare (?:col|al|con il|con la) (?:\\p{L}+ )?(?:responsabile|superiore|supervisore|direttore|direttrice|capo|titolare)`),
    re(`(?:passatemi|mi passi|mi metta|mettetemi|trasferitemi|mi trasferisca|inoltrate|inoltri|passate|passi)${gap(5)} (?:(?:a|ad|con|in contatto con) )?(?:${IT_HUMAN}|${IT_BOSS}|una persona|(?:una?|un') ?(?:operatore|operatrice|addett[oa]|consulente))`),
    re(`(?:voglio|vogliamo|vorrei|vorremmo|desidero|esigo|pretendo|chiedo|per favore|puo|potrebbe|possono|fate|faccia|che|quando|cortesia)${gap(5)} ${IT_HUMAN}${gap(3)} (?:(?:mi|ci|lo|la|si|a|di) )*${IT_DOES}(?:mi|ci|lo|la)?`, `(?:voglio|vogliamo|vorrei|vorremmo|desidero|esigo|pretendo|chiedo|per favore)${gap(4)} (?:(?:mi|ci|lo|la|si) )*${IT_DOES}(?:mi|ci|lo|la)? (?:${IT_HUMAN}|una persona(?! (?:che|di nome)))`),
    re(`(?:voglio|vogliamo|vorrei|vorremmo|desidero|esigo|chiedo|per favore|puo|potrebbe|fate|cortesia)${gap(4)} una (?:altra )?persona${gap(2)} (?:(?:mi|ci|lo|la|si|a) )*(?:rispond(?:a|e|ere)|legga|leggere|esamini|si occupi|occupi|gestisca|controlli)(?:mi|ci|lo|la)?`),
    re(`(?:voglio|vogliamo|vorrei|vorremmo|desidero|esigo|pretendo|chiedo|aspetto|attendo|per favore|gradirei)${gap(6)} ${IT_ANSWER}${gap(3)} (?:da|di|da parte di|scritt[ao] da) ?(?:${IT_HUMAN}|una persona(?! (?:che|di nome)))`),
    re(`(?:voglio|vogliamo|vorrei|esigo|pretendo|datemi|mi dia)${gap(1)} ?${IT_HUMAN}${END}`),
    new RegExp(`${BEGIN}${IT_HUMAN},? per (?:favore|piacere|cortesia)(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:c'e|ci sono|esiste|lavora|lavorano)${gap(3)} ?(?:${IT_HUMAN}|qualcuno con cui|qualche persona)${gap(7)}(?=\\s*\\?)`),
    re(`qualcuno (?:legge|risponde)${gap(2)} (?:davvero|veramente)`, `(?:davvero|veramente) (?:legge|risponde) qualcuno`, `qualcuno legge (?:questo|questi|queste|le mie)`),
  ],
  noMachine: [
    re(`(?:non (?:voglio|vogliamo|vorrei|desidero|accetto|intendo)(?: piu)?|stufo|stufa|stufi|stanc[aohi]+|basta|smettete(?:la)?|smettetela di|invece|anziche|mi rifiuto|senza|al posto)${gap(6)} (?:parlare|discutere|chattare|scrivere|trattare|comunicare|avere a che fare|${IT_ANSWER}|rispondere)${gap(3)} ${IT_PREP} ?${IT_MACHINE}`),
    re(`(?:non (?:voglio|vogliamo|vorrei|desidero|accetto|mandatemi|inviatemi)(?: piu)?|stufo|stufa|stufi|stanc[aohi]+|basta|smettete(?:la)?|invece|anziche|senza|al posto|risparmiatemi)${gap(6)} (?:${IT_AUTO})`),
    new RegExp(`${BEGIN}(?:per favore,? )?(?:niente|basta|non piu|nessun[ao]?|mai piu|basta con) (?:(?:con )?(?:le|i|gli|altre|altri) )*(?:${IT_AUTO}|${IT_ANSWER} ${IT_PREP} ?${IT_MACHINE})(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:persona|umano|essere umano|qualcuno|operatore|operatrice)(?: vera| reale| umano)?,? (?:e |ma )?(?:non|invece|anziche|piuttosto)(?: che)? (?:${IT_PREP} ?)?${IT_MACHINE}`),
  ],
  neg: /(?:\b(?:non|mai|senza|nessuno)(?: [\p{L}'-]+){0,1} |\b(?:se|quando|prima di|nel caso)(?: [\p{L}'-]+){0,2} )$/u,
  not: [all(String.raw`(?:sono|non sono|siamo|(?<!')e|era|non e)(?: [\p{L}]+)? (?:una? |un')?(?:vera )?(?:persona|umano|essere umano|robot|macchina|bot|computer)(?: reale| vera)?`, String.raw`(?:lei e|sei|siete|questo e|e questo)(?: [\p{L}]+)? (?:una? |un')?(?:vera )?(?:persona|umano|essere umano|robot|macchina|bot|chatbot|computer|ia)(?: reale| vera)?`, String.raw`(?:(?:vuole|desidera|preferisce|vorrebbe) |puo (?:anche |sempre )?(?:parlare|chiedere|richiedere|scrivere|scegliere) |se (?:vuole|desidera|preferisce) )[^.!?]*`, String.raw`non (?:risponda|rispondere|rispondete) a (?:questo|questa)[^.!?]*`, String.raw`(?:il cliente|la cliente|i clienti) (?:puo|possono)[^.!?]*`)],
}

// ---- Dutch
const NL_HUMAN = String.raw`(?:(?:een|eens|enige|andere|uw|jullie|iemand) )*(?:(?:echte?|levende?|menselijke?|werkelijke?) (?:mens|mensen|persoon|personen|medewerk(?:er|ers|ster)|collega|collega's|adviseur|iemand)|mens(?:en)?(?: van vlees en bloed)?|iemand (?:echts|van vlees en bloed))`
const NL_BOSS = String.raw`(?:uw|je|jullie|een|de|het) (?:\p{L}+ )?(?:leidinggevende|manager|chef|baas|teamleider|afdelingshoofd|directeur|verantwoordelijke|supervisor)`
const NL_SOMEBODY = String.raw`(?:iemand|een (?:andere )?persoon(?! (?:die|dat))|(?:een|uw) (?:medewerk(?:er|ster)|adviseur|collega|klantenservicemedewerk(?:er|ster)))`
const NL_WANT = String.raw`(?:wil|willen|wilde|wou|zou(?:den)? graag|graag|wens|wensen|verzoek|eis|verlang|(?:kan|mag|kunnen|mogen|zou) (?:ik|wij|we)|ik kan|hoe (?:kan|krijg|bereik) ik|alstublieft|alsjeblieft|aub|a\.u\.b\.|probeer|mogelijk|liever|eindelijk|vraag|laat (?:mij|me|ons))`
const NL_TALK = String.raw`(?:spreken|praten|telefoneren|bellen|schrijven|chatten|communiceren|overleggen|bespreken|te maken(?: hebben)?|contact(?: hebben| krijgen| opnemen)?|corresponderen|doorverbonden(?: worden)?|verbonden(?: worden)?|mailen)`
const NL_DOES = String.raw`(?:antwoord(?:t|en)?|beantwoord(?:t|en)?|reageert|reageren|leest|lezen|lees|bekijkt|bekijken|kijkt|kijken|behandelt|behandelen|neemt|opneemt|nemen|opnemen|helpt|helpen|belt|bellen|terugbelt|schrijft|schrijven|controleert|controleren|naar kijkt|naar kijken|bezighoudt|contact)`
const NL_ANSWER = String.raw`(?:antwoord(?:en)?|reacties?|berichten?|e-?mails?|mails?|mailtjes?|brie(?:f|ven)|hulp|telefoontje|contact)`
const NL_MACHINE = String.raw`(?:(?:een|uw|jullie|de|het|die|dat|deze|dit|zo'n|stomme?|domme?) )*(?:(?:chat)?bots?|chatbots?|robots?|machines?|computers?|computerprogramma's?|programma(?:'s)?|algoritmes?|ai|kunstmatige intelligentie|software|automaten?|automatisch systeem)`
const NL_AUTO = String.raw`(?:(?:automatische?|geautomatiseerde?|automatisch (?:gegenereerde|verzonden|verstuurde)|voorgekauwde|standaard|gestandaardiseerde|door (?:een )?(?:ai|computer|robot) geschreven) (?:${NL_ANSWER}|teksten?)|standaard(?:antwoord(?:en)?|mails?|berichten?|brie(?:f|ven))|robot(?:antwoord(?:en)?|mails?|berichten?))`
const NL: WordsForPerson = {
  wants: [
    re(`${NL_WANT}${gap(6)} (?:met|aan|naar) (?:${NL_HUMAN}|${NL_BOSS}|${NL_SOMEBODY})${gap(4)} ${NL_TALK}`),
    re(`${NL_WANT}${gap(5)} ${NL_TALK}${gap(2)} met (?:${NL_HUMAN}|${NL_BOSS}|${NL_SOMEBODY})`),
    re(`${NL_WANT}${gap(4)} (?:${NL_HUMAN}|${NL_BOSS}|iemand) (?:te )?(?:spreken|bereiken|aan de (?:lijn|telefoon))`),
    re(`(?:verbind|verbindt|schakel|zet|stuur|geef)${gap(6)} (?:met|aan|naar|door naar|door aan) (?:${NL_HUMAN}|${NL_BOSS}|een (?:andere )?(?:persoon|medewerk(?:er|ster)|collega))`),
    re(`(?:wil|willen|graag|wens|verzoek|eis|kan|kunnen|zou|laat|alstublieft|alsjeblieft|aub|wanneer|waarom|dat|eindelijk)${gap(6)} ${NL_HUMAN}${gap(5)} ${NL_DOES}`),
    re(`(?:wil|willen|graag|wens|eis|kan|kunnen|zou|laat)${gap(5)} een (?:andere )?persoon${gap(4)} (?:antwoord(?:t|en)?|beantwoord(?:t|en)?|reageert|reageren|leest|lezen|behandelt|behandelen|bekijkt|bekijken)`),
    re(`(?:wil|willen|graag|wens|eis|verwacht|alstublieft|alsjeblieft|aub|krijg ik|mag ik)${gap(6)} ${NL_ANSWER}${gap(3)} (?:van|door) (?:${NL_HUMAN}|een persoon(?! (?:die|dat)))`),
    re(`(?:wil|willen|eis|geef (?:mij|me))${gap(2)} ${NL_HUMAN}(?: graag| aub| alstublieft)?${END}`),
    new RegExp(`${BEGIN}${NL_HUMAN},? (?:graag|alstublieft|alsjeblieft|aub)(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:is|zijn|zit|zitten|werkt|werken|leest|lezen|antwoordt)${gap(5)} ${NL_HUMAN}(?! (?:die|dat|met|gewond))${gap(5)}(?=\\s*\\?)`, `is er${gap(3)} iemand met wie ik${gap(3)} (?:spreken|praten)`),
    re(`leest${gap(3)} (?:uberhaupt|eigenlijk|wel|echt)${gap(2)} iemand`, `leest iemand${gap(3)} (?:uberhaupt|eigenlijk|wel|echt)`),
  ],
  noMachine: [
    re(`(?:ik|wij|we|me|mij|ons)${gap(4)} (?:niet|geen zin|nooit|beu|zat|genoeg|moe)${gap(6)} (?:met|van|door|aan|naar) ${NL_MACHINE}${gap(3)} (?:${NL_TALK}|${NL_ANSWER}|beantwoord|geholpen|afgescheept)`, `(?:ik|wij|we)${gap(4)} (?:niet|geen zin|nooit)${gap(5)} ${NL_TALK}${gap(2)} (?:met|tegen|aan|naar) ${NL_MACHINE}`),
    re(`(?:wil|willen|wens|graag|alstublieft|alsjeblieft|aub|stuur)${gap(5)} (?:geen|niet (?:nog|weer))${gap(3)} (?:${NL_AUTO}|${NL_ANSWER}${gap(2)} (?:van|door) ${NL_MACHINE})`),
    re(`(?:stop|houd op|hou op|genoeg|beu|zat|in plaats|bespaar)${gap(6)} (?:${NL_AUTO})`, `(?:${NL_AUTO}) (?:beu|zat)`),
    new RegExp(`${BEGIN}(?:alstublieft |graag )?geen (?:verdere |andere )?(?:${NL_AUTO}|${NL_ANSWER} (?:van|door) ${NL_MACHINE})(?: meer)?(?:,? (?:alstublieft|alsjeblieft|aub|graag)| meer)?${END}`, 'u'),
    re(`(?:mens|mensen|persoon|iemand|medewerk(?:er|ster)),? (?:en |maar )?(?:niet|geen|in plaats van) (?:(?:met|van|door|aan) )?${NL_MACHINE}`),
  ],
  neg: /(?:\b(?:niet|nooit|geen|zonder|niemand)(?: [\p{L}'-]+){0,2} |\b(?:als|wanneer|indien|voordat|of) (?:ik|we|wij|u|je)(?: [\p{L}'-]+){0,2} )$/u,
  not: [all(String.raw`(?:ik ben|wij zijn|we zijn|ben ik|het is|dat is|het was)(?: [\p{L}]+){0,2} (?:een |geen )?(?:echte? )?(?:mens|mensen|persoon|robot|bot|machine|computer)`, String.raw`(?:bent u|ben je|is dit|is het|is dat)(?: [\p{L}]+){0,2} (?:een )?(?:echte? )?(?:mens|persoon|robot|bot|chatbot|machine|computer|ai)`, String.raw`(?:(?:wilt|wil) (?:u|je)|(?:u|je) (?:kunt|kan|mag|wilt)|als (?:u|je) (?:liever |dat )?(?:wilt|wil|met)) (?!mij|me|ons)[^.!?]*`, String.raw`niet (?:te )?(?:antwoorden|reageren) op (?:dit|deze)[^.!?]*`, String.raw`(?:antwoord|reageer)(?:t u)? (?:a\.?u\.?b\.? |alstublieft )?niet op (?:dit|deze)[^.!?]*`, String.raw`(?:de klant|klanten) (?:kan|kunnen)[^.!?]*`)],
}

// ---- Portuguese
const PT_HUMAN = String.raw`(?:(?:uma?|algum|alguma|outra|outro|seu|sua) )?(?:(?:verdadeir[oa]s?) (?:pessoas?|human[oa]s?|funcionari[oa]s?)|(?:pessoas?|atendentes?|funcionari[oa]s?|operador(?:es|as?)?|agentes?|assistentes?|colaborador(?:es|as?)?) (?:rea(?:l|is)|human[oa]s?|de verdade|de carne e osso)|ser(?:es)? humanos?|humanos?|alguem (?:real|humano|de verdade))`
const PT_BOSS = String.raw`(?:(?:o |a |ao |com o |com a )?(?:seu|sua|um|uma|o|a|vosso|vossa|ao) )(?:superior|supervisor(?:a)?|chefe|gerente|responsavel|diretor(?:a)?|encarregad[oa])`
const PT_SOMEBODY = String.raw`(?:alguem|(?:uma|outra) pessoa(?! (?:que|chamad))|(?:uma?|algum|alguma|outro|outra) (?:atendente|funcionari[oa]|operador(?:a)?|colaborador(?:a)?|agente|assistente))`
const PT_WANT = String.raw`(?:quero|queremos|queria|queriamos|gostaria|gostariamos|gostava|desejo|desejamos|preciso|precisamos|prefiro|exijo|peco|pedimos|solicito|(?:posso|poderia|podemos|poderiamos|podia)|como (?:posso|faco para|consigo)|por favor|e possivel|deixem-me|deixe-me|tento|insisto)`
const PT_TALK = String.raw`(?:falar|conversar|comunicar(?:-me)?|tratar|dialogar|escrever|ser (?:atendid[oa]|contactad[oa]|contatad[oa]|transferid[oa])|entrar em (?:contacto|contato)|estar em (?:contacto|contato)|lidar|discutir (?:isto|isso))(?: diretamente| finalmente)? (?:com|por|a|para)`
const PT_DOES = String.raw`(?:respond(?:a|e|er|am)|leia|ler|le|leiam|veja|ver|olhe|olhar|analise|analisar|trate|tratar|ocupe|ocupar|cuide|cuidar|ligue|ligar|telefone|telefonar|ajude|ajudar|escreva|escrever|contacte|contate|atenda|atender|verifique)`
const PT_ANSWER = String.raw`(?:respostas?|mensage(?:m|ns)|e-?mails?|mails?|cartas?|ajuda|chamada|ligacao|telefonema|atendimento|contacto|contato|retorno)`
const PT_MACHINE = String.raw`(?:(?:uma?|uns|umas|o|a|os|as|vosso|vossa|seu|sua|este|esta|esse|essa|estupid[oa]s?) )*(?:(?:chat)?bots?|chatbots?|robos?|robots?|maquinas?|computador(?:es)?|programas?(?: de computador| informaticos?)?|algoritmos?|ia|inteligencia artificial|software|atendedor(?: automatico)?|sistemas? automaticos?)`
const PT_AUTO = String.raw`(?:${PT_ANSWER} (?:automatic[oa]s?|automatizad[oa]s?|gerad[oa]s? (?:automaticamente|por (?:uma? )?(?:ia|maquina|robo|robot|computador))|padrao|padronizad[oa]s?|prontas?|pre-?feit[oa]s?|robotizad[oa]s?|de robos?|de robots?))`
const PT_PREP = String.raw`(?:com|a|ao|de|do|da|dum|duma|por|pelo|pela|num|numa)`
const PT: WordsForPerson = {
  wants: [
    re(`${PT_WANT}${gap(4)} ${PT_TALK} (?:${PT_HUMAN}|${PT_BOSS}|${PT_SOMEBODY})`),
    re(`${PT_WANT}${gap(3)} falar (?:com o|com a|ao) (?:\\p{L}+ )?(?:responsavel|superior|supervisor(?:a)?|gerente|chefe|diretor(?:a)?|encarregad[oa])`),
    re(`(?:passem-me|passe-me|passem|passe|transfiram-me|transfira-me|transfira|liguem-me|ligue-me|ponham-me|ponha-me|encaminhem|encaminhe)${gap(6)} (?:com|a|ao|para|para o|para a) (?:${PT_HUMAN}|${PT_BOSS}|(?:uma|outra) pessoa|(?:uma?) (?:atendente|funcionari[oa]|operador(?:a)?))`),
    re(`(?:quero|queremos|queria|gostaria|gostava|desejo|preciso|exijo|peco|por favor|pode|poderia|podem|podia|deixem|que|quando)${gap(5)} ${PT_HUMAN}${gap(3)} (?:(?:me|nos|o|a|se) )*${PT_DOES}(?:-me|-nos)?`, `(?:quero|queremos|queria|gostaria|exijo|peco|por favor|pode|poderia)${gap(5)} (?:(?:me|nos|o|a|se) )*${PT_DOES}(?:-me|-nos)? (?:${PT_HUMAN}|(?:uma|outra) pessoa(?! (?:que|chamad)))`),
    re(`(?:quero|queremos|queria|gostaria|gostava|exijo|peco|por favor|pode|poderia|podia|que)${gap(4)} (?:uma|outra) pessoa${gap(2)} (?:(?:me|nos|o|a|se) )*(?:respond(?:a|e|er|esse)|leia|ler|lesse|trate|tratar|analise|analisar|atenda|atender)(?:-me|-nos)?`),
    re(`(?:quero|queremos|queria|gostaria|gostava|exijo|peco|espero|aguardo|por favor|preciso|solicito)${gap(6)} ${PT_ANSWER}${gap(3)} (?:de|por|da parte de|escrit[ao] por|dada por) (?:${PT_HUMAN}|(?:uma|outra) pessoa(?! (?:que|chamad)))`),
    re(`(?:quero|queremos|queria|preciso de|exijo|deem-me|de-me)${gap(1)} ${PT_HUMAN}(?: ja)?${END}`),
    new RegExp(`${BEGIN}${PT_HUMAN},? por favor(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:ha|existe|trabalha|trabalham|tem)${gap(4)} (?:${PT_HUMAN}|alguem com quem|alguma pessoa)${gap(7)}(?=\\s*\\?)`),
    re(`alguem (?:le|responde)${gap(2)} (?:realmente|mesmo|de verdade)`, `alguem le (?:isto|isso|estas|estes|essas|as minhas)`),
  ],
  noMachine: [
    re(`(?:nao (?:quero|queremos|desejo|aceito|pretendo|gosto)(?: mais)?|farto|farta|fartos|cansad[oa]s?|chega|parem|parem de|em vez|recuso-me|recuso|ao inves|sem)${gap(6)} (?:falar|conversar|escrever|tratar|comunicar|lidar|${PT_ANSWER}|atendid[oa]|responder)${gap(3)} ${PT_PREP} ${PT_MACHINE}`),
    re(`(?:nao (?:quero|queremos|desejo|aceito|me (?:enviem|mandem))(?: mais)?|farto|farta|fartos|cansad[oa]s?|chega|parem|em vez|ao inves|sem|poupem-me)${gap(6)} (?:${PT_AUTO})`),
    new RegExp(`${BEGIN}(?:por favor,? )?(?:nada de|chega de|sem|nao mais|nem mais uma|mais nenhuma|nenhuma) (?:mais )?(?:${PT_AUTO}|${PT_ANSWER} ${PT_PREP} ${PT_MACHINE})(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:pessoa|humano|ser humano|alguem|atendente)(?: real| de verdade| humano)?,? (?:e |mas )?(?:nao|em vez|ao inves)(?: de)? (?:${PT_PREP} )?${PT_MACHINE}`),
  ],
  neg: /(?:\b(?:nao|nunca|sem|ninguem)(?: [\p{L}'-]+){0,1} |\b(?:se|quando|antes de|caso)(?: [\p{L}'-]+){0,2} )$/u,
  not: [all(String.raw`(?:sou|nao sou|somos|e|era|foi)(?: [\p{L}]+)? (?:uma? )?(?:pessoa|human[oa]|ser humano|robo|robot|maquina|bot|computador)(?: real| de verdade)?`, String.raw`(?:voce e|es|isto e|isso e|estou a falar com|estou falando com)(?: [\p{L}]+)? (?:uma? )?(?:pessoa|human[oa]|ser humano|robo|robot|maquina|bot|chatbot|computador|ia)(?: real| de verdade)?`, String.raw`(?:(?:quer|deseja|prefere|gostaria de) (?:o senhor |a senhora |voce )?[^.!?]*\?|(?:voce|o senhor|a senhora) pode (?:tambem |sempre )?(?:falar|pedir|solicitar|escolher|escrever) |se (?:quiser|desejar|preferir) )[^.!?]*`, String.raw`nao (?:responda|respondas|responder) a (?:este|esta)[^.!?]*`, String.raw`(?:o cliente|a cliente|os clientes) (?:pode|podem)[^.!?]*`)],
}

// ---- Polish
const PL_HUMAN = String.raw`(?:(?:jakims|jakis|jakiegos|jakas|innym|inny|innego|panstwa) )?(?:(?:prawdziw(?:y|ym|ego|a|ej|ymi|ych)|zyw(?:y|ym|ego|a|ej)|realn(?:y|ym|ego|a|ej)) (?:czlowiek(?:iem|a|owi)?|osob(?:a|e|y|ie)|ludz(?:mi|i|ie)|pracowni(?:k|kiem|ka|kowi|ca|ce|cy|czka)|konsultant(?:em|a|ka|ke|ki)?|kims|ktos)|czlowiek(?:iem|a|owi)?|ludzmi|ludzie|istot(?:a|e) ludzk(?:a|ie))`
const PL_BOSS = String.raw`(?:(?:panstwa|pana|pani|waszym|twoim|z|ze) )?(?:\p{L}+ )?(?:przelozon(?:y|ym|ego|a|ej)|kierowni(?:k|kiem|ka|czka|czke)|szef(?:em|a|owa)?|menedzer(?:em|a)?|managerem|dyrektor(?:em|a)?)`
const PL_SOMEBODY = String.raw`(?:kims|kimkolwiek|(?:jakas |inna )?osoba(?! (?:ktora|o imieniu))|(?:jakims )?(?:pracownikiem|pracownica|konsultantem|konsultantka|doradca|przedstawicielem))`
const PL_WANT = String.raw`(?:chce|chcemy|chcialbym|chcialabym|chcielibysmy|chcialem|chcialam|prosze|prosimy|prosil(?:em|am)|potrzebuje|wole|wolalbym|wolalabym|zadam|domagam sie|(?:czy )?(?:moge|moglbym|moglabym|mozemy|mozna)|jak (?:moge|mozna)|poprosze|probuje|mozliwe|wreszcie|w koncu)`
const PL_TALK = String.raw`(?:rozmawiac|porozmawiac|mowic|pisac|korespondowac|kontaktowac|skontaktowac|kontakt(?:u)?|polaczyc|polaczenie|polaczenia|rozmowe|rozmowy|miec do czynienia|zalatwic|wyjasnic|omowic)(?: sie)?(?: to| te sprawe| bezposrednio)? (?:z|ze)`
const PL_DOES = String.raw`(?:odpowiedzial(?:a)?|odpowiada(?:l|la)?|odpowie(?:dziec)?|odpisal(?:a)?|odpisze|odpisac|przeczytal(?:a)?|przeczyta(?:c)?|czyta|zajal|zajela|zajmie|zajac|spojrzal(?:a)?|sprawdzil(?:a)?|sprawdzi(?:c)?|zadzwonil(?:a)?|zadzwoni(?:c)?|pomogl|pomogla|pomoze|skontaktowal(?:a)?|rozpatrzyl(?:a)?|rozpatrzy)`
const PL_ANSWER = String.raw`(?:odpowiedz(?:i|ia|ami)?|wiadomosc(?:i|ia|iami)?|e-?mail(?:e|i|a|ow)?|mail(?:e|i|a|ow)?|list(?:y|u|ow)?|pomoc(?:y)?|kontakt(?:u)?|telefon(?:u)?)`
const PL_MACHINE = String.raw`(?:(?:jakims|jakiegos|panstwa|waszym|tym|glupim|glupi) )*(?:(?:chat|czat)?bot(?:em|a|y|ami|ow|u)?|robot(?:em|a|y|ami|ow)?|maszyn(?:a|y|e|ami)?|komputer(?:em|a|y|ami|ow)?|program(?:em|u|y|ami|ow)?|algorytm(?:em|u|y)?|ai|sztuczn(?:a|ej) inteligencj(?:a|i|e)|oprogramowanie(?:m)?|automat(?:em|u|y|ami|ow)?)`
const PL_AUTO = String.raw`(?:(?:automatyczn(?:e|a|ych|ej|y|ymi)|zautomatyzowan(?:e|a|ych|ej|y)|szablonow(?:e|a|ych|ej)|gotow(?:e|a|ych|ej)|generowan(?:e|a|ych|ej)(?: automatycznie| przez (?:ai|komputer|robota))?|standardow(?:e|a|ych|ej)) ${PL_ANSWER})`
const PL: WordsForPerson = {
  wants: [
    re(`${PL_WANT}${gap(4)} ${PL_TALK}${gap(1)} (?:${PL_HUMAN}|${PL_BOSS}|${PL_SOMEBODY})`),
    re(`(?:prosze|prosimy|poprosze)${gap(2)} (?:o )?(?:polaczyc|polaczenie|przelaczyc|przelaczenie|przekazac|przekazanie|kontakt|rozmowe)${gap(4)} (?:z|ze|do) (?:${PL_HUMAN}|${PL_BOSS}|(?:jakas )?osoba|(?:pracownikiem|konsultantem|doradca))`),
    re(`(?:chce|chcemy|chcialbym|chcialabym|chcielibysmy|prosze|zadam|niech|zeby|aby|by|czy|kiedy|wreszcie|moze|moglby)${gap(6)} ${PL_HUMAN}${gap(4)} ${PL_DOES}`, `(?:chce|chcemy|chcialbym|chcialabym|prosze|zadam|niech|czy)${gap(4)} ${PL_DOES}(?: mi| nam| na to| to| sie tym| sie)*(?: w koncu| wreszcie)? ${PL_HUMAN}`),
    re(`(?:chce|chcemy|chcialbym|chcialabym|prosze|zadam|niech|zeby|aby|czy|moze)${gap(5)} (?:jakas |inna )?osoba${gap(3)} (?:odpowiedziala|odpowie|odpisala|odpisze|przeczytala|przeczyta|zajela|zajmie|rozpatrzyla|rozpatrzy)`),
    re(`(?:chce|chcemy|chcialbym|chcialabym|prosze|prosimy|zadam|oczekuje|czekam|potrzebuje|poprosze)${gap(6)} ${PL_ANSWER}${gap(3)} (?:od|przez|ze strony) (?:${PL_HUMAN}|(?:jakiejs )?osoby(?! (?:ktora|o imieniu)))`),
    re(`(?:chce|chcemy|potrzebuje|zadam|poprosze|dajcie mi)${gap(1)} ${PL_HUMAN}${END}`),
    new RegExp(`${BEGIN}${PL_HUMAN},? prosze(?![\\p{L}\\p{N}])`, 'u'),
    re(`czy${gap(4)} (?:jest|sa|pracuje|pracuja|siedzi|czyta|ktos)${gap(4)} (?:${PL_HUMAN}|ktos,? z kim)${gap(6)}(?=\\s*\\?)`, `czy (?:ktos|ktokolwiek)${gap(2)} (?:w ogole|naprawde|faktycznie)${gap(2)} (?:czyta|odpowiada)`, `czy (?:ktos|ktokolwiek) (?:w ogole |naprawde )?to czyta`),
  ],
  noMachine: [
    re(`(?:nie (?:chce|chcemy|zycze sobie|zamierzam|bede|mam ochoty)(?: juz)?|dosc|zamiast|przestancie|odmawiam|bez)${gap(6)} (?:rozmawiac|rozmawiania|rozmowy|rozmow|pisac|pisania|korespondowac|miec do czynienia|${PL_ANSWER})${gap(2)} (?:z|ze|od|przez|do) ${PL_MACHINE}`),
    re(`(?:nie (?:chce|chcemy|zycze sobie|wysylajcie|przysylajcie)(?: mi)?(?: juz)?(?: wiecej)?|dosc|zamiast|przestancie|bez)${gap(6)} (?:${PL_AUTO})`),
    new RegExp(`${BEGIN}(?:prosze,? )?(?:zadnych|dosc|koniec|bez|nigdy wiecej) (?:wiecej )?(?:${PL_AUTO}|${PL_ANSWER} (?:od|przez|z) ${PL_MACHINE})(?![\\p{L}\\p{N}])`, 'u'),
    re(`(?:czlowiek(?:iem|a)?|osob(?:a|y|e)|kims|ktos|pracownikiem|konsultantem),? (?:a |i )?(?:nie|zamiast) (?:(?:z|ze|od|przez) )?${PL_MACHINE}`),
  ],
  neg: /(?:\b(?:nie|nigdy|bez|nikt)(?: [\p{L}'-]+){0,1} |\b(?:jesli|jezeli|gdy|kiedy|zanim|gdybym)(?: [\p{L}'-]+){0,2} )$/u,
  not: [all(String.raw`(?:jestem|nie jestem|jestesmy|to|to byl|byl)(?: [\p{L}]+)? (?:prawdziw(?:ym|a|y) )?(?:czlowiekiem|czlowiek|osoba|robotem|robot|maszyna|botem|bot|komputerem)`, String.raw`(?:czy )?(?:jest pan|jest pani|jestes|to jest|czy to)(?: [\p{L}]+)? (?:prawdziw(?:ym|a|y) )?(?:czlowiekiem|czlowiek|osoba|robotem|robot|maszyna|botem|bot|chatbot|komputer|ai)`, String.raw`(?:(?:czy )?(?:chce|chcialby|chcialaby|woli) (?:pan|pani|panstwo)|(?:moze|moga) (?:pan|pani|panstwo) (?:takze |zawsze |tez )?(?:porozmawiac|poprosic|zazadac|wybrac)|jesli (?:chce|woli|chcesz|wolisz))[^.!?]*`, String.raw`nie (?:odpowiadaj|odpowiadac|odpowiadajcie|nalezy odpowiadac) na (?:te|ta|ten)[^.!?]*`, String.raw`(?:klient|klientka|klienci) (?:moze|moga)[^.!?]*`)],
}

export const LANGUAGES_FOR_PERSON: readonly WordsForPerson[] = [EN, DE, FR, ES, IT, NL, PT, PL]

/** Without one of these, no sentence of a letter is read. */
export const NEAR_PERSON = /human|humain|uman[aoi]|mensch|mens(?:en)?\b|person|persoon|pessoa|people|somebody|someone|anybody|anyone|jemand|iemand|quelqu|alguien|alguem|qualcuno|kims|ktos|czlowiek|ludzi|osob|bots?\b|robo|machin|maschin|maquin|macchin|maszyn|computer|komputer|ordinateur|ordenador|computador|\bki\b|\bai\b|\bia\b|a\.i\.|intelligen|inteligen|algorit|automa|automat|automat|manager|supervis|superior|vorgesetzt|\bchef|leiter|superieur|responsab|jefe|jefa|gerente|encargad|capo|leidinggevend|przelozon|kierownik|szef|mitarbeiter|medewerk|employe|emplead|operator|operador|atendente|funcionari|representative|agent|consulent|konsultant|conseill|textbaustein|standard|canned|auto-?re|programm?|software|sachbearbeit|berater|kolleg|boss|ansprechpartner|asesor|addett|impiegat|operatric|colaborador|pracownik|doradc|representante/u
