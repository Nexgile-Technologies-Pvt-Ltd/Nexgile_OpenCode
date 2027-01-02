/**
 * The words of `index.ts`, in the eight languages of most letters. They are held against a sentence without its accents, in small letters, in which each address
 * is `addr0` and each telephone `tel0`. Each pattern is a wish or an order of whoever writes, and no story: "nobody has called me" is none.
 */
import type { Way } from './index.ts'

export interface Wishes {
  /** Not in this way. */
  not: ReadonlyArray<readonly [RegExp, readonly Way[], 'only'?]>
  /** With `only`, "in writing" is a wish, and not what was. */
  wants: RegExp
  /** Not to this address or number, or to the one that stands behind it. */
  notThere: readonly RegExp[]
  /** Somebody near them must hear nothing of it. */
  secret: readonly RegExp[]
  /** The sentence is about being called or being there, and it is a wish: only then hours in it count. */
  reached: RegExp
  asks: RegExp
  /** In front of an hour. */
  from: string
  until: string
  between: readonly [string, string]
  /** Turns the hours around: "do not call before 10". */
  neg: RegExp
  /** "Please call me": what was said before no longer counts. */
  calls: RegExp
  /** A question or a complaint. */
  story: RegExp
  forGood: RegExp
}

const re = (...words: string[]): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'u')
const CALL: readonly Way[] = ['call']
const TEXT: readonly Way[] = ['text']
const EMAIL: readonly Way[] = ['email']
const NO_VOICE: readonly Way[] = ['call']
const ONLY_EMAIL: readonly Way[] = ['call', 'text']
const ONLY_CALL: readonly Way[] = ['text', 'email']
const ONLY_POST: readonly Way[] = ['call', 'text', 'email']
/** Up to so many words in between. */
const gap = (most: number): string => `(?: [\\p{L}\\p{N}'-]+){0,${most}}`
/** "No calls" on its own, and not "the system takes no calls": it begins a thought, or stands behind a wish. In all languages at once. */
const OWN = String.raw`(?<=(?:^|[,;:.!()–—-]\s{0,3})(?:(?:and|but|so|und|aber|daher|also|et|mais|donc|y|pero|e|ma|quindi|en|maar|dus|mas|i|ale)\s)?|(?:please|want|wants|prefer|prefers|bitte|mochte|will|wunscht?e?|wollen|lieber|veux|souhaite|merci|quiero|deseo|favor|voglio|desidero|favore|wil|wens|graag|liever|quero|desejo|chce|prosze|zycze sobie)\s(?:(?:please|bitte|also|auch|really|mehr|aub|ook)\s)?)`
const HERE = '(?:addr|tel)\\d'
/** Where a sentence stops, or goes on with another thought. */
const END = String.raw`(?=\s*(?:$|[.,;:!?()–—-]))`

// ---- English: an order begins the thought, so "they do not call me" and "if you do not call me" are none
const EN_BEGIN = String.raw`(?:(?<=^|[,;:.!()–—-]\s{0,3})|(?<=(?:^|\s)(?:please|pls|and|but|so|or|kindly|just|rather|also|therefore|thus|then),?\s))`
const EN_NEG = String.raw`(?:please )?(?:do not|don't|dont|never)(?: ever| please| just)?`
const EN_CALLED = String.raw`(?:call|phone|ring|telephone)(?: (?:me|us|here|my \p{L}+(?: \p{L}+)?|this number|that number|the number(?: above| below)?|tel\d|back|again|any ?more|ever again|at home|at work|at the office|at all|under any circumstances))*`
const EN_WHY = String.raw`(?=\s*(?:$|[.,;:!?()–—-])| (?:i|we|as(?! soon| long)|because|since|but|and|or|just|only|instead|please|when i|while|on my|on this|for now|for the time being)(?:'|\s|$))`
const EN_TO = String.raw`(?:contact|reach|answer|reply|respond|write|get back|communicate|correspond|inform|notify|let me know|let us know|talk|speak)`
const EN_WRITTEN = String.raw`(?:in writing|by e-?mail|via e-?mail|by mail|by chat|by text(?: message)?|by sms|by whatsapp|via whatsapp)`

const EN: Wishes = {
  calls: new RegExp(`${EN_BEGIN}(?:call|phone|ring|telephone)(?: me| us)(?![\\p{L}\\p{N}])|(?<![\\p{L}])(?:please|can|could|may|would) (?:you )?(?:please )?(?:give me a (?:quick )?(?:call|ring)|(?:call|phone|ring) (?:me|us))(?![\\p{L}\\p{N}])|you (?:can|may) (?:call|phone|ring|reach me by phone)(?![\\p{L}\\p{N}])`, 'u'),
  wants: /\b(?:please|pls|kindly|prefer|rather|better|can you|could you|would you|(?:want|wish|like|ask|request)(?: you| it| this| to| an?)|(?:contact|reach|answer|write to|inform|notify|e-?mail|text) (?:me|us))\b|^(?:only|answer|reply|respond|write|contact|let me know|get back)\b/u,
  not: [
    [new RegExp(`${EN_BEGIN}${EN_NEG} (?:try to )?${EN_CALLED}${EN_WHY}`, 'u'), CALL],
    [re(String.raw`(?:please|kindly),?${gap(3)} not(?: to)? ${EN_CALLED}${EN_WHY}`, String.raw`(?:ask|asked|told|tell|request|requested|prefer|want|wish|beg)(?: you| your \p{L}+| everybody)? (?:not to|to not) ${EN_CALLED}${EN_WHY}`, String.raw`(?:grateful|glad|appreciate it|prefer it|prefer) (?:if|that) you (?:do not|don't|did not|didn't|would not|wouldn't) ${EN_CALLED}${EN_WHY}`), CALL],
    [re(`${OWN}no (?:more )?(?:phone |telephone )?calls(?:,? (?:please|thanks|thank you|at all|any ?more))?${END}`, `please,? no (?:more )?(?:phone |telephone )?calls`), CALL],
    [re(String.raw`(?:i|we)(?: really| just| simply)? (?:cannot|can not|can't|am not able to|am unable to|are unable to|are not able to|do not want to|don't want to|do not wish to|don't wish to|do not like to|don't like to|would prefer not to|prefer not to|would rather not|am not allowed to|must not|'d rather not) (?:be (?:called|phoned|rung|disturbed by phone|(?:reached|contacted) (?:by|on the|over the) (?:tele)?phone)|(?:talk|speak)(?: to \p{L}+)? (?:on|over|by) (?:the )?(?:tele)?phone|(?:take|receive|accept|answer) (?:any |phone |telephone |private |personal )*calls|(?:answer|pick up|use) (?:the|my|a) (?:tele)?phone|hear (?:well |much |anything |properly )?(?:on|over) the (?:tele)?phone)`), CALL],
    [new RegExp(`${EN_BEGIN}${EN_NEG} (?:call|phone|ring|text|sms|message|write|e-?mail)(?: to)?(?: me| us)? (?:or|nor) (?:call|phone|ring)(?: me| us)?(?![\\p{L}\\p{N}])`, 'u'), CALL],
    [new RegExp(`${EN_BEGIN}${EN_NEG} (?:call|phone|ring|text|sms|message|write|e-?mail)(?: to)?(?: me| us)? (?:or|nor) (?:text|sms|message)(?: me| us)?(?![\\p{L}\\p{N}])`, 'u'), TEXT],
    [new RegExp(`${EN_BEGIN}${EN_NEG} (?:call|phone|ring|text|sms|message|write|e-?mail)(?: to)?(?: me| us)? (?:or|nor) e-?mail(?: me| us)?(?![\\p{L}\\p{N}])`, 'u'), EMAIL],
    [re(String.raw`i(?: am|'m)(?: completely| almost| nearly| profoundly| very| quite)? (?:deaf|hard of hearing|hearing[- ]impaired|mute)`, String.raw`i have (?:a )?(?:severe )?hearing (?:loss|impairment)`, 'i (?:cannot|can not|can\'t) (?:hear|speak)(?= (?:and|so|,|;)|[.,;!]|$)'), CALL],
    [re(String.raw`(?:only|solely|exclusively) (?:by letter|by post|by postal mail)`), ONLY_POST, 'only'],
    [re(String.raw`${EN_TO}(?: to)?(?: me| us)?${gap(4)} (?:only|solely|exclusively|just) (?:by|via) e-?mail`, String.raw`${EN_TO}(?: to)?(?: me| us)?${gap(4)} (?:by|via) e-?mail only`, String.raw`(?:only|solely|exclusively|just) ${EN_TO}(?: to)?(?: me| us)?${gap(3)} (?:by|via) e-?mail`, String.raw`please,? (?:only|just) (?:by|via) e-?mail`, String.raw`(?:by|via) e-?mail only,? please`), ONLY_EMAIL, 'only'],
    [re(String.raw`(?:only|solely|exclusively) ${EN_TO}(?: to)?(?: me| us)?${gap(3)} ${EN_WRITTEN}`, String.raw`${EN_TO}(?: to)?(?: me| us)?${gap(4)} (?:only |solely |exclusively )?${EN_WRITTEN}(?: only)?`, String.raw`please,? (?:only )?${EN_WRITTEN}(?: only)?`, String.raw`(?:only|solely|exclusively) ${EN_WRITTEN}(?:,? please)?`), NO_VOICE, 'only'],
    [re(String.raw`(?:write|text|e-?mail|message)(?: to)?(?: me| us)?${gap(3)},? (?:instead of|rather than) (?:calling|phoning|ringing|a (?:phone )?call)`, String.raw`(?:${EN_WRITTEN}),? (?:and )?(?:not|instead of|rather than) (?:by |on |over )?(?:the )?(?:(?:tele)?phone|calls?)`), NO_VOICE, 'only'],
    [new RegExp(`${EN_BEGIN}${EN_NEG} (?:(?:text|sms|whatsapp) (?:me|us)|send${gap(3)} (?:sms|texts?|text messages?|whatsapps?|whatsapp messages?))(?![\\p{L}\\p{N}])`, 'u'), TEXT],
    [re(`${OWN}no (?:more )?(?:sms|texts|text messages|whatsapps?|whatsapp messages)(?:,? (?:please|thanks|thank you))?${END}`, String.raw`(?:i|we) (?:cannot|can't|do not|don't) (?:receive|get|read|use|have) (?:any )?(?:sms|texts|text messages|whatsapp)(?! from)`), TEXT],
    [new RegExp(`${EN_BEGIN}${EN_NEG} (?:e-?mail (?:me|us)|(?:write|answer|reply|respond|send|contact)${gap(5)} (?:by|via|per) e-?mail|send${gap(3)} e-?mails?)(?![\\p{L}\\p{N}])`, 'u'), EMAIL],
    [re(`${OWN}no (?:more )?e-?mails(?:,? (?:please|thanks|thank you))?${END}`, String.raw`(?:i|we) (?:do not|don't|rarely|hardly ever|never|seldom|cannot|can't|no longer) (?:have|use|read|check|open|receive|look at) (?:my |our |an |any |a |the )*(?:e-?mails?|mailbox|inbox|e-?mail address)(?! (?:from|of|you|that|which|about|with|to|any|attach|address you))`), EMAIL],
    [re(String.raw`${EN_TO}(?: to)?(?: me| us)?${gap(4)} (?:only|solely|exclusively) (?:by|on|over|via) (?:the |my )?(?:(?:tele)?phone|mobile)`, String.raw`please,? only (?:by|over) (?:the )?(?:tele)?phone`), ONLY_CALL, 'only'],
    [re(String.raw`${OWN}(?:only|solely|exclusively) (?:by|over) (?:the )?(?:tele)?phone(?:,? please)?${END}`), ONLY_CALL, 'only'],
    [re(String.raw`(?:i|we) (?:can |could |am |are )?only (?:be )?(?:reached|contacted|reachable|available) (?:by|on|over|via) (?:the |my )?(?:(?:tele)?phone|mobile)`), ONLY_CALL],
  ],
  notThere: [
    new RegExp(`${EN_BEGIN}${EN_NEG}${gap(6)} (?:(?:to|at|on|under|use|call|e-?mail) )(?:my (?:old |work |office |business |former )*(?:e-?mail |mail |phone |mobile )?(?:address|number|account) )?(?:${HERE}|(?:this|the above|that) (?:e-?mail |mail |telephone |phone |mobile )?(?:address|number|account|mailbox))(?![\\p{L}\\p{N}])`, 'u'),
    re(String.raw`(?:and )?not (?:to|at|on|under) (?:my (?:old |work |office |business |former )*(?:e-?mail |mail |phone |mobile )?(?:address|number|account) )?(?:${HERE}|this (?:e-?mail |mail |telephone |phone |mobile )?(?:address|number|account|mailbox))`),
    re(String.raw`(?:this|${HERE})(?: e-?mail| mail| telephone| phone| mobile)?(?: address| number| account| mailbox)? (?:is|will be)(?: soon)? (?:no longer|not)(?: be)? (?:valid|in use|used|mine|active|read|checked)(?: any ?more)?`, String.raw`i (?:no longer|do not|don't) (?:have access to|use|read|check) (?:this (?:e-?mail |mail |phone )?(?:address|number|account|mailbox)|${HERE})(?: any ?more)?`),
  ],
  secret: [
    re(String.raw`(?:it is|it's|this is|that is|is|as|be|stay|remain)(?: meant to be| supposed to be| to be| going to be)? a (?:little |big |small |birthday )?surprise(?: for(?! me| us)|${END})`),
    new RegExp(`${EN_BEGIN}${EN_NEG} (?:tell|inform|mention (?:it|this|that|anything) to|say anything to|talk to|speak to|contact|let|send (?:it|this|anything|that) to) (?:my|our|his|her) (?:\\p{L}+[ -]){0,2}?(?:wife|husband|partner|girlfriend|boyfriend|mother|father|mom|mum|dad|parents|son|daughter|children|kids|brother|sister|family|boss|employer|neighbou?rs?|landlord|ex)(?![\\p{L}\\p{N}])`, 'u'),
    re(String.raw`my (?:\p{L}+[ -]){0,2}?(?:wife|husband|partner|girlfriend|boyfriend|mother|father|mom|mum|dad|parents|son|daughter|children|kids|brother|sister|family|boss|employer|neighbou?rs?|landlord|ex) (?:must|should|may|shall|is|are|can)(?: not|n't)(?: to)?${gap(2)} (?:know|find out|hear|learn|see)(?! (?:how|where|what|why|if|whether|when|the|a|well|you|me|us)(?!\p{L}))`, String.raw`my (?:\p{L}+[ -]){0,2}?(?:wife|husband|partner|girlfriend|boyfriend|mother|father|mom|mum|dad|parents|son|daughter|children|kids|brother|sister|family|boss|employer|landlord|ex) (?:do|does)(?: not|n't)(?: yet)? know(?: anything)?(?: yet| about (?:it|this)| of (?:it|this))+`),
  ],
  reached: /\b(?:call|phone|ring|telephone|reach(?:ed|able)?|available|contact(?:ed)?)\b/u,
  asks: /\b(?:please|kindly|only|call me|ring me|phone me|reach me|contact me|i am (?:only )?(?:reachable|available|free|home|at home)|i can be (?:reached|contacted)|you can (?:call|reach|phone|ring)|i(?:'m| am) (?:best|only))\b/u,
  from: String.raw`(?:(?:only )?after|(?:only )?from|as of|no earlier than|not before)`, until: String.raw`(?:before|until|till|no later than|not after)`,
  between: [String.raw`(?:between|from)`, String.raw`(?:and|to|until|till|-|–)`],
  neg: /(?<!\p{L})(?:not|don't|dont|never|cannot|can't)(?!\p{L})/u,
  story: /^(?:why|when|who|how|what|if|unless|although|because you|you (?:do|did|have|said))\b(?!.*\bplease\b)|\b(?:nobody|no one|you (?:called|phoned|rang|said|wrote|promised)|(?:he|she|they|your \p{L}+) (?:called|phoned|rang|wanted|promised|said|do not|don't|did not|didn't))\b/u,
  forGood: /\b(?:never|ever again|any ?more|no longer|for good|in (?:the )?future|from now on)\b/u,
}

// ---- German
const DE_NEAR = String.raw`(?:frau|mann|partner|partnerin|freundin|freund|mutter|vater|eltern|sohn|tochter|kinder[n]?|bruder|schwester|familie|chef|chefin|arbeitgeber|nachbarn?|vermieter|ex)`
const DE_MEINE = String.raw`(?:mein|unser)(?:e[mnrs]?)?`
const DE_TO = String.raw`(?:antwort\p{L}*|schreib\p{L}*|kontakt\p{L}*|meld\p{L}*|erreich\p{L}*|kommuni\p{L}*|korrespond\p{L}*|benachrichtig\p{L}*|informier\p{L}*|bescheid|ruckmeld\p{L}*|nachrichten?)`
const DE_WRITTEN = String.raw`(?:schriftlich|per e-?mail|per mail|uber e-?mail|per sms|per whatsapp|per chat|per nachricht)`
const DE: Wishes = {
  calls: re('(?:rufen sie|ruf|ruft) (?:mich|uns)', '(?:um|einen|ihren) (?:kurzen |baldigen )?(?:ruckruf|anruf)', '(?:konnen|durfen) (?:sie )?mich(?: \\p{L}+){0,3} anrufen', 'sie (?:konnen|durfen) (?:mich )?(?:gerne? )?(?:\\p{L}+ ){0,2}anrufen'),
  wants: /(?<!\p{L})(?:bitte|lieber|bevorzug\p{L}*|(?:mochte|wunsche|will|hatte|haette|bitte ich|ersuche)|konnen sie|koennten sie|am liebsten|(?:antworten|schreiben|kontaktieren|erreichen|informieren|melden) sie|antworte|schreib|antwortet|schreibt|kommunik\p{L}*|nur noch|sind wir|bin ich)(?!\p{L})/u,
  not: [
    [re(String.raw`(?:rufen sie|ruft|ruf)(?: (?:mich|uns|bitte|hier|dort|da|deshalb|daher|also|nur|auf|unter|${DE_MEINE} \p{L}+|tel\d|der|dieser|nummer|tagsuber|abends|nachts|wahrend der arbeit(?:szeit)?|bei der arbeit|auf der arbeit|zu hause|privat|heute|jetzt)){0,7} (?:bloss |bitte |auf keinen fall |niemals |nie )?(?:nicht|nie|niemals|auf keinen fall|keinesfalls)(?: mehr| wieder)? (?:an|zuruck)`), CALL],
    [re(String.raw`bitte,?${gap(5)} (?:nicht|nie|niemals)(?: mehr)? (?:anrufen|telefonieren|telefonisch|zuruckrufen)`, String.raw`bitte nicht(?: mehr)?${gap(3)} (?:anrufen|telefonisch)`, String.raw`${OWN}nicht anrufen${END}`, String.raw`(?:bitte|lieber)${gap(3)} keine(?: weiteren| telefonischen)? (?:telefon)?(?:anrufe|telefonate)`, String.raw`${OWN}keine(?: weiteren)? (?:telefon)?anrufe(?:,? bitte| mehr)?${END}`, String.raw`auf anrufe${gap(3)} (?:bitte )?verzichten|von anrufen${gap(3)} absehen`), CALL],
    [re(String.raw`(?:ich|wir) (?:kann|darf|mochte|will|konnen|durfen|mochten|wollen|wunsche)${gap(6)} (?:nicht|keine|nie)${gap(3)} (?:telefonieren|ans telefon|angerufen(?: werden)?|telefonisch|(?:telefon)?anrufe|telefonate)`, String.raw`telefonisch${gap(5)} (?:nicht|kaum|schlecht) (?:erreichbar|zu erreichen)`, String.raw`nicht (?:angerufen werden|telefonisch kontaktiert)`), CALL],
    [re(String.raw`ich bin${gap(3)} (?:gehorlos|taub|schwerhorig|stumm|horgeschadigt)`, String.raw`ich (?:hore|verstehe)${gap(3)} (?:schlecht|nichts|kaum)${gap(2)} am telefon`, String.raw`ich (?:hore|verstehe) am telefon${gap(3)} (?:schlecht|nichts|kaum)`), CALL],
    [re(String.raw`(?:nur|ausschliesslich|lediglich) (?:per post|per brief|postalisch|auf dem postweg)`), ONLY_POST, 'only'],
    [re(String.raw`(?:nur|ausschliesslich)${gap(2)} per e-?mail(?=.*${DE_TO})|${DE_TO}${gap(6)} (?:nur|ausschliesslich)${gap(2)} per e-?mail|bitte nur per e-?mail`), ONLY_EMAIL, 'only'],
    [re(String.raw`${DE_TO}${gap(6)} ${DE_WRITTEN}`, String.raw`(?:nur|ausschliesslich|lieber|bitte|am liebsten)${gap(2)} ${DE_WRITTEN}${gap(4)} ${DE_TO}`, String.raw`bitte (?:nur |ausschliesslich |lieber )?(?:noch )?${DE_WRITTEN}${END}`, String.raw`${DE_WRITTEN},? (?:und )?(?:nicht|statt|anstatt) (?:per |am |uber das )?telefon\p{L}*`, String.raw`statt (?:anzurufen|eines anrufs|telefonisch)`), NO_VOICE, 'only'],
    [re(String.raw`(?:schicken|senden|schreiben) sie${gap(3)} keine(?: weiteren)? (?:sms|whatsapp\p{L}*|whatsapp-nachrichten|textnachrichten|kurznachrichten)`, String.raw`${OWN}keine(?: weiteren)? (?:sms|whatsapps?|whatsapp-nachrichten|textnachrichten)(?:,? bitte| mehr)?${END}`, String.raw`ich (?:habe|nutze|benutze|bekomme|empfange|lese)${gap(2)} keine? (?:sms|whatsapp)`), TEXT],
    [re(String.raw`(?:schicken|senden|schreiben) sie${gap(3)} keine(?: weiteren)? e-?mails?`, String.raw`${OWN}keine(?: weiteren)? e-?mails(?:,? bitte| mehr)?${END}`, String.raw`bitte${gap(5)} nicht(?: mehr)?${gap(2)} per e-?mail`, String.raw`ich (?:lese|offne|sehe)(?: meine)? e-?mails?${gap(2)} (?:selten|nie|nicht)`, String.raw`ich (?:habe|nutze|benutze|lese|offne)${gap(3)} (?:keine?(?: einzige)?|nie|selten) (?:meine )?e-?mails?(?:-adresse)?(?! (?:von|mit|uber|an|erhalten|bekommen|gefunden|gesehen|geschrieben|geschickt))`), EMAIL],
    [re(String.raw`(?:nur|ausschliesslich)${gap(1)} (?:telefonisch|per telefon|uber(?: das)? telefon|am telefon)(?! (?:bestellt|gesprochen|gesagt))`), ONLY_CALL, 'only'],
    [re(String.raw`(?:bin|sind)${gap(2)} nur (?:telefonisch|per telefon|uber(?: das)? telefon)${gap(1)} (?:erreichbar|zu erreichen)`), ONLY_CALL],
  ],
  notThere: [
    re(String.raw`(?:nicht|nie|niemals|nichts)(?: mehr)?${gap(2)} (?:an|auf|unter|uber) (?:${DE_MEINE} (?:\p{L}+ )?(?:e-?mail-?adresse|adresse|nummer|handynummer|telefonnummer|anschrift) )?(?:${HERE}|(?:diese[rnm]?|die obige) (?:e-?mail-?|mail-?|telefon|handy|mobil)?(?:adresse|nummer|anschrift))`),
    re(String.raw`(?:diese[rns]?|${HERE})(?: (?:e-?mail-?|mail-?|telefon|handy|mobil)?(?:adresse|nummer|postfach|konto))? (?:ist|gilt|wird|nutze|benutze|lese|verwende)(?: ich| bald)?${gap(1)} (?:nicht mehr|nicht langer)(?: gultig| aktuell| genutzt| gelesen| abgerufen| erreichbar)?`, String.raw`verwenden sie${gap(3)} (?:diese|${HERE})${gap(2)} nicht(?: mehr)?`),
  ],
  secret: [
    re(String.raw`(?:soll|sollte|wird|ist|ware|bleibt|bleiben)${gap(4)} (?:eine )?(?:kleine |grosse )?uberraschung(?: sein| werden| bleiben| fur ${DE_MEINE}|${END})`, String.raw`(?:als|eine) (?:geburtstags)?uberraschung fur ${DE_MEINE}`),
    re(String.raw`(?:sagen|erzahlen|verraten|schreiben|schicken|senden) sie${gap(3)} ${DE_MEINE} (?:\p{L}+ )?${DE_NEAR}${gap(4)} (?:nichts|nicht)`, String.raw`(?:nichts|nicht)${gap(2)} (?:an|zu|gegenuber|mit) ${DE_MEINE} (?:\p{L}+ )?${DE_NEAR}`),
    re(String.raw`${DE_MEINE} (?:\p{L}+ )?${DE_NEAR} (?:darf|soll|sollte|durfen|sollen|sollten)${gap(3)} (?:nichts|nicht)(?: davon| daruber)? (?:wissen|erfahren|mitbekommen|mitkriegen|sehen)`, String.raw`${DE_MEINE} (?:\p{L}+ )?${DE_NEAR} (?:weiss|wissen)${gap(2)} nichts(?: davon)?${END}`),
  ],
  reached: /(?<!\p{L})(?:ruf\p{L}*|anruf\p{L}*|anzurufen|erreich\p{L}*|telefon\p{L}*|meld\p{L}*)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:bitte|nur|erst|erreichen sie mich|sie erreichen mich|erreichbar|zu erreichen|rufen sie mich|konnen sie mich|ruf mich)(?!\p{L})/u,
  from: String.raw`(?:(?:erst |nur )?ab|(?:erst |nur )?nach|nicht vor|von)`, until: String.raw`(?:(?:nur )?vor|(?:nur )?bis|nicht nach)`,
  between: [String.raw`(?:zwischen|von)`, String.raw`(?:und|bis|-|–)`],
  neg: /(?<!\p{L})(?:nicht|nie|niemals|keine?)(?!\p{L})/u,
  story: /^(?:warum|wieso|weshalb|wann|wer|wie|was|wenn|falls|obwohl|weil)(?!\p{L})(?!.*(?<!\p{L})bitte(?!\p{L}))|(?<!\p{L})(?:niemand|leider rufen sie|sie haben|hat mich|haben mich|wurde ich|angerufen (?:hat|haben|wurde))(?!\p{L})/u,
  forGood: /(?<!\p{L})(?:nie|niemals|nie wieder|nicht mehr|(?:keine?|nichts) (?:[\p{L}-]+ )?mehr|kunftig|in zukunft|ab sofort|zukunftig)(?!\p{L})/u,
}

// ---- French
const FR_NEAR = String.raw`(?:femme|mari|epouse|epoux|compagne|compagnon|conjointe?|amie?|mere|pere|parents|fils|fille|enfants|frere|soeur|famille|patron|employeur|voisins?|proprietaire|ex)`
const FR_WRITTEN = String.raw`(?:par ecrit|par e-?mail|par mail|par courriel|par sms|par texto|par whatsapp|par message)`
const FR_TO = String.raw`(?:repond\p{L}*|ecri\p{L}*|contact\p{L}*|joindre|joign\p{L}*|communiqu\p{L}*|inform\p{L}*|prevenir|prevenez|reponse)`
const FR: Wishes = {
  calls: re('(?:r?appelez|telephonez)-(?:moi|nous)', '(?:m\'|nous )(?:r?appeler)'),
  wants: /(?<!\p{L})(?:s'il vous plait|svp|merci de|veuillez|prefere\p{L}*|souhaite\p{L}*|voudrais|aimerais|pouvez-vous|pourriez-vous|(?:repondez|ecrivez|contactez|informez|prevenez)(?:-(?:moi|nous))?|(?:me|nous) (?:repondre|contacter|ecrire|joindre))(?!\p{L})/u,
  not: [
    [re(String.raw`ne (?:m'|me |nous |l'|la |le )?(?:appelez|telephonez|appele|appeler|telephoner|rappelez)(?:[ -](?:pas|plus|jamais))`, String.raw`ne (?:pas|plus|jamais) (?:m'|me |nous |l'|la |le )?(?:appeler|telephoner|rappeler|contacter par telephone)`, String.raw`${OWN}(?:pas|plus) (?:d'|de )(?:appels?|coups? de fil)(?: telephoniques?)?(?:,? (?:s'il vous plait|svp|merci))?${END}`, String.raw`${OWN}pas de telephone${END}`), CALL],
    [re(String.raw`je (?:ne )?(?:peux|veux|souhaite|dois|prefere)(?: ne)? pas${gap(2)} (?:etre appelee?|telephoner|repondre au telephone|parler au telephone|recevoir d'appels?|prendre d'appels?)`, String.raw`je (?:ne )?suis pas joignable par telephone`), CALL],
    [re(String.raw`je suis${gap(2)} (?:sourde?|malentendante?|muette?)`, String.raw`j'entends (?:tres )?mal`), CALL],
    [re(String.raw`(?:uniquement|seulement|exclusivement) par (?:courrier|lettre|la poste|voie postale)`), ONLY_POST, 'only'],
    [re(String.raw`${FR_TO}${gap(4)} (?:uniquement|seulement|exclusivement) par (?:e-?mail|mail|courriel)`, String.raw`(?:uniquement|seulement|exclusivement) par (?:e-?mail|mail|courriel)`), ONLY_EMAIL, 'only'],
    [re(String.raw`${FR_TO}(?:-(?:moi|nous))?${gap(4)} ${FR_WRITTEN}`, String.raw`${FR_WRITTEN}(?:,? (?:s'il vous plait|svp|uniquement|seulement))`, String.raw`${FR_WRITTEN},? (?:et )?(?:pas|plutot que|au lieu de|non)(?: par| de)? (?:telephone|telephoner|m'appeler|appeler)`), NO_VOICE, 'only'],
    [re(String.raw`ne (?:m'|me |nous )?(?:envoyez|ecrivez|envoyer)(?: (?:pas|plus|jamais))${gap(2)} (?:de |d')?(?:sms|textos?|whatsapp|messages? whatsapp)`, String.raw`${OWN}(?:pas|plus) de (?:sms|textos?|whatsapp)(?:,? (?:s'il vous plait|svp|merci))?${END}`, String.raw`je n'(?:ai|utilise) pas (?:de )?(?:whatsapp|sms)(?! de)`), TEXT],
    [re(String.raw`ne (?:m'|me |nous )?(?:envoyez|ecrivez|repondez|contactez)(?: (?:pas|plus|jamais))${gap(3)} (?:de |d'|par )?(?:e-?mails?|mails?|courriels?)`, String.raw`${OWN}(?:pas|plus) (?:de |d')(?:e-?mails?|mails|courriels?)(?:,? (?:s'il vous plait|svp|merci))?${END}`, String.raw`je (?:n'ai|ne lis|n'utilise|ne consulte|ne regarde) (?:pas|plus|jamais|presque jamais)(?: d'| de| mes| l')?\s?(?:e-?mails?|mails?|courriels?|adresse e-?mail|boite mail)(?! (?:de|du|que|qui|avec))`), EMAIL],
    [re(String.raw`(?:uniquement|seulement|exclusivement) par telephone`, String.raw`ne (?:suis|sommes) joignables? que par telephone`), ONLY_CALL, 'only'],
  ],
  notThere: [
    re(String.raw`ne (?:(?:m'|me |nous |l'|la |le )?(?:ecriv|envoy|repond|appel|contact|utilis|adress)ez (?:pas|plus|jamais|rien)|(?:pas|plus|jamais|rien) (?:m'|me |nous |l'|la |le )?(?:ecrire|envoyer|repondre|appeler|contacter|utiliser|adresser))${gap(3)} (?:a|sur|au) (?:mon (?:\p{L}+ )?(?:adresse|numero)(?: \p{L}+)? )?(?:${HERE}|(?:cette|cet|ce) (?:adresse|numero)(?: e-?mail| mail)?)`, String.raw`(?:et )?(?:non|pas) (?:a|sur|au) (?:${HERE}|(?:cette|ce) (?:adresse|numero))`, String.raw`n'utilisez (?:pas|plus) (?:${HERE}|(?:cette|ce) (?:adresse|numero))`),
    re(String.raw`(?:cette|cet|ce|${HERE})(?: (?:adresse|numero)(?: e-?mail| mail)?)? (?:n'est|ne sera|ne seront)(?: bientot)? plus(?: valable| valide| utilisee?| actif| active| en service)?`, String.raw`je (?:n'utilise|ne consulte|ne lis|n'ai) plus(?: acces a)? (?:cette adresse|ce numero|${HERE})`),
  ],
  secret: [
    re(String.raw`(?:c'est|ce sera|est|doit rester|reste|soit)(?: pour faire)? une (?:petite |grande )?surprise(?: pour (?:mon|ma|mes|notre|nos)|${END})`, String.raw`(?:faire|cadeau) (?:une )?surprise (?:a|pour) (?:mon|ma|mes)`),
    re(String.raw`ne (?:dites|parlez|contactez|prevenez|informez|ecrivez|envoyez)(?:-)?(?: (?:pas|rien|jamais))(?: en)?${gap(2)} (?:a |avec )?(?:mon|ma|mes) ${FR_NEAR}`, String.raw`ne (?:rien|pas)(?: en)? (?:dire|parler|envoyer|ecrire) a (?:mon|ma|mes) ${FR_NEAR}`, String.raw`n'en parlez pas a (?:mon|ma|mes) ${FR_NEAR}`),
    re(String.raw`(?:mon|ma|mes) ${FR_NEAR} (?:ne|n'en) (?:doit|doivent|devrait)${gap(1)} (?:pas|rien)(?: le| en| l')?\s?(?:savoir|etre au courant|apprendre|voir)`, String.raw`(?:mon|ma|mes) ${FR_NEAR} (?:ne|n'en) (?:sait|savent)${gap(1)} rien`),
  ],
  reached: /(?<!\p{L})(?:appel\p{L}*|telephon\p{L}*|joign\p{L}*|joindre|contact\p{L}*|rappel\p{L}*)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:s'il vous plait|svp|veuillez|merci de|uniquement|seulement|appelez[- ]moi|rappelez[- ]moi|joignable|me joindre|m'appeler|contactez[- ]moi|ne m'appelez)(?!\p{L})/u,
  from: String.raw`(?:apres|a partir de|des|pas avant|de)`, until: String.raw`(?:avant|jusqu'a|pas apres)`, between: [String.raw`(?:entre|de)`, String.raw`(?:et|a|-|–)`],
  // "ne m'appelez qu'après 17 h": only then
  neg: /(?<!\p{L})(?:(?:pas|jamais)(?!\p{L})|(?:ne(?!\p{L})|n')(?![^,;]{0,200}(?<!\p{L})qu(?:e(?!\p{L})|')))/u,
  story: /^(?:pourquoi|quand|qui|comment|si|bien que|parce que)(?!\p{L})(?!.*(?:s'il vous plait|svp|veuillez))|(?<!\p{L})(?:personne ne|vous ne|ils ne|elle ne|il ne|vous m'avez|on m'a)(?!\p{L})/u,
  forGood: /(?<!\p{L})(?:jamais|plus|desormais|a l'avenir)(?!\p{L})/u,
}

// ---- Spanish
const ES_NEAR = String.raw`(?:mujer|esposa|esposo|marido|pareja|novia|novio|madre|padre|padres|hijo|hija|hijos|hermano|hermana|familia|jefe|jefa|vecinos?|casero|ex)`
const ES_WRITTEN = String.raw`(?:por escrito|por e-?mail|por correo(?: electronico)?|por mail|por sms|por whatsapp|por mensaje)`
const ES_TO = String.raw`(?:respond\p{L}*|contest\p{L}*|escrib\p{L}*|contact\p{L}*|comuni\p{L}*|inform\p{L}*|avis\p{L}*|respuesta)`
const ES: Wishes = {
  calls: re('(?:llame|llamen|llama)(?:me|nos)', '(?:me|nos) (?:puede|pueden|podria|podrian) llamar', '(?:puede|pueden) llamar(?:me|nos)?'),
  wants: /(?<!\p{L})(?:por favor|prefer\p{L}*|deseo|quiero|quisiera|me gustaria|ruego|pueden?|podrian?|(?:respondan?|contesten?|escriban?|contacten?|comuniquen?|informen?|avisen?)(?:me|nos)?)(?!\p{L})/u,
  not: [
    [re(String.raw`(?:no|nunca|jamas) (?:me |nos |vuelvan? a |deben? )?(?:llame|llamen|llames|llamarme|llamarnos|telefoneen?|llamar)(?! (?:la atencion|a esto|a eso))`, String.raw`${OWN}(?:sin|no mas|nada de) llamadas(?:,? (?:por favor|gracias))?${END}`, String.raw`(?:por favor,? )no llamar`), CALL],
    [re(String.raw`(?:no|nunca) (?:puedo|quiero|deseo|podemos|queremos) (?:hablar por telefono|recibir llamadas|contestar (?:el telefono|llamadas)|atender (?:el telefono|llamadas)|que me llamen|ser contactad[oa] por telefono|coger el telefono)`), CALL],
    [re(String.raw`soy${gap(2)} (?:sord[oa]|sordomud[oa]|mud[oa])`, String.raw`(?:oigo|escucho) (?:muy )?mal`), CALL],
    [re(String.raw`(?:solo|solamente|unicamente|exclusivamente) por (?:correo postal|carta)`), ONLY_POST, 'only'],
    [re(String.raw`(?:solo|solamente|unicamente|exclusivamente) por (?:e-?mail|correo electronico|mail|correo)`), ONLY_EMAIL, 'only'],
    [re(String.raw`${ES_TO}${gap(4)} ${ES_WRITTEN}`, String.raw`(?:solo |solamente |unicamente )?${ES_WRITTEN},? por favor`, String.raw`(?:solo|solamente|unicamente) ${ES_WRITTEN}`, String.raw`${ES_WRITTEN},? (?:y )?(?:no|en vez de|en lugar de) (?:por telefono|llamar\p{L}*)`), NO_VOICE, 'only'],
    [re(String.raw`no (?:me |nos )?(?:envien?|manden?|escriban?)${gap(2)} (?:sms|whatsapps?|mensajes de texto|por whatsapp)`, String.raw`${OWN}(?:sin|no mas|nada de) (?:sms|whatsapps?)${END}`, String.raw`no (?:tengo|uso|leo) (?:whatsapp|sms)`), TEXT],
    [re(String.raw`no (?:me |nos )?(?:envien?|manden?|escriban?|respondan?|contesten?)${gap(3)} (?:mas )?(?:e-?mails?|correos?(?: electronicos?)?|por correo(?: electronico)?|por e-?mail)`, String.raw`(?:no|nunca|casi nunca) (?:tengo|uso|leo|miro|reviso|abro)${gap(2)} (?:e-?mails?|correos?(?: electronicos?)?)(?! (?:de|que|con))`), EMAIL],
    [re(String.raw`(?:solo|solamente|unicamente|exclusivamente) por telefono`), ONLY_CALL, 'only'],
  ],
  notThere: [
    re(String.raw`no (?:me |nos |lo |la )?(?:escrib|envi|mand|llam|respond|contest|contact|remit)\p{L}*(?: mas| nada)?${gap(3)} (?:a|al|en) (?:mi (?:\p{L}+ )?(?:direccion|correo|numero)(?: \p{L}+)? )?(?:${HERE}|(?:esta|este) (?:direccion|correo|numero)(?: de correo| electronico)?)`, String.raw`(?:y )?no (?:a|al|en) (?:${HERE}|(?:esta|este) (?:direccion|correo|numero))`, String.raw`no (?:usen?|utilicen?)(?: mas)? (?:${HERE}|(?:esta|este) (?:direccion|correo|numero))`),
    re(String.raw`(?:esta|este|${HERE})(?: (?:direccion|correo|numero)(?: de correo| electronico)?)? ya no (?:es|esta|sirve|se usa|existe|funciona)${gap(1)}`, String.raw`ya no (?:uso|utilizo|leo|tengo(?: acceso a)?) (?:esta direccion|este correo|este numero|${HERE})`),
  ],
  secret: [
    re(String.raw`(?:es|sera|sea|debe ser|para dar)(?: un[ao])? (?:pequena |gran )?sorpresa(?: (?:para|a) (?:mi|mis|nuestr[oa]s?)|${END})`),
    re(String.raw`no (?:le |les )?(?:digan?|cuenten?|comenten?|mencionen?|escriban?|envien?|informen?|avisen?|contacten?)${gap(3)} (?:a |con )?(?:mi|mis) ${ES_NEAR}`, String.raw`(?:mi|mis) ${ES_NEAR} no (?:debe|deben|puede|pueden|tiene que|deberia)${gap(1)} (?:saber(?:lo)?|enterarse|ver(?:lo)?)(?! (?:como|donde|si|que))`, String.raw`(?:mi|mis) ${ES_NEAR} no (?:sabe|saben) nada`),
  ],
  reached: /(?<!\p{L})(?:llam\p{L}*|telefon\p{L}*|localiz\p{L}*|contact\p{L}*|disponible|encontrarme)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:por favor|solo|solamente|unicamente|llamenme|llameme|pueden? llamarme|estoy (?:disponible|en casa|libre)|localizarme|no me llamen?)(?!\p{L})/u,
  from: String.raw`(?:despues de|a partir de|desde|no antes de|tras)(?: las?)?`, until: String.raw`(?:antes de|hasta|no despues de)(?: las?)?`, between: [String.raw`(?:entre|de|desde)(?: las?)?`, String.raw`(?:y|a|hasta|-|–)(?: las?)?`],
  neg: /(?<!\p{L})(?:no|nunca|jamas)(?!\p{L})/u,
  story: /^(?:por que|cuando|quien|como|si|aunque|porque)(?!\p{L})(?!.*por favor)|(?<!\p{L})(?:nadie|ustedes no|ellos no|me han llamado|me llamaron|no me (?:han|ha))(?!\p{L})/u,
  forGood: /(?<!\p{L})(?:nunca|jamas|mas|ya no|en adelante|en el futuro)(?!\p{L})/u,
}

// ---- Italian
const IT_NEAR = String.raw`(?:moglie|marito|compagna|compagno|fidanzat[ao]|madre|padre|genitori|figli[oa]?|fratello|sorella|famiglia|capo|vicin[oi]|ex)`
const IT_WRITTEN = String.raw`(?:per iscritto|via e-?mail|per e-?mail|via mail|per mail|via sms|per sms|via whatsapp|su whatsapp|per messaggio)`
const IT_TO = String.raw`(?:rispond\p{L}*|scriv\p{L}*|contatt\p{L}*|comunic\p{L}*|inform\p{L}*|avvis\p{L}*|risposta)`
const IT: Wishes = {
  calls: re('(?:chiamate|richiamate)(?:mi|ci)', 'mi (?:chiami|richiami|chiamate|telefoni)', '(?:puo|potete) (?:chiamar|telefonar)(?:mi|ci|e)'),
  wants: /(?<!\p{L})(?:per favore|per cortesia|cortesemente|prefer\p{L}*|vorrei|desidero|chiedo|prego|puo|potete|potreste|potrebbe|(?:risponda|rispondete|scriva|scrivete|contatti|contattate|informi|avvisi)(?:mi|temi|ci)?|(?:rispondetemi|scrivetemi|contattatemi|mi risponda|mi scriva|mi contatti))(?!\p{L})/u,
  not: [
    [re(String.raw`(?:non|mai) (?:mi |ci )?(?:chiami|chiamate|chiamatemi|chiamarmi|chiamarci|chiamare|telefoni|telefonate|telefonatemi|telefonare|telefonarmi|richiamatemi|richiamarmi)(?:mi|ci)?`, String.raw`${OWN}(?:niente|nessuna|basta|no) (?:telefonate|chiamate)(?:,? (?:per favore|grazie|per cortesia))?${END}`), CALL],
    [re(String.raw`non (?:posso|voglio|desidero|possiamo|vorrei) (?:parlare al telefono|ricevere (?:telefonate|chiamate)|rispondere al telefono|essere chiamat[oa]|essere contattat[oa] (?:per telefono|telefonicamente))`), CALL],
    [re(String.raw`sono${gap(2)} (?:sord[oa]|sordomut[oa]|mut[oa]|non udente|ipoudente)`, String.raw`(?:sento|ci sento) (?:molto )?(?:male|poco)`), CALL],
    [re(String.raw`(?:solo|soltanto|esclusivamente|unicamente) (?:per|via) (?:posta|lettera|posta ordinaria)(?! elettronica)`), ONLY_POST, 'only'],
    [re(String.raw`(?:solo|soltanto|esclusivamente|unicamente) (?:per|via) (?:e-?mail|mail|posta elettronica)`), ONLY_EMAIL, 'only'],
    [re(String.raw`${IT_TO}${gap(4)} ${IT_WRITTEN}`, String.raw`(?:solo |soltanto |esclusivamente )?${IT_WRITTEN},? (?:per favore|per cortesia|grazie)`, String.raw`(?:solo|soltanto|esclusivamente) ${IT_WRITTEN}`, String.raw`${IT_WRITTEN},? (?:e )?(?:non|invece di|anziche) (?:per telefono|al telefono|telefon\p{L}*|chiam\p{L}*)`), NO_VOICE, 'only'],
    [re(String.raw`non (?:mi |ci )?(?:mand\p{L}+|invi\p{L}+|scriv\p{L}+)${gap(2)} (?:sms|messaggini|whatsapp|su whatsapp)`, String.raw`${OWN}(?:niente|no) (?:sms|whatsapp)(?:,? (?:per favore|grazie))?${END}`, String.raw`non (?:ho|uso|leggo) (?:whatsapp|gli sms|sms)`), TEXT],
    [re(String.raw`non (?:mi |ci )?(?:mand\p{L}+|invi\p{L}+|scriv\p{L}+|rispond\p{L}+)${gap(3)} (?:altre )?(?:e-?mail|mail|via e-?mail|per e-?mail)`, String.raw`${OWN}(?:niente|basta) (?:e-?mail|mail)(?:,? (?:per favore|grazie))?${END}`, String.raw`non (?:ho|uso|leggo|guardo|apro)(?: mai)?${gap(2)} (?:e-?mail|mail|posta elettronica)(?! (?:di|da|che|con|del|della|dal))`), EMAIL],
    [re(String.raw`(?:solo|soltanto|esclusivamente|unicamente) (?:per telefono|telefonicamente|al telefono)`), ONLY_CALL, 'only'],
  ],
  notThere: [
    re(String.raw`non (?:mi |ci |lo |la )?(?:scriv|mand|invi|sped|chiam|telefon|rispond|contatt)\p{L}*(?: piu| nulla| niente)?${gap(3)} (?:a|al|all'|su) ?(?:questo |mio |il mio )?(?:${HERE}|(?:indirizzo|numero)(?: e-?mail| mail)?(?= |[.,;!]|$))(?! di)`, String.raw`(?:e )?non (?:a|al|all'|su) ?(?:${HERE}|quest[oa']? ?(?:indirizzo|numero))`, String.raw`non (?:usi|usate|utilizzi|utilizzate)(?: piu)? (?:${HERE}|quest[oa']? ?(?:indirizzo|numero))`),
    re(String.raw`(?:quest[oa']? ?(?:indirizzo|numero)(?: e-?mail| mail)?|${HERE}) non (?:e|sara|viene) piu(?: valido| attivo| in uso| usato)?`, String.raw`non (?:uso|utilizzo|leggo|ho)(?: piu)(?: accesso a)? (?:quest[oa']? ?(?:indirizzo|numero)|${HERE})`),
  ],
  secret: [
    re(String.raw`(?:e|sara|sia|deve essere|dev'essere|deve restare|fare|come)(?: una)? (?:piccola |grande )?sorpresa(?: (?:per|a) (?:mia|mio|miei|mie|nostr\p{L})|${END})`),
    re(String.raw`non (?:lo |ne |gli |le )?(?:dica|dite|dire|parli|parlate|parlatene|scriva|scrivete|mandi|mandate|informi|informate|contatti|contattate)${gap(3)} (?:a |con |al |alla )?(?:mia|mio|miei|mie) ${IT_NEAR}`, String.raw`(?:mia|mio|i miei|miei) ${IT_NEAR} non (?:deve|devono|dovrebbe|puo)${gap(1)} (?:sapere|saperlo|saperne|vederlo|scoprirlo)(?! (?:come|dove|se|che))`, String.raw`(?:mia|mio|i miei|miei) ${IT_NEAR} non (?:ne )?(?:sa|sanno)(?: ancora)? (?:nulla|niente)`),
  ],
  reached: /(?<!\p{L})(?:chiam\p{L}*|telefon\p{L}*|raggiung\p{L}*|contatt\p{L}*|reperibile|disponibile|richiam\p{L}*)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:per favore|per cortesia|cortesemente|solo|soltanto|chiamatemi|mi chiami|mi chiamate|sono (?:reperibile|disponibile|raggiungibile|a casa|libero|libera)|potete chiamarmi|puo chiamarmi|raggiungermi|non mi chiam\p{L}+)(?!\p{L})/u,
  from: String.raw`(?:dopo|a partire dalle|dalle|non prima delle|dall')(?: le)?(?: ore)?`, until: String.raw`(?:prima delle|fino alle|entro le|non dopo le|prima)(?: le)?(?: ore)?`, between: [String.raw`(?:tra|fra|dalle)(?: le)?(?: ore)?`, String.raw`(?:e|alle|-|–)(?: le)?(?: ore)?`],
  neg: /(?<!\p{L})(?:mai|non(?![^,;]{0,200}(?<!\p{L})che(?!\p{L})))(?!\p{L})/u,
  story: /^(?:perche|quando|chi|come|se|anche se|sebbene)(?!\p{L})(?!.*per (?:favore|cortesia))|(?<!\p{L})(?:nessuno|voi non|mi avete chiamat|mi hanno chiamat|mi ha chiamat|non mi (?:avete|ha|hanno))/u,
  forGood: /(?<!\p{L})(?:mai|mai piu|non (?:\p{L}+ ){0,3}piu|d'ora in poi|in futuro)(?!\p{L})/u,
}

// ---- Dutch
const NL_NEAR = String.raw`(?:vrouw|man|echtgenote|echtgenoot|partner|vriendin|vriend|moeder|vader|ouders|zoon|dochter|kinderen|broer|zus|familie|baas|werkgever|buren|buurman|huisbaas|ex)`
const NL_WRITTEN = String.raw`(?:schriftelijk|per e-?mail|per mail|via e-?mail|via de mail|per sms|via whatsapp|per whatsapp|per bericht)`
const NL_TO = String.raw`(?:antwoord\p{L}*|schrijf\p{L}*|schrijven|contact|bereik\p{L}*|communic\p{L}*|reageer\p{L}*|reageren|laat (?:het )?(?:me|mij|ons) weten|informeer|reactie|antwoorden)`
const NL: Wishes = {
  calls: re('bel (?:me|mij|ons)', '(?:kunt u|u kunt) (?:me|mij|ons)(?: \\p{L}+){0,3} bellen', 'graag (?:even )?(?:terug)?gebeld'),
  wants: /(?<!\p{L})(?:graag|gelieve|alstublieft|aub|liever|voorkeur|wil|wens|verzoek|kunt u|kunnen jullie|(?:antwoord|schrijf|reageer|contacteer|informeer) (?:me|mij|ons)?|neem)(?!\p{L})/u,
  not: [
    [re(String.raw`(?:bel|belt|telefoneer) (?:u )?(?:me|mij|ons|hier|dit nummer|tel\d)?${gap(4)} (?:niet|nooit)(?: meer)?(?: op| terug)?${END}`, String.raw`(?:bel|belt) (?:me|mij|ons)${gap(3)} (?:niet|nooit)`, String.raw`(?:graag|gelieve|alstublieft|aub|verzoek\p{L}*)${gap(4)} niet(?: te| meer)?(?: te)? (?:bellen|telefoneren)`, String.raw`niet bellen(?:,? (?:alstublieft|aub|a\.u\.b\.|graag))?${END}`, String.raw`${OWN}geen (?:telefoontjes|telefoongesprekken|belletjes)(?:,? (?:alstublieft|aub|graag))?`), CALL],
    [re(String.raw`ik (?:kan|mag|wil|wens)${gap(3)} (?:niet|geen)${gap(2)} (?:telefoneren|gebeld worden|bellen|opnemen|telefoon opnemen|aan de telefoon|telefoontjes (?:aannemen|beantwoorden|ontvangen))`, String.raw`ik ben${gap(3)} niet (?:telefonisch )?bereikbaar(?: per telefoon)`), CALL],
    [re(String.raw`ik ben${gap(2)} (?:doof|slechthorend|stom)`, String.raw`ik hoor (?:heel )?slecht`), CALL],
    [re(String.raw`(?:alleen|uitsluitend|enkel) per (?:post|brief)`), ONLY_POST, 'only'],
    [re(String.raw`(?:alleen|uitsluitend|enkel) (?:per|via) (?:e-?mail|mail|de mail)`), ONLY_EMAIL, 'only'],
    [re(String.raw`${NL_TO}${gap(4)} ${NL_WRITTEN}`, String.raw`(?:graag|alleen|uitsluitend|liever)${gap(1)} ${NL_WRITTEN}${gap(4)} (?:${NL_TO}|contact)`, String.raw`(?:graag|liever|uitsluitend) ${NL_WRITTEN}${END}`, String.raw`${NL_WRITTEN},? (?:en )?(?:niet|in plaats van) (?:telefonisch|per telefoon|te bellen|bellen)`), NO_VOICE, 'only'],
    [re(String.raw`(?:stuur|stuurt)(?: u)? (?:me|mij|ons)?${gap(3)} geen${gap(1)} (?:sms(?:'?jes)?|smsen|whatsapp\p{L}*|appjes)`, String.raw`${OWN}geen (?:sms(?:'?jes)?|whatsapp(?:jes|berichten)?|appjes)(?:,? (?:alstublieft|aub|graag|meer))?${END}`, String.raw`ik (?:heb|gebruik) geen (?:whatsapp|sms)`), TEXT],
    [re(String.raw`(?:stuur|stuurt|schrijf)(?: u)? (?:me|mij|ons)?${gap(3)} geen${gap(1)} (?:e-?mails?|mails?)`, String.raw`${OWN}geen (?:e-?mails?|mails)(?:,? (?:alstublieft|aub|graag|meer))?${END}`, String.raw`ik (?:heb|gebruik|lees|open|bekijk)${gap(3)} (?:geen|nooit|zelden|niet)(?: mijn)? (?:e-?mails?|mails?)(?! (?:van|met|over|ontvangen|gekregen|gezien|gevonden))`), EMAIL],
    [re(String.raw`(?:alleen|uitsluitend|enkel) (?:telefonisch|per telefoon|via de telefoon)`), ONLY_CALL, 'only'],
  ],
  notThere: [
    re(String.raw`(?:niet|niets|nooit)(?: meer)?${gap(2)} (?:naar|op|aan|via) (?:mijn (?:\p{L}+ )?(?:e-?mailadres|adres|nummer) )?(?:${HERE}|dit (?:e-?mail|mail|telefoon)?(?:adres|nummer))`, String.raw`gebruik${gap(2)} (?:dit (?:e-?mail|mail|telefoon)?(?:adres|nummer)|${HERE}) niet(?: meer)?`),
    re(String.raw`(?:dit|${HERE})(?: (?:e-?mail|mail|telefoon)?(?:adres|nummer))? (?:is|wordt|gebruik ik|lees ik)(?: binnenkort)? niet (?:meer|langer)(?: in gebruik| geldig| gebruikt| gelezen| actief)?`),
  ],
  secret: [
    re(String.raw`(?:is|wordt|moet|blijft|als|zijn)${gap(3)} (?:een )?(?:kleine |grote )?verrassing(?: (?:voor|zijn|blijven|worden)|${END})`),
    re(String.raw`(?:vertel|zeg|stuur|schrijf|informeer)${gap(3)} (?:tegen |aan |naar )?(?:mijn|onze) ${NL_NEAR}${gap(3)} (?:niets|niet)`, String.raw`(?:niets|niet)${gap(3)} (?:tegen|aan|naar|met) (?:mijn|onze) ${NL_NEAR}`, String.raw`(?:mijn|onze) ${NL_NEAR} (?:mag|mogen|moet|hoeft)${gap(2)} (?:niets|niet) (?:weten|te weten komen|horen|zien)`, String.raw`(?:mijn|onze) ${NL_NEAR} (?:weet|weten)${gap(2)} (?:niets|van niets)${END}`),
  ],
  reached: /(?<!\p{L})(?:bel|belt|bellen|gebeld|bereik\p{L}*|telefon\p{L}*|contact)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:graag|gelieve|alstublieft|aub|alleen|pas|bel me|bel mij|bel ons|kunt u (?:me|mij)|ik ben (?:\p{L}+ )?bereikbaar|bereikbaar|te bereiken)(?!\p{L})/u,
  from: String.raw`(?:(?:pas )?na|(?:pas )?vanaf|niet voor|van)`, until: String.raw`(?:voor|tot|niet na)`, between: [String.raw`(?:tussen|van)`, String.raw`(?:en|tot|-|–)`],
  neg: /(?<!\p{L})(?:niet|nooit|geen)(?!\p{L})/u,
  story: /^(?:waarom|wanneer|wie|hoe|als|hoewel|omdat)(?!\p{L})(?!.*(?<!\p{L})(?:graag|alstublieft|aub)(?!\p{L}))|(?<!\p{L})(?:niemand|u heeft|u hebt|heeft me|hebben me|ben ik gebeld|u belt)(?!\p{L})/u,
  forGood: /(?<!\p{L})(?:nooit|nooit meer|niets? meer|voortaan|in de toekomst)(?!\p{L})/u,
}

// ---- Portuguese
const PT_NEAR = String.raw`(?:mulher|esposa|esposo|marido|companheir[ao]|namorad[ao]|mae|pai|pais|filh[oa]s?|irmao|irma|familia|chefe|patrao|vizinhos?|senhorio|ex)`
const PT_WRITTEN = String.raw`(?:por escrito|por e-?mail|por mail|por correio eletronico|por sms|por whatsapp|pelo whatsapp|por mensagem)`
const PT_TO = String.raw`(?:respond\p{L}*|escrev\p{L}*|contact\p{L}*|contat\p{L}*|comuni\p{L}*|inform\p{L}*|avis\p{L}*|resposta)`
const PT: Wishes = {
  calls: re('(?:ligue|liguem|telefone|telefonem)-(?:me|nos)', '(?:me|nos) (?:ligue|liguem)', '(?:pode|podem) ligar(?:-me)?'),
  wants: /(?<!\p{L})(?:por favor|se faz favor|prefir\p{L}*|desejo|quero|queria|gostaria|peco|podem?|poderiam?|(?:respondam?|escrevam?|contactem?|contatem?|comuniquem?|informem?|avisem?)(?:-me|-nos)?)(?!\p{L})/u,
  not: [
    [re(String.raw`(?:nao|nunca)(?: mais)?(?: me| nos| voltem? a)? (?:ligue|liguem|ligues|ligar|telefone|telefonem|telefonar|ligar-me|telefonar-me)(?:-me|-nos)?(?: mais)?(?! (?:o|a|os|as) )`, String.raw`${OWN}(?:sem|nada de|nenhuma) (?:chamadas|ligacoes|telefonemas)(?:,? (?:por favor|obrigad[oa]))?${END}`), CALL],
    [re(String.raw`nao (?:posso|quero|desejo|podemos|consigo) (?:falar (?:ao|pelo) telefone|receber (?:chamadas|ligacoes)|atender (?:o telefone|chamadas|ligacoes|telefonemas)|ser contactad[oa] por telefone)`), CALL],
    [re(String.raw`sou${gap(2)} (?:surd[oa]|surd[oa]-mud[oa]|mud[oa])`, String.raw`(?:ouco|escuto) (?:muito )?mal`), CALL],
    [re(String.raw`(?:so|somente|apenas|unicamente|exclusivamente) (?:por|pelo) (?:correio|carta|correios)(?! eletronico)`), ONLY_POST, 'only'],
    [re(String.raw`(?:so|somente|apenas|unicamente|exclusivamente) por (?:e-?mail|mail|correio eletronico)`), ONLY_EMAIL, 'only'],
    [re(String.raw`${PT_TO}(?:-me|-nos)?${gap(4)} ${PT_WRITTEN}`, String.raw`(?:so |somente |apenas )?${PT_WRITTEN},? (?:por favor|se faz favor)`, String.raw`(?:so|somente|apenas) ${PT_WRITTEN}`, String.raw`${PT_WRITTEN},? (?:e )?(?:nao|em vez de) (?:por telefone|pelo telefone|telefon\p{L}*|lig\p{L}*)`), NO_VOICE, 'only'],
    [re(String.raw`nao (?:me |nos )?(?:envi\p{L}+|mand\p{L}+|escrev\p{L}+)${gap(2)} (?:sms|mensagens de texto|whatsapp|pelo whatsapp)`, String.raw`${OWN}(?:sem|nada de) (?:sms|whatsapp)${END}`, String.raw`nao (?:tenho|uso|leio) (?:whatsapp|sms)`), TEXT],
    [re(String.raw`nao (?:me |nos )?(?:envi\p{L}+|mand\p{L}+|escrev\p{L}+|respond\p{L}+)${gap(3)} (?:mais )?(?:e-?mails?|mails?|por e-?mail)`, String.raw`(?:nao|nunca|quase nunca) (?:tenho|uso|leio|vejo|abro|consulto)${gap(2)} (?:e-?mails?|correio eletronico)(?! (?:de|do|da|que|com))`), EMAIL],
    [re(String.raw`(?:so|somente|apenas|unicamente|exclusivamente) (?:por|pelo) telefone`), ONLY_CALL, 'only'],
  ],
  notThere: [
    re(String.raw`nao (?:me |nos |o |a )?(?:escrev|envi|mand|lig|telefon|respond|contact|contat)\p{L}*(?:-me)?(?: mais| nada)?${gap(3)} (?:para|a|ao|em|neste|nesta|no) (?:o meu |a minha )?(?:${HERE}|(?:este|esta|deste)? ?(?:endereco|numero|e-?mail)(?= |[.,;!]|$))(?! (?:de|do|da) )`, String.raw`(?:e )?nao (?:para|a|ao) (?:${HERE}|(?:este|esta) (?:endereco|numero|e-?mail))`, String.raw`nao (?:use|usem|utilizem?)(?: mais)? (?:${HERE}|(?:este|esta) (?:endereco|numero|e-?mail))`),
    re(String.raw`(?:este|esta|${HERE})(?: (?:endereco|numero|e-?mail)(?: de e-?mail)?)? ja nao (?:e|esta|existe|funciona)${gap(1)}`, String.raw`(?:ja nao|nao) (?:uso|utilizo|leio|tenho(?: acesso a)?) (?:mais )?(?:este endereco|este numero|este e-?mail|${HERE})(?: mais)?`),
  ],
  secret: [
    re(String.raw`(?:e|sera|seja|deve ser|fazer|como)(?: uma)? (?:pequena |grande )?surpresa(?: (?:para|a) (?:o meu|a minha|os meus|as minhas|meu|minha|meus)|${END})`),
    re(String.raw`nao (?:lhe |lhes )?(?:diga|digam|conte|contem|fale|falem|escreva|escrevam|envie|enviem|informe|informem|avise|avisem|contacte|contactem)(?:-lhe)?${gap(3)} (?:a |ao |com |para )?(?:o |a |os |as )?(?:meu|minha|meus|minhas) ${PT_NEAR}`, String.raw`(?:meu|minha|meus) ${PT_NEAR} nao (?:pode|podem|deve|devem)${gap(1)} (?:saber|descobrir|ver)(?! (?:como|onde|se|que))`, String.raw`(?:meu|minha|meus) ${PT_NEAR} nao (?:sabe|sabem)(?: de)? nada`),
  ],
  reached: /(?<!\p{L})(?:lig(?:ue|uem|ar|uem-me|ue-me|ar-me)|telefon\p{L}*|contact\p{L}*|contat\p{L}*|disponivel|contactavel)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:por favor|se faz favor|so|somente|apenas|ligue-me|liguem-me|me ligue|me liguem|podem? ligar|estou (?:disponivel|em casa|livre|contactavel)|nao me liguem?)(?!\p{L})/u,
  from: String.raw`(?:depois d?as|apos as|a partir das|nao antes das|depois de)`, until: String.raw`(?:antes das|ate as|nao depois das)`, between: [String.raw`(?:entre as|das|entre)`, String.raw`(?:e as|as|e|-|–)`],
  neg: /(?<!\p{L})(?:nao|nunca)(?!\p{L})/u,
  story: /^(?:porque|por que|quando|quem|como|se|embora)(?!\p{L})(?!.*por favor)|(?<!\p{L})(?:ninguem|voces nao|eles nao|me ligaram|ligaram-me|nao me (?:ligaram|ligou))(?!\p{L})/u,
  forGood: /(?<!\p{L})(?:nunca|mais|ja nao|no futuro|a partir de agora)(?!\p{L})/u,
}

// ---- Polish
const PL_NEAR = String.raw`(?:zon[aeyi]\p{L}*|mez\p{L}*|partner\p{L}*|dziewczyn\p{L}*|chlopak\p{L}*|matk\p{L}*|mam\p{L}{1,2}|ojc\p{L}*|ojciec|tat\p{L}{1,3}|rodzic\p{L}*|syn\p{L}*|cork\p{L}*|dziec\p{L}*|brat\p{L}*|siostr\p{L}*|rodzin\p{L}*|szef\p{L}*|sasiad\p{L}*)`
const PL_WRITTEN = String.raw`(?:na pismie|pisemnie|mailowo|mailem|e-?mailem|przez e-?mail|droga mailowa|sms-?em|przez whatsapp|na whatsapp\p{L}*)`
const PL_TO = String.raw`(?:odpowie\p{L}*|odpisa\p{L}*|odpisz\p{L}*|pisa\p{L}*|pisz\p{L}*|napisa\p{L}*|kontakt\p{L}*|skontakt\p{L}*|inform\p{L}*|poinform\p{L}*)`
const PL: Wishes = {
  calls: re('prosze o (?:telefon|kontakt telefoniczny)', 'prosze (?:do mnie )?(?:zadzwonic|dzwonic|oddzwonic)', 'mozna (?:do mnie )?dzwonic'),
  wants: /(?<!\p{L})(?:prosze|prosimy|wole|wolimy|wolalbym|wolalabym|chce|chcialbym|chcialabym|czy (?:moga|mozecie))(?!\p{L})/u,
  not: [
    [re(String.raw`(?:prosze|bardzo prosze|prosimy)${gap(4)} nie (?:dzwonic|telefonowac|oddzwaniac|dzwonienie)`, String.raw`(?:nie dzwoncie|nie dzwon|niech (?:pan|pani|panstwo|nikt) (?:do mnie )?nie dzwoni\p{L}*)`, String.raw`${OWN}(?:bez|zadnych) (?:telefonow|polaczen|rozmow telefonicznych)(?:,? prosze)?`, String.raw`prosze (?:o )?niedzwonienie`), CALL],
    [re(String.raw`nie (?:moge|chce|zycze sobie|mozemy|chcemy)${gap(2)} (?:rozmawiac (?:przez|telefonicznie)|odbierac(?: telefonow| telefonu| polaczen)?|telefonow|rozmow telefonicznych|kontaktu telefonicznego)`), CALL],
    [re(String.raw`jestem${gap(2)} (?:glucha?|gluchy|nieslyszac[ya]|niedoslyszac[ya]|slaboslyszac[ya]|niemy|niema)`, String.raw`(?:zle|slabo) slysze`), CALL],
    [re(String.raw`(?:tylko|wylacznie|jedynie) (?:poczta tradycyjna|listownie|listem)`), ONLY_POST, 'only'],
    [re(String.raw`(?:tylko|wylacznie|jedynie) (?:mailowo|mailem|e-?mailem|przez e-?mail|droga mailowa)`), ONLY_EMAIL, 'only'],
    [re(String.raw`${PL_TO}${gap(4)} ${PL_WRITTEN}`, String.raw`(?:prosze|tylko|wylacznie)${gap(3)} ${PL_WRITTEN}`, String.raw`${PL_WRITTEN},? (?:a )?(?:nie|zamiast) (?:telefonicznie|przez telefon|dzwonic|telefonu)`), NO_VOICE, 'only'],
    [re(String.raw`(?:prosze )?nie (?:wysylac|wysylajcie|wysylaj|przysylac|pisac)${gap(2)} (?:sms-?ow|wiadomosci sms|na whatsapp\p{L}*)`, String.raw`${OWN}(?:bez|zadnych) sms-?ow`, String.raw`nie (?:mam|uzywam) whatsapp\p{L}*`), TEXT],
    [re(String.raw`(?:prosze )?nie (?:wysylac|wysylajcie|wysylaj|przysylac|pisac)${gap(2)} (?:e-?maili|maili|mailowo|mailem|wiadomosci e-?mail)`, String.raw`nie (?:mam|uzywam|czytam|sprawdzam)${gap(2)} (?:e-?maili|maili|e-?maila|maila|poczty)(?! (?:od|z|ktor\p{L}*))`), EMAIL],
    [re(String.raw`(?:tylko|wylacznie|jedynie) (?:telefonicznie|przez telefon)`), ONLY_CALL, 'only'],
  ],
  notThere: [
    re(String.raw`nie (?:pisac|wysylac|piszcie|wysylajcie|dzwonic|uzywac|przysylac|kierowac)(?: juz| wiecej| nic| niczego)?${gap(3)} (?:na|pod) (?:moj (?:\p{L}+ )?(?:adres|numer) )?(?:${HERE}|ten (?:adres|numer))`, String.raw`(?:a )?nie (?:na|pod) (?:${HERE}|ten (?:adres|numer))`, String.raw`nie uzywac${gap(1)} (?:tego (?:adresu|numeru)|${HERE})`),
    re(String.raw`(?:ten (?:adres|numer)|${HERE})(?: \p{L}+)? (?:jest )?(?:juz )?nie(?:aktualny|aktywny|czynny| dziala| jest juz)`, String.raw`nie (?:uzywam|korzystam|czytam|mam)(?: juz)?(?: z| dostepu do)? (?:tego (?:adresu|numeru)|${HERE})`),
  ],
  secret: [
    re(String.raw`(?:to|jest|bedzie|ma byc|jako|byla)(?: \p{L}+)? niespodziank[aeiy]?(?: dla|${END})`),
    re(String.raw`nie (?:mowic|mowcie|informowac|informujcie|pisac|wysylac|kontaktowac sie)${gap(3)} (?:do |z )?(?:moj\p{L}{1,4}|nasz\p{L}{1,4}) ${PL_NEAR}`, String.raw`(?:moj\p{L}?|moja|moi) ${PL_NEAR} nie (?:moze|moga|powinn?\p{L}*)${gap(2)} (?:wiedziec|dowiedziec|zobaczyc)`, String.raw`(?:moj\p{L}?|moja|moi) ${PL_NEAR} (?:o tym )?(?:nic )?nie (?:wie|wiedza)(?: o tym| nic|(?=\s*(?:$|[.!])))`),
  ],
  reached: /(?<!\p{L})(?:dzwoni\p{L}*|zadzwoni\p{L}*|oddzwoni\p{L}*|telefon\p{L}*|kontakt\p{L}*|dostepn\p{L}*|zlapac)(?!\p{L})/u,
  asks: /(?<!\p{L})(?:prosze|prosimy|tylko|dopiero|jestem (?:dostepn\p{L}*|w domu|osiagaln\p{L}*)|mozna (?:do mnie )?dzwonic|nie dzwon\p{L}*)(?!\p{L})/u,
  from: String.raw`(?:(?:dopiero |tylko )?po|od|nie przed|nie wczesniej niz o)(?: godz\p{L}*\.?)?`, until: String.raw`(?:przed|do|nie po)(?: godz\p{L}*\.?)?`, between: [String.raw`(?:miedzy|pomiedzy|od|w godzinach)(?: godz\p{L}*\.?)?`, String.raw`(?:a|do|-|–)(?: godz\p{L}*\.?)?`],
  neg: /(?<!\p{L})nie(?!\p{L})/u,
  story: /^(?:dlaczego|czemu|kiedy|kto|jak|jesli|jezeli|gdy|chociaz)(?!\p{L})(?!.*prosze)|(?<!\p{L})(?:nikt|panstwo nie|dzwoniliscie|dzwonil|dzwonila|dzwonili)(?!\p{L})/u,
  forGood: /(?<!\p{L})(?:nigdy|wiecej|juz nie|w przyszlosci|odtad)(?!\p{L})/u,
}

export const LANGUAGES_OF_WISHES: readonly Wishes[] = [EN, DE, FR, ES, IT, NL, PT, PL]
/** A call is spoken of. */
export const VOICE = /phone|(?<!so-?)(?<!\p{L})call|(?<!\p{L})ring(?!\p{L})|telef|anruf|(?<!\p{L})ruf|appel|llam|chiam|(?<!\p{L})(?:ge)?bel(?:len|t|d)?(?!\p{L})|(?<!\p{L})lig(?:ar|ue)|dzwon/u
/** About being reached, and not about what comes by post: "invoices only by letter, please". */
export const ANSWERS = /contact|reach|answer|repl|respond|writ|kontakt|antwort|schreib|erreich|meld|repond|ecri|joindre|contest|escrib|contatt|rispond|scriv|antwoord|schrijf|reageer|escrev|odpow|pisa|pisz/u
/** One way in the place of another. */
export const INSTEAD = /(?<!\p{L})(?:instead|rather than|statt|anstatt|plutot|au lieu|en vez|en lugar|invece|anziche|in plaats|em vez|zamiast)(?!\p{L})/u
/** Where a parcel goes, and no mail. */
export const PARCEL = /deliver|ship|parcel|package|courier|goods|liefer|paket|versand|zustell|zugestellt|livr|colis|entreg|paquete|consegn|pacco|spedi|bezorg|pakket|lever|encomenda|dostar|dostaw|paczk|przesyl/u
/** What can be sent to an address of an email. */
const WRITTEN_THING = String.raw`(?:e-?mail|mail|letter|lettr|lettera|brief|messag|nachricht|mensaj|mensag|bericht|wiadomo|text|sms|repl|answer|antwort|respon|repons|rispost|respuest|respost|odpow|invoice|bill|rechnung|factu|fattur|faktur|rachun|remind|mahnung|newsletter|advert|werbung|courri|corre|cart[ao](?!n)|post|poczt|confirm|bestatig|document|dokument|unterlag|contract|vertrag|offer|offert|angebot|quote|inform|code|link|passwor|receipt|quittung|attach|report|file|datei|dat[ae]n?(?!\p{L})|data)`
/** "Do not send the lamp to this address": a thing goes to a house, and a letter to a mailbox. */
export const A_THING = new RegExp(String.raw`(?<!\p{L})(?:send|bring|schick|envoy|envi|mand|invi|stur|stuur|wysyl)\p{L}*(?: (?:sie|me|us|mir|uns|moi|nous|pas|mij|ons|nie|niet))* (?:the|my|our|an?|die|das|den|meine[ns]?|unsere[ns]?|le|la|les|ma|mon|mes|el|los|las|mis?|il|lo|gli|i|mio|mia|de|het|mijn|o|os|as|meu|minha|moj\p{L}*) (?!(?:\p{L}+ )?${WRITTEN_THING})\p{L}`, 'u')
/** What somebody does with an address of an email or a number. */
export const USES = /writ|send|sent|mail|call|phone|text|contact|reply|answer|reach|use|schreib|schick|send|ruf|kontakt|antwort|nutz|verwend|ecri|envoy|repond|appel|contact|utilis|escrib|envi|mand|llam|respond|contest|uso|usen|utiliz|scriv|invi|chiam|telefon|rispond|stuur|sturen|schrijf|schrijv|bel|antwoord|gebruik|escrev|lig|pisa|pisz|wysyl|dzwon|uzyw|kierow/u
/** Without any of these a text says nothing of it, and nobody reads it sentence by sentence. */
export const NEAR_WISH = /@|surd|call|phone|ring|deaf|hear|mute|writing|letter|mail|post|text|sms|whatsapp|addr|tel\d|number|surpris|ruf|telef|gehorl|taub|stumm|horig|schriftlich|brief|nummer|uberrasch|ueberrasch|appel|teleph|sourd|muet|entend|ecrit|courri|numero|llam|sord|mud[oa]|escrito|correo|carta|direcc|sorpres|chiam|iscritto|letter|indirizz|(?<!\p{L})(?:ge)?bel|doof|horend|schriftelijk|adres|verrass|(?<!\p{L})lig|endereco|dzwon|gluch|slysz|pism|pisem|niespodz|numer|whats|reach|contact|available|erreich|joign|disponi|reperibi|raggiung|bereik|dostepn|osiagal|(?<!\p{L})(?:wife|husband|partner|mother|father|parents|son|daughter|children|boss|employer|frau|mann|mutter|vater|eltern|sohn|tochter|kindern?|chefi?n?|arbeitgeber|femme|mari|mere|pere|enfants|patron|mujer|esposa|marido|madre|padres?|hijos?|hijas?|jefe|moglie|marito|genitori|figli[oa]?|capo|vrouw|man|moeder|vader|ouders|zoon|dochter|kinderen|baas|mulher|mae|pai|filh[oa]s?|chefe|zon\p{L}{1,3}|mez\p{L}{1,4}|mam\p{L}{1,2}|rodzic\p{L}*|szef\p{L}*)(?!\p{L})/u
