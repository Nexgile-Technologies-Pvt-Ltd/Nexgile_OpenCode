/**
 * How a letter of ours says that we have promised something (`confirmed.ts`), in the languages of most letters. `<3>` stands for up to three words in between.
 * `says` is enough by itself. `saysOfMoney` is so only in a sentence about something that the reader gets: "as agreed, here is the form" promises nobody anything.
 */
import { re } from '../own-data/pattern.ts'

export interface ConfirmedWords {
  /** A sentence without one of these words says nothing of it, and most sentences have none. */
  first: RegExp
  says: readonly RegExp[]
  saysOfMoney: readonly RegExp[]
  /** "You write that ...", "whether ...", "nobody has ...": no word of ours that it was promised. */
  not: readonly RegExp[]
}

const titled = (titles: string): string => String.raw`(?:${titles})\.? \p{L}[\p{L}’'-]+`

// ── English ──
const EN = ((): ConfirmedWords => {
  const role = String.raw`(?:colleagues?|co-?workers?|boss|managers?|supervisors?|director|team|support|helpdesk|help desk|service|customer (?:service|care|support)|hotline|call ?cent(?:er|re)|employees?|staff|sales ?(?:reps?|representatives?|person|people|team)|advis[eo]rs?|agents?|representatives?|technicians?|engineers?|drivers?|shop|store|branch|office|company)`
  const ours = String.raw`(?:(?:my|our|one of (?:my|our)|(?:a|an) \p{L}+ of (?:our|the)|the) (?:[\p{L}-]+ ){0,2}?${role}|${titled('mr|mrs|ms|miss|dr')})`
  const to = String.raw`(?:you|your (?:wife|husband|partner|mother|father|son|daughter|assistant|colleague|company))`
  const promised = '(?:promised|assured|guaranteed|granted)'
  const any = '(?:promised|assured|guaranteed|granted|offered|agreed|approved|authori[sz]ed|confirmed|told|said)'
  const noun = '(?:promise|commitment|assurance|pledge)'
  const seeks = String.raw`(?:check|checking|verify|verifying|clarify|clarifying|look into|looking into|find out|finding out|asking|ask (?:my|our|the))`
  return {
    first: /promis|assur|guarante|granted|offer|agree|approv|authori[sz]|confirm|told|said|commitment|pledge|\bword\b|arranged|discussed|arrangement/iu,
    says: [
      re(`${ours} <6> (?:${promised}|offered) <1> ${to}`), re(`(?:we|i) <3> ${promised} <1> ${to}`), re(`(?:we|i)['’](?:ve|d) <2> ${promised} <1> ${to}`), re(`(?:we|i|${ours}) <2> did promise <1> ${to}`), re(`${to} (?:were|was|have been|had been) <2> ${promised}`), re(`${to}['’](?:ve|d) been <2> ${promised}`),
      re(`${noun} <3> (?:made|given|gave|make) <2> ${to}`), re(`${noun} (?:that )?(?:you (?:were|have been|got|received)|(?:we|${ours}) <2> (?:made|gave))`), re(`${noun} <2> (?:from|of|by) ${ours}`),
      re(`(?:keep|honou?r|stand by|stick to|fulfill?|deliver on|live up to) <1> (?:our|my|the|this|that|his|her|their) <1> (?:promise|word|assurance)`), re(`(?:what|as|like|that) (?:we|i|${ours}) <2> promised`), re(`(?:was|were|has been|have been) <2> promised (?:to ${to}|by ${ours})`),
    ],
    saysOfMoney: [
      re(`(?:as|like) <4> (?:${promised}|offered|agreed|approved|told|arranged|discussed)`), re(`${noun} <2> (?:made|given)`), re(`(?:the|your|this|that) <1> (?:promised|agreed|offered|guaranteed|granted)`), re(`${ours} <6> (?:offered|agreed|approved|authori[sz]ed|confirmed|told ${to}|said|gave ${to} <2> word)`), re(`(?:we|i) <2> (?:had |have )(?:already )?(?:offered|agreed|approved|confirmed|told) <2> ${to}`),
      re(`${to} (?:were|was|have been|had been) <2> (?:offered|told)`), re('(?:we|i) <3> confirm <3> (?:promise|agreement|offer|commitment|assurance|arrangement)'), re(`(?:keep|honou?r|stand by|stick to|fulfill?|deliver on|live up to) <2> (?:our|my|the|this|that|his|her|their) <2> (?:commitment|agreement|offer|arrangement)`),
      re(`(?:agreement|arrangement) <2> with ${ours}`), re(`(?:agreed|arranged|discussed) <2> with ${ours}`),
    ],
    not: [
      re(String.raw`(?<!as )(?:you|your (?:e-?mail|message|letter|note)) <1> (?:write|wrote|say|says|said|mention\p{L}*|state\p{L}*|report\p{L}*|describe\p{L}*|refer\p{L}*|claim\p{L}*|believe|remember|told (?:me|us)|tell (?:me|us)|have (?:written|said|told))`),
      re(String.raw`(?:customer|client|he|she|they|somebody|someone) <2> (?:writes?|wrote|says?|claims?|claimed|mentions?|mentioned|states?)`), re(String.raw`according to (?:you|your \p{L}+|the (?:customer|client))`), re(`(?:whether|if|in case|should) <8> ${any}`), re(`(?:we|i|we['’]ll|i['’]ll|i['’]m|we['’]re) <5> ${seeks}`), re(`please <2> (?:send|tell|forward|let)`),
      re(`(?:no|nobody|no one|never|not|nothing|none|cannot|neither|(?:has|have|had|was|were|did|is|are|could|can)n['’]?t) <4> ${any}`), re(String.raw`(?:cannot|can['’]?t|could not|couldn['’]?t|unable to|not|don['’]?t) <3> (?:find|see|confirm|verify|trace|locate)`),
      re(String.raw`no <2> (?:record|note|trace|entry|evidence|sign|information|mention)`), re(`(?:may|might|could|would) (?:well )?have <2> ${any}`), re('(?:supposedly|allegedly|apparently|alleged|supposed)'), re(`(?:who|whoever|which \\p{L}+) <4> ${any}`), re(`(?:checks|verifies|clarifies|looks into|finds out|will check) <8> ${any}`),
    ],
  }
})()

// ── German ──
const DE = ((): ConfirmedWords => {
  const role = String.raw`(?:kolleg\p{L}*|mitarbeiter\p{L}*|chef\p{L}*|vorgesetzt\p{L}*|hotline|kundendienst\p{L}*|kundenservice\p{L}*|kundenbetreu\p{L}*|kundenberat\p{L}*|support\p{L}*|service\p{L}*|vertrieb\p{L}*|vertret\p{L}*|verkäufer\p{L}*|verkaufsleit\p{L}*|team\p{L}*|abteilung\p{L}*|filial\p{L}*|techniker\p{L}*|monteur\p{L}*|fahrer\p{L}*|geschäftsführ\p{L}*)`
  const ours = String.raw`(?:(?:mein|unser|ein|eine)\p{L}{0,2} (?:(?:unser|mein)\p{L}{0,2} )?(?:[\p{L}-]+ ){0,2}?${role}|(?:der|die|das|dem|den|im|vom) ${role}|${titled('herr|herrn|frau|dr')})`
  const you = String.raw`(?:ihnen|dir|euch|(?:ihrer|ihrem|deiner|deinem) \p{L}+)`
  const has = '(?:hat|haben|hatte|hatten|habe)'
  const promised = '(?:zugesagt|versprochen|zugesichert|garantiert|zugestanden|bewilligt|in aussicht gestellt|eingeräumt)'
  const said = '(?:angeboten|gesagt|erklärt|mitgeteilt|bestätigt|versichert|genehmigt|freigegeben|erlaubt|zugestimmt|vereinbart|besprochen|abgesprochen|abgemacht|ausgemacht)'
  const any = `(?:${promised}|${said}|zusage|zusicherung|versprechen)`
  const noun = String.raw`(?:zusagen?|zusicherung(?:en)?|versprechens?|garantiezusage)`
  return {
    first: /zugesagt|zusag|versproch|versprech|versprach|sicherte|zusicher|zugesicher|garantier|zugestand|bewillig|aussicht|eingeräum|angeboten|gesagt|erklärt|mitgeteilt|bestätig|versicher|genehmig|freigegeben|erlaubt|zugestimmt|vereinbar|besprochen|abgesprochen|absprache|abgemacht|ausgemacht|wort/iu,
    says: [
      re(`(?:${ours}|wir|ich) <4> ${has} <2> ${you} <12> ${promised}`), re(`${has} <2> (?:${ours}|wir|ich) <2> ${you} <12> ${promised}`), re(`${has} ${you} <2> (?:${ours}) <12> ${promised}`), re(`(?:${ours}|wir|ich) ${you} <12> ${promised}`), re(`${you} (?:${ours}) <12> ${promised}`),
      re(`${you} <12> ${promised} (?:wurden?|worden|haben?|hat|hatten?|ist|sind|war|waren)`), re(`(?:wurden?|ist|sind|war|waren) ${you} <12> ${promised}`), re(`${you} (?:wurden?|ist|sind|war|waren) <12> ${promised}`),
      re(`(?:unsere|meine|die|seine|ihre|diese|unser|mein|das|sein|ihr|dieses) <2> ${noun} <2> (?:${ours}|an sie|halten|hält|halte|gilt|gelten|ein(?:halten|lösen|gehalten|gelöst)?|stehen|erfüllen|gegenüber)`), re(`${noun} (?:von|durch) ${ours}`), re(`(?:stehen?|steht) <3> zu <2> ${noun}`), re(`zu (?:unserer|unserem|meiner|meinem|dieser|diesem|der|dem) ${noun} <2> (?:stehen?|steht)`),
      re(String.raw`(?:die|das|den|der|ihre|ihren|dein\p{L}*) (?:${you} )?(?:von (?:${ours}|uns|mir) )?(?:${you} )?(?:zugesagt|versprochen|zugesichert|garantiert|zugestanden|bewilligt)e[nrs]? [\p{L}\p{N}]+`), re(`(?:${ours}|wir) (?:versprach|versprachen|sicherten?) ${you}`),
      re(`(?:hält|halten|halte) <3> (?:wort|was <4> (?:${promised}|versprach\\p{L}*))`),
    ],
    saysOfMoney: [
      re(`wie <8> (?:${promised}|angeboten|gesagt|genehmigt|freigegeben|vereinbart|besprochen|abgesprochen|abgemacht|ausgemacht)`), re(`(?:${ours}|wir|ich) <4> ${has} <2> ${you} <12> ${said}`), re(`${has} <2> (?:${ours}|wir|ich) <2> ${you} <12> ${said}`), re(`(?:${ours}|wir|ich) ${you} <12> ${said}`), re(`${ours} <4> ${has} <10> (?:${said}|${promised})`), re(`${has} ${ours} <10> (?:${said}|${promised})`),
      re(`${you} (?:wurden?|ist|sind|war|waren) <12> ${said}`), re(`(?:wurden?|ist|sind|war|waren) ${you} <12> ${said}`), re(`(?:der|die|das|ihr|ihre|ihren|den) (?:vereinbart|abgesprochen|besprochen|genehmigt|angeboten)e[nrs]? \\p{L}+`), re(`(?:gemäß|laut|entsprechend|aufgrund|nach) <2> (?:${noun}|vereinbarung|absprache)`),
      re(`bestätig(?:en|e) <8> (?:${noun}|vereinbarung|absprache)`), re(`(?:mit|von|durch) ${ours} <3> (?:vereinbart|besprochen|abgesprochen|genehmigt|zugesagt|freigegeben|abgemacht|ausgemacht)e?[nrs]?`),
    ],
    not: [
      re(String.raw`(?<!wie )(?:sie|du|ihr) <1> (?:schreiben|schrieben|schreibst|schriebst|sagen|sagten|sagst|erwähnen|erwähnten|erwähnst|berichten|berichteten|berichtest|teilen uns|teilten uns|geben an|gaben an|beziehen sich|beziehst dich|sprechen|schildern|schilderten|meinen)`), re(String.raw`(?<!wie )(?:schreiben|sagen|erwähnen|berichten|schildern|meinen) (?:sie|du|ihr),? dass`),
      re(String.raw`(?:haben|hatten|hast) (?:sie|du|ihr) <6> (?:geschrieben|erwähnt|angegeben|berichtet|geschildert)`), re(String.raw`(?:sie|du|ihr) (?:haben|hatten|hast) <6> (?:geschrieben|erwähnt|angegeben|berichtet|geschildert)`), re(String.raw`(?:kunde|kundin|er|jemand) <2> (?:schreibt|schrieb|sagt|sagte|behauptet|erwähnt|gibt an)`), re(String.raw`(?:laut|nach|gemäß) (?:ihrer|ihrem|deiner|deinem|ihren|deinen) (?:angaben?|nachricht|mail|e-mail|schreiben|aussagen?|schilderung|worten|brief)`),
      re(String.raw`(?:ihrer|ihrem|deiner|deinem) (?:angaben?|aussagen?) (?:nach|zufolge)`), re('(?:ob|falls|sofern)'), re(`wenn <8> ${any}`), re(`(?:wer|welcher \\p{L}+|den \\p{L}+, der) <8> ${any}`), re(`(?:prüft|klärt|überprüft) <12> ${any}`), re(String.raw`(?:prüfen?|klären?|abklären|nachfragen|nachsehen|herausfinden|überprüfen?|erkundige\p{L}*)`), re(`(?:bitte|können sie|könnten sie) <4> (?:senden|schicken|teilen|nennen|sagen|mitteilen|weiterleiten)`),
      re(`(?:niemand|niemandem|keiner|nie|niemals|nichts|kein|keine|keinen|keinem|weder) <10> ${any}`, { isInOne: true }), re(`nicht <1> ${any}`), re(`nicht <6> ${any}(?! haben| hat| wurde)`, { isInOne: true }), re(String.raw`(?:finden|finde|sehe|sehen|haben|habe|gibt|liegt|liegen|ergibt|ergeben) <6> (?:kein\p{L}*|nicht|nichts)`), re(`(?:könnte|könnten|dürfte|dürften|soll|sollen|sollte|sollten) <12> ${any} <1> (?:haben|worden|sein)`), re('(?:angeblich|vermeintlich|offenbar|anscheinend)\\p{L}*'),
    ],
  }
})()

// ── French ──
const FR = ((): ConfirmedWords => {
  const role = String.raw`(?:coll[èe]gues?|service(?: client| clients| commercial| après-vente)?|sav|conseill\p{L}+|vendeu\p{L}+|responsables?|chefs?|directeur|directrice|support|équipe|employée?s?|technicien\p{L}*|livreur|magasin|boutique|agence)`
  const ours = String.raw`(?:(?:mon|ma|mes|notre|nos|(?:un|une|l['’]une?) de (?:mes|nos)) (?:[\p{L}-]+ ){0,2}?${role}|(?:le|la) (?:service client|sav|support|vendeur|vendeuse|responsable|technicien)|${titled('m|mr|mme|mlle|monsieur|madame|mademoiselle')})`
  const promised = '(?:promis(?:es?)?|assurée?s?|garantie?s?|accordée?s?)'
  const said = '(?:dit|confirmée?s?|indiquée?s?|proposée?s?|offert(?:es?)?|approuvée?s?|validée?s?|autorisée?s?|acceptée?s?|convenue?s?)'
  const any = `(?:${promised}|${said}|promesse|engagement)`
  const have = '(?:a|ont|avait|avaient|avons|avions|ai|avais)'
  return {
    first: /promis|promesse|assur|garanti|accord|engagement|parole|dit|confirm|indiqu|propos|offert|approuv|valid|autoris|accept|convenu|entendu/iu,
    says: [
      re(`(?:${ours}|nous|je|j['’]) <2> (?:vous|te|t['’]) ?(?:l['’])?${have} <4> ${promised}`), re(`(?:vous|t['’]) ?(?:l['’])?${have} <4> ${promised}`), re(`(?:vous|t['’]) ?(?:a|ont|avait|avaient) été <2> ${promised}`), re(`(?:promesse|engagement) <4> (?:faite?|donnée?|prise?|reçue?) <3> (?:par|vous|nous)`),
      re(`(?:notre|ma|cette|sa|la|leur) promesse <2> (?:de|d['’]\\p{L}+|que|sera|est|faite|vous)`), re(`(?:tenir|tenons|tiendrons|tiens|honorer|honorons|honorerons|respecter|respectons|respecterons) <1> (?:notre|ma|la|cette|sa|nos|leur) <1> (?:promesses?|paroles?|engagements?)`), re(`promesse (?:de|d['’]) ?${ours}`), re(`promise?e?s? par ${ours}`),
    ],
    saysOfMoney: [
      re(`(?:comme|ainsi que) <6> (?:${promised}|dit|proposée?s?|offert(?:es?)?|approuvée?s?|convenue?s?|promesse)`), re(`\\p{N}+ (?:euros?|dollars?|francs?|livres?) ${promised}`), re(`(?:vous|t['’]) ?(?:l['’])?${have} <4> ${said}`), re(`(?:vous|t['’]) ?(?:a|ont|avait|avaient) été <2> ${said}`), re(`${ours} <2> ${have} <4> ${any}`), re(`(?:remboursement|remise|réduction|avoir|montant|geste|somme|bon|dédommagement|indemnité) <2> ${any}`), re(`(?:conformément|suite) (?:à|au) <2> (?:promesse|engagement|accord)`), re(`(?:convenu|accord|accordé) <2> avec ${ours}`),
    ],
    not: [
      re(String.raw`(?<!comme )vous <1> (?:écrivez|écriviez|dites|disiez|mentionnez|mentionniez|indiquez|indiquiez|affirmez|signalez|évoquez|parlez|expliquez|(?:avez|aviez) <1> (?:écrit|dit|mentionné|indiqué|signalé|affirmé|évoqué))`), re(String.raw`(?:client|cliente|il|elle) <2> (?:écrit|dit|affirme|mentionne)`), re(String.raw`(?:selon|d['’]après) (?:vous|vos|votre)`), re(`(?:si|au cas où|qui) <8> ${any}`), re(`s['’]ils? <8> ${any}`), re(`s['’]il vous a`),
      re(String.raw`(?:vérifi\p{L}+|renseign\p{L}+|clarifi\p{L}+|se renseigner|demander(?:ons|ai)?)`), re(String.raw`(?:aucune?|rien|jamais|personne|ne|n['’]\p{L}+) <6> ${any}`), re(String.raw`(?:trouv\p{L}+|vo(?:is|yons)|avons|ai|confirmer) <2> (?:aucune?|pas|rien)`), re(String.raw`(?:aurait|auraient|aurions) <4> ${any}`), re('(?:prétendument|soi-disant|apparemment)'),
    ],
  }
})()

// ── Spanish ──
const ES = ((): ConfirmedWords => {
  const role = String.raw`(?:compañer[oa]s?|colegas?|jef[ea]s?|encargad[oa]s?|gerentes?|supervisor(?:a|es)?|servicio(?: al cliente| de atención al cliente| técnico)?|atención al cliente|soporte|equipo|emplead[oa]s?|vendedor(?:a|es)?|asesor(?:a|es)?|agentes?|técnic[oa]s?|tienda|sucursal|oficina)`
  const ours = String.raw`(?:(?:mis?|nuestr[oa]s?|un[oa]? de (?:mis|nuestr[oa]s)) (?:[\p{L}-]+ ){0,2}?${role}|(?:el|la) (?:servicio <3> cliente|soporte|vendedor|vendedora|encargad[oa])|(?:(?:la|el) )?${titled('sr|sra|srta|señor|señora|señorita|don|doña|dr|dra')})`
  const you = '(?:le|les|te|os|se lo|se la|te lo|os lo)'
  const one = '(?:prometió|aseguró|garantizó|concedió|prometieron|aseguraron|garantizaron|concedieron|prometimos|aseguramos|garantizamos|concedimos|prometí|aseguré|garanticé)'
  const done = '(?:prometid[oa]s?|asegurad[oa]s?|garantizad[oa]s?|concedid[oa]s?)'
  const said = '(?:ofreció|ofrecieron|ofrecimos|dijo|dijeron|dijimos|confirmó|confirmaron|confirmamos|aprobó|aprobaron|aprobamos|autorizó|autorizaron|aceptó|acordó|acordamos|acordaron|ofrecid[oa]s?|dicho|confirmad[oa]s?|aprobad[oa]s?|autorizad[oa]s?|acordad[oa]s?)'
  const any = `(?:${one}|${done}|${said}|promesa|compromiso)`
  return {
    first: /promet|promesa|asegur|garantiz|ofrec|conced|dij|dicho|confirm|autoriz|aprob|acept|acord|compromiso|palabra/iu,
    says: [
      re(`${you} <2> ${one}`), re(`${you} (?:ha|han|hemos|he|había|habían|habíamos) <2> ${done}`), re(`${you} (?:fue|fueron|ha sido|han sido) <2> ${done}`), re(`(?:promesa|compromiso) <4> (?:que ${you} (?:hizo|hicieron|hicimos|dio|dieron)|hech[oa]|de ${ours})`), re(`(?:nuestra|mi|esta|la|su) promesa <2> (?:de|que|hecha|sigue|se)`),
      re(`(?:cumplir|cumplimos|cumpliremos|cumplo|mantener|mantenemos|mantendremos|respetar|respetamos|respetaremos|honrar) <2> (?:nuestra|mi|la|su|esta|lo) <1> (?:promesa|palabra|prometido)`), re(`prometid[oa]s? (?:por|de) ${ours}`),
    ],
    saysOfMoney: [
      re(`(?:como|tal como|tal y como|según lo) <6> (?:${one}|${done}|ofreció|ofrecieron|ofrecimos|dijo|dijeron|dijimos|aprobó|acordó|acordamos|acordaron|acordad[oa]s?|ofrecid[oa]s?|dicho|promesa)`), re(`\\p{N}+ (?:euros?|dólares|libras|francos|pesos) ${done}`), re(`${you} <2> ${said}`), re(`${you} (?:ha|han|hemos|he|había|habían|habíamos|fue|fueron) <2> ${said}`), re(`${ours} <4> (?:${one}|${said})`), re(`(?:reembolso|descuento|vale|abono|importe|dinero|compensación|devolución|reintegro|cantidad) <1> ${any}`), re(`(?:acordad[oa]|acuerdo|hablado) <2> con ${ours}`),
    ],
    not: [
      re(String.raw`(?<!como )(?:usted(?:es)?|nos|me) <1> (?:escribe|escriben|escribió|dice|dicen|menciona|mencionan|mencionó|comenta|comentan|comentó|indica|indican|indicó|informa|cuenta|cuentas|dices|escribes)`), re(String.raw`(?<!como )(?:escribe|dice|menciona|comenta|indica|afirma|dices|escribes|mencionas|comentas|decís) (?:usted )?que`), re(String.raw`(?:cliente|él|ella) <2> (?:escribe|dice|afirma|menciona)`), re(String.raw`según (?:usted|su|tu|sus|tus|vuestr[oa]|nos (?:dice|indica|comenta|escribe))`),
      re(`(?:si|en caso de que|quién|quien|qué \\p{L}+) <8> ${any}`), re(String.raw`(?:comprob\p{L}+|verific\p{L}+|aclar\p{L}+|averigu\p{L}+|consultar\p{L}*|revisar\p{L}*)`), re(`(?:nadie|nunca|jamás|no|nada|ning[uú]n\\p{L}*) <5> ${any}`), re(String.raw`no <3> (?:consta|encontr\p{L}+|encuentr\p{L}+|hay|tenemos|vemos|veo|podemos confirmar|puedo confirmar|figura)`), re(String.raw`(?:habría|habrían|podría|podrían) <4> ${any}`), re('(?:supuestamente|supuest[oa]|aparentemente)'),
    ],
  }
})()

// ── Italian ──
const IT = ((): ConfirmedWords => {
  const role = String.raw`(?:colleg(?:a|hi|he)|capo|responsabil[ei]|servizio(?: clienti| assistenza)?|assistenza(?: clienti)?|operator[ei]|operatrice|commess[oaie]|venditor[ei]|venditrice|impiegat[oaie]|tecnic[oi]|direttore|direttrice|negozio|filiale|team|ufficio|consulent[ei])`
  const ours = String.raw`(?:(?:(?:il|la|i|le|un|una|l['’]) ?)?(?:mi[oa]|miei|mie|nostr[oaie]) (?:[\p{L}-]+ ){0,2}?${role}|(?:il|la|l['’]) ?(?:servizio clienti|assistenza clienti|venditore|venditrice|responsabile)|(?:(?:la|il) )?${titled('sig|sig\\.ra|signor|signora|signore|dott|dottor|dottoressa')})`
  const you = String.raw`(?:le|vi|ti|glielo|gliel['’]|ve lo|ve l['’]|te lo|te l['’]|v['’]|t['’]|l['’])`
  const has = '(?:ha|hanno|aveva|avevano|abbiamo|avevamo|ho|avevo)'
  const promised = '(?:promess[oaie]|assicurat[oaie]|garantit[oaie]|concess[oaie])'
  const said = '(?:offert[oaie]|detto|confermat[oaie]|approvat[oaie]|autorizzat[oaie]|accettat[oaie]|concordat[oaie]|proposto|convenuto)'
  const any = `(?:${promised}|${said}|promessa|impegno)`
  return {
    first: /promess|assicurat|garantit|concess|offert|dett|confermat|approvat|autorizzat|accettat|concordat|propost|convenut|impegno|parola/iu,
    says: [
      re(`${you} ?${has} <4> ${promised}`), re(`${you} (?:è|sono|era|erano) stat[oaie] <2> ${promised}`), re(`(?:promessa|impegno) <4> (?:fatt[oa]|dat[oa]|pres[oa]|che ${you} ?${has}|del(?:la|l['’])? ?${ours}|di ${ours})`), re(`(?:la nostra|la mia|questa|la sua) promessa <2> (?:di|che|resta|vale|è)`),
      re(`(?:mantenere|manteniamo|manterremo|mantengo|rispettare|rispettiamo|rispetteremo|onorare|onoriamo) <2> (?:la|questa|il|nostra|nostro) <2> (?:promessa|parola|impegno)`), re(`promess[oaie] d(?:a|al|alla|ai|all['’]) ?${ours}`),
    ],
    saysOfMoney: [
      re(`(?:come|così come) <6> (?:${promised}|offert[oaie]|detto|approvat[oaie]|concordat[oaie]|proposto|convenuto)`), re(`\\p{N}+ (?:euro|dollari|franchi|sterline) ${promised}`), re(`${you} ?${has} <4> ${said}`), re(`${you} (?:è|sono|era|erano) stat[oaie] <2> ${said}`), re(`${ours} <2> ${has} <4> ${any}`), re(`(?:rimborso|sconto|buono|importo|risarcimento|accredito|indennizzo|somma) <1> ${any}`), re(`(?:concordato|convenuto|accordo|accordi) <2> con (?:il |la |i |l['’])?${ours}`),
    ],
    not: [
      re(String.raw`(?<!come )(?:lei|voi|tu|ci|mi) <1> (?:scrive|scrivete|scrivi|dice|dite|dici|menziona|menzionate|riferisce|riferite|segnala|segnalate|indica|indicate|ha <1> (?:scritto|detto|riferito|segnalato|indicato))`), re(String.raw`(?<!come )(?:scrive|dice|menziona|riferisce|segnala|afferma|scrivete|dite|scrivi|dici|riferite) che`), re(String.raw`cliente <2> (?:scrive|dice|afferma|sostiene)`), re(String.raw`secondo (?:lei|voi|te|quanto|la sua|il suo|la vostra|il vostro)`),
      re(`(?:se|nel caso|chi|quale \\p{L}+) <8> ${any}`), re(String.raw`(?:verific\p{L}+|controll(?:o|iamo|are|erò|eremo|ando)|chiarir\p{L}+|chiarendo|accert\p{L}+|informarmi|informarci)`), re(`(?:nessun\\p{L}*|mai|non|niente|nulla) <5> ${any}`), re(String.raw`non <3> (?:risulta|risultano|trov\p{L}+|c['’]è|abbiamo|vedo|vediamo|posso|possiamo)`), re(String.raw`(?:avrebbe|avrebbero|sarebbe) <4> ${any}`), re('(?:presunt[oa]|a quanto pare|apparentemente)'),
    ],
  }
})()

// ── Dutch ──
const NL = ((): ConfirmedWords => {
  const role = String.raw`(?:collega(?:['’]?s)?|chef|managers?|leidinggevende|klantenservice|service|helpdesk|medewerk(?:er|ster)s?|verkoper|verkoopster|verkopers|vertegenwoordiger|winkel|filiaal|team|monteur|bezorger|chauffeur|adviseur|afdeling)`
  const ours = String.raw`(?:(?:mijn|onze?|een|één) (?:van (?:mijn|onze) )?(?:[\p{L}-]+ ){0,2}?${role}|de (?:klantenservice|helpdesk|verkoper|verkoopster|monteur|medewerker|medewerkster)|${titled('dhr|mevr|mw|meneer|mevrouw|de heer|dr')})`
  const you = '(?:u|je|jou|jullie)'
  const has = '(?:heeft|hebben|had|hadden|heb)'
  const promised = '(?:beloofd|toegezegd|gegarandeerd|verzekerd|toegekend)'
  const said = '(?:aangeboden|gezegd|verteld|bevestigd|meegedeeld|goedgekeurd|toegestaan|afgesproken|overeengekomen|besproken)'
  const any = `(?:${promised}|${said}|belofte|toezegging)`
  return {
    first: /belo[fo]|toegezegd|toezegging|gegarandeerd|verzeker|toegekend|aangeboden|gezegd|verteld|bevestig|meegedeeld|goedgekeurd|toegestaan|afgesproken|afspraak|overeengekomen|besproken|woord/iu,
    says: [
      re(`(?:${ours}|wij|we|ik) <4> ${has} <2> ${you} <12> ${promised}`), re(`${has} <2> (?:${ours}|wij|we|ik) <2> ${you} <12> ${promised}`), re(`(?:${ours}|wij|we|ik) ${you} <12> ${promised}`), re(`${you} <2> (?:is|zijn|werd|was|waren) <12> ${promised}`), re(`(?:is|zijn|werd|was|waren) ${you} <12> ${promised}`),
      re(`(?:${ours}|wij|we) (?:beloofden?|verzekerden?|garandeerden?) ${you}`), re(`(?:onze|mijn|deze|de|zijn|haar) (?:belofte|toezegging) <3> (?:van|aan|om|dat|na|nakomen|komen)`), re(`(?:belofte|toezegging) (?:van|door) ${ours}`), re(`(?:houden|houd|staan) <2> (?:ons|aan|achter) <2> (?:belofte|toezegging|woord)`), re(String.raw`(?:de|het|uw|je) (?:aan ${you} )?(?:beloofde|toegezegde|gegarandeerde) [\p{L}\p{N}]+`),
    ],
    saysOfMoney: [
      re(`zoals <8> (?:${promised}|aangeboden|gezegd|goedgekeurd|afgesproken|overeengekomen|besproken)`), re(`(?:${ours}|wij|we|ik) <4> ${has} <2> ${you} <12> ${said}`), re(`${has} <2> (?:${ours}|wij|we|ik) <2> ${you} <12> ${said}`), re(`(?:${ours}|wij|we|ik) ${you} <12> ${said}`), re(`${ours} <4> ${has} <10> ${any}`), re(`${you} <2> (?:is|zijn|werd|was|waren) <12> ${said}`), re(String.raw`(?:de|het|uw|je) (?:afgesproken|overeengekomen|aangeboden|goedgekeurde) [\p{L}\p{N}]+`),
      re(`(?:volgens|conform) <1> (?:afspraak|toezegging|belofte)`), re(`(?:met|door) ${ours} <3> (?:afgesproken|overeengekomen|besproken|goedgekeurd|toegezegd|beloofd)`),
    ],
    not: [
      re(String.raw`(?<!zoals )(?:u|je|jullie) <1> (?:schrijft|schreef|schrijven|schreven|zegt|zei|zeggen|noemt|noemde|vermeldt|vermeldde|meldt|meldde|geeft aan|gaf aan)`), re(String.raw`(?<!zoals )(?:schrijft|zegt|noemt|vermeldt|meldt) (?:u|je|jullie),? dat`), re(String.raw`(?:u|je|jullie) (?:hebt|heeft|hebben) <6> (?:geschreven|vermeld|gemeld|aangegeven|genoemd)`), re(String.raw`(?:klant|hij|zij) <2> (?:schrijft|zegt|beweert|meldt)`), re(String.raw`volgens (?:u|uw|jou|jouw|je|jullie)`),
      re(`(?:of|als|indien|wie|welke \\p{L}+) <10> ${any}`), re(`(?:controleert|onderzoekt) <12> ${any}`), re(String.raw`(?:controle(?:er|ren)|nakijken|navragen|nagaan|uitzoeken|na te gaan|zoek\p{L}* <3> uit|ga <3> na|vraag <3> na|gaan <3> na)`), re(`(?:niemand|nooit|niet|niets|geen) <6> ${any}`), re(String.raw`(?:vinden|vind|zie|zien|hebben|heb|is|staat) <6> (?:geen|niet|niets)`), re(String.raw`(?:zou|zouden) <12> ${any}`), re('(?:vermeend|zogenaamd|blijkbaar|kennelijk)\\p{L}*'),
    ],
  }
})()

// ── Portuguese ──
const PT = ((): ConfirmedWords => {
  const role = String.raw`(?:coleg(?:a|as|o|os)|chefes?|gerentes?|supervisor(?:a|es)?|atendentes?|atendimento(?: ao cliente)?|serviço(?: ao cliente| de apoio ao cliente)?|apoio ao cliente|funcionári[oa]s?|vendedor(?:a|es)?|equipe|equipa|suporte|técnic[oa]s?|loja|filial|consultor(?:a|es)?)`
  const ours = String.raw`(?:(?:(?:o|a|os|as|um|uma) )?(?:meus?|minhas?|noss[oa]s?) (?:[\p{L}-]+ ){0,2}?${role}|(?:o|a) (?:atendente|atendimento|apoio ao cliente|vendedor|vendedora|suporte)|(?:[ao] )?${titled('sr|sra|senhor|senhora|dona|dr|dra')})`
  const you = '(?:lhes?|te|vos|a você|ao senhor|à senhora)'
  const one = '(?:prometeu|garantiu|assegurou|concedeu|prometeram|garantiram|asseguraram|concederam|prometemos|garantimos|asseguramos|concedemos|prometi|garanti)'
  const done = '(?:prometid[oa]s?|garantid[oa]s?|assegurad[oa]s?|concedid[oa]s?)'
  const said = '(?:ofereceu|ofereceram|oferecemos|disse|disseram|dissemos|confirmou|confirmaram|confirmamos|aprovou|aprovaram|aprovamos|autorizou|autorizaram|acordou|acordámos|acordamos|combinou|combinámos|combinamos|oferecid[oa]s?|dito|confirmad[oa]s?|aprovad[oa]s?|autorizad[oa]s?|acordad[oa]s?|combinad[oa]s?)'
  const any = `(?:${one}|${done}|${said}|promessa|compromisso)`
  return {
    first: /promet|promessa|garant|assegur|oferec|disse|dito|confirm|conced|aprov|autoriz|combin|acord|compromisso|palavra/iu,
    says: [
      re(`${you} <2> ${one}`), re(`${one}[- ](?:lhes?|te|vos|a você|ao senhor|à senhora)`), re(`${ours} <4> ${one}`), re(`${you} <1> (?:foi|foram|tinha sido|havia sido|tinha|tinham|havia|haviam|tínhamos) <2> ${done}`), re(`(?:foi|foram)-(?:lhes?|te|vos) <2> ${done}`), re(`(?:promessa|compromisso) <4> (?:que ${you} (?:fez|fizeram|fizemos|deu|deram)|feit[oa]|d(?:e|o|a) ${ours})`),
      re(`(?:nossa|minha|esta|essa|a sua) promessa <2> (?:de|que|feita|mantém|continua)`), re(`(?:cumprir|cumprimos|cumpriremos|cumpro|manter|mantemos|manteremos|honrar|honramos|honraremos) <2> (?:nossa|minha|a|sua|esta|o) <1> (?:promessa|palavra|prometido)`), re(`prometid[oa]s? (?:pel[oa]s?|por) ${ours}`), re(`prometid[oa]s? (?:pel[oa]s?) (?:meu|minha|noss[oa]) <1> ${role}`),
    ],
    saysOfMoney: [
      re(`(?:como|conforme|tal como) <6> (?:${one}|${done}|ofereceu|ofereceram|oferecemos|disse|disseram|dissemos|aprovou|acordou|acordámos|acordamos|combinou|combinámos|combinamos|oferecid[oa]s?|acordad[oa]s?|combinad[oa]s?|promessa)`), re(`\\p{N}+ (?:euros?|dólares|libras|francos|reais) ${done}`), re(`${you} <2> ${said}`), re(`${you} <1> (?:foi|foram|tinha|tinham|havia|haviam) <2> ${said}`), re(`${ours} <4> ${said}`), re(`(?:reembolso|desconto|vale|crédito|valor|dinheiro|compensação|devolução|estorno|montante) <1> ${any}`), re(`(?:acordado|combinado|acordo) <2> com ${ours}`),
    ],
    not: [
      re(String.raw`(?<!como |conforme )(?:você|vocês|o senhor|a senhora|nos|me) <1> (?:escreve|escreveu|diz|dizem|menciona|mencionou|refere|referiu|indica|indicou|informa|informou|relata|relatou|conta)`), re(String.raw`(?<!como |conforme )(?:escreve|diz|menciona|refere|indica|afirma|relata|escreves|dizes|mencionas) que`), re(String.raw`cliente <2> (?:escreve|diz|afirma|alega|refere)`), re(String.raw`(?:segundo|de acordo com) (?:você|o senhor|a senhora|a sua|o seu|sua|seu|a tua)`),
      re(`(?:se|caso|quem|qual \\p{L}+) <8> ${any}`), re(String.raw`(?:verific\p{L}+|confirmar se|esclarec\p{L}+|apurar\p{L}*|averigu\p{L}+|consultar\p{L}*)`), re(`(?:ninguém|nunca|jamais|não|nada|nenhum\\p{L}*) <5> ${any}`), re(String.raw`não <3> (?:consta|encontr\p{L}+|há|temos|vemos|vejo|podemos|posso|conseguimos|consigo)`), re(String.raw`(?:teria|teriam|poderia|poderiam) <4> ${any}`), re('(?:supostamente|supost[oa]|alegadamente|aparentemente)'),
    ],
  }
})()

// ── Polish ──
const PL = ((): ConfirmedWords => {
  const role = String.raw`(?:koleg\p{L}*|koleżan\p{L}*|pracowni\p{L}*|szef\p{L}*|kierowni\p{L}*|przełożon\p{L}*|konsultant\p{L}*|infolini\p{L}*|obsług\p{L}*|sprzedawc\p{L}*|sprzedawczyni\p{L}*|dział\p{L}*|firm\p{L}*|sklep\p{L}*|doradc\p{L}*|technik\p{L}*|serwis\p{L}*|zesp[oó]ł\p{L}*|zespoł\p{L}*)`
  const ours = String.raw`(?:(?:mój|moja|moje|mojego|mojej|moim|nasz|nasza|nasze|naszego|naszej|naszym|nasi) (?:[\p{L}-]+ ){0,2}?${role}|${role} z naszej|(?:konsultant|konsultantka|pracownik|pracownica|sprzedawca|sprzedawczyni))`
  const you = '(?:panu|pani|państwu|ci|tobie|wam)'
  const promised = String.raw`(?:obieca\p{L}+|zapewni[łl]\p{L}*|zapewniono|zagwarantowa\p{L}+|przyrzek\p{L}+|przyzna[łln]\p{L}*)`
  const said = String.raw`(?:zaproponowa\p{L}+|zaoferowa\p{L}+|powiedzia\p{L}+|powiedziano|potwierdzi[łl]\p{L}*|potwierdzono|zatwierdzi[łl]\p{L}*|zatwierdzon\p{L}+|zaakceptowa\p{L}+|uzgodni\p{L}+|uzgodnion\p{L}+|ustali[łl]\p{L}*|ustal(?:on|eni)\p{L}+|umówi\p{L}+|umówion\p{L}+)`
  const noun = String.raw`(?:obietnic\p{L}*|zobowiązani\p{L}*)`
  const any = `(?:${promised}|${said}|${noun})`
  return {
    first: /obiec|obietnic|zobowiąz|zapewni|zagwarant|zapropon|zaofer|przyrzek|przyzna|powiedz|potwierdz|zatwierdz|zaakcept|uzgodn|ustal|umówi|słow/iu,
    says: [
      re(`(?:${ours}|my|ja) <4> ${promised} <2> ${you}`), re(`(?:${ours}) <3> ${you} <2> ${promised}`), re(`${promised} <1> ${you}`), re(`${you} <2> (?:obiecano|zapewniono|zagwarantowano|przyrzeczono|obiecaliśmy|obiecałem|obiecałam|zapewniliśmy|zagwarantowaliśmy)`),
      re(`${noun} <4> (?:złożon\\p{L}+|dan\\p{L}+|${ours}|${you})`), re(`(?:dotrzym\\p{L}+|spełni\\p{L}+|wywiąż\\p{L}+|wywiązujemy) <3> (?:słowa|${noun})`), re(`(?:nasza|naszą|naszej|moja|ta|tę) ${noun}`), re(String.raw`(?:obiecan\p{L}+) (?:przez ${ours}|${you})`),
    ],
    saysOfMoney: [
      re(`(?:jak|zgodnie z|tak jak) <6> (?:${promised}|${noun}|zaproponowa\\p{L}+|powiedzia\\p{L}+|uzgodni\\p{L}+|uzgodnion\\p{L}+|ustali[łl]\\p{L}*|ustal(?:on|eni)\\p{L}+|umówi\\p{L}+)`), re(`obiecan\\p{L}+ <1> \\p{N}+`), re(`\\p{N}+ (?:euro|zł\\p{L}*|dolar\\p{L}*) ${promised}`), re(`(?:${ours}|my) <6> ${said}`), re(`${you} <2> ${said}`), re(`${said} <1> ${you}`), re(String.raw`(?:obiecan\p{L}+|uzgodnion\p{L}+|przyznan\p{L}+|zatwierdzon\p{L}+) <1> (?:zwrot\p{L}*|rabat\p{L}*|kwot\p{L}*|bon\p{L}*|zniżk\p{L}*|rekompensat\p{L}*|pieni\p{L}+)`),
      re(String.raw`(?:zwrot\p{L}*|rabat\p{L}*|kwot\p{L}*|bon\p{L}*|zniżk\p{L}*|rekompensat\p{L}*|pieni\p{L}+) <2> (?:obiecan\p{L}+|uzgodnion\p{L}+|przyznan\p{L}+|zatwierdzon\p{L}+)`), re(`(?:uzgodni\\p{L}+|ustali\\p{L}+|ustalen\\p{L}+) <2> z ${ours}`),
    ],
    not: [
      re(String.raw`(?<!jak )(?:pan|pani|państwo|ty)? ?(?:pisze|piszą|napisał|napisała|napisali|piszesz|mówi pan|mówi pani|wspomina|wspomniał|wspomniała|wspominasz|twierdzi|informuje|podaje)(?: pan| pani| państwo)?,? że`), re(String.raw`klient\p{L}* <2> (?:pisze|twierdzi|mówi|podaje)`), re(String.raw`(?:według|zdaniem) (?:pana|pani|państwa|ciebie|twojej|twojego)`), re(`(?:czy|jeśli|jeżeli|gdyby|kto|który \\p{L}+) <8> ${any}`),
      re(String.raw`(?:sprawdz\p{L}+|zweryfik\p{L}+|wyjaśni\p{L}+|ustalam|ustalamy|dowiem się|dowiemy się|zapytam|zapytamy)`), re(`(?:nikt|nigdy|nie|nic|żadn\\p{L}+) <5> ${any}`), re(String.raw`(?:nie <3> (?:znajduj\p{L}+|znalaz\p{L}+|widz\p{L}+|ma|mamy|mogę|możemy)|brak)`), re(String.raw`miał\p{L}* <4> ${any}`), re('(?:rzekomo|rzekom\\p{L}+|podobno)'),
    ],
  }
})()

export const CONFIRMED_IN: readonly ConfirmedWords[] = [EN, DE, FR, ES, IT, NL, PT, PL]
