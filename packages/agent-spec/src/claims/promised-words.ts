/**
 * How people write that somebody of ours has promised, said or approved something (`promised.ts`), in the languages of most letters. `<3>` stands for up to
 * three words in between. Each phrase names whoever is said to have done it, or nobody at all: what a neighbour or a bank has promised is no word of ours.
 */
import { re } from '../own-data/pattern.ts'

export interface PromisedWords {
  /** A sentence without one of these words says nothing of it, and most sentences have none. */
  first: RegExp
  says: readonly RegExp[]
  /** "You said that ...", and "a friendly lady said that ...". It counts only where the sentence speaks of something that they get. */
  saidThat: RegExp
  /** "Nobody has promised me anything." */
  not: RegExp
}

/** `Ms Berger`, with a name behind it. */
const titled = (titles: string): string => String.raw`(?:${titles})\.? \p{L}[\p{L}’'-]+`

// ── English ──
const EN = (() => {
  const role = String.raw`(?:colleagues?|co-?workers?|boss|managers?|supervisors?|superior|director|ceo|owner|team|support|helpdesk|help desk|service|customer (?:service|care|support)|hotline|call ?cent(?:er|re)|employees?|staff|sales ?(?:rep|reps|person|people|man|woman|team|department)?|representatives?|reps?|agents?|assistants?|advis[eo]rs?|consultants?|accounting|accounts department|billing(?: department)?|department|office|company|firm|shop|store|branch|technicians?|engineers?|fitters?|drivers?|receptionist|reception|chat ?bot|bot|people|guys?|lady|gentleman)`
  const ours = String.raw`(?:your (?:[\p{L}-]+ ){0,2}?${role}|(?:(?:the|customer) )?(?:support|service|help ?desk|hotline|call ?cent(?:er|re)|care)(?= (?:team|desk|agent|has|had|have|said|told|promised|assured|confirmed|guaranteed|offered|approved))|${titled('mrs?|ms|miss|dr')}|(?:one|some|somebody|someone|anybody|anyone|a (?:lady|gentleman|man|woman|person|colleague|member)) <1> (?:of you|(?:from|at|in|of|on) your <2> ${role})|(?:the|a) <1> (?:lady|gentleman|man|woman|person|colleague|guy|girl) <1> (?:on the (?:phone|telephone|hotline)|i (?:spoke|talked) (?:to|with)|in (?:the|your) (?:shop|store|branch|office)))`
  const how = String.raw`(?:(?:have|had|has|already|also|even|clearly|always|once|really|explicitly|expressly|verbally|personally|kindly|then|both|all|just|recently|yesterday|yourselves|yourself) ){0,3}`
  const to = '(?:me|us|my (?:wife|husband|partner|mother|father|son|daughter|assistant|secretary))'
  const promised = '(?:promised|assured|guaranteed|offered|granted)'
  const one = String.raw`(?:i|we|you|he|she|it|they|that|this|there|the|my)(?:['’](?:d|ll|s|re|m))?`
  const gives = String.raw`(?:would|could|can|will|may|free|no problem|fine|ok|okay|waived?|refund\p{L}*|reimburs\p{L}*|discount|credit|voucher|replac\p{L}*|(?:i|we|you|it|he|she|they)['’](?:d|ll))`
  const thing = '(?:that|i|we|it|you|he|she|they|there|this|the|my|our|a|an|to (?:keep|expect))'
  const approved = String.raw`(?:approved|authori[sz]ed|okayed|ok['’]d|signed off|signed it off|agreed to|agreed that|agreed on|cleared|confirmed that|confirmed to ${to}|given (?:me|us|his|her|their|the|it) <1> (?:ok|okay|approval|permission|go-?ahead|green light|blessing|consent)|given <1> (?:approval|permission)|said yes)`
  const voice = '(?:on the (?:phone|telephone|hotline)|by (?:phone|telephone)|over the (?:phone|telephone)|in (?:your|the) (?:shop|store|branch|office|chat)|in your <2> (?:shop|store|branch|office|chat)|when i <1> (?:called|phoned|rang|spoke|was))'
  return {
    saidThat: re(String.raw`you ${how}(?:said|told ${to}|wrote|confirmed|mentioned|agreed)|${ours} <4> (?:said|told ${to}|wrote|stated|mentioned)|(?:a|the|one|some) (?:\p{L}+ ){0,2}?(?:lady|gentleman|woman|man|guy|girl|person|colleague|employee|member of staff) <4> (?:said|told ${to}|promised|confirmed|assured ${to})`),
    first: /promis|assur|guarante|offered|granted|told|said|stated|mentioned|wrote|writing|permission|\bok\b|consent|\bper\b|deal\b|approv|authori[sz]|okay|ok['’]d|signed|agree|discuss|arrang|confirm|clear|according|given/iu,
    not: re(String.raw`(?:nobody|no one|noone|none|never|not|nothing|(?:has|have|had|was|were|did)n['’]?t) <2> (?:promised|assured|guaranteed|offered|told|said|approved|authori[sz]ed|agreed|promise|offer|tell|approve|authori[sz]e|agree)`),
    says: [
      re(`${ours} <6> ${promised} ${to}`), re(`${ours} <6> ${promised} <3> to ${to}`), re(`${ours} <6> told ${to} <2> ${thing}`), re(`${ours} <6> (?:said|stated|mentioned|wrote(?: ${to})?) <2> ${one} <6> ${gives}`), re(`${ours} <6> (?:said|stated|mentioned|wrote(?: ${to})?) <1> ${gives}`), re(`${ours} <6> (?:told|wrote) ${to} <1> ${one}`),
      re(`you ${how}(?:said|wrote) <1> ${one} <4> ${gives}`), re(`you ${how}(?:said|wrote) <1> ${gives}`), re(`they ${how}(?:told|promised|assured|offered) ${to} <4> ${voice}`), re(`${voice} <2> they ${how}(?:told|promised|assured|offered) ${to}`),
      re(`per <1> (?:my|our|the) <2> (?:call|conversation|chat|talk|e-?mail) with ${ours}`), re(`(?:agreement|arrangement|deal) <1> with (?:you|${ours})`), re(`(?:in writing|ok|okay|approval|permission|word|confirmation|consent) <1> (?:from|of|by) ${ours}`),
      re(`${ours} <6> confirmed (?:to ${to}|that|the|my|our|a|in writing|it|this)`), re(`you ${how}${promised} ${to}`), re(`you ${how}told ${to} ${thing} <4> (?:get|refund|free|back|can|could|would|will|receive|replace|credit|discount)`), re(`you ${how}confirmed to ${to}`), re(`you ${how}(?:promised|guaranteed|agreed) (?:that|to|a|an|the|this)`),
      re(`(?:i|we|${to}) (?:was|were|have been|had been|has been|am|are) <2> (?:promised|assured|guaranteed)(?! by (?:my|our|the (?:bank|post|carrier|manufacturer|seller)))`), re(`(?:i|we)['’](?:ve|d) been <2> (?:promised|assured|guaranteed|offered|told) <1> (?:by ${ours}|${voice})`), re(`(?:i|we)['’](?:ve|d) been <2> (?:promised|assured|guaranteed)(?! by)`), re(`(?:was|were|has been|had been|have been) <2> (?:promised|guaranteed|assured) to ${to}`),
      re(`(?:i|we) (?:was|were|have been|had been) <2> (?:told|offered|granted) <4> (?:by (?:your|${ours})|${voice})`), re(`(?:i|we) (?:was|were|have been|had been) (?:told|offered) <16> ${voice}`), re(`${voice} <3> (?:i|we) (?:was|were) <2> (?:told|offered|assured|promised)`),
      re(`${ours} <6> ${approved}`), re(`(?:confirmed|okayed|granted) <2> by ${ours}`), re(`${ours} <6> (?:promised|guaranteed|assured) <1> (?:a|an|the|that|to|it|this|my|our|\\p{N}[\\p{N}.,]*)`), re('it was <1> (?:promised|agreed|guaranteed) <1> that (?:i|we)'), re(`(?:approved|authori[sz]ed|cleared|agreed|arranged|signed off|promised|guaranteed|discussed) <3> (?:by|with) (?:you(?= (?:on|by|last|over|yesterday|already|in|at|and))|${ours})`), re(`according to ${ours}`),
      re(`as (?:you|${ours}) <3> (?:promised|agreed|assured|offered|told|said|confirmed)`), re(`(?:my|our) <1> (?:boss|manager|supervisor|team lead(?:er)?|head of department|director|ceo) <3> ${approved}`),
      re(`(?:your|the|a|an) (?:verbal |oral |written |firm )?(?:promise|assurance|commitment) (?:from (?:you|${ours})|to (?:me|us)|on the phone|by (?:phone|telephone)|(?:that )?i (?:was|got|received))`), re('your (?:verbal |oral |written |firm )?(?:promise|assurance|commitment) (?:of|that|to)'),
    ],
  }
})()

// ── German ──
const DE = (() => {
  const role = String.raw`(?:kolleg\p{L}*|mitarbeiter\p{L}*|chef\p{L}*|boss|vorgesetzt\p{L}*|hotline|kundendienst\p{L}*|kundenservice|kundenbetreu\p{L}*|kundenberat\p{L}*|support|service\p{L}*|vertrieb\p{L}*|vertret\p{L}*|verkäufer\p{L}*|verkaufsleit\p{L}*|berater\p{L}*|abteilung|team\p{L}*|firma|filial\p{L}*|laden|geschäft\p{L}*|büro|techniker\p{L}*|monteur\p{L}*|fahrer\p{L}*|buchhaltung|rechnungsabteilung|außendienst\p{L}*|innendienst|assistent\p{L}*|sachbearbeiter\p{L}*|ansprechpartner\p{L}*|chatbot|bot|haus\p{L}*|zentrale|leitung|leiter\p{L}*|personal|leute\p{L}*|dame|herr|unternehmen)`
  const your = '(?:ihr|ihre|ihrer|ihrem|ihren|ihres|euer|eure|eurer|eurem|euren|dein|deine|deiner|deinem|deinen)'
  const ours = String.raw`(?:${your} (?:[\p{L}-]+ ){0,2}?${role}|(?:der|die|das|dem|den|im|beim|vom) (?:kundendienst|kundenservice|kundenbetreuung|support|service|hotline|verkäufer(?:in)?|chef(?:in)?|vertrieb|monteur(?:in)?|techniker(?:in)?|fahrer(?:in)?|filiale)|${titled('herrn?|frau|hr|fr|dr')}|(?:jemand|einer|eine|eine[rnms]? (?:dame|herrn?|frau|mann|kollegin?|kollegen|mitarbeiter\p{L}*)|die dame|der herr|dem herrn|der dame) <2> (?:von ihnen|bei ihnen|von euch|bei euch|aus ${your}|von ${your}|in ${your}|am telefon|an der hotline|im laden|in der filiale|mit (?:der|dem) ich))`
  const me = String.raw`(?:mir|uns|(?:meine|unsere)[mr] \p{L}+)`
  const has = '(?:hat|haben|hatte|hatten|habt|hattet|hast)'
  const promised = '(?:zugesagt|versprochen|zugesichert|garantiert|angeboten|zugestanden|bewilligt|gewährt|in aussicht gestellt|eingeräumt)'
  const said = '(?:gesagt|erklärt|mitgeteilt|bestätigt|erzählt|versichert|gemeint)'
  const approved = '(?:genehmigt|freigegeben|erlaubt|abgesegnet|bewilligt|zugestimmt|abgenickt|gestattet|(?:sein|ihr|das) (?:ok|okay|einverständnis|zustimmung) gegeben|(?:seine|ihre|die) (?:zustimmung|freigabe|erlaubnis) (?:gegeben|erteilt))'
  const agrees = '(?:(?:ist|sind|war|waren) <3> (?:einverstanden|informiert)|(?:weiß|wissen|wusste) <3> bescheid)'
  const arranged = '(?:besprochen|vereinbart|abgesprochen|abgestimmt|geklärt|abgeklärt|ausgemacht|zugesagt|versprochen|abgemacht)'
  const phone = '(?:am telefon|telefonisch|an der hotline|im laden|in der filiale|in ihrer filiale|in ihrem (?:laden|geschäft|chat)|bei ihnen|im chat)'
  const you = '(?:sie|ihr|du|man)'
  const said2 = '(?:sagten?|versicherten?|bestätigten?|erklärten?|schrieben?|schrieb)'
  const promised2 = '(?:versprach|versprachen|garantierten?|sicherten?|boten?|boten|gewährten?)'
  return {
    saidThat: re(String.raw`(?:sie|ihr|du|man) (?:haben|hatten|habt|hattet|hast|hattest|hat|hatte) <4> (?:gesagt|bestätigt|geschrieben|gemeint|erklärt)|${ours} <3> (?:sagten?|meinten?|${has} <6> ${said})|(?:sie sagten|ihr sagtet|du sagtest|man sagte)|(?:die|eine|der|ein) (?:\p{L}+ ){0,2}?(?:dame|herr|frau|mann|kollegin?|mitarbeiter(?:in)?) <4> (?:sagte|meinte|versprach|bestätigte|hat <4> (?:gesagt|gemeint|bestätigt|versprochen|zugesagt))`),
    first: /zugesagt|zusage|versproch|versprech|versprach|sicherte|einverstanden|bescheid|informiert|sagte|meinte|schrieb|erklärte|bestätigte|garantierte|gewährte|\bbot|versicher|zusicher|zugesicher|garantier|angeboten|aussicht|gesagt|erklärt|mitgeteilt|bestätigt|erzählt|gemeint|genehmig|freigegeben|freigabe|erlaubt|abgesegnet|bewillig|zugestimmt|zustimmung|abgenickt|gestattet|einverständnis|okay|\bok\b|besprochen|vereinbart|abgesprochen|abgestimmt|geklärt|abgeklärt|ausgemacht|abgemacht|laut|aussage|gemäß|eingeräumt|gewährt|zugestanden|hieß|heißt/iu,
    not: re(String.raw`(?:niemand|keiner|nie|niemals|nicht|nichts|kein\p{L}*) <6> (?:zugesagt|versprochen|zugesichert|garantiert|angeboten|gesagt|mitgeteilt|bestätigt|genehmigt|freigegeben|erlaubt|bewilligt|zugestimmt|besprochen|vereinbart|abgesprochen)`),
    says: [
      re(`${ours} <6> ${has} <3> ${me} <10> (?:${promised}|${said})`), re(`(?:mir|uns) <4> ${has} <2> ${ours} <10> (?:${promised}|${said})`), re(`${has} <2> ${me} <4> ${ours} <10> (?:${promised}|${said})`), re(`(?:${ours} <4> ${me}|${me} ${ours}) <10> (?:${promised}|${said}) ${has}`),
      re(`(?:mir|uns) <2> (?:von|durch) ${ours} <10> (?:${promised}|${said})`), re(`${you} ${has} <2> ${me} <10> ${promised}`), re(`es (?:wurde|war|ist) <4> (?:${promised}|vereinbart|abgemacht), dass (?:ich|wir)`), re(`${has} ${you} <2> (?:mir|uns) <10> ${promised}`), re(`(?:mir|uns) ${has} ${you} <10> ${promised}`), re(`${you} (?:mir|uns) <10> ${promised} ${has}`),
      re(`(?:${ours}|${you}) <3> ${promised2} (?:mir|uns)`), re(`${ours} <3> ${said2} (?:mir|uns)`), re(`${ours} <3> (?:sagten?|meinten?|schrieb|schrieben) <1> (?:dass|ich|das|wir|es|sie|die|der)`), re(`${you} sagten? (?:mir|uns) <4> ${phone}`),
      re(`man ${has} <2> (?:mir|uns) <10> ${said}`), re(`${has} man <2> (?:mir|uns) <10> ${said}`), re(`(?:mir|uns) ${has} man <10> ${said}`), re(`man (?:mir|uns) <10> ${said} ${has}`), re(`${you} ${has} <2> (?:mir|uns) <4> ${phone} <6> ${said}`),
      re(`(?:mir|uns) (?:wurde|wurden|war|waren|ist|sind) <10> ${promised}(?! von (?:mein|unser|der bank|dem hersteller))`), re(`(?:wurde|wurden|ist|sind|war|waren) (?:mir|uns) <10> ${promised}`), re(`(?:mir|uns) <10> ${promised} (?:wurde|wurden|worden)`),
      re(`(?:mir|uns) wurde <4> ${phone} <8> ${said}`), re(`${phone} <2> wurde (?:mir|uns) <8> ${said}`), re(`wurde (?:mir|uns) <4> ${phone} <8> ${said}`), re(`(?:hieß|heißt) es <3> ${phone}`), re(`${phone} (?:hieß|heißt) es`),
      re(`${ours} <4> ${has} <8> ${approved}`), re(`${has} <2> ${ours} <8> ${approved}`), re(`${ours} <2> ${agrees}`), re(`(?:zusage|zusicherung|genehmigung|freigabe|erlaubnis|okay|ok|zustimmung) <1> (?:von|durch) ${ours}`), re(`(?:von|durch) ${ours} <6> (?:${approved}|${promised})`), re(`mit ${ours} <8> ${arranged}`), re(`${arranged} <3> mit ${ours}`), re(`(?:laut|gemäß|nach aussage (?:von )?|nach auskunft (?:von )?) ?${ours}`),
      re(`(?:mein|unser|meine|unsere) <1> (?:chef|chefin|vorgesetzte|vorgesetzter|abteilungsleiter|abteilungsleiterin|teamleiter|teamleiterin|geschäftsführer|geschäftsführerin) <4> ${has} <6> ${approved}`),
      re(String.raw`(?:laut|gemäß|trotz|entgegen|wegen|aufgrund) (?:${your} )(?:\p{L}+ )?(?:zusage|zusicherung|versprechens?)`), re(String.raw`(?:die|eine|ihre|eure) (?:\p{L}+ )?(?:zusage|zusicherung|garantie) (?:von|durch) ${ours}`),
    ],
  }
})()

// ── French ──
const FR = (() => {
  const role = String.raw`(?:coll[èe]gues?|service(?: client| clients| commercial| après-vente)?|sav|conseill\p{L}+|vendeu\p{L}+|responsables?|patron\p{L}*|chefs?|chef(?:fe)?|directeur|directrice|gérante?|supérieure?|hotline|support|équipe|employée?s?|technicien\p{L}*|livreur\p{L}*|chauffeur|magasin|boutique|agence|société|entreprise|standard|assistante?s?|commercial\p{L}*|comptabilité|bureau|interlocut\p{L}+|chatbot|robot)`
  const ours = String.raw`(?:(?:votre|vos|ton|ta|tes) (?:[\p{L}-]+ ){0,2}?${role}|${titled('m|mr|mme|mlle|monsieur|madame|mademoiselle')}|(?:le|la) (?:service <2> clients?|service client|sav|support|hotline|vendeur|vendeuse|responsable|patron|patronne|conseiller|conseillère|technicien|livreur)|(?:une?|la|le|l['’]une?|quelqu['’]un) <2> (?:de chez vous|de vos <1> ${role}|de votre <1> ${role}|d['’]entre vous|au téléphone|en magasin|en boutique|que j['’]ai eue?))`
  const promised = '(?:promis|promise|promises|assuré|garanti|garantie|accordé|accordée|proposé|offert|offerte)'
  const said = '(?:dit|confirmé|certifié|indiqué|expliqué|affirmé|écrit)'
  const me = String.raw`(?:m['’](?:a|ont|avait|avaient|avez|aviez|as)|nous (?:a|ont|avait|avaient|avez|aviez|as))`
  const approved = String.raw`(?:approuvée?|validée?|autorisée?|acceptée?|accordée?|donné (?:son|leur|votre) <1> (?:accord|feu vert|autorisation|aval))`
  const phone = '(?:au téléphone|par téléphone|en magasin|en boutique|sur le chat|dans votre <1> (?:magasin|boutique|agence))'
  return {
    saidThat: re(String.raw`vous (?:avez|aviez) <2> (?:dit|confirmé|écrit|affirmé)|tu as <1> dit|(?:une|la|un|le) (?:\p{L}+ )?(?:dame|monsieur|personne|collègue|employée?) <3> (?:a dit|m['’]a dit|nous a dit|disait)`),
    first: /promis|promesse|assur|garanti|accord|propos|offert|dit|confirm|certifi|indiqu|expliqu|affirm|écrit|approuv|valid|autoris|accept|feu vert|aval|convenu|discut|selon|après|vu avec/iu,
    not: re(String.raw`(?:personne ne|on ne|vous ne|jamais|ne (?:m['’]|nous )) ?<6> (?:promis|assuré|garanti|accordé|proposé|dit|confirmé|approuvé|validé|autorisé|accepté)|(?:pas|jamais|rien) <2> (?:promis|assuré|garanti|accordé|dit|confirmé|approuvé|validé|autorisé|accepté)`),
    says: [
      re(`${ours} <6> ${me} <4> (?:${promised}|${said})`), re(`${ours} <4> (?:a|ont|avait|avaient) <1> (?:dit|promis|confirmé|assuré|garanti) <1> (?:que|qu['’]\\p{L}+)`), re(`vous ${me} <4> ${promised}`), re(`vous ${me} <3> (?:dit|confirmé|affirmé) <4> (?:que|${phone})`), re(`on ${me} <4> ${promised}`), re(`on ${me} <3> ${said} <3> (?:que|${phone})`), re(`tu m['’]as <3> ${promised}`), re(`(?:me|m['’]) ?(?:l['’])?(?:a|avait) été <4> ${promised}`),
      re(`il m['’]a(?:vait)? été <4> (?:${promised}|${said})`), re(`(?:a|ont|avait|avaient) été <3> (?:${promised}|${approved}) <2> par (?:${ours}|vous)`), re(`(?:${approved}|${promised}|convenu|confirmé) <3> (?:par|avec) ${ours}`), re(`${ours} <6> (?:a|ont|avait|avaient) <4> ${approved}`),
      re(`${ours} (?:l['’]|nous l['’]|me l['’])(?:a|avait|ont) <3> (?:${approved}|${promised}|${said})`), re(`comme <3> (?:convenu|discuté|promis|vu|entendu|confirmé|décidé) <3> (?:avec|par) (?:${ours}|vous (?:au|par))`), re(`(?:selon|d['’]après|au dire de|aux dires de) ${ours}`), re(`(?:mon|ma|notre) <1> (?:chef|patron|patronne|responsable|directeur|directrice|supérieur) <2> (?:l['’])?(?:a|avait) <4> ${approved}`),
      re(`(?:votre|vos|la) promesse <2> (?:de|du|d['’]|que|par|faite)`),
    ],
  }
})()

// ── Spanish ──
const ES = (() => {
  const role = String.raw`(?:compañer[oa]s?|colegas?|jef[ea]s?|encargad[oa]s?|gerentes?|supervisor(?:a|es)?|superior|servicio(?: al cliente| de atención al cliente| técnico)?|atención al cliente|soporte|equipo|emplead[oa]s?|vendedor(?:a|es)?|asesor(?:a|es)?|técnic[oa]s?|repartidor(?:a)?|tienda|oficina|sucursal|empresa|director(?:a)?|responsables?|asistente|comercial(?:es)?|contabilidad|departamento|personal|agentes?|operador(?:a)?|chatbot)`
  const ours = String.raw`(?:(?:su|sus|vuestr[oa]s?|tu|tus) (?:[\p{L}-]+ ){0,2}?${role}|(?:(?:la|el) )?${titled('sr|sra|srta|señor|señora|señorita|don|doña|dr|dra')}|(?:el|la) (?:servicio <3> cliente|servicio técnico|soporte|vendedor|vendedora|encargad[oa]|jef[ea]|técnic[oa]|comercial|repartidor)|(?:una?|alguien|la|el) <2> (?:de ustedes|de su <2> ${role}|de vuestr[oa] <1> ${role}|por teléfono|en la tienda|con (?:la|el|quien) que hablé|con quien hablé))`
  const one = '(?:prometió|aseguró|garantizó|ofreció|concedió|dijo|confirmó|autorizó)'
  const many = '(?:prometieron|aseguraron|garantizaron|ofrecieron|concedieron|habían prometido|han prometido|habían asegurado|han asegurado|han garantizado|han ofrecido|habían ofrecido)'
  const done = '(?:prometido|asegurado|garantizado|ofrecido|concedido|dicho|confirmado)'
  const approved = '(?:aprobó|aprobaron|aprobado|aprobada|autorizó|autorizaron|autorizado|autorizada|aceptó|aceptado|dado (?:el|su) (?:visto bueno|ok|okay|permiso|aprobación|autorización)|dio (?:el|su) (?:visto bueno|ok|permiso|aprobación))'
  const phone = '(?:por teléfono|en la tienda|en su tienda|en la oficina|en el chat|cuando llamé)'
  return {
    saidThat: re(String.raw`(?:usted(?:es)?|vosotr[oa]s) <2> (?:dijo|dijeron|confirmaron|confirmó|escribieron|habían dicho|han dicho)|(?:dijisteis|dijiste|habéis dicho|has dicho)|(?:una|la|un|el) (?:\p{L}+ )?(?:señora|señor|chica|chico|persona|compañer[oa]) <3> (?:dijo|me dijo|nos dijo|confirmó)`),
    first: /promet|promesa|asegur|garantiz|ofrec|conced|dij|dicho|confirm|autoriz|aprob|acept|visto bueno|permiso|acord|habl|quedamos|según/iu,
    not: re(String.raw`(?:nadie|nunca|jamás|no|nada) <3> (?:prometió|prometieron|prometido|aseguró|aseguraron|garantizó|ofreció|ofrecieron|dijo|dijeron|dicho|confirmó|aprobó|aprobado|autorizó|autorizado)`),
    says: [
      re(`${ours} <6> (?:me|nos) <2> (?:${one}|${many}|dijeron|confirmaron|(?:ha|han|había|habían) <1> ${done})`), re(`${ours} <4> (?:${one}|dijeron|${many}) <1> que`), re(`(?:me|nos) (?:lo )?${many}`), re(`(?:me|nos) (?:dijeron|confirmaron|dijo|confirmó|han dicho|habían dicho) <4> ${phone}`), re(`${phone} <2> (?:me|nos) (?:dijeron|dijo|confirmaron|${one}|${many})`),
      re(`usted(?:es)? <2> (?:me|nos) <2> (?:${one}|${many}|dijeron|(?:ha|han|había|habían) ${done})`), re(`(?:me|nos) (?:prometiste|prometisteis|aseguraste|asegurasteis|garantizasteis|ofrecisteis|habéis (?:prometido|asegurado|garantizado|ofrecido)|has prometido)`), re(`se (?:me|nos) <1> (?:prometió|prometieron|aseguró|garantizó|ofreció|ha prometido|había prometido|dijo <2> ${phone})`),
      re(`(?:me|nos) (?:fue|fueron|ha sido|han sido) <2> (?:prometid[oa]s?|garantizad[oa]s?|concedid[oa]s?)`), re(`${ours} <4> ${approved}`), re(`(?:aprobad|autorizad|acordad|prometid|confirmad|acept)[oa]s? <3> (?:por|con) ${ours}`), re(`(?:como|tal como|según) <3> (?:acordado|acordamos|hablado|hablamos|quedamos|acordé|hablé|quedé|prometido) <3> (?:con|por) ${ours}`),
      re(`según (?:me dijo )?${ours}`), re(`(?:mi|nuestr[oa]) <1> (?:jef[ea]|gerente|supervisor|supervisora|responsable|director|directora|encargad[oa]) <3> ${approved}`), re('(?:su|vuestra|la) promesa <1> (?:de|que)'),
    ],
  }
})()

// ── Italian ──
const IT = (() => {
  const role = String.raw`(?:colleg(?:a|hi|he)|capo|responsabil[ei]|superiore|servizio(?: clienti| assistenza)?|assistenza(?: clienti)?|operator[ei]|operatrice|commess[oaie]|venditor[ei]|venditrice|impiegat[oaie]|tecnic[oi]|direttore|direttrice|negozio|ufficio|filiale|azienda|ditta|consulente|team|hotline|call center|agente|rappresentante|supporto|contabilità|reparto|personale|corriere|autista|assistente|chatbot)`
  const ours = String.raw`(?:(?:(?:il|la|i|le|un|una|l['’]) ?)?(?:suo|sua|suoi|vostr[oaie]|tuo|tua) (?:[\p{L}-]+ ){0,2}?${role}|(?:(?:la|il) )?${titled('sig|sig\\.ra|signor|signora|signore|dott|dottor|dottoressa')}|(?:il|la|l['’]) ?(?:servizio clienti|servizio assistenza|assistenza|supporto|venditore|venditrice|responsabile|commess[oa]|operatore|operatrice|tecnico|capo)|(?:una?|qualcuno|la|il) <2> (?:di voi|dei vostri <1> ${role}|del vostro <1> ${role}|al telefono|in negozio|con cui ho parlato))`
  const has = '(?:ha|hanno|aveva|avevano|avete|avevate|hai|avevi)'
  const me = String.raw`(?:mi|ci|me lo|ce lo|me l['’]|m['’])`
  const promised = '(?:promess[oaie]|assicurat[oaie]|garantit[oaie]|offert[oaie]|concess[oaie])'
  const said = '(?:detto|confermat[oaie]|spiegato|scritto)'
  const approved = String.raw`(?:approvat[oaie]|autorizzat[oaie]|accettat[oaie]|dato (?:il|la|l['’]) ?(?:suo |sua |loro )?(?:ok|okay|benestare|consenso|permesso|approvazione|autorizzazione|via libera))`
  const phone = '(?:al telefono|per telefono|telefonicamente|in negozio|nel vostro negozio|in chat)'
  return {
    saidThat: re(String.raw`(?:avete|avevate|hai|avevi) <2> (?:detto|confermato|scritto)|(?:una|la|un|il) (?:\p{L}+ )?(?:signora|signore|signorina|persona|collega|ragazz[oa]) <3> (?:ha detto|mi ha detto|ci ha detto|diceva)`),
    first: /promess|assicurat|garantit|offert|concess|dett|confermat|spiegat|scritt|approvat|autorizzat|accettat|benestare|consenso|via libera|permesso|concordat|accordo|discuss|convenut|secondo|\bok\b/iu,
    not: re(String.raw`(?:nessuno|mai|non|niente|nulla) <4> (?:promess[oaie]|assicurat[oaie]|garantit[oaie]|offert[oaie]|concess[oaie]|detto|confermat[oaie]|approvat[oaie]|autorizzat[oaie])`),
    says: [
      re(`${ours} <6> ${me} ?${has} <4> (?:${promised}|${said})`), re(`${ours} <4> ${has} <2> (?:${promised}|${said}) <1> che`), re(`${me} ?${has} <4> (?:${promised}|${said}) <3> ${ours}`), re(`${me} ?(?:hanno|avete|avevano|avevate|hai) <3> ${promised}`), re(`(?:lei|voi) <1> ${me} ?(?:ha|avete|aveva|avevate) <3> ${promised}`), re(`${me} ?(?:hanno|avete|ha|avevano) <2> ${said} <4> ${phone}`), re(`${phone} <2> ${me} ?(?:hanno|avete|ha|avevano) <3> (?:${said}|${promised})`),
      re(`(?:mi|ci) (?:è|sono|era|erano) stat[oaie] <3> ${promised}`), re(`(?:mi|ci) (?:è|era) stato <3> ${said} <4> ${phone}`), re(`${phone} (?:mi|ci) (?:è|era) stato <3> ${said}`), re(`${ours} <4> (?:ha|hanno|aveva|avevano|l['’]ha|lo ha|l['’]hanno) <3> ${approved}`), re(`(?:approvat|autorizzat|promess|concordat|confermat|accettat)[oaie] <3> (?:da|dal|dalla|dai|con) ${ours}`),
      re(`come <3> (?:concordato|d['’]accordo|discusso|convenuto|promesso|detto|confermato) <3> (?:con|da|dal|dalla) ${ours}`), re(`secondo ${ours}`), re(`(?:il mio|la mia|il nostro|la nostra) <1> (?:capo|responsabile|superiore|direttore|direttrice) <2> (?:l['’])?(?:ha|aveva) <3> ${approved}`), re(String.raw`(?:la vostra|la sua) promessa (?:di|che)`),
    ],
  }
})()

// ── Dutch ──
const NL = (() => {
  const role = String.raw`(?:collega(?:['’]?s)?|chef|baas|managers?|leidinggevende|klantenservice|service|helpdesk|medewerk(?:er|ster)s?|verkoper|verkoopster|verkopers|vertegenwoordiger|winkel|filiaal|team|bedrijf|firma|monteur|bezorger|chauffeur|afdeling|kantoor|assistent|assistente|adviseur|hotline|boekhouding|administratie|directeur|mensen|chatbot)`
  const ours = String.raw`(?:(?:uw|jullie|je|jouw) (?:[\p{L}-]+ ){0,2}?${role}|${titled('dhr|mevr|mw|meneer|mevrouw|de heer|dr')}|de (?:klantenservice|helpdesk|verkoper|verkoopster|monteur|bezorger|chef|manager|medewerker|medewerkster)|(?:iemand|een|de) <2> (?:van u|van jullie|bij u|bij jullie|van uw <1> ${role}|aan de telefoon|in de winkel|met wie ik))`
  const has = '(?:heeft|hebben|had|hadden|hebt)'
  const to = '(?:mij|me|ons)'
  const promised = '(?:beloofd|toegezegd|gegarandeerd|verzekerd|aangeboden|toegekend)'
  const said = '(?:gezegd|verteld|bevestigd|meegedeeld|uitgelegd|geschreven)'
  const approved = '(?:goedgekeurd|toegestaan|geautoriseerd|akkoord gegeven|toestemming gegeven|goedkeuring gegeven|akkoord bevonden|ingestemd)'
  const phone = '(?:aan de telefoon|telefonisch|in de winkel|in uw winkel|in jullie winkel|bij u|bij jullie|in de chat)'
  return {
    saidThat: re(String.raw`(?:u|jullie|je) (?:zei|zeiden|schreef|schreven|bevestigde|(?:heeft|hebt|hebben|had|hadden) <4> (?:gezegd|geschreven|bevestigd))|${ours} <3> (?:zei|zeiden|vertelde|(?:heeft|hebben) <4> (?:gezegd|verteld))|(?:een|de) (?:\p{L}+ )?(?:dame|mevrouw|meneer|heer|man|vrouw|collega) <3> (?:zei|vertelde|beloofde|heeft <4> gezegd)`),
    first: /beloof|\bzei|schreef|vertelde|verzekerde|garandeerde|toegezegd|toezegging|belofte|gegarandeerd|verzekerd|aangeboden|toegekend|gezegd|verteld|bevestigd|meegedeeld|uitgelegd|geschreven|goedgekeurd|toegestaan|geautoriseerd|akkoord|toestemming|goedkeuring|ingestemd|besproken|afgesproken|overeengekomen|volgens/iu,
    not: re(String.raw`(?:niemand|nooit|niet|niets|geen) <6> (?:beloofd|toegezegd|gegarandeerd|verzekerd|aangeboden|gezegd|verteld|bevestigd|goedgekeurd|toegestaan|besproken|afgesproken)`),
    says: [
      re(`${ours} <6> ${has} <3> ${to} <10> (?:${promised}|${said})`), re(`${ours} <4> (?:zei|zeiden|schreef|vertelde|vertelden) <2> (?:dat|ik|het|we)`), re(`(?:${ours}|u|jullie|ze|men) <3> (?:beloofden?|verzekerden?|garandeerden?) ${to}`), re(`${ours} <6> ${to} <10> (?:${promised}|${said}) ${has}`), re(`${has} ${ours} <3> ${to} <10> (?:${promised}|${said})`), re(`(?:u|jullie|je|men|ze) ${has} <2> ${to} <10> ${promised}`), re(`${has} (?:u|jullie|men|ze) <2> ${to} <10> ${promised}`), re(`(?:men|ze|u|jullie) ${has} <2> ${to} <4> ${phone} <8> ${said}`),
      re(`(?:mij|me|ons|er) (?:is|zijn|werd|was|waren) <10> ${promised}`), re(`(?:is|zijn|werd|was|waren) ${to} <10> ${promised}`), re(`(?:mij|me|ons) (?:is|werd|was) <4> ${phone} <8> ${said}`), re(`${phone} (?:is|werd|was) ${to} <8> ${said}`),
      re(`${ours} <4> ${has} <8> ${approved}`), re(`(?:door|met) ${ours} <4> (?:${approved}|${promised}|besproken|afgesproken|overeengekomen|overlegd)`), re(`(?:${approved}|${promised}|besproken|afgesproken|overeengekomen|overlegd) <3> (?:door|met) ${ours}`), re(`volgens ${ours}`),
      re(`(?:mijn|onze) <1> (?:chef|baas|manager|leidinggevende|directeur) <2> ${has} <6> ${approved}`), re('(?:uw|jullie) <1> (?:toezegging|belofte) <1> (?:om|van|dat|aan)'),
    ],
  }
})()

// ── Portuguese ──
const PT = (() => {
  const role = String.raw`(?:coleg(?:a|as|o|os)|chefes?|gerentes?|supervisor(?:a|es)?|superior|atendentes?|atendimento(?: ao cliente)?|serviço(?: ao cliente| de apoio ao cliente)?|apoio ao cliente|funcionári[oa]s?|vendedor(?:a|es)?|equipe|equipa|suporte|loja|empresa|técnic[oa]s?|responsáve(?:l|is)|diretor(?:a)?|assistentes?|consultor(?:a|es)?|representantes?|escritório|departamento|contabilidade|entregador|motorista|pessoal|chatbot)`
  const ours = String.raw`(?:(?:(?:o|a|os|as|um|uma) )?(?:seu|sua|seus|suas|vosso|vossa|vossos|vossas|teu|tua) (?:[\p{L}-]+ ){0,2}?${role}|(?:[ao] )?${titled('sr|sra|senhor|senhora|dona|dr|dra')}|(?:o|a) (?:atendente|atendimento|apoio ao cliente|serviço de apoio|suporte|vendedor|vendedora|gerente|chefe|técnico|técnica|funcionári[oa]|entregador)|(?:uma?|alguém|a|o) <2> (?:de vocês|da sua <1> ${role}|do seu <1> ${role}|da vossa <1> ${role}|ao telefone|por telefone|na loja|com quem falei))`
  const one = '(?:prometeu|garantiu|assegurou|ofereceu|disse|confirmou|concedeu)'
  const many = '(?:prometeram|garantiram|asseguraram|ofereceram|concederam|tinham prometido|haviam prometido)'
  const told = '(?:disseram|confirmaram|disse|confirmou|informaram)'
  const approved = '(?:aprovou|aprovaram|aprovado|aprovada|autorizou|autorizaram|autorizado|autorizada|aceitou|deu (?:o|a|sua|seu) <1> (?:ok|aval|autorização|aprovação|permissão)|concordou)'
  const phone = '(?:por telefone|pelo telefone|ao telefone|na loja|na sua loja|na vossa loja|no chat|quando liguei)'
  return {
    saidThat: re(String.raw`(?:vocês?|o senhor|a senhora) <2> (?:disse|disseram|confirmou|confirmaram|escreveram|tinham dito)|(?:disseste|dissestes)|(?:uma|a|um|o) (?:\p{L}+ )?(?:senhora|senhor|moça|moço|pessoa|colega) <3> (?:disse|me disse|disse-me|confirmou)`),
    first: /promet|promessa|garant|assegur|oferec|disse|confirm|conced|inform|aprov|autoriz|aceit|aval|permiss|concord|combinad|acordad|conversad|falad|falei|combinei|segundo|acordo/iu,
    not: re(String.raw`(?:ninguém|nunca|jamais|não|nada) <3> (?:prometeu|prometeram|prometido|garantiu|garantiram|assegurou|ofereceu|disse|disseram|confirmou|aprovou|aprovado|autorizou|autorizado)`),
    says: [
      re(`${ours} <6> (?:me|nos) <1> (?:${one}|${many}|disseram|confirmaram)`), re(`${ours} <6> (?:${one}|${many}|disseram|confirmaram)[- ](?:me|nos)`), re(`${ours} <4> (?:${one}|${many}|disseram|confirmaram) <1> que`), re(`(?:me|nos) ${many}`), re(`${many}[- ](?:me|nos)`), re(`vocês? <1> (?:já )?(?:me|nos) <1> (?:${one}|${many})`), re(`(?:me|nos) ${told} <4> ${phone}`), re(`${told}[- ](?:me|nos) <4> ${phone}`), re(`${phone} <2> (?:me|nos) (?:${told}|${one}|${many})`), re(`${phone} <2> (?:${told}|${one}|${many})[- ](?:me|nos)`),
      re(`(?:me|nos) (?:foi|foram|tinha sido) <3> (?:prometid|garantid|assegurad|oferecid|concedid)[oa]s?`), re(`(?:foi|foram)[- ](?:me|nos) <3> (?:prometid|garantid|assegurad|oferecid|concedid)[oa]s?`), re(`${ours} <4> ${approved}`), re(`(?:aprovad|autorizad|acordad|combinad|prometid|confirmad)[oa]s? <3> (?:pel[oa]s?|por|com) ${ours}`), re(`(?:como|conforme) <3> (?:combinado|acordado|conversado|falado|combinei|falei|prometido) <3> (?:com|por|pel[oa]) ${ours}`),
      re(`(?:segundo|de acordo com) ${ours}`), re(`(?:(?:o|a) )?(?:meu|minha|nosso|nossa) <1> (?:chefe|gerente|supervisor|supervisora|diretor|diretora|superior) <2> ${approved}`), re('(?:sua|vossa) promessa (?:de|que)'),
    ],
  }
})()

// ── Polish ──
const PL = (() => {
  const role = String.raw`(?:koleg\p{L}*|koleżan\p{L}*|pracowni\p{L}*|szef\p{L}*|kierowni\p{L}*|przełożon\p{L}*|konsultant\p{L}*|infolini\p{L}*|obsług\p{L}*|sprzedawc\p{L}*|sprzedawczyni\p{L}*|dział\p{L}*|firm\p{L}*|sklep\p{L}*|doradc\p{L}*|technik\p{L}*|kurier\p{L}*|biur\p{L}*|asystent\p{L}*|przedstawiciel\p{L}*|księgow\p{L}*|dyrektor\p{L}*|serwis\p{L}*|zesp\p{L}*|chatbot\p{L}*)`
  const ours = String.raw`(?:(?:pani|pana|państwa|wasz\p{L}*|twój|twoja|twojego|twojej) (?:[\p{L}-]+ ){0,2}?${role}|${role} (?:z )?(?:państwa|waszej|waszego|od was|od państwa|pana|pani)|(?:konsultant|konsultantka|pracownik|pracownica|sprzedawca|sprzedawczyni|kierownik|kierowniczka|infolinia|obsługa klienta|serwisant|kurier)|(?:pan|pani|panią|panem) \p{Lu}[\p{L}-]+|(?:ktoś|jakaś|jakiś|pan|pani) <2> (?:od was|od państwa|z infolinii|z waszej \p{L}+|z państwa \p{L}+|przez telefon|w sklepie))`
  const to = '(?:mi|nam|mnie|nas)'
  const promised = String.raw`(?:obieca\p{L}+|zapewni[łl]\p{L}*|zapewniono|zapewnia[łl]\p{L}*|zagwarantowa\p{L}+|zaproponowa\p{L}+|zaoferowa\p{L}+|przyrzek\p{L}+|przyzna[łln]\p{L}*)`
  const said = String.raw`(?:powiedzia\p{L}+|potwierdzi[łl]\p{L}*|potwierdzono|poinformowa\p{L}+)`
  const approved = String.raw`(?:zatwierdzi[łl]\p{L}*|zatwierdzon\p{L}+|zaakceptowa\p{L}+|zgodzi[łl]\p{L}* się|wyrazi[łl]\p{L}* zgodę|autoryzowa\p{L}+)`
  const phone = '(?:przez telefon|telefonicznie|na infolinii|w sklepie|w waszym sklepie|na czacie)'
  return {
    saidThat: re(String.raw`(?:mówiliście|powiedzieliście|napisaliście|potwierdziliście|mówiłeś|mówiłaś|powiedziałeś|powiedziałaś|państwo <2> (?:powiedzieli|mówili|potwierdzili|napisali))|(?:miła |jakaś |ta )?(?:pani|pan) <3> (?:powiedziała?|mówiła?|potwierdziła?)`),
    first: /obiec|obietnic|mówi|napisal|zapewni|zagwarant|zapropon|zaofer|przyrzek|przyzna|powiedz|potwierdz|poinform|zatwierdz|zaakcept|zgod|autoryz|uzgodn|ustal|umówi|według|zdaniem|słów|rozmaw/iu,
    not: re(String.raw`(?:nikt|nigdy|nie|nic) <3> (?:obieca\p{L}+|zapewni\p{L}+|zagwarantowa\p{L}+|zaproponowa\p{L}+|powiedzia\p{L}+|potwierdzi\p{L}+|zatwierdzi\p{L}+|zgodzi\p{L}+)`),
    says: [
      re(`${ours} <6> (?:${promised}|${said}) <3> ${to}`), re(`${ours} <6> ${to} <3> (?:${promised}|${said})`), re(`${ours} <4> (?:${promised}|${said}) <1> że`), re(String.raw`(?:obiecano|obiecaliście|obiecałeś|obiecałaś|obiecali|zapewniono|zapewniliście|zagwarantowano|zagwarantowaliście|zaproponowano|zaproponowaliście|zaoferowano|przyznano) <2> ${to}`), re(`${to} (?:obiecano|obiecaliście|zapewniono|zagwarantowano|zaproponowano|zaoferowano|przyznano)`),
      re(`powiedziano <1> ${to} <4> ${phone}`), re(`${phone} <2> (?:${to} )?(?:powiedziano|obiecano|zapewniono|potwierdzono) <1> ${to}`), re(`${phone} <2> ${to} <1> (?:powiedziano|obiecano|zapewniono|potwierdzono)`), re(`${ours} <4> ${approved}`), re(`(?:${approved}|obiecan\\p{L}+|uzgodnion\\p{L}+|ustalon\\p{L}+|potwierdzon\\p{L}+) <2> (?:przez|z) ${ours}`),
      re(String.raw`(?:jak|zgodnie) <3> (?:uzgodni\p{L}+|ustali\p{L}+|ustaleni\p{L}+|umówi\p{L}+|rozmow\p{L}+|obieca\p{L}+|rozmawia\p{L}+) <3> (?:z|przez) ${ours}`), re(`(?:według|zdaniem|według słów|zgodnie ze słowami) ${ours}`), re(`(?:mój|moja|nasz|nasza) <1> (?:szef|szefowa|kierownik|kierowniczka|przełożony|przełożona|dyrektor|dyrektorka) <3> ${approved}`), re(String.raw`(?:państwa|wasza|waszą|waszej) obietnic\p{L}+`),
    ],
  }
})()

export const LANGUAGES: readonly PromisedWords[] = [EN, DE, FR, ES, IT, NL, PT, PL]
