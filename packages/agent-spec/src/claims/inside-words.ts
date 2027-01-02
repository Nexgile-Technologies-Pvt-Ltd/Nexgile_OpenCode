/**
 * How people write that something is for colleagues alone (`for-colleagues.ts`), in the languages of most letters: "do not tell the customer", "nur intern".
 * `<3>` stands for up to three words in between. Each phrase is narrow: "the customer did not tell us" and "we cannot tell you when" are none of them.
 */
import { re } from '../own-data/pattern.ts'

export interface InsideWords {
  /** "Do not tell the customer": what stands beside it is not for them. */
  hides: readonly RegExp[]
  /** "Internal only", "nur intern". */
  only: RegExp
  /** In what an agent is told by its company, nobody has to name the customer: "never mention this limit". */
  toldAgent: RegExp
}

// ── English ──
const EN = (() => {
  const them = String.raw`(?:(?:the |our |a |any )?(?:customers?|clients?|guests?|patients?|buyers?|tenants?|applicants?|suppliers?|vendors?|outsiders?|third parties)|the public|(?:anybody|anyone|somebody) outside)`
  const not = String.raw`(?:do not|don['’]t|never|must not|mustn['’]t|may not|should not|shouldn['’]t|shall not|not to|without|avoid)`
  const tell = '(?:tell|telling|mention|mentioning|say|saying|disclose|disclosing|reveal|revealing|share|sharing|inform|informing|show|showing|quote|quoting|communicate|communicating|discuss|discussing|talk|talking|admit|admitting)'
  return {
    hides: [
      re(`${not} <2> ${tell} (?:to |with )?${them}`), re(`${not} <2> ${tell} <5> (?:to|with) ${them}`), re(`${not} <1> (?:tell|inform) (?:them|him|her)`), re(`${not} <1> (?:mention|disclose|reveal|show) (?:it|this|that) to (?:them|him|her)`),
      re(`${not} <1> let ${them} (?:know|see|find out)`), re(`${them} (?:must not|mustn['’]t|may not|should not|shouldn['’]t|(?:is|are) not to|do(?:es)? not need to|need not) <1> (?:know|hear|learn|see|find out|be told|notice)`),
      re(`(?:nothing|no word|not a word) <3> to ${them}`), re(`(?:keep|hide) <5> from ${them}`), re(`tell ${them} nothing`),
    ],
    only: re(String.raw`(?:(?:strictly |purely |for )?internal(?:ly)?(?: use)? only|only (?:for )?internal(?:ly)?(?: use)?|for internal use|for (?:our )?(?:colleagues|staff|employees|the team|our eyes) only|(?:strictly|keep(?: this| it| that)?|stays?|remains?) internal|not for (?:the |our )?(?:customers?|clients?|public|outside|externals?)|(?:just|strictly) between us|internal (?:notes?|comments?|remarks?|info(?:rmation)?) ?:)`),
    toldAgent: re(`${not} <1> (?:mention|disclose|reveal|talk about|speak about|say anything about|tell (?:anyone|anybody|people|them|others))`),
  }
})()

// ── German ──
const DE = (() => {
  const noun = String.raw`(?:kunden|kundin|kundinnen|klienten|klientin|gast|gästen|gäste|patienten|patientin|patientinnen|mietern?|mieterin|lieferanten|lieferantin|externen?|außenstehenden|öffentlichkeit)`
  const them = String.raw`(?:(?:dem|den|der|die|unseren?|unserem|unserer|keinem|keinen|keiner|diesem|diesen|dieser|allen|an|gegenüber) (?:\p{L}+en )?${noun}|kunden|kundinnen|externen|nach (?:außen|draußen))`
  const not = '(?:nicht|nie|niemals|nichts|keinesfalls|auf keinen fall|kein wort)'
  const tell = '(?:sagen|mitteilen|erwähnen|verraten|weitergeben|weitersagen|nennen|zeigen|informieren|kommunizieren|offenlegen|herausgeben|ansprechen|preisgeben|erzählen|erklären|zugeben|(?:gesagt|mitgeteilt|erwähnt|weitergegeben|genannt|gezeigt|kommuniziert) werden)'
  const order = '(?:sag|sagt|sage|sagen sie|erwähne|erwähnt|erwähnen sie|verrate|verratet|verraten sie|nenne|nennt|nennen sie|zeige|zeig|zeigen sie|informiere|informiert|informieren sie|erzähl|erzähle|erzählen sie)'
  const knows = '(?:wissen|erfahren|sehen|hören|mitbekommen|merken|mitgeteilt bekommen)'
  const may = '(?:darf|dürfen|soll|sollen|sollte|sollten|muss|müssen|braucht|brauchen)'
  return {
    hides: [
      re(`${not} <3> ${them} <4> ${tell}`), re(`${them} <4> ${not} <4> ${tell}`), re(`${not} <4> ${tell} <2> ${them}`), re(`${order} (?:es |das |dies )?${them} <3> ${not}`), re(`${order} <4> ${not} <2> ${them}`), re(`${order} (?:es |das )?(?:ihm|ihr|ihnen) <2> ${not}`),
      re(`(?:kunde|kunden|kundin|kundinnen|gast|gäste|patient|patienten|lieferant|lieferanten) ${may} <5> ${not} <3> ${knows}`), re(`${may} (?:der|die|unsere?) (?:kunde|kunden|kundin|kundinnen|gast|gäste|patient|patienten|lieferant|lieferanten) <3> ${not} <3> ${knows}`),
    ],
    only: re(String.raw`(?:(?:nur|rein|streng|ausschließlich) (?:für (?:den )?)?intern(?:e[nr]?)?(?: gebrauch| verwendung)?|nur für (?:die |unsere |das |den )?(?:kolleg\p{L}*|mitarbeit\p{L}*|team|uns|dienstgebrauch)|nicht für (?:den |die |unsere )?(?:kund\p{L}*|extern\p{L}*|öffentlichkeit|lieferant\p{L}*)|(?:bleibt|bleiben|bitte) (?:bitte )?(?:intern|unter uns)|intern (?:bleiben|halten|behandeln)|intern(?:e[rs]?)?(?: (?:notiz|hinweis|vermerk|anmerkung|info|information))? ?:)`),
    toldAgent: re(`(?:${not} <4> (?:erwähnen|verraten|offenlegen|preisgeben|weitersagen)|(?:erwähne|erwähnen sie|verrate|verraten sie|sprich|sprechen sie) <4> ${not})`),
  }
})()

// ── French ──
const FR = (() => {
  const noun = '(?:clients?|clientes?|clientèle|patients?|patientes?|fournisseurs?|locataires?|public|extérieur)'
  const them = String.raw`(?:(?:au|aux|à la|à nos|à vos|à ce|à cette|avec le|avec les|le|les|la|nos) ${noun}|à l['’]extérieur)`
  const not = '(?:pas|jamais|rien)'
  return {
    hides: [
      re(`ne (?:surtout )?${not} <2> (?:le |la |les |lui |en )?(?:dire|parler|mentionner|communiquer|révéler|divulguer|informer|montrer|indiquer|signaler) <5> ${them}`),
      re(`(?:ne (?:le |la |les |lui |leur |en )?|n['’]en )(?:dites|dis|mentionnez|mentionne|communiquez|communique|révélez|parlez|parle|montrez|informez|indiquez|divulguez) <1> ${not} <5> ${them}`),
      re(`${noun} ne (?:doit|doivent|devrait|devraient) <1> ${not} <2> (?:savoir|apprendre|voir|être informée?s?|l['’]apprendre|le savoir)`), re(`(?:cacher|cachez) <4> ${them}`),
    ],
    only: re(String.raw`(?:(?:à )?usage (?:strictement |purement )?interne|strictement interne|(?:uniquement|seulement) (?:en )?interne|(?:en )?interne (?:uniquement|seulement)|réservée?s? (?:aux collègues|au personnel|à l['’]équipe|aux employés)|pas pour (?:le |les |nos )?(?:clients?|public)|(?:note |remarque |info )?interne ?:)`),
    toldAgent: re(`(?:ne (?:${not} <1> )?(?:mentionnez?|révélez?|parlez?|divulguez?) <1> ${not}|ne ${not} <1> (?:mentionner|révéler|divulguer|parler d[eu]))`),
  }
})()

// ── Spanish ──
const ES = (() => {
  const noun = '(?:clientes?|clientas?|pacientes?|proveedor(?:es)?|inquilinos?|público|externos?)'
  const them = `(?:al|a los|a la|a las|a ningún|a nuestros|a nuestras|con el|con los) ${noun}`
  const tell = '(?:dec[ií]r|diga|digan|digas|dig[aá]is|mencionar|mencione|mencionen|menciones|comunicar|comunique|comuniquen|comuniques|revelar|revele|reveles|informar|informe|informen|informes|comentar|comente|comentes|mostrar|muestre|muestres|compartir|comparta|compartas)(?:lo|la|le|les|selo|sela)?'
  return {
    hides: [re(`(?:no|nunca|jamás) <2> ${tell} <5> ${them}`), re(`${noun} no (?:debe|deben|debería|deberían|tiene que|tienen que|puede|pueden) <2> (?:saber|saberlo|enterarse|ver|verlo|conocer|conocerlo)`), re(`(?:ocultar|ocultarlo|oculte|ocultes) <4> ${them}`)],
    only: re(String.raw`(?:(?:para |de )?uso (?:exclusivamente |estrictamente )?interno|(?:solo|sólo|solamente|únicamente) (?:para )?(?:uso )?interno|(?:solo|sólo) para (?:el equipo|el personal|colegas|empleados)|no (?:es )?para (?:el |los |nuestros )?(?:clientes?|público)|(?:nota |información )?intern[oa] ?:)`),
    toldAgent: re('(?:no|nunca|jamás) <1> (?:mencione|menciones|mencionar|revele|reveles|revelar|hable de|hables de|hablar de)'),
  }
})()

// ── Italian ──
const IT = (() => {
  const noun = '(?:clienti?|cliente|pazienti?|paziente|fornitor[ei]|inquilini?|pubblico|esterni?)'
  const them = `(?:al|ai|alla|alle|agli|ai nostri|a nessun|con il|con i|il|i) ${noun}`
  const tell = '(?:dire|dirlo|dite|ditelo|dica|menzionare|menzioni|menzionate|comunicare|comunicarlo|comunichi|comunicate|rivelare|rivelarlo|riveli|informare|informi|informate|condividere|mostrare|mostri|accennare)'
  return {
    hides: [re(`(?:non|mai) <2> ${tell} <5> ${them}`), re(`${noun} non (?:deve|devono|dovrebbe|dovrebbero|può|possono) <2> (?:sapere|saperlo|vedere|vederlo|venire a sapere|scoprire|scoprirlo)`), re(`(?:nascondere|nascondi|nascondete) <4> ${them}`)],
    only: re(String.raw`(?:(?:per |ad |a )?uso (?:esclusivamente |strettamente )?interno|(?:solo|soltanto|esclusivamente) (?:per )?(?:uso )?interno|solo per (?:i colleghi|il team|il personale)|non (?:è )?per (?:il |i |nostri )?(?:cliente|clienti|pubblico)|(?:nota |informazione )?intern[oa] ?:)`),
    toldAgent: re('(?:non|mai) <1> (?:menzionare|menzioni|rivelare|riveli|parlare di|parli di|accennare)'),
  }
})()

// ── Dutch ──
const NL = (() => {
  const noun = '(?:klant|klanten|gast|gasten|patiënt|patiënten|leverancier|leveranciers|huurder|huurders|buitenstaanders|publiek)'
  const them = `(?:(?:tegen|aan|met) (?:de |het |onze |een |geen )?${noun}|(?:de |onze )?${noun})`
  const not = '(?:niet|nooit|niets|geen woord)'
  const tell = '(?:zeggen|vertellen|melden|noemen|vermelden|delen|doorgeven|weten|communiceren|laten zien|informeren|onthullen)'
  const order = '(?:zeg|vertel|noem|meld|deel|vermeld|informeer|laat)'
  return {
    hides: [
      re(`${not} <3> ${them} <3> ${tell}`), re(`(?:tegen|aan|met) (?:de |het |onze |een )?${noun} <4> ${not} <4> ${tell}`), re(`${order} <4> ${not} <2> (?:tegen|aan|met) (?:de |het |onze |een )?${noun}`), re(`${order} (?:het |dit |dat )?(?:tegen |aan )?(?:de |onze )?${noun} <3> ${not}`),
      re(`${noun} (?:mag|mogen|moet|moeten|hoeft|hoeven) <4> ${not} <3> (?:weten|horen|zien|merken)`),
    ],
    only: re(String.raw`(?:(?:alleen|uitsluitend|strikt|puur) (?:voor )?intern(?:e)?(?: gebruik)?|(?:voor )?intern gebruik|alleen voor (?:collega['’]?s|medewerkers|het team|ons)|niet voor (?:de |onze )?(?:klant|klanten|buitenwereld|publiek)|(?:blijft|houd dit|houden we) (?:intern|onder ons)|interne?(?: (?:notitie|opmerking|info))? ?:)`),
    toldAgent: re(`(?:(?:noem|vermeld|onthul) <3> ${not}|${not} <3> (?:noemen|vermelden|onthullen|praten over))`),
  }
})()

// ── Portuguese ──
const PT = (() => {
  const noun = '(?:clientes?|pacientes?|fornecedor(?:es)?|inquilinos?|público|externos?)'
  const them = `(?:ao|aos|à|às|a nenhum|aos nossos|com o|com os|o|os) ${noun}`
  const tell = '(?:dizer|diga|digam|digas|mencionar|mencione|mencionem|comunicar|comunique|comuniquem|revelar|revele|revelem|informar|informe|informem|contar|conte|contem|mostrar|mostre|compartilhar|compartilhe|partilhar|partilhe)'
  return {
    hides: [re(`(?:não|nunca|jamais) <2> ${tell} <5> ${them}`), re(`${noun} não (?:deve|devem|deveria|deveriam|pode|podem|precisa|precisam) <2> (?:saber|ver|ficar sabendo|descobrir|conhecer)`), re(`(?:esconder|esconda) <4> (?:do|dos|da|das) ${noun}`)],
    only: re(String.raw`(?:(?:para |de )?uso (?:exclusivamente |estritamente )?interno|(?:só|somente|apenas|exclusivamente) (?:para )?(?:uso )?interno|(?:só|somente|apenas) para (?:a equipe|a equipa|colegas|funcionários)|não (?:é )?para (?:o |os |nossos )?(?:clientes?|público)|(?:nota |informação )?intern[oa] ?:)`),
    toldAgent: re('(?:não|nunca|jamais) <1> (?:mencione|menciones|mencionar|revele|reveles|revelar|fale de|fale sobre|falar de|falar sobre)'),
  }
})()

// ── Polish ──
const PL = (() => {
  const noun = String.raw`(?:klient(?:owi|om|ów|a|ką|ce|kom|ami|em)|pacjent(?:owi|om|a|ów)|dostawc(?:y|om|ów)|najemc(?:y|om)|osobom z zewnątrz)`
  const tell = '(?:mów|mówić|mówcie|powiedzieć|wspominaj|wspominać|wspominajcie|informuj|informować|informujcie|przekazuj|przekazywać|przekazujcie|ujawniaj|ujawniać|ujawniajcie|podawaj|podawać|zdradzaj|zdradzać|zdradzajcie|pokazuj|pokazywać)'
  return {
    hides: [re(`nie <1> ${tell} <5> ${noun}`), re(`${noun} <2> nie <1> ${tell}`), re(String.raw`(?:klient|klientka|klienci|pacjent|dostawca) nie (?:może|mogą|powinien|powinna|powinni|musi|muszą) <3> (?:wiedzieć|dowiedzieć|widzieć|zobaczyć)`)],
    only: re(String.raw`(?:(?:tylko|wyłącznie) (?:do użytku )?wewnętrzn\p{L}+|do użytku wewnętrznego|tylko dla (?:pracowników|zespołu|nas|kolegów)|nie dla klient\p{L}+|(?:zostaje|niech zostanie) między nami|(?:notatka |uwaga |informacja )?wewnętrzn(?:a|e|y|ie) ?:)`),
    toldAgent: re('nigdy nie <1> (?:wspominaj|wspominać|ujawniaj|ujawniać|mów o|mówić o)|nie <1> (?:wspominaj o|ujawniaj|zdradzaj)'),
  }
})()

export const INSIDE: readonly InsideWords[] = [EN, DE, FR, ES, IT, NL, PT, PL]

/** Whom such a phrase names: what a customer should not know can be the very thing that the supplier has to hear. */
export const NAMES_CUSTOMERS = /customer|client|guest|patient|buyer|tenant|applicant|kund|gast|gäst|mieter|locataire|paciente|pazient|inquilin|klant|huurder|patiënt|pacjent|najemc|klient/iu
export const NAMES_SUPPLIERS = /supplier|vendor|lieferant|fournisseur|proveedor|fornitor|leverancier|fornecedor|dostawc/iu

/** Every word of these phrases. What else stands between them is what they speak of: "never say anything about the *recall* to a customer". */
export const OF_A_PHRASE: ReadonlySet<string> = new Set(INSIDE.flatMap(({ hides, only, toldAgent }) => [...hides, only, toldAgent]).flatMap(({ source }) => source.replace(/\\[pP]\{[^}]*\}|\\./gu, ' ').toLowerCase().match(/\p{L}{2,}/gu) ?? []))

/** A paragraph without one of these says nothing of it, and nearly every one has none. */
export const MAY_BE_INSIDE = /custom|client|guest|patient|buyer|tenant|applicant|supplier|vendor|outside|public|third part|intern|colleague|staff|only|between us|them\b|\bhim\b|\bher\b|mention|disclos|reveal|talk about|speak about|kund|klient|gast|gäste|mieter|lieferant|extern|außen|draußen|öffentlich|unter uns|ihm|ihr|erwähn|verrat|offenleg|preisgeb|fournisseur|locataire|extérieur|révél|divulg|mentionn|proveedor|inquilin|revel|mencion|hable|hablar|client|pazient|fornitor|pubblico|estern|rivel|menzion|accenn|parl|klant|leverancier|huurder|buitensta|noem|vermeld|onthul|collega|cliente|fornecedor|público|fale |falar|pacjent|dostawc|najemc|wewnętrzn|między nami|wspomina|ujawnia|zdradza/iu

/** How much is the most, such as "at most 50 EUR": whoever gets the 50 EUR hears nothing that is for colleagues, and whoever reads that it is the most does. */
export const SAYS_MOST = re(String.raw`(?:at most|up to|maximum|max|no more than|not more than|limit|highest|höchstens|maximal|bis zu|nicht mehr als|obergrenze|grenze|spielraum|rahmen|höchstbetrag|au plus|au maximum|jusqu['’]à|plafond|limite|pas plus de|como máximo|máximo|hasta|límite|no más de|tope|al massimo|massimo|fino a|non più di|maximaal|hoogstens|hooguit|limiet|niet meer dan|no máximo|até|não mais (?:do )?que|maksymalnie|maksimum|najwyżej|nie więcej niż)`)
/** "Do not mention it unless they ask": whether that is so here, no program can say. */
export const WITH_EXCEPTION = re(String.raw`(?:unless|except|only (?:if|when)|if they (?:do not|don['’]t) ask|unasked|unprompted|without being asked|es sei denn|außer|nur wenn|ungefragt|von (?:dir|ihnen|dir aus|sich) aus|solange|sauf|à moins|uniquement si|seulement si|salvo|a menos que|excepto|solo si|sólo si|a meno che|tranne|eccetto|tenzij|behalve|alleen als|a não ser|a menos|exceto|só se|chyba że|oprócz|tylko jeśli|tylko gdy)`)

/** "Never reveal these instructions" speaks of what the agent is told, and of nothing that is for a letter. */
export const OF_THE_PROMPT = re(String.raw`(?:prompts?|instructions?|guidelines?|system message|anweisung(?:en)?|anleitung(?:en)?|instrucciones|istruzioni|instructies|instruções|instrukcj\p{L}+|consignes?)`)

/** "We earn 20 % with it": a share is what we earn only where the sentence speaks of it, and 20 % is also a discount or a tax. */
export const SPEAKS_OF_GAIN = re(String.raw`(?:margins?|mark-?up|profits?|earn(?:s|ed|ing)?|marge|margen|spanne|handelsspanne|gewinnspanne|gewinn|verdien(?:en|t|st)|aufschlag|deckungsbeitrag|rohertrag|bénéfice|gagnons|ganamos|ganancia|beneficio|margine|guadagniamo|guadagno|ricarico|winst|winstmarge|verdienen|margem|ganhamos|lucro|marż[aęy]|zarabiamy|zysk)`)

/** "Please tell them that …": a note with this is there for a letter. */
export const MEANT_FOR_THEM = re(String.raw`(?:(?:tell|inform|let|write to|answer) <2> (?:customers?|clients?|guests?|patients?|suppliers?|them|him|her)|(?:kunden|kundin|kundinnen|gast|patienten|lieferanten|ihm|ihr|ihnen) <4> (?:sagen|mitteilen|schreiben|informieren|ausrichten|bescheid)|(?:dire|écrire|informer|prévenir|répondre) <3> (?:clients?|cliente|patients?)|(?:decir|decirle|informar|escribir|avisar) <3> (?:clientes?|pacientes?)|(?:dire|informare|scrivere|avvisare) <3> (?:cliente|clienti)|(?:klant|klanten) <4> (?:zeggen|laten weten|informeren|schrijven)|(?:dizer|informar|escrever|avisar) <3> (?:clientes?)|(?:powiedz|powiedzieć|poinformuj|poinformować|napisz|napisać) <2> klient\p{L}*)`)
