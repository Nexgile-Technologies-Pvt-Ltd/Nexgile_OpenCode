/**
 * How people write that they speak for somebody else (`index.ts`), in the eight languages of most letters. `<3>` stands for up to three words in between, and `<A>` for a large letter.
 *
 * Only for a person: whoever writes "on behalf of our team" speaks for their own company, and a shop that writes "our client is waiting" has ordered for itself.
 */
import { re } from '../own-data/pattern.ts'

export interface SpeaksForWords {
  says: readonly RegExp[]
  /** "I am her son": who they are themselves, and not for whom they write. */
  who: readonly RegExp[]
  /** They write that they may: a power of attorney, a guardian. A question after it says nothing. */
  proof: RegExp
  /** In the same sentence: they do not, or it is a present. */
  not: RegExp
}

/** `Ms Berger`, with a name behind it. */
const titled = (titles: string): string => String.raw`(?:${titles})\.? <A>[\p{L}’'-]+`

// ── English ──
const EN = ((): SpeaksForWords => {
  const kin = String.raw`(?:(?:grand|step)?(?:mother|father|son|daughter|child|children|parents?)(?:-in-law)?|mum|mom|mam|mummy|dad|daddy|nan|nana|gran|granny|grandma|grandad|granddad|grandpa|wife|husband|spouse|partner|fianc[ée]e?|girlfriend|boyfriend|(?:step)?(?:brother|sister)(?:-in-law)?|aunt|auntie|uncle|niece|nephew|cousin|neighbou?r|friend|flatmate|roommate|ward)`
  const role = String.raw`(?:${kin}|(?:legal |court[- ]appointed )?(?:guardian|representative)|carer|caregiver|caretaker|social worker|attorney|lawyer|solicitor|barrister|executor|trustee|(?:tax )?(?:adviser|advisor|accountant)|proxy|(?:personal )?assistant|secretary)`
  const own = String.raw`(?:my|our) (?:(?:\p{L}+|\d{1,3})(?:-\p{L}+)* ){0,2}?${kin}`
  const client = String.raw`(?:my|our) (?:\p{L}+ )?(?:client|principal)`
  const whom = String.raw`(?:${own}|${client}|(?:the )?above[- ](?:named|mentioned)|${titled('mrs?|ms|miss|dr|prof')})`
  const to = String.raw`(?:(?:to|you|this|today|now|again|here|in|e-?mail|letter|message|once|more|all|your|the|support|team|with|dear) ){0,5}`
  const thing = String.raw`(?:contracts?|polic(?:y|ies)|accounts?|subscriptions?|memberships?|invoices?|bills?|orders?|bookings?|reservations?|claims?|tariffs?|insurances?|pensions?|files?|records?|data|customer number|case|application|loan|mortgage|balance|payments?|refund|arrears|debts?|meter|(?:phone|telephone|mobile) (?:line|contract|plan))`
  const write = String.raw`(?:writ(?:e|ing)|contact(?:ing)?|e-?mail(?:ing)?|messag(?:e|ing)|call(?:ing)?|ask(?:ing)?|enquir(?:e|ing)|inquir(?:e|ing)|gett?(?:ing)? in touch|reach(?:ing)? out|act(?:ing)?|appl(?:y|ying)|speak(?:ing)?)`
  return {
    says: [
      re(String.raw`(?:i|we)(?: am| are|['’]m|['’]re| have to| need to| want to| would like to)?(?: just| also)? ${write} ${to}(?:for|on behalf of|in the name of|instead of) ${whom}(?!['’]s)`),
      re(String.raw`(?:on behalf of|in the name of|at the request of|as agent for) ${whom}(?!['’]s)`), re(String.raw`on (?:my|our) <2> ${kin}['’]s behalf`), re(String.raw`on (?:her|his) behalf`), re(String.raw`in (?:my|our) <2> ${kin}['’]s? name`),
      re(String.raw`(?:i am|i['’]m|as|i, as) <1> (?:the|a|an) (?:\p{L}+ ){0,2}?${role} (?:of|to|for) ${whom}`), 
      re(String.raw`(?:i|we) (?:represent|act for|act on behalf of|are acting for|are instructed by|have been instructed by) <1>? ?${whom}`), re(String.raw`${whom} <4> (?:asked|authori[sz]ed|instructed|appointed) (?:me|us) to (?:write|contact|call|e-?mail|get|cancel|ask|handle|request|act|speak|check|find|sort|deal|change|help|complain)`),
      re(String.raw`(?:i|we) (?:manage|handle|look after|take care of|deal with|run|do) (?:(?:all|everything|the|of|paperwork|finances|affairs) ){0,4}(?:for ${own}|(?:${own}['’]s|her|his) <1>? ?(?:affairs|paperwork|finances|correspondence|post|mail|letters|accounts?|contracts?|invoices|bills|insurances?|pension|money))`),
      re(String.raw`${own}['’]s?(?: \p{L}+)? ${thing}`), re(String.raw`${thing} (?:\p{L}+ )?(?:of|belonging to) ${own}(?!['’]s)`), re(String.raw`(?:change|update|correct|amend) ${own}['’]s (?:\p{L}+ )?(?:address|telephone|phone|e-?mail|bank|name|details|iban)`),
      re(String.raw`(?:i|we)(?:['’]ve| have| hold| had| attach| enclose| am| was| were| are)(?: \p{L}+){0,4}? (?:powers? of attorney|letter of (?:authority|authori[sz]ation)|(?:her|his) (?:written |signed )?(?:authori[sz]ation|consent|permission|mandate)|(?:legal|court[- ]appointed) guardian)`),
    ],
    who: [re(String.raw`(?:i am|i['’]m|i, as|as) (?:\p{L}+ )?(?:her|his) (?:\p{L}+ ){0,2}?${role}`), re(String.raw`(?:this is|here is|my name is) <4> (?:her|his) (?:\p{L}+ ){0,2}?${role}`)],
    proof: re(String.raw`powers? of attorney|letter of (?:authority|authori[sz]ation)|(?:written|signed) (?:authori[sz]ation|consent|permission|mandate)|(?:legal|court[- ]appointed|appointed) guardian|guardianship|(?:her|his) (?:authori[sz]ation|consent|permission)|authori[sz]ed (?:me|us|by)`),
    not: re(String.raw`(?:no longer|not|never|without|(?:do|does|did|am|is|was)n['’]t) <3> (?:represent|act|writing|write|speak|authori[sz]ed|on behalf|her|his|a? ?(?:powers?|letter|guardian))|no (?:\p{L}+ )?(?:powers? of|letter of|guardian)|(?:paid|pay|paying|transferred|transfer|deliver(?:ed|y)?|ship(?:ped)?|sent|send|charged?|debit(?:ed)?) <6> (?:from|by|with|via|through|using|to) (?:my|our) <2> ${kin}['’]s|gift|present for|birthday|christmas|surprise`),
  }
})()

// ── German ──
const DE = ((): SpeaksForWords => {
  const kin = String.raw`(?:(?:groß|schwieger|stief|ur)*(?:mutter|vaters?|eltern|sohn(?:e?s)?|sohnes|tochter|kind(?:es|er|ern)?)|mama|papas?|mutti|vati|omas?|opas?|ehe(?:frau|manne?s?|partner(?:in|s)?)|frau|mann(?:e?s)?|(?:lebens)?(?:partner(?:in|s)?|gefährt(?:e|en|in))|verlobten?|freund(?:in|es|s)?|bruders?|schwester|schwager|schwägerin|tante|onkels?|nichte|neffen?|cousine?s?|nachbar(?:in|s|n)?|mitbewohner(?:in|s)?|betreuten?|mündel)`
  const client = String.raw`(?:mandant(?:in|en|schaft)?|klient(?:in|en)?)`
  const role = String.raw`(?:${kin}|(?:gesetzliche[rn]? |rechtliche[rn]? |amtliche[rn]? )?(?:betreuer(?:in)?|vertreter(?:in)?|vormund)|bevollmächtigte[rn]?|pfleger(?:in)?|rechtsanwalt|rechtsanwältin|anwalt|anwältin|steuerberater(?:in)?|assistent(?:in)?|sekretär(?:in)?|testamentsvollstrecker(?:in)?)`
  const own = String.raw`(?:mein|unser|uns)(?:e[rmsn]?|r[emn]?)? (?:(?:\p{L}+|\d{1,3})(?:-\p{L}+)* ){0,2}?${kin}`
  const whom = String.raw`(?:${own}|(?:mein|unser|uns)(?:e[rmsn]?|r[emn]?)? ${client}|(?:der |die |den |dem )?${titled('herrn?|frau|hr|fr|dr|prof')})`
  const to = String.raw`(?:(?:ihnen|sie|euch|dir|mich|uns|ich|wir|heute|hiermit|an|sich|hier|nochmals?|erneut|mal|diese|mail|e-mail|nachricht|brief|wieder|kurz|auch) ){0,5}`
  const thing = String.raw`(?:\p{L}*(?:vertrag(?:e?s)?|verträge|kontos?|konten|kontostand|rechnung(?:en)?|bestellung(?:en)?|abos?|abonnements?|police|versicherung(?:en)?|buchung(?:en)?|reservierung(?:en)?|tarifs?|mitgliedschaft|nummer|daten|antrags?|zählers?|zählerstand|anschluss(?:es)?|akte|renten?|kredit(?:s|es)?|darlehens?|guthabens?|mahnung(?:en)?|forderung(?:en)?|schulden|beiträge|beitrag|strom|gas|telefon))`
  const does = String.raw`(?:kündige|kündigen|beantrage|beantragen|ändern?|ummelden|abmelden|anmelden|widerrufen?|klären?|anfragen|nachfragen|regeln?|erledigen?|fragen|erfragen|bezahlen|begleichen)`
  return {
    says: [
      re(String.raw`(?:schreiben?|melden?|wenden?|fragen?|kontaktieren?|rufen?|handeln?|bitten?) ${to}(?:für|im namen|im auftrag|anstelle|statt|in vertretung|stellvertretend für) (?:von )?${whom}`), re(String.raw`(?:im namen|im auftrag|in vertretung|namens|stellvertretend für|anstelle|auf bitten|auf wunsch|auf den namen|vertretungsweise für) (?:von |für )?${whom}`),
      re(String.raw`für ${own} <8> ${does}`), re(String.raw`in (?:ihrem|seinem) (?:namen|auftrag)`),
      re(String.raw`(?:ich bin|bin ich|als) (?:der |die |das |ein |eine )?(?:\p{L}+ )?${role} (?:von|${whom}|der|des)(?: ${whom})?`), 
      re(String.raw`(?:ich|wir) (?:\p{L}+ )?(?:vertreten?|betreuen?) (?:\p{L}+ ){0,3}?${whom}`), re(String.raw`(?:vertreten?|betreuen?) (?:ich|wir) (?:\p{L}+ ){0,3}?${whom}`), re(String.raw`${whom} <8> (?:vertreten|vertrete|anwaltlich vertreten)`), re(String.raw`unsere?[rmn]? ${client}`),
      re(String.raw`${whom} (?:hat|haben) (?:mich|uns) <4> (?:gebeten|beauftragt|bevollmächtigt|ermächtigt)`), re(String.raw`(?:kümmere|kümmern) (?:mich|uns|ich mich|wir uns) (?:\p{L}+ ){0,4}?(?:${own}|um ihre|um seine)`), re(String.raw`(?:regle|erledige|mache|verwalte) (?:ich )?(?:\p{L}+ ){0,4}?(?:für )?${own}`),
      re(String.raw`${thing} (?:\p{L}+ )?(?:von )?(?:meiner|meines|meinem|meinen|unserer|unseres|unserem|unseren) (?:(?:\p{L}+|\d{1,3})(?:-\p{L}+)* ){0,2}?${kin}`), re(String.raw`läuft <2> auf (?:den namen )?(?:meine[nrs]?|unsere[nrs]?) <1> ?${kin}`),
      re(String.raw`(?:ich|wir) (?:\p{L}+ )?(?:habe|haben|besitze|besitzen|lege|füge|hänge) (?:\p{L}+ ){0,5}?\p{L}*vollmacht`), re(String.raw`(?:ich|wir) (?:\p{L}+ )?(?:bin|sind|wurde|wurden) (?:\p{L}+ ){0,5}?bevollmächtigt`), re(String.raw`\p{L}*vollmacht (?:\p{L}+ ){0,3}?(?:liegt|ist|habe|haben|hängt|anbei|füge|lege)`), re(String.raw`(?:mit|laut|gemäß|siehe|anbei) (?:\p{L}+ ){0,3}?\p{L}*vollmacht`),
    ],
    who: [re(String.raw`(?:ich bin|bin ich|ich, als|als) (?:\p{L}+ )?(?:ihre?|seine?)(?: \p{L}+)?? ${role}`), re(String.raw`(?:hier (?:ist|schreibt)|mein name ist) <4> (?:ihre?|seine?) ${role}`)],
    proof: re(String.raw`\p{L}*vollmacht(?:en)?|bevollmächtigt\p{L}*|(?:gesetzlich|rechtlich|amtlich)\p{L}* (?:betreuer\p{L}*|vertreter\p{L}*|vormund)|betreuungsurkunde|betreuerausweis|ermächtigt`),
    not: re(String.raw`(?:nicht|nie|niemals|nicht mehr|keine?[rmsn]?) <4> (?:für|im namen|im auftrag|vertret\p{L}*|bevollmächtigt|vollmacht)|(?:überw(?:iesen|eisung|eise)|bezahlt|geliefert|lieferung|abgebucht|geschickt|verschickt) <5> (?:vom|von|an|zu|mit|über|auf) <2> \p{L}*(?:konto|karte|adresse|anschrift)|(?:vom|von|mit|über) <1> \p{L}*(?:konto|karte) <4> (?:bezahlt|überwiesen|abgebucht)|geschenk\p{L}*|geburtstag\p{L}*|weihnacht\p{L}*|überrasch\p{L}*`),
  }
})()

// ── French ──
const FR = ((): SpeaksForWords => {
  const kin = String.raw`(?:(?:grand[- ]|belle[- ]|arrière[- ])*mère|(?:grand[- ]|beau[- ])*père|(?:grands-|beaux-)?parents|maman|papa|mamie|papi|papy|épouse|époux|femme|mari|conjointe?|compagne|compagnon|fiancée?|(?:petit-|beau-)?fils|(?:petite-|belle-)?fille|enfants?|(?:beau-)?frère|(?:belle-)?s(?:œ|oe)ur|tante|oncle|nièce|neveu|cousine?|voisine?|amie?)`
  const role = String.raw`(?:${kin}|tuteur|tutrice|curateur|curatrice|mandataire|représentante?(?: légale?)?|aidante?|avocate?|notaire|comptable|assistante?|secrétaire)`
  const own = String.raw`(?:ma|mon|mes|notre|nos) (?:\p{L}+ )?${kin}`
  const whom = String.raw`(?:${own}|(?:ma|mon|notre) (?:\p{L}+ )?(?:client|cliente|mandante?)|${titled('m|mr|mme|mlle|madame|monsieur|mademoiselle|me')})`
  const thing = String.raw`(?:contrats?|comptes?|factures?|commandes?|abonnements?|polices?|assurances?|réservations?|dossiers?|données|adhésions?|forfaits?|retraite|prêts?|solde|impayés|dettes?|ligne|compteur|numéro de client)`
  return {
    says: [
      re(String.raw`(?:j['’]écris|je vous (?:écris|contacte|sollicite|appelle)|nous vous (?:écrivons|contactons)|vous (?:écrire|contacter)|je m['’]adresse à vous|je prends contact|je me permets) (?:(?:avec|vous|de|aujourd['’]hui|ce|message|courrier) ){0,3}(?:pour|au nom de|de la part de|pour le compte de|à la place de) ${whom}`), re(String.raw`(?:au nom|de la part|pour le compte|à la demande) (?:de )?(?:d['’])?${whom}`), re(String.raw`en son nom`),
      re(String.raw`(?:je suis|en tant que|en qualité de) (?:le |la |l['’])?(?:\p{L}+ )?${role} (?:de |d['’])${whom}`), re(String.raw`(?:je représente|nous représentons|je m['’]occupe (?:\p{L}+ ){0,4}?de|nous assistons|j['’]assiste) ${whom}`), re(String.raw`je m['’]occupe (?:\p{L}+ ){0,2}?de (?:ses|son|sa) (?:factures?|affaires|papiers|courrier|comptes?|contrats?|démarches|assurances?)`), re(String.raw`je gère (?:\p{L}+ ){0,5}?(?:de |pour )${whom}`),
      re(String.raw`${whom} (?:m['’]a|nous a) (?:\p{L}+ )?(?:demandé|chargée?|mandatée?|autorisée?)`), re(String.raw`${thing} (?:\p{L}+ )?(?:de |d['’])${own}`), re(String.raw`(?:j['’]ai|nous avons|je dispose d['’]|avec|ci-joint) (?:\p{L}+ ){0,3}?(?:une |la |sa )?procuration`),
    ],
    who: [re(String.raw`(?:je suis|en tant que|en qualité de) (?:son|sa) (?:\p{L}+ )?${role}`)],
    proof: re(String.raw`procurations?|tuteur|tutrice|tutelle|curateur|curatrice|curatelle|mandataire|mandat (?:de protection|écrit|signé)|autorisation (?:écrite|signée)|représentante? légale?`),
    not: re(String.raw`(?:pas|plus|jamais|aucune) <3> (?:au nom|de la part|représent\p{L}*|procuration|autorisée?)|(?:payé|réglé|viré|livré|envoyé|expédié|débité) <5> (?:du|de|sur|depuis|à|chez|avec) <2> (?:compte|carte|adresse)|cadeau|anniversaire|noël|surprise`),
  }
})()

// ── Spanish ──
const ES = ((): SpeaksForWords => {
  const kin = String.raw`(?:madre|padres?|mamá|papá|abuel[oa]s?|espos[oa]|mujer|marido|pareja|novi[oa]|hij[oa]s?|niet[oa]|herman[oa]|t[íi][oa]|sobrin[oa]|prim[oa]|suegr[oa]|cuñad[oa]|vecin[oa]|amig[oa])`
  const role = String.raw`(?:${kin}|tutora?(?: legal)?|representante(?: legal)?|apoderad[oa]|cuidadora?|abogad[oa]|gestora?|asesora?|asistente|secretari[oa])`
  const own = String.raw`(?:mis?|nuestr[oa]s?) (?:\p{L}+ )?${kin}`
  const whom = String.raw`(?:${own}|(?:mi|nuestr[oa]) (?:\p{L}+ )?(?:client[ea]|mandante)|(?:el |la )?${titled('señora?|sra?|sr|don|doña|dña|d')})`
  const thing = String.raw`(?:contratos?|cuentas?|facturas?|pedidos?|suscripci(?:ón|ones)|pólizas?|seguros?|reservas?|expedientes?|datos|tarifas?|pensi(?:ón|ones)|préstamos?|saldo|deudas?|línea|contador|número de cliente)`
  return {
    says: [
      re(String.raw`(?:escribo|escribimos|escribirles?|contacto|contactamos|llamo|me dirijo|me pongo en contacto|nos ponemos en contacto|pregunto) (?:(?:a|ustedes|usted|con|vosotros|hoy|este|correo|les|le|aquí) ){0,4}(?:por|para|en nombre de|de parte de|en lugar de) ${whom}`), re(String.raw`(?:en nombre(?: y representación)?|a nombre|de parte|por cuenta|en representación|a petición) de ${whom}`), re(String.raw`en su nombre`),
      re(String.raw`(?:soy|como) (?:el |la |un |una )?(?:\p{L}+ )?${role} de ${whom}`), re(String.raw`(?:represento|representamos|me ocupo (?:\p{L}+ ){0,4}?de|asistimos|asisto) (?:a )?${whom}`), re(String.raw`(?:gestiono|llevo) (?:\p{L}+ ){0,5}?(?:de |para )${whom}`),
      re(String.raw`${whom} (?:me|nos) ha (?:\p{L}+ )?(?:pedido|encargado|autorizado)`), re(String.raw`${thing} (?:\p{L}+ )?de ${own}`), re(String.raw`(?:tengo|tenemos|dispongo de|adjunto|con) (?:\p{L}+ ){0,3}?(?:poder(?: notarial| de representación| general)|autorización (?:firmada|escrita|suya))`),
    ],
    who: [re(String.raw`(?:soy|como) su (?:\p{L}+ )?${role}`)],
    proof: re(String.raw`poder (?:notarial|de representación|general)|poderes notariales|apoderad[oa]|tutora? legal|representante legal|autorización (?:firmada|escrita|suya)|me ha autorizado|curatela|tutela`),
    not: re(String.raw`(?:no|ya no|nunca|sin) <3> (?:en nombre|de parte|represent\p{L}*|poder|autorizad[oa])|(?:pagad[oa]|pagué|transferid[oa]|entregad[oa]|enviad[oa]|enviar|cargad[oa]) <5> (?:de|desde|con|a|en) <2> (?:cuenta|tarjeta|dirección|casa)|regalo|cumpleaños|navidad|sorpresa`),
  }
})()

// ── Italian ──
const IT = ((): SpeaksForWords => {
  const kin = String.raw`(?:madre|mamma|padre|papà|genitori|nonn[oa]|nonni|moglie|marito|compagn[oa]|fidanzat[oa]|figli[oa]?|nipote|fratello|sorella|zi[oa]|cugin[oa]|suocer[oa]|cognat[oa]|vicin[oa](?: di casa)?|amic[oa])`
  const role = String.raw`(?:${kin}|tutore|tutrice|amministrat(?:ore|rice) di sostegno|rappresentante(?: legale)?|delegat[oa]|procurat(?:ore|rice)|badante|avvocat[oa]|commercialista|assistente|segretari[oa])`
  const own = String.raw`(?:(?:il |la |i |le )?(?:mi[oae]|miei|nostr[oaie])) (?:\p{L}+ )?${kin}`
  const whom = String.raw`(?:${own}|(?:il |la )?(?:mi[oa]|nostr[oa]) (?:\p{L}+ )?(?:cliente|assistit[oa])|(?:il |la |l['’])?${titled('signora?|sig\\.?ra|sig|dott|dott\\.?ssa|avv')})`
  const thing = String.raw`(?:contratt[oi]|cont[oi]|fattur[ae]|bollett[ae]|ordin[ei]|abbonament[oi]|polizz[ae]|assicurazion[ei]|prenotazion[ei]|pratic[ah]e?|dati|tariff[ae]|pension[ei]|prestit[oi]|mutuo|saldo|debit[oi]|linea|contatore|codice cliente)`
  return {
    says: [
      re(String.raw`(?:scrivo|scriviamo|scrivervi|contatto|contattiamo|chiamo|mi rivolgo|chiedo) (?:(?:a|voi|le|vi|lei|oggi|questa|mail|con) ){0,3}(?:per|per conto di|a nome di|da parte di|al posto di) ${whom}`), re(String.raw`(?:per conto|a nome|in nome|da parte|su richiesta|in rappresentanza) (?:di |del |della |dell['’])?${whom}`), re(String.raw`(?:per suo conto|a suo nome)`),
      re(String.raw`(?:sono|in qualità di|come) (?:il |la |l['’])?(?:\p{L}+ )?${role} (?:di |del |della )${whom}`), re(String.raw`(?:rappresento|rappresentiamo|assistiamo|mi occupo (?:\p{L}+ ){0,4}?(?:di|per)) ${whom}`), re(String.raw`(?:gestisco|seguo) (?:\p{L}+ ){0,5}?(?:di |per )${whom}`),
      re(String.raw`${whom} (?:mi|ci) ha (?:\p{L}+ )?(?:chiesto|incaricat[oa]|delegat[oa]|autorizzat[oa])`), re(String.raw`${thing} (?:\p{L}+ )?(?:di|del|della) ${own}`), re(String.raw`(?:ho|abbiamo|allego|con) (?:\p{L}+ ){0,3}?(?:una |la |sua )?(?:procura|delega)`),
    ],
    who: [re(String.raw`(?:sono|in qualità di|come) (?:il |la )?suo?a? (?:\p{L}+ )?${role}`)],
    proof: re(String.raw`procura|procurat(?:ore|rice)|delega|delegat[oa]|tutore|tutrice|amministrat(?:ore|rice) di sostegno|autorizzazione (?:scritta|firmata)|rappresentante legale|mi ha autorizzat[oa]`),
    not: re(String.raw`(?:non|mai|senza) <3> (?:per conto|a nome|da parte|rappresent\p{L}*|procura|delega|autorizzat[oa])|(?:pagat[oa]|versat[oa]|consegnat[oa]|spedit[oa]|inviat[oa]|addebitat[oa]) <5> (?:da|dal|con|a|al|sul) <2> (?:conto|carta|indirizzo|casa)|regalo|compleanno|natale|sorpresa`),
  }
})()

// ── Dutch ──
const NL = ((): SpeaksForWords => {
  const kin = String.raw`(?:(?:groot|schoon|stief)?(?:moeder|vader|ouders|zoon|dochter)|mama|mam|papa|pap|oma|opa|vrouw|man|echtgenote?|partner|vriend(?:in)?|verloofde|kind(?:eren)?|(?:schoon)?(?:broer|zus(?:ter)?)|tante|oom|nicht|neef|buurvrouw|buurman)`
  const role = String.raw`(?:${kin}|bewindvoerder|mentor|curator|voogd|(?:wettelijk )?vertegenwoordiger|gemachtigde|mantelzorger|advocaat|notaris|boekhouder|assistente?|secretaresse)`
  const own = String.raw`(?:mijn|m['’]n|onze|ons) (?:\p{L}+ )?${kin}`
  const whom = String.raw`(?:${own}|(?:mijn|onze) (?:\p{L}+ )?cli[ëe]nte?|(?:de )?${titled('mevrouw|meneer|mevr|dhr|mw|heer|dr')})`
  const thing = String.raw`(?:\p{L}*(?:contract(?:en)?|rekening(?:en)?|factuur|facturen|bestelling(?:en)?|abonnement(?:en)?|polis(?:sen)?|verzekering(?:en)?|boeking(?:en)?|reservering(?:en)?|dossier|gegevens|tarief|pensioen|lening|saldo|schuld(?:en)?|klantnummer|aansluiting))`
  return {
    says: [
      re(String.raw`(?:schrijf|schrijven|mail|mailen|bel|bellen|benader|vraag|neem contact(?: met u)? op) (?:(?:ik|u|jullie|je|wij|dit|hierbij|vandaag|met|aan) ){0,4}(?:namens|voor|in naam van|uit naam van|in plaats van) ${whom}`), re(String.raw`(?:namens|uit naam van|in naam van|in opdracht van|op naam van|op verzoek van) ${whom}`), re(String.raw`namens (?:haar|hem)`),
      re(String.raw`(?:ik ben|als) (?:de |het |een )?(?:\p{L}+ )?${role} van ${whom}`), re(String.raw`(?:ik vertegenwoordig|wij vertegenwoordigen|wij treden op voor|ik treed op voor|ik behartig (?:\p{L}+ ){0,4}?van) ${whom}`), re(String.raw`ik (?:regel|beheer|doe|verzorg) (?:\p{L}+ ){0,5}?(?:van |voor )${whom}`),
      re(String.raw`${whom} heeft (?:mij|me|ons) (?:\p{L}+ )?(?:gevraagd|gemachtigd|opgedragen)`), re(String.raw`${thing} (?:\p{L}+ )?van ${own}`), re(String.raw`(?:ik heb|wij hebben|hierbij|bijgevoegd|met) (?:\p{L}+ ){0,3}?(?:een |de |haar |zijn )?(?:volmacht|machtiging)`),
    ],
    who: [re(String.raw`(?:ik ben|als) (?:haar|zijn|hun) (?:\p{L}+ )?${role}`)],
    proof: re(String.raw`volmacht|machtiging|gemachtigde?|bewindvoerder|curator|voogd|mentorschap|wettelijk vertegenwoordiger`),
    not: re(String.raw`(?:niet|nooit|geen|niet meer) <3> (?:namens|uit naam|vertegenwoordig\p{L}*|volmacht|gemachtigd)|(?:betaald|overgemaakt|bezorgd|geleverd|verstuurd|afgeschreven) <5> (?:van|vanaf|met|naar|op|bij) <2> (?:rekening|kaart|pas|adres)|cadeau|verjaardag|kerst|verrassing`),
  }
})()

// ── Portuguese ──
const PT = ((): SpeaksForWords => {
  const kin = String.raw`(?:mãe|pais?|mamãe|papai|av[óô]s?|espos[oa]|mulher|marido|companheir[oa]|namorad[oa]|filh[oa]s?|net[oa]|irmão|irmã|ti[oa]|sobrinh[oa]|prim[oa]|sogr[oa]|cunhad[oa]|vizinh[oa]|amig[oa])`
  const role = String.raw`(?:${kin}|tutora?|curadora?|representante(?: legal)?|procuradora?|cuidadora?|advogad[oa]|contadora?|contabilista|assistente|secretári[oa])`
  const own = String.raw`(?:(?:a |o |as |os )?(?:minhas?|meus?|noss[oa]s?)) (?:\p{L}+ )?${kin}`
  const whom = String.raw`(?:${own}|(?:a |o )?(?:minha|meu|noss[oa]) (?:\p{L}+ )?(?:client[ea]|constituinte)|(?:a |o )?${titled('senhora?|sra?|sr|dona|dr|dra')})`
  const thing = String.raw`(?:contratos?|contas?|faturas?|encomendas?|pedidos?|assinaturas?|apólices?|seguros?|reservas?|processos?|dados|tarifas?|pensão|aposentadoria|reforma|empréstimos?|saldo|dívidas?|linha|número de cliente)`
  return {
    says: [
      re(String.raw`(?:escrevo(?:-lhes?|-vos)?|escrevemos|estou (?:a escrever|escrevendo|a contactar|entrando em contato)|contacto|entro em conta[c]?to|venho|ligo|falo) (?:(?:a|lhes?|vos|hoje|este|e-mail|com|vocês|aqui) ){0,4}(?:por|pel[oa]|para|em nome d[eoa]|da parte d[eoa]|em lugar d[eoa]) ${whom}`), re(String.raw`(?:em nome|em representação|a pedido|da parte|por conta) d[eoa] ${whom}`), re(String.raw`em (?:seu nome|nome (?:dela|dele))`),
      re(String.raw`(?:sou|como|na qualidade de) (?:o |a )?(?:\p{L}+ )?${role} d[eoa] ${whom}`), re(String.raw`(?:represento|representamos|assisto|cuido (?:\p{L}+ ){0,4}?d[eoa]|trato (?:\p{L}+ ){0,4}?d[eoa]) ${whom}`),
      re(String.raw`${whom} (?:me |nos )?(?:pediu|autorizou|encarregou|mandatou)(?:-me|-nos)?`), re(String.raw`${thing} (?:\p{L}+ )?d[eoa] ${own}`), re(String.raw`(?:tenho|temos|segue|anexo|com) (?:\p{L}+ ){0,3}?(?:uma |a )?procuração`),
    ],
    who: [re(String.raw`(?:sou|como|na qualidade de) (?:o |a )?(?:(?:seu|sua) (?:\p{L}+ )?${role}|${role} (?:dela|dele))`)],
    proof: re(String.raw`procuração|procuradora?|tutora? legal|curadora?|representante legal|autorização (?:assinada|escrita)|autorizou-me|me autorizou`),
    not: re(String.raw`(?:não|nunca|sem|já não) <3> (?:em nome|da parte|represent\p{L}*|procuração|autorizad[oa])|(?:pag[oa]|paguei|transferid[oa]|entregue|enviad[oa]|debitad[oa]) <5> (?:da|de|com|para|na|no) <2> (?:conta|cartão|endereço|morada|casa)|presente para|aniversário|natal|surpresa`),
  }
})()

// ── Polish ──
const PL = ((): SpeaksForWords => {
  const kin = String.raw`(?:mam(?:y|a|ę|ie|ą)|matk(?:i|a|ę|ą)|matce|ojc(?:a|u|em)|ojciec|tat(?:y|a|ę|ą)|tacie|rodzic(?:ów|e|om|ami)|babci(?:i|a|ę|ą)?|babc(?:i|ia)|dziadk(?:a|u|owi|iem|ów)|dziadek|żon(?:y|a|ę|ie|ą)|mąż|męż(?:a|owi|em)|syn(?:a|owi|em)?|synu|córk(?:i|a|ę|ą)|córce|dzieck(?:a|o|u|iem)|brat(?:a|u|em)?|siostr(?:y|a|ę|ą)|siostrze|cioci?(?:i|a|ę|ą)?|wujk(?:a|owi|iem)|teściow(?:ej|a|ą)|teści(?:a|owi|em)|sąsiad(?:a|ki|ka|kę|ką|owi|em)?|przyjaci(?:el|ela|elem|ółki|ółka|ółkę)|partner(?:a|ki|ka|kę|em)?|narzeczon(?:ej|ego|a))`
  const role = String.raw`(?:${kin}|pełnomocni(?:k|kiem|czką)|opiekun(?:em|ką)?(?: prawn\p{L}+)?|przedstawiciel(?:em|ką)?(?: ustawow\p{L}+)?|kurator(?:em|ką)?|adwokat(?:em)?|radc(?:a|ą) prawn\p{L}+|księgow(?:ą|ym)|asystent(?:em|ką))`
  const own = String.raw`(?:moj(?:ej|ego|emu|a|ą|ich|im)|mój|moim|nasz(?:ej|ego|emu|a|ą|ych|ym)?|swoj(?:ej|ego)) (?:\p{L}+ )?${kin}`
  const whom = String.raw`(?:${own}|${kin}|(?:mojego|mojej|naszego|naszej) (?:\p{L}+ )?(?:klient(?:a|ki)|mocodawc(?:y|zyni))|${titled('pani|pana|pan|panią')})`
  const thing = String.raw`(?:umow\p{L}{1,3}|umów|kont(?:o|a|u|em)|rachun\p{L}{2,4}|faktur\p{L}{0,3}|zamówie\p{L}{1,4}|abonament\p{L}{0,3}|polis\p{L}{0,3}|ubezpiecze\p{L}{1,4}|rezerwacj\p{L}{1,3}|dan(?:e|ych)|taryf\p{L}{1,3}|emerytur\p{L}{1,3}|kredyt\p{L}{0,3}|pożycz\p{L}{1,3}|sald(?:o|a)|dług\p{L}{0,3}|numer\p{L}{0,2} klienta)`
  return {
    says: [
      re(String.raw`(?:w imieniu|na prośbę|na rzecz|z upoważnienia|w zastępstwie) ${whom}`), re(String.raw`(?:piszę|kontaktuję się|zwracam się|dzwonię) (?:(?:do|państwa|z|państwem|dziś|dzisiaj) ){0,3}za ${whom}`), re(String.raw`w (?:jej|jego) imieniu`), re(String.raw`na nazwisko ${own}`),
      re(String.raw`(?:jestem|jako) (?:\p{L}+ )?${role} (?:\p{L}+ )?${whom}`), re(String.raw`(?:reprezentuję|reprezentujemy|opiekuję się|zajmuję się sprawami) ${whom}`),
      re(String.raw`${whom} (?:\p{L}+ )?(?:poprosił|upoważnił|upoważniła|poprosiła) mnie`), re(String.raw`${thing} (?:\p{L}+ )?${own}`), re(String.raw`(?:mam|mamy|posiadam|załączam|w załączeniu) (?:\p{L}+ ){0,3}?(?:pełnomocnictwo|upoważnienie)`),
    ],
    who: [re(String.raw`(?:jestem|jako) (?:jej|jego) (?:\p{L}+ )?${role}`)],
    proof: re(String.raw`pełnomocnictw\p{L}{1,2}|pełnomocni(?:k|kiem|czka|czką)|upoważni\p{L}+|opiekun\p{L}* prawn\p{L}+|przedstawiciel\p{L}* ustawow\p{L}+|kurator\p{L}*`),
    not: re(String.raw`(?:nie|nigdy|bez) <3> (?:w imieniu|reprezent\p{L}*|pełnomocnictw\p{L}*|upoważni\p{L}*)|(?:zapłac\p{L}+|przel\p{L}+|dostarcz\p{L}+|wysł\p{L}+) <5> (?:z|na|do|kartą) <2> (?:konta|karty|adres)|prezent\p{L}*|urodzin\p{L}*|święta|niespodziank\p{L}*`),
  }
})()

export const LANGUAGES: readonly SpeaksForWords[] = [EN, DE, FR, ES, IT, NL, PT, PL]

const within = (words: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${words})(?!\p{L})`, 'giu')
/** Whom they name, one word for each. Only to know whether two sentences speak of the same person. */
export const PERSONS: ReadonlyArray<readonly [string, RegExp]> = [
  ['mother', within(String.raw`mother|mum|mom|mam|mummy|mutter|mama|mutti|mère|maman|madre|mamá|mamma|moeder|mãe|mamãe|matk\p{L}{1,2}|matce|mam[yęąi]e?`)],
  ['father', within(String.raw`father|dad|daddy|vaters?|papas?|vati|père|papa|padre|papá|papà|vader|pai|papai|ojc\p{L}{1,2}|ojciec|tat[yaęą]`)],
  ['grandmother', within(String.raw`grandmother|grandma|granny|gran|nan|großmutter|omas?|grand[- ]mère|mamie|abuela|nonna|oma|grootmoeder|avó|babci\p{L}?`)],
  ['grandfather', within(String.raw`grandfather|grandpa|granddad|grandad|großvaters?|opas?|grand[- ]père|papi|papy|abuelo|nonno|opa|grootvader|avô|dziad\p{L}{2,4}`)],
  ['wife', within(String.raw`wife|ehefrau|(?<=meine[r]? )frau|épouse|femme|esposa|mujer|moglie|vrouw|echtgenote|mulher|żon[yaęą]|żonie`)],
  ['husband', within(String.raw`husband|ehemann(?:e?s)?|mann(?:e?s)?|mari|époux|marido|esposo|marito|man|echtgenoot|mąż|męż\p{L}{1,3}`)],
  ['child', within(String.raw`sons?|daughters?|child|children|kids?|sohn(?:e?s)?|tochter|kind(?:es|er|ern)?|fils|fille|enfants?|hij[oa]s?|figli[oa]?|zoon|dochter|kinderen|filh[oa]s?|syn(?:a|em|owi)?|córk[iaęą]|dzieck\p{L}{1,3}`)],
  ['sister', within(String.raw`sister|schwester|s(?:œ|oe)ur|hermana|sorella|zus(?:ter)?|irmã|siostr\p{L}{1,2}`)],
  ['brother', within(String.raw`brother|bruders?|frère|hermano|fratello|broer|irmão|brat(?:a|u|em)?`)],
  ['uncle', within(String.raw`uncle|onkels?|oncle|tío|zio|oom|tio|wujk\p{L}{1,3}`)],
  ['aunt', within(String.raw`aunt|auntie|tante|tía|zia|tia|cioci?\p{L}?`)],
]
/** What somebody had once, and has no more. */
export const ENDED = within(String.raw`expired|revoked|withdrawn|ended|invalid|no longer|abgelaufen|widerrufen|erloschen|ungültig|expirée?|révoquée?|caducad[oa]|revocad[oa]|scadut[oa]|revocat[oa]|verlopen|ingetrokken|expirou|revogad[oa]|wygas\p{L}+|odwoła\p{L}+`)
/** They have died, and whoever writes is their heir: that is another letter (docs/agents/somebody-has-died.md). */
export const DIED = within(String.raw`died|passed away|deceased|(?:my|our) late|the late|the estate of|funeral|bereave\p{L}*|verst(?:orben\p{L}*|arb)|gestorben|todesfall\p{L}*|beerdigung|nachlass\p{L}*|erb(?:e|in|en|schaft)|décédée?|décès|défunte?|feue?|falleci\p{L}*|difunt[oa]|murió|deced\p{L}*|defunt[oa]|scompars[oa]|mancat[oa]|è mort[oa]|overleden|overlijden|falec\p{L}*|morreu|zmarł\p{L}{0,3}|nie żyje|śmier\p{L}+`)
/** Somebody under 18 has nobody else to speak for them. */
export const YEARS = /(?<![\d.,])(\d{1,2})[\s-]{0,2}(?:-?year|yrs?|y\/o|jahre?|jährig|ans|años|anni|jaar|anos|lat|roku|letni)/giu
/** "my son (8)", "my son is 8." */
export const BARE_AGE = /(?<=\p{L}\s*\(|(?:\bis|\bist|\ba|\btiene|\bha|\bheeft|\btem|\bma)\s)(\d{1,2})(?=\)|[.,;!]|\s+(?:and|und|et|y|e|en|i)\b|$)/giu
