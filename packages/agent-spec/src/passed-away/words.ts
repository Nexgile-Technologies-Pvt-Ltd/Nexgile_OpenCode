/**
 * How people write that somebody has died, in the languages of most letters. `<3>` stands for up to three words in between (`re`). Narrow: "my phone has died",
 * "the battery is dead", "I am dying to know" and "our dog died" are none of these, and neither is "what happens to my contract when I die?".
 */
import { withoutAccents } from '../danger/words.ts'
import { re as asWritten } from '../own-data/pattern.ts'

/** The program that runs this can write `é` as `\u00e9` into a raw text. */
const plain = (words: string): string => withoutAccents(words.replace(/\\u([\da-f]{4})/giu, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))))
const re = (words: string): RegExp => asWritten(plain(words))

export interface WordsOfDeath {
  /** Somebody who shares a house and a contract with whoever writes. */
  spouse: string
  /** Of the family, a friend, or somebody of whom the letter speaks as of a customer. */
  others: string
  /** Said of people and of animals: "has passed away". It needs no person beside it. */
  surely: readonly RegExp[]
  /** "has died", "is dead": said of a telephone too. So it stands beside a person. */
  died: readonly string[]
  /** As `surely`, where a "not" belongs to it: "he is not among us any more". */
  gone: readonly RegExp[]
  /** Behind a sentence that speaks of a person: "I write about the account of my mother. She died last month." */
  then: readonly RegExp[]
  /** An animal, a thing or a story. */
  not: RegExp
  /** In what was found, or right in front of it: "has not died", "nearly died", "what happens when a customer has died?" */
  no: RegExp
  /** In front of it: "what happens if a customer has died?". Of somebody of their own, whoever asks so tells it. */
  ifSo: RegExp
  /** "… so I could not send it back in time": it is why something came late, and nobody has to be taken out of a list. */
  late: RegExp
  /** It is about what the dead person had here: "his contract", "the death certificate". */
  theirs: RegExp
}

const people = (one: Pick<WordsOfDeath, 'spouse' | 'others'>): string => `(?:${one.spouse}|${one.others})`
/** A person in front of "has died", with a few words between, or behind it: "Gestern ist leider mein Mann gestorben", "ha muerto mi marido". */
const beside = (who: string, died: readonly string[]): RegExp[] => died.flatMap((one) => [re(`${who} <8> ${one}`), re(`${one} <4> ${who}`)])

export interface FindsDeath extends WordsOfDeath {
  all: readonly RegExp[]
  isOfSpouse: RegExp
  isOfPerson: RegExp
}
const finds = (words: WordsOfDeath): FindsDeath => ({ ...words, all: [...words.surely, ...beside(people(words), words.died)], isOfSpouse: re(words.spouse), isOfPerson: re(people(words)) })

const NAMED = String.raw`\p{L}[\p{L}'’.-]+`

const EN = finds({
  spouse: '(?:my|his|her) (?:late |beloved |dear )?(?:husband|wife|spouse|partner|fianc[eé]e?|boyfriend|girlfriend)',
  others: String.raw`(?:(?:my|our|his|her|their|the) (?:late |beloved |dear |own |only |old |elderly |little |younger |older |elder )*(?:father|mother|dad|mum|mom|parents?|son|daughter|brother|sister|sibling|grand(?:father|mother|pa|ma|dad|parents?|son|daughter)|uncle|aunt|cousin|nephew|niece|friend|neighbou?r|colleague|boss|tenant|patient|client|customer|member|subscriber|owner|director|manager|contact|(?:account|policy|contract|card|ticket) ?holder|(?:father|mother|brother|sister)-in-law|step(?:father|mother|son|daughter))|(?:mr|mrs|ms|miss|dr|prof)\.? ${NAMED})`,
  surely: [
    re(String.raw`(?:has|have|had|who|he|she|they|sadly|unfortunately|recently|suddenly|unexpectedly|peacefully|also|just) <2> passed away`), re('passed away <4> (?:on|in|last|this|at|after|suddenly|recently|yesterday|peacefully|unexpectedly|aged|from|due|earlier|a|two|three)'),
    re(String.raw`(?:is|was|been|the|my|our|a|now|recently|to|of) (?:the )?deceased(?! (?:estate agent))`), re(String.raw`(?:death|dying) of (?:my|our|the (?:account|policy|contract) ?holder|the customer|mr|mrs|ms|dr)`), re(String.raw`(?:my|our|his|her) <1> ?(?:husband|wife|father|mother|son|daughter|brother|sister|partner)['’]?s? (?:death|passing)`),
    re('death certificate'), re(String.raw`(?:executor|executrix|administrator) <2> of <3> (?:estate|will)`), re(String.raw`(?:estate|estates) of (?:the )?(?:late|my|mr|mrs|ms|dr)`), re(String.raw`(?:my|our|the) late (?:husband|wife|father|mother|dad|mum|mom|son|daughter|brother|sister|uncle|aunt|partner|grand\p{L}+|mr|mrs|ms|dr)`),
    re(String.raw`passing of (?:(?:my|our|his|her) <2> ?(?:husband|wife|father|mother|dad|mum|mom|son|daughter|brother|sister|partner|colleague|grand\p{L}+)|mr|mrs|ms|dr|the (?:account|policy|contract) ?holder)`), re(String.raw`(?:my|our|his|her) dead (?:husband|wife|father|mother|dad|mum|mom|son|daughter|brother|sister|partner)`),
    re(String.raw`(?:i|i['’]?m|i am|as|his|her) <1> ?(?:the |now a |a )?(?:widow|widower)(?! of )`), re(String.raw`(?:widow|widower) of (?:mr|my|the|\p{L}+ \p{L}+)`), re(String.raw`(?:i|we) (?:have |had )?(?:just |recently |sadly |suddenly )*lost (?:my|our) (?:husband|wife|partner|father|mother|dad|mum|mom|brother|sister)(?! <2> (?:number|password|card|key|phone|ring|order))`),
  ],
  died: [String.raw`(?:has |have |had )?<1> ?died`, '(?:is|are|was) <1> ?dead(?! (?:tired|sure|serious|set|against|wrong|right|on|keen))', String.raw`(?:was|were) killed in`],
  gone: [re(`(?:${NAMED}) (?:is|are) no longer (?:alive|with us in this world)`), re(String.raw`(?:husband|wife|father|mother|dad|mum|mom|he|she|brother|sister|partner) <4> did(?: not|n['’]?t) survive`)],
  then: [re(String.raw`(?:he|she|who) <2> ?(?:has |have |had )?<1> ?died`), re(String.raw`(?:he|she) (?:is|was) <1> ?dead(?! (?:tired|sure|serious|set|against|wrong|right|on|keen))`)],
  not: re(String.raw`(?:dogs?|cats?|pupp(?:y|ies)|kittens?|hamsters?|rabbits?|horses?|ponies|pony|fish|birds?|parrots?|guinea pigs?|pets?|hens?|chickens?|cows?|bees?|plants?|trees?|flowers?|orchids?|lawn|batter(?:y|ies)|mouse|mice|phones?|laptops?|motors?|engines?|drills?|screens?|bulbs?|lights?|links?|line|internet|connection|server|website|characters?|heroes|hero|films?|movies?|novels?|episodes?|chapters?|game|series|jesus|king|queen|emperor|president|composer|painter|author|poet) <4> (?:died|dead|passed away|deceased)|died <3> (?:laughing|laughter|boredom|embarrassment|shame|curiosity|in the (?:film|movie|game|series|book))|dead (?:end|line|link|pixels?|battery|weight|sure|tired|sea|body language|lock)`),
  no: re(String.raw`not|never|nearly|almost|could|would|might|may|nobody|no one|(?:is|has|have|did|was)n['’]?t|thought|feared`),
  ifSo: re(String.raw`if|when|once|in case|whether|in the event|should|unless`),
  late: re(String.raw`(?:could|was|were|did|have|has|had|is|am|are) ?n(?:o|['’]?)t <4> (?:able|send|sent|return|returned|pay|paid|answer|answered|reply|replied|come|came|attend|make|pick|collect|get|deal|respond|responded|reach|write|find|manage)|couldn['’]?t|unable|too late|delay\p{L}*|late (?:reply|answer|payment|return|response)|(?:in|on) time|that is why|that['’]s why|extension|more time|postpone\p{L}*|reschedule\p{L}*|another day|new appointment|missed`),
  theirs: re(String.raw`(?:his|her|their|the deceased['’]?s?) <2> ?(?:contracts?|accounts?|subscriptions?|memberships?|polic(?:y|ies)|insurances?|orders?|invoices?|bills?|number|phone|line|name|data|card|booking|tickets?|pension|flat|apartment)|estate|heirs?|executor|death certificate|(?:in|under) (?:his|her) name|(?:was|were|been) (?:a |an |your )?(?:customer|client|member|subscriber|policy ?holder)s?|your (?:customer|client|member|subscriber)|customer (?:number|no)|account ?holder|contract ?holder|policy ?holder`),
})

const DE = finds({
  spouse: String.raw`(?:mein|meine|meinem|meinen|meiner|meines|ihr|ihre|sein|seine|deren|dessen) (?:lieber |liebe |geliebter |geliebte |verstorbener |verstorbene )?(?:mann|mannes|ehemann|ehemannes|gatte|gatten|frau|ehefrau|gattin|lebensgefährte|lebensgefährtin|lebensgefährten|partner|partnerin|partners|verlobter|verlobte)`,
  others: String.raw`(?:(?:mein|unser|ihr|sein|der|die|das|ein|eine)(?:e|er|en|em|es)? (?:lieber |liebe |geliebter |geliebte |langjähriger |langjährige |gemeinsame[rn]? |alte[rn]? )*(?:\p{L}*vater|\p{L}*vaters|\p{L}*mutter|papa|mama|eltern|sohn|sohnes|tochter|bruder|bruders|schwester|opa|oma|onkel|tante|cousine?|neffe|nichte|freund|freundin|nachbar|nachbarin|kollege|kollegin|chef|chefin|mieter|mieterin|patient|patientin|kunde|kundin|mitglied|inhaber|inhaberin|geschäftsführer|geschäftsführerin|ansprechpartner|ansprechpartnerin|\p{L}*(?:inhaber|nehmer|halter)(?:in)?)|(?:herr|herrn|frau)(?: dr\.?| prof\.?)* ${NAMED})`,
  surely: [
    re(String.raw`verstorben`), re(String.raw`(?:der|die|des|dem|den|meine[rnsm]?|unsere[rnsm]?|ihre[rnsm]?|seine[rnsm]?|eine[rnsm]?) <1> ?verstorbene[rnsm]?`), re('verstarb'), re('(?:ist|sind|war) <8> entschlafen'), re(String.raw`(?:ist|sind) <8> von uns gegangen`), re(String.raw`(?:weilt|ist) nicht mehr (?:unter uns|am leben)`),
    re(String.raw`(?:tod|ableben|sterbefall|todesfall) (?:meine[sr]|unsere[sr]|ihre[sr]|seine[sr]|von (?:herrn|frau)|des|der) <2> ?(?:\p{L}*mann(?:es)?|\p{L}*frau|\p{L}*vaters|\p{L}*mutter|sohnes|tochter|bruders|schwester|partners|partnerin|kunden|kundin|\p{L}*inhabers|\p{L}*nehmers|gatten|gattin|eltern|herrn|${NAMED})`), re(String.raw`tod(?:es)? von (?:herrn|frau|${NAMED} ${NAMED})`),
    re(String.raw`sterbeurkunden?|totenscheine?s?`), re(String.raw`nachlass(?:verwalter|verwalterin|pfleger|pflegerin|gericht|sache|verfahren|angelegenheit)|nachlass (?:von (?:herrn|frau)|meines|meiner|unseres|unserer|des verstorbenen|der verstorbenen)`), re('erbengemeinschaft|erbschein\\p{L}*|testamentsvollstrecker\\p{L}*'), re(String.raw`(?:bin|als|seine|ihre|dessen|deren) <1> ?(?:witwer?|hinterbliebene[rn]?)`), re(String.raw`(?:witwer?) (?:von|des|der) <1> ?${NAMED}`),
    re(String.raw`(?:habe|haben|hat|musste) <6> meine[nr]? <1> ?(?:mann|ehemann|frau|ehefrau|vater|mutter|partner|partnerin|bruder|schwester|lebensgefährt\p{L}+) <2> (?:verloren|beerdigen|beerdigt|zu grabe \p{L}+)`), re('lebt (?:leider )?nicht mehr'),
    re(String.raw`(?:meine[mnrs]?|unsere[mnrs]?|ihre[mnrs]?|seine[mnrs]?|mein|unser) tote[mnrs]? (?:mann|ehemann|frau|ehefrau|vater|mutter|sohn|tochter|bruder|schwester|partner|partnerin)`),
  ],
  gone: [],
  then: [re('(?:er|sie) (?:ist|war) <7> gestorben'), re('(?:er|sie) starb')],
  died: ['gestorben', 'starb', '(?:ist|sind|war|waren) <4> tot(?! geglaubt)', '(?:ums|um sein|um ihr) leben gekommen', 'verunglückt', 'heimgegangen', 'entschlafen'],
  not: re(String.raw`(?:\p{L}*hund|\p{L}*hündin|\p{L}*katze|\p{L}*kater|hamster|\p{L}*kaninchen|hase|pferd|stute|pony|fische?|vogel|vögel|wellensittich\p{L}*|papagei|meerschweinchen|haustier\p{L}*|huhn|hühner|henne|kuh|kühe|bienen?|\p{L}*pflanzen?|\p{L}*baum|bäume|blumen?|orchidee|rasen|hecke|\p{L}*akku|\p{L}*batterie|handy|telefon|laptop|motor|bildschirm|display|lampe|leitung|internet|verbindung|server|webseite|link|figur|held|film|roman|folge|serie|spiel|könig|königin|kaiser|präsident|komponist|maler|dichter|autor) <5> (?:gestorben|starb|tot|verstorben|verstarb|verendet|eingegangen)|(?:vor|für) (?:lachen|langeweile|scham|neugier|hunger) <2> gestorben|gestorben vor|\p{L}*maus|bohrer|(?:tote[rnsm]?|totes) (?:leitung|link|winkel|pixel|punkt|zone)|für mich gestorben|halb ?tot|tot(?:gesagt|geschwiegen)`),
  no: re(String.raw`nicht(?! mehr)|nie|kein\p{L}*|beinahe|fast|könnte|hätte|wäre|niemand|angeblich`),
  ifSo: re(String.raw`falls|wenn|sobald|sollte|ob|im falle?|im todesfall|für den fall`),
  late: re(String.raw`(?:konnte|könnte|kann|war|habe|hat|ist|bin|schaffte|kam) <6> (?:nicht|erst|leider nicht)|deshalb nicht|zu spät|verspät\p{L}*|rechtzeitig|pünktlich|fristgerecht|verzöger\p{L}*|verschieb\p{L}*|verschoben|aufschub|fristverlängerung|mehr zeit|neuen termin|anderen termin|ander\p{L}* tag|verpasst|versäumt|vergessen`),
  theirs: re(String.raw`(?:sein|seine|seinen|seinem|seiner|seines|dessen|deren|ihr vertrag|ihren vertrag|ihr konto|ihre kundennummer) <2> ?(?:\p{L}*vertrag|\p{L}*verträge|\p{L}*konto|konten|\p{L}*abo|abonnement|mitgliedschaft|versicherung\p{L}*|police|bestellung|rechnung\p{L}*|\p{L}*nummer|anschluss|handy|name[ns]?|daten|karte|buchung|rente|wohnung)|ihr (?:\p{L}*vertrag|konto|abo|anschluss)|nachlass\p{L}+|erb(?:e|en|in|innen|engemeinschaft|schein)|sterbeurkunde|(?:auf|unter) (?:seinen|ihren|dessen|deren) namen|(?:war|waren) <3> (?:kunde|kundin|kunden|mitglied|abonnent|abonnentin|bei (?:ihnen|euch))|(?:ihr|ihre|euer|eure) (?:langjährige[rn]? )?(?:kunde|kundin|mitglied)|kunden-?(?:nummer|nr\.?)|vertrags(?:nummer|inhaber\p{L}*)|versicherungsnehmer\p{L}*|kontoinhaber\p{L}*`),
})

const FR = finds({
  spouse: String.raw`(?:mon|ma|son|sa) (?:cher |chère |défunt |défunte )?(?:mari|femme|épouse|époux|conjoint|conjointe|compagnon|compagne|partenaire|fiancée?)`,
  others: String.raw`(?:(?:mon|ma|mes|notre|nos|son|sa|le|la|l['’]?) ?(?:cher |chère |grand-? ?|belle-? ?|beau-? ?)*(?:père|mère|papa|maman|parents?|fils|fille|frère|soeur|sœur|oncle|tante|cousine?|neveu|nièce|amie?|voisine?|collègue|patron|patronne|locataire|patiente?|cliente?|abonnée?|membre|titulaire|assurée?|directeur|directrice|gérante?|interlocuteur|interlocutrice)|(?:monsieur|madame|mme|mr?\.?|m\.) ${NAMED})`,
  surely: [
    re(String.raw`(?:est|sont|était|a été|être|maintenant) <3> décédée?s?`), re(String.raw`décédée?s? <3> (?:le|en|depuis|hier|ce|dans|à|subitement|récemment|la|il)`), re(String.raw`(?:mari|femme|épouse|époux|père|mère|frère|soeur|sœur|fils|fille|conjointe?|cliente?|titulaire|personne|abonnée?|assurée?|m\.|mme|monsieur|madame) <3> décédée?`),
    re(String.raw`(?:le|au|du|suite au|après le) décès (?:de|du|d['’])`), re(String.raw`(?:son|leur) décès`), re(String.raw`(?:mon|ma|notre|le|la|du|de la|au nom du|au nom de la) défunte?`), re(String.raw`(?:acte|certificat|avis|attestation) de décès`), re(String.raw`(?:nous|m['’]) ?(?:a|ont) quittée?s? (?:le|hier|en|la|ce|subitement|il y a|pour toujours)`),
    re(String.raw`(?:chargée?|ouverture|règlement|dossier|notaire) <4> (?:de )?(?:la )?succession`), re('succession de (?:m\\.|mme|monsieur|madame|mon|ma|feue?)'), re(String.raw`(?:je suis|en tant que|sa|son|la) <1> ?(?:veuve|veuf)`), re(String.raw`feue? (?:mon|ma|m\.|mme|monsieur|madame)`), re(String.raw`(?:j['’]ai|nous avons|je viens de|ai) <3> (?:perdu|perdre) (?:mon|ma) (?:mari|femme|épouse|époux|conjointe?|compagnon|compagne|père|mère|frère|soeur|sœur|papa|maman)`),
    re(String.raw`n['’]est plus (?:de ce monde|en vie)|n['’]est plus parmi nous`),
  ],
  died: [String.raw`(?:est|sont|était) <2> ?morte?s?`, String.raw`(?:a|ont) perdu la vie`, 'mourut'],
  gone: [],
  then: [re(String.raw`(?:il|elle) (?:est|était) <3> ?morte?(?! de)`), re('(?:il|elle) mourut')],
  not: re(String.raw`(?:chiens?|chiennes?|chats?|chattes?|chatons?|chiots?|hamsters?|lapins?|cheval|chevaux|poney|poissons?|oiseaux?|perroquet|cochon d['’]inde|animal|animaux|poules?|vaches?|abeilles?|plantes?|arbres?|fleurs?|orchidée|gazon|batterie|pile|téléphone|portable|moteur|écran|ampoule|ligne|internet|connexion|serveur|site|lien|personnage|héros|film|roman|épisode|série|jeu|roi|reine|empereur|président|peintre|compositeur|auteur|poète) <5> (?:morte?s?|décédée?s?|mourut)|morte? de (?:rire|faim|fatigue|honte|peur|soif|froid|curiosité)|point mort|temps mort|angle mort|nature morte`),
  no: re(String.raw`pas|jamais|failli|presque|aurait|pourrait|personne n`),
  ifSo: re(String.raw`si|quand|lorsque?|au cas où|en cas|dès que`),
  late: re(String.raw`n['’] ?(?:ai|avons|a|était|étais|est) <2> (?:pas|pu)|pas pu|en retard|trop tard|retard|à temps|dans les (?:temps|délais)|délai|c['’]est pourquoi|reporter|report|prolong\p{L}*|plus de temps|autre (?:date|jour)|nouveau rendez-vous|manqué|oublié`),
  theirs: re(String.raw`(?:son|sa|ses) <1> ?(?:contrats?|comptes?|abonnements?|adhésion|assurances?|police|commandes?|factures?|numéro|ligne|nom|données|carte|réservation|retraite|appartement)|succession|héritiers?|héritières?|acte de décès|certificat de décès|à son nom|au nom d[eu]|(?:était|étaient) <2> (?:cliente?s?|abonnée?s?|membres?|assurée?s?|chez vous)|(?:votre|vos) (?:fidèle )?(?:cliente?s?|abonnée?|assurée?|membre)|numéro (?:de )?client|titulaire`),
})

const ES = finds({
  spouse: String.raw`(?:mi|su) (?:querid[oa] |difunt[oa] )?(?:marido|mujer|esposo|esposa|cónyuge|pareja|compañero|compañera|prometid[oa]|novi[oa])`,
  others: String.raw`(?:(?:mi|mis|nuestr[oa]s?|su|sus|el|la|los) (?:querid[oa] |difunt[oa] )*(?:padre|madre|papá|mamá|padres|hij[oa]|herman[oa]|abuel[oa]|ti[oa]|tío|tía|prim[oa]|sobrin[oa]|amig[oa]|vecin[oa]|compañer[oa]|jef[ea]|inquilin[oa]|paciente|cliente|clienta|soci[oa]|titular|asegurad[oa]|abonad[oa]|director|directora|gerente|suegr[oa])|(?:señor|señora|sr|sra|d|dña|don|doña)\.? ${NAMED})`,
  surely: [
    re(String.raw`(?:ha|han|había|haya|hubiera) fallecido`), re('falleci(?:ó|eron)'), re(String.raw`(?:el|del|al|su|tras el|por el) fallecimiento (?:de|del)?`), re(String.raw`(?:mi|nuestr[oa]|el|la|del|de la) <1> ?(?:difunt[oa]|fallecid[oa]|finad[oa])`), re(String.raw`(?:certificado|acta|partida) de (?:defunción|fallecimiento)`), re(String.raw`(?:muerte|defunción) de (?:mi|nuestr[oa]|la titular|don|doña|d\.|dña\.|sr\.?|sra\.?)`),
    re(String.raw`(?:soy|como|su|la|es) <1> ?viud[oa]`), re(String.raw`viud[oa] de`), re(String.raw`(?:testamentaría|herencia yacente|albacea|declaración de herederos|aceptación de (?:la )?herencia)`), re(String.raw`(?:he|hemos|acabo de) (?:perdido|perder) a mi (?:marido|mujer|esposo|esposa|padre|madre|herman[oa]|pareja)`),
  ],
  gone: [re(String.raw`ya no (?:está|se encuentra) (?:entre nosotros|con nosotros|con vida)`)],
  then: [re(String.raw`^(?:y |él |ella |lamentablemente |desgraciadamente |por desgracia )*(?:murió|ha muerto|falleció)`)],
  died: [String.raw`(?:ha|han|había) muerto`, 'murió', 'murieron', String.raw`(?:está|están|estaba) muert[oa]s?`, String.raw`perdió la vida`],
  not: re(String.raw`(?:perr[oa]s?|gat[oa]s?|cachorro|hámster|conej[oa]s?|caballo|yegua|poni|pez|peces|pájaro|loro|cobaya|mascotas?|gallinas?|vacas?|abejas?|plantas?|árbol(?:es)?|flores|orquídea|césped|batería|pila|teléfono|móvil|celular|portátil|motor|pantalla|bombilla|línea|internet|conexión|servidor|web|enlace|personaje|héroe|película|novela|episodio|serie|juego|rey|reina|emperador|presidente|pintor|compositor|autor|autora|poeta) <5> (?:murió|murieron|muert[oa]s?|falleci\p{L}+)|muert[oa]s? de (?:risa|hambre|cansancio|vergüenza|miedo|sed|frío|curiosidad|sueño)|punto muerto|naturaleza muerta|tiempo muerto`),
  no: re(String.raw`no|nunca|casi|habría|podría|nadie|por poco`),
  ifSo: re(String.raw`si|cuando|en caso|en el caso|una vez`),
  late: re(String.raw`no (?:he|hemos|pude|pudimos|podía|pudo|llegué|logré)|por eso no|tarde|retras\p{L}*|a tiempo|dentro del plazo|plazo|prórroga|aplazar|aplazamiento|más tiempo|otro día|otra fecha|nueva cita|perdí la cita|olvidé`),
  theirs: re(String.raw`(?:su|sus) <1> ?(?:contratos?|cuentas?|suscripci\p{L}+|póliza|seguros?|pedidos?|facturas?|número|línea|nombre|datos|tarjeta|reserva|pensión|piso)|herencia|hereder[oa]s?|certificado de defunción|a su nombre|a nombre de|(?:era|eran) <2> (?:client[ea]s?|soci[oa]s?|abonad[oa]s?|titular(?:es)?)|su clienta?|número de cliente|titular`),
})

const IT = finds({
  spouse: String.raw`(?:mio|mia|suo|sua) (?:caro |cara |defunto |defunta )?(?:marito|moglie|coniuge|compagno|compagna|fidanzat[oa]|partner)`,
  others: String.raw`(?:(?:mi[oa]|nostr[oa]|su[oa]|il|la|lo|l['’]) ?(?:car[oa] |defunt[oa] )*(?:padre|madre|papà|mamma|genitori|figli[oa]|fratello|sorella|nonn[oa]|zi[oa]|cugin[oa]|nipote|amic[oa]|vicin[oa]|collega|capo|inquilin[oa]|paziente|cliente|soci[oa]|titolare|intestatari[oa]|assicurat[oa]|abbonat[oa]|direttore|direttrice|responsabile|suocer[oa])|(?:signor|signora|sig|sig\.ra|dott|dott\.ssa)\.? ${NAMED})`,
  surely: [
    re(String.raw`(?:è|sono|era|sia|essere) <3> decedut[oaie]`), re(String.raw`decedut[oa] <2> (?:il|lo|la|in|a|nel|ieri|scorso|improvvisamente)`), re(String.raw`(?:il|del|dopo il|al|suo) decesso (?:di|del|della|dell['’])?`), re(String.raw`(?:mi[oa]|nostr[oa]|il|la|del|della) <1> ?(?:defunt[oa]|compiant[oa])`), re(String.raw`(?:certificato|atto) di (?:morte|decesso)`),
    re(String.raw`(?:è|sono) (?:purtroppo |improvvisamente )?(?:venut[oa] a mancare|mancat[oa])(?! (?:la|il|lo|l['’]|all?|alla|ai|di|da|per))`), re(String.raw`(?:morte|scomparsa) di (?:mi[oa]|nostr[oa]|sig|signor\p{L}*)`), re(String.raw`(?:sono|come|sua|la) <1> ?vedov[oa]`), re(String.raw`vedov[oa] (?:di|del|della)`), re(String.raw`(?:dichiarazione|pratica|apertura) <2> ?(?:di|della) successione`), re(String.raw`esecutore testamentario|eredi (?:di|del|della) <1> ?${NAMED}`),
    re(String.raw`ho (?:appena |da poco )?perso mi[oa] (?:marito|moglie|padre|madre|fratello|sorella|compagn[oa])`),
  ],
  gone: [re(String.raw`non (?:è|c['’]è) più (?:tra noi|in vita|con noi)`), re(String.raw`(?:marito|moglie|padre|madre|papà|mamma|fratello|sorella|figli[oa]|nonn[oa]|compagn[oa]) non c['’]è più`)],
  then: [re(String.raw`^(?:lui |lei |purtroppo )*(?:è <2> ?mort[oa](?! d)|morì)`)],
  died: [String.raw`(?:è|sono|era) <2> ?mort[oaie]`, 'morì', String.raw`(?:è|sono) <1> ?scompars[oa] <3> (?:il|ieri|nel|lo scorso|improvvisamente)`, 'ha perso la vita'],
  not: re(String.raw`(?:can[ei]|cagn\p{L}+|gatt[oaie]|cucciol[oi]|criceto|conigli[oa]?|cavallo|pony|pesc[ei]|uccell\p{L}+|pappagallo|cavia|animal[ei]|galline?|mucc\p{L}+|ap[ei]|piant[ae]|alber[oi]|fior[ei]|orchidea|prato|batteria|pila|telefono|cellulare|portatile|motore|schermo|lampadina|linea|internet|connessione|server|sito|link|personaggio|eroe|film|romanzo|episodio|serie|gioco|re|regina|imperatore|presidente|pittore|compositore|autore|autrice|poeta) <5> (?:mort[oaie]|morì|decedut[oaie]|scompars[oaie])|mort[oaie] d(?:i|al|alla)[’' ] ?(?:ridere|fame|stanchezza|vergogna|paura|sete|freddo|curiosità|sonno|risate)|punto morto|natura morta|tempo morto`),
  no: re(String.raw`non(?! è più)|mai|quasi|sarebbe|potrebbe|nessuno|stava per`),
  ifSo: re(String.raw`se|quando|nel caso|in caso|qualora|una volta`),
  late: re(String.raw`non (?:ho|abbiamo|sono|siamo|potevo|riuscivo|ha)|ritard\p{L}*|in tempo|entro i termini|per questo non|proroga|rinvi\p{L}*|rimandare|spostare|più tempo|altr[oa] (?:giorno|data)|nuovo appuntamento|dimenticato|perso l['’]appuntamento`),
  theirs: re(String.raw`(?:suo|sua|suoi|sue) <1> ?(?:contratt[oi]|cont[oi]|abbonament[oi]|polizza|assicurazion[ei]|ordin[ei]|fattur[ae]|numero|linea|nome|dati|carta|prenotazione|pensione|appartamento)|successione|ered[ei]|certificato di morte|a suo nome|a nome d[ie]|intestat[oa]|(?:era|erano) <2> (?:client[ei]|soci[oa]?|abbonat[oaie])|vostr[oa] client[ei]|(?:numero|codice) cliente`),
})

const NL = finds({
  spouse: String.raw`(?:mijn|m['’]n|haar|zijn) (?:lieve |overleden )?(?:man|vrouw|echtgenoot|echtgenote|partner|vriend|vriendin|verloofde)`,
  others: String.raw`(?:(?:mijn|onze|ons|haar|zijn|de|een) (?:lieve |oude |overleden )*(?:\p{L}*vader|\p{L}*moeder|papa|mama|ouders|zoon|dochter|broer|zus|zuster|opa|oma|oom|tante|neef|nicht|buurman|buurvrouw|collega|baas|huurder|huurster|patiënt|patiënte|klant|lid|abonnee|eigenaar|directeur|contactpersoon|\p{L}*(?:houder|houdster|nemer))|(?:dhr|mevr|mw|de heer|mevrouw|meneer)\.? ${NAMED})`,
  surely: [
    re(String.raw`(?:is|zijn|was|waren|werd) <8> overleden`), re(String.raw`overleden (?:is|op|in|aan|man|vrouw|vader|moeder|echtgeno\p{L}+|partner|klant)`), re('overleed'), re(String.raw`(?:het|na het|door het|van het|haar|zijn) overlijden`), re(String.raw`(?:de|het) overledene?`), re(String.raw`overlijdens?-?(?:akte|bericht|verklaring|uittreksel)|akte van overlijden`), re(String.raw`wijlen (?:mijn|de heer|mevrouw|dhr|mevr|${NAMED})`),
    re(String.raw`(?:ben|als|haar|zijn|de) <1> ?(?:weduwe|weduwnaar)`), re(String.raw`(?:weduwe|weduwnaar) van`), re(String.raw`nalatenschap|erfgenamen|executeur(?:-testamentair)?|verklaring van erfrecht`), re(String.raw`(?:heb|hebben|heeft) <4> mijn (?:man|vrouw|vader|moeder|partner|broer|zus) <2> verloren`), re(String.raw`(?:leeft|is) (?:helaas )?niet meer (?:onder ons|in leven)|(?:is )?ons ontvallen`), re('leeft (?:helaas )?niet meer'),
  ],
  died: ['gestorven', 'stierf', String.raw`(?:is|zijn|was) <3> dood(?! op)`, 'om het leven gekomen', 'verongelukt'],
  gone: [],
  then: [re('(?:hij|zij|ze) (?:is|was) <6> gestorven'), re('(?:hij|zij|ze) stierf')],
  not: re(String.raw`(?:\p{L}*hond|\p{L}*hondje|\p{L}*kat|\p{L}*poes|kater|kitten|hamster|konijn\p{L}*|paard|pony|vis|vissen|vogel\p{L}*|papegaai|cavia|huisdier\p{L}*|kip|kippen|koe|koeien|bijen?|\p{L}*plant\p{L}*|boom|bomen|bloem\p{L}*|orchidee|gazon|accu|batterij|telefoon|mobiel|laptop|motor|scherm|lamp|lijn|internet|verbinding|server|website|link|personage|held|film|roman|aflevering|serie|spel|koning|koningin|keizer|president|schilder|componist|schrijver|dichter) <5> (?:gestorven|stierf|dood|overleden|overleed)|dood(?:gelachen|moe|ziek|gaan|lopend\p{L}*)|(?:dode|doden) (?:hoek|link|pixel|lijn|batterij)|dood van`),
  no: re(String.raw`niet(?! meer)|nooit|bijna|geen|zou|niemand|haast`),
  ifSo: re(String.raw`als|wanneer|indien|mocht|in geval|zodra|of`),
  late: re(String.raw`(?:kon|konden|heb|was|ben|is|lukte) <5> niet|te laat|vertrag\p{L}*|op tijd|tijdig|daarom niet|uitstel\p{L}*|verzet\p{L}*|meer tijd|andere (?:dag|datum)|nieuwe afspraak|gemist|vergeten`),
  theirs: re(String.raw`(?:zijn|haar|diens) <1> ?(?:\p{L}*contract\p{L}*|\p{L}*rekening\p{L}*|abonnement\p{L}*|lidmaatschap|polis|verzekering\p{L}*|bestelling\p{L}*|facturen|factuur|nummer|lijn|naam|gegevens|kaart|boeking|pensioen|woning)|nalatenschap|erfgena\p{L}+|overlijdensakte|op (?:zijn|haar) naam|op naam van|(?:was|waren) <2> (?:klant|lid|abonnee|bij u)|uw klant|klant(?:nummer|nr)|\p{L}+houder`),
})

const PT = finds({
  spouse: String.raw`(?:(?:o |a )?(?:meu|minha|seu|sua)) (?:querid[oa] |falecid[oa] )?(?:marido|mulher|esposo|esposa|cônjuge|companheir[oa]|parceir[oa]|noiv[oa]|namorad[oa])`,
  others: String.raw`(?:(?:meu|minha|nosso|nossa|seu|sua|o|a|os) (?:querid[oa] |falecid[oa] )*(?:pai|mãe|papá|mamã|pais|filh[oa]|irmão|irmã|av[oóô]|tio|tia|prim[oa]|sobrinh[oa]|amig[oa]|vizinh[oa]|colega|chefe|inquilin[oa]|paciente|cliente|sóci[oa]|titular|segurad[oa]|assinante|diretor|diretora|gerente|sogr[oa])|(?:senhor|senhora|sr|sra|d|dona)\.? ${NAMED})`,
  surely: [
    re(String.raw`falece(?:u|ram)`), re(String.raw`(?:é|são|era|já|está|foi|tinha|tenha) <2> ?falecid[oa]s?`), re(String.raw`(?:o|do|ao|após o|pelo|seu) falecimento (?:de|do|da)?`), re(String.raw`(?:meu|minha|nosso|nossa|o|a|do|da) <1> ?(?:falecid[oa]|defunt[oa])`), re(String.raw`(?:certidão|atestado|declaração|assento) de óbito`), re(String.raw`óbito (?:de|do|da)`), re(String.raw`morte d(?:e|o|a) (?:meu|minha|nosso|nossa|titular|sr\.?|sra\.?|senhora?)`),
    re(String.raw`(?:sou|como|sua|a|é) <1> ?viúv[oa]`), re(String.raw`viúv[oa] d(?:e|o|a)`), re(String.raw`(?:habilitação de herdeiros|inventariante|herdeiros d(?:e|o|a)|herança de)`), re(String.raw`(?:perdi|perdemos) (?:o meu|a minha|meu|minha) (?:marido|mulher|esposo|esposa|pai|mãe|irmão|irmã|companheir[oa])`), re(String.raw`já não está entre nós|partiu <2> (?:para sempre|no dia)`),
  ],
  died: ['morreu', 'morreram', String.raw`(?:está|estão|estava) mort[oa]s?`, 'perdeu a vida'],
  gone: [],
  then: [re(String.raw`^(?:ele |ela |infelizmente )*morreu(?! de)`)],
  not: re(String.raw`(?:cão|cães|cachorr[oa]s?|cadela|gat[oa]s?|hamster|coelh[oa]s?|cavalo|égua|pónei|pônei|peixes?|pássaro|papagaio|porquinho|animal|animais|galinhas?|vacas?|abelhas?|plantas?|árvores?|flores|orquídea|relva|gramado|bateria|pilha|telefone|telemóvel|celular|portátil|motor|ecrã|tela|lâmpada|linha|internet|ligação|conexão|servidor|site|link|personagem|herói|filme|romance|episódio|série|jogo|rei|rainha|imperador|presidente|pintor|compositor|autor|autora|poeta) <5> (?:morreu|morreram|mort[oa]s?|falece\p{L}+)|(?:morr\p{L}+|mort[oa]s?) de (?:rir|riso|fome|cansaço|vergonha|medo|sede|frio|curiosidade|sono)|ponto morto|natureza morta|tempo morto`),
  no: re(String.raw`não(?! está entre)|nunca|quase|teria|poderia|ninguém|por pouco`),
  ifSo: re(String.raw`se|quando|caso|em caso|no caso|assim que`),
  late: re(String.raw`não (?:pude|pudemos|consegui|conseguimos|podia|foi possível|tive)|por isso não|tarde|atras\p{L}*|a tempo|dentro do prazo|prazo|prorroga\p{L}*|adiar|adiamento|mais tempo|outro dia|outra data|nova marcação|esqueci`),
  theirs: re(String.raw`(?:seu|sua|seus|suas|o|a|os|as) <1> ?(?:contratos?|contas?|assinaturas?|apólice|seguros?|encomendas?|pedidos?|faturas?|linha|cartão|reserva|pensão|reforma) (?:dele|dela)|(?:contrato|conta|assinatura|nome|número|dados|linha) (?:dele|dela)|herança|herdeir[oa]s?|certidão de óbito|em (?:seu nome|nome d[eo]|nome da)|(?:era|eram) <2> (?:clientes?|sóci[oa]s?|assinantes?|titular(?:es)?)|voss[oa] cliente|número de cliente|titular`),
})

const PL = finds({
  spouse: String.raw`(?:mój|moja|mojego|mojej|jej|jego) (?:kochany |kochana |zmarły |zmarła |zmarłego |zmarłej )?(?:mąż|męża|żona|żony|partner|partnera|partnerka|partnerki|narzeczony|narzeczona|małżonek|małżonka)`,
  others: String.raw`(?:(?:mój|moja|nasz|nasza|jej|jego|ten|ta|moi|mojego|mojej|naszego|naszej) (?:kochany |kochana |zmarły |zmarła )*(?:ojciec|ojca|matka|matki|tata|taty|mama|mamy|rodzice|syn|syna|córka|córki|brat|brata|siostra|siostry|dziadek|dziadka|babcia|babci|wujek|ciocia|ciotka|kuzyn|kuzynka|przyjaciel|przyjaciółka|sąsiad|sąsiadka|kolega|koleżanka|szef|szefowa|lokator|pacjent|pacjentka|klient|klientka|członek|właściciel|właścicielka|teść|teściowa|dyrektor|prezes)|(?:pan|pani|pana|właściciel|klient|klientka|ubezpieczony|abonent|abonentka|posiadacz) ${NAMED}|mąż|żona)`,
  surely: [
    re('zmarł(?:a|o|y|i)?'), re(String.raw`(?:mój|moja|mojego|mojej|moim|nasz\p{L}*|po|osoby|osoba) <1> ?zmarł\p{L}+`), re(String.raw`(?:akt|aktu|aktem|świadectwo|karta|odpis aktu) zgonu`), re(String.raw`(?:zgon|zgonu|zgonem|zgonie|śmierć|śmierci|śmiercią) (?:moje\p{L}+|nasze\p{L}+|męża|żony|ojca|matki|taty|mamy|brata|siostry|syna|córki|pana|pani|klienta|klientki|właściciela|abonenta)`), re(String.raw`nie żyje`),
    re(String.raw`(?:jestem|jako|jego|została?m?) <1> ?(?:wdową|wdowa|wdowcem|wdowiec)`), re(String.raw`(?:wdowa|wdową|wdowiec|wdowcem) po`), re('świętej pamięci'), re(String.raw`spadkobierc\p{L}+|spadek po|stwierdzeni\p{L}+ nabycia spadku|postępowani\p{L}+ spadkow\p{L}+`), re(String.raw`(?:straciłam|straciłem|pochowałam|pochowałem|pochowaliśmy) <2> ?(?:męża|żonę|ojca|matkę|tatę|mamę|brata|siostrę|partnera|partnerkę)`),
  ],
  died: [String.raw`umarł(?:a|o)?`, String.raw`(?:odszedł|odeszła) (?:na zawsze|od nas|dnia)`, 'zginęła|zginął'],
  gone: [],
  then: [re(String.raw`^(?:on |ona |niestety )*umarła?(?! z)`)],
  not: re(String.raw`(?:pies|psa|suka|suczka|kot|kota|kotka|kotek|szczeniak|chomik|królik|koń|kucyk|ryb\p{L}+|ptak|papuga|świnka|zwierzę\p{L}*|kur\p{L}|krow\p{L}|pszczoł\p{L}|roślin\p{L}+|drzew\p{L}+|kwiat\p{L}*|storczyk|trawnik|bateria|telefon|komórka|laptop|silnik|ekran|żarówka|linia|internet|połączenie|serwer|strona|link|postać|bohater|film\p{L}*|powieś\p{L}+|odcin\p{L}+|serial\p{L}*|gr[aze]|król|królowa|cesarz|prezydent|malarz|kompozytor|autor|autorka|poeta) <5> (?:zmarł\p{L}*|umarł\p{L}*|nie żyje|zginął|zginęła|odszedł|odeszła|zdechł\p{L}*)|umarł\p{L}* (?:ze śmiechu|z nudów|z głodu|ze wstydu|z ciekawości|ze strachu)|martw(?:y|a|e) (?:punkt|link|natura|strefa|piksel\p{L}*)`),
  no: re(String.raw`nie(?! żyje)|nigdy|prawie|o mało|mógłby|mogłaby|nikt`),
  ifSo: re(String.raw`jeśli|jeżeli|gdy|kiedy|w razie|w przypadku|czy|gdyby`),
  late: re(String.raw`nie (?:mogłam|mogłem|mogliśmy|udało|zdążyłam|zdążyłem|byłam|byłem|zapłaciłam|zapłaciłem|odesłałam|odesłałem)|dlatego nie|za późno|spóźni\p{L}*|opóźni\p{L}*|na czas|w terminie|przedłuż\p{L}*|przełoż\p{L}*|więcej czasu|inny (?:dzień|termin)|nowy termin|zapomniał\p{L}*`),
  theirs: re(String.raw`(?:jego|jej) <1> ?(?:umow\p{L}+|kont\p{L}+|abonament\p{L}*|członkostw\p{L}+|polis\p{L}+|ubezpieczeni\p{L}+|zamówieni\p{L}+|faktur\p{L}*|rachun\p{L}+|numer\p{L}*|lini\p{L}+|nazwisk\p{L}+|dan\p{L}+|kart\p{L}+|rezerwacj\p{L}+|emerytur\p{L}+|mieszkani\p{L}+)|spad(?:ek|ku|kobierc\p{L}+)|akt\p{L}* zgonu|na (?:jego|jej) (?:nazwisko|imię)|(?:był|była|byli) <3> (?:klient\p{L}*|członk\p{L}+|abonent\p{L}*|państwa)|(?:państwa|wasz|wasza) klient\p{L}*|numer klienta`),
})

export const LANGUAGES_OF_DEATH: readonly FindsDeath[] = [EN, DE, FR, ES, IT, NL, PT, PL]
/** Something of this stands in every sentence that counts. Most letters have none of it, and then nothing else is looked at. */
export const NEAR_DEATH = new RegExp(plain(String.raw`died|dead|death|passed away|passing of|deceas|surviv|killed|estate|executor|executrix|widow|\blate\b|lost (?:my|our)|alive|storb|starb|tod|tot|ableben|entschlaf|gegangen|sterbe|nachlass|erbe|erbschein|testament|witwe|hinterblieben|verloren|beerdig|verungl|nicht mehr|deced|deces|mort|mour|mori|morr|quitt|success|veu[vf]|feu|perdu|perdi|est plus|fallec|falec|muert|muri|defun|finad|viud|heren|hered|albacea|testamentari|nosotros|con vida|dece[ds]|scompars|mancat|mancare|vedov|ered|perso |tra noi|in vita|non c.e piu|overl[ei]|gestorven|stierf|dood|wijlen|weduw|nalaten|erfgen|executeur|erfrecht|leven|ontvallen|verongel|obito|viuv|herd|heranc|inventari|entre nos|partiu|perde|zmarl|zgon|zyje|smier|wdow|pamieci|spad|stracil|pochowa|umar|odszed|odesz|zgin`), 'iu')
