/**
 * How a letter gives its reader something (`index.ts`), in the languages of most letters. `<3>` stands for up to three words in between (`../own-data/pattern.ts`).
 * Before a sentence is read, "%" has become "percent" and a sign of a currency "euro", so that both are words.
 */
import { re } from '../own-data/pattern.ts'

export interface GrantWords {
  /** What makes something cheaper. */
  discount: string
  /** What is worth money in a shop: a voucher, a code, a gift. */
  voucher: string
  /** For nothing. */
  free: string
  /** "We give you", "you get": before the thing. */
  give: string
  /** "will be taken off", "anbieten": behind it. */
  given: string
  /** "As a gesture of goodwill". */
  goodwill: string
  /** "As an apology": something is given only where a word of `give` stands beside it. */
  sorry: string
  /** A fee or a debt. */
  fee: string
  /** Whole ways to say that something has not to be paid. */
  waived: readonly string[]
  /** Whole ways to say that something may be kept. */
  kept: readonly string[]
  /** "We cannot", "whether", "you have asked for": nothing is given. */
  not: readonly string[]
}

const EN: GrantWords = {
  discount: String.raw`(?:discounts?|(?:percent|euros?|dollars?|pounds?|francs?) (?:off|less|reduction)|price reduction|price cut|rebate|half price|reduced price|special price)`,
  voucher: String.raw`(?:(?:gift |discount |shopping )?vouchers?|gift (?:cards?|certificates?)|coupons?|store credit|(?:discount|coupon|promo|promotion|promotional|voucher) codes?|(?:small |little |free )?gift(?! wrap\p{L}*| card| paper| box)|free months?|months? (?:for )?free|extra months?)`,
  free: String.raw`(?:free of (?:charge|cost)|for free|at no (?:extra |additional |further )?(?:cost|charge)|without (?:any )?(?:extra |additional |further )?(?:charge|cost|costs|charges)|at our (?:own )?(?:cost|expense)|on the house|complimentary|free (?:repair|replacement|shipping|delivery|returns?|return label|upgrade|installation|inspection|service|spare parts?|lamps?)|(?:we|i) <2> (?:cover|bear|pay|pay for|take over) <4> (?:costs?|shipping|postage|repair|expenses))`,
  give: String.raw`(?:(?:we|i)(?:['’]\p{L}+)? <5> (?:give|giving|given|gave|offer|offering|offered|grant|granting|granted|send|sending|apply|applying|applied|add|adding|added|include|including|included|provide|providing|take|taking|deduct|enclose|enclosing|enclosed|attach|attached|issue|issuing|issued|credit|credited|extend|put|knock)|you(?:['’]\p{L}+)? <3> (?:get|getting|receive|receiving|enjoy|save|entitled to|qualify for)|(?:^|please|and|so) (?:enjoy|accept|take)|here(?:['’]s| is| are)|you will find|(?:with|use|using|enter) <2> codes?|there(?:['’]s| is| will be) <2> for you|as well as)`,
  given: String.raw`(?:(?:will be|is|are|has been|have been|gets?) <3> (?:applied|given|granted|yours|deducted|taken off|waiting|added|credited|included|enclosed|attached)|(?:on|for|off|towards?) <1> (?:your|the|any) (?:next|following|future))`,
  goodwill: String.raw`(?:goodwill|good will|gesture of (?:apology|appreciation|thanks|kindness)|token of (?:apology|our \p{L}+|appreciation|thanks))`,
  sorry: String.raw`(?:(?:as|by way of) <3> (?:apology|apologies|compensation|thank you|thank-you|thanks|consolation|token)|to (?:make up|compensate|apologi[sz]e|say (?:sorry|thank you|thanks))|(?:for|in return for) (?:the|your|all|this) <1> (?:inconvenience|trouble|delay|patience|loyalty|wait))`,
  fee: String.raw`(?:fees?|charges?|costs?|interest|penalty|penalties|surcharge|postage|shipping|deductible|excess|remaining \p{L}+|outstanding \p{L}+|balance|debts?|reminder)`,
  waived: [
    String.raw`(?:we|i)(?:['’]\p{L}+)? <4> (?:waive|waiving|waived|forgive|forgiving|write off|writing off|let you off) <8> (?:fees?|charges?|costs?|interest|penalty|surcharge|postage|shipping|amount|invoice|balance|debts?|sum|rest|it|this|that|percent|euros?|dollars?|pounds?)`,
    '<FEE> <4> (?:is|are|has been|have been|will be|gets?|was|were) <1> (?:waived|dropped|written off)',
    String.raw`(?:we|i)(?:['’]\p{L}+)? <1> (?:do not|don['’]t|will not|won['’]t|shall not|no longer) <1> (?:charge|bill|invoice) you`, String.raw`you <1> (?:will not|won['’]t|are not) <1> (?:be )?(?:charged|billed|invoiced)`,
    String.raw`you(?: (?:do not|will not|no longer)| don['’]t| won['’]t) <1> (?:have to|need to|owe|must) <1> (?:pay|settle|us) <7> (?:fees?|charges?|costs?|interest|postage|shipping|repair|replacement|lamp|invoice|balance|amount|rest|anything|it|this|percent|euros?|dollars?|pounds?)`,
    String.raw`(?:there is|there will be|there are) no (?:extra |additional )?(?:charges?|fees?|costs?) for you`,
  ],
  kept: [
    String.raw`you <1> (?:can(?! not)|may(?! not)|are welcome to|are free to|get to|are allowed to) <2> (?:keep|hold on to) (?!(?:track|in|an|your|up|us|me|using|going|on|reading|calling|trying|this (?:e-?mail|message|letter)|the (?:appointment|receipt|invoice|e-?mail|letter|message|number|label|code|box|packaging|package|copy|document|form|date|old)|it (?:for your|as a (?:reference|record|receipt)|with your)))(?! )[\p{L}\p{N}’'-]+`,
    String.raw`(?:you (?:do not|don['’]t|won['’]t|will not) (?:have|need) to|no need (?:for you )?to|you need not|it is not necessary to|there is no need to) (?:return(?! (?:the|this|our|my) (?:form|call|questionnaire|e-?mail|document)) \p{L}+|send <4> back)`,
    String.raw`(?:please|just|simply|feel free to) keep (?:it|the (?:lamp|product|item|goods|old|broken|faulty|damaged)|them)`,
  ],
  not: [
    String.raw`(?:cannot|can['’]?t|can not|unable to|not able to|unfortunately|sorry, but|regret|no longer|never|neither|not allowed to|not in a position to|(?:do|does|did|will|would|could|have|has|are|is)(?: not|n['’]t)) <8> (?:give|giving|given|offer|offering|offered|grant|granted|apply|applied|provide|add|send|get|receive|entitled|qualify|discount|voucher|free|waive|waived|refund|combine|combined|keep|possible|available|accept)`,
    String.raw`(?:no|without|any) <2> (?:discounts?|vouchers?|coupons?|gift|goodwill|special price)(?! on top)`, String.raw`(?:whether|if (?:we|i|a colleague|my \p{L}+|our \p{L}+|there)|in case|should (?:we|there)) <12> \p{L}+`,
    String.raw`you(?:['’]\p{L}+)? <2> (?:asked?|asking|request\p{L}*|want\p{L}*|wish\p{L}*|mention\p{L}*|write|wrote|expect\p{L}*|demand\p{L}*|would like|hoped?|hoping|already|used|ordered with|bought|redeemed)`,
    String.raw`(?:your|the|a) (?:request|question|wish|suggestion|demand|message|letter) <4> (?:for|about|concerning|regarding|on)`, String.raw`(?:information|details|answer|reply|news|decision|feedback|question|explanation|an? (?:e-?mail|message|letter)) <2> (?:about|on|regarding|concerning|whether|to your)`,
    String.raw`(?:check|checks|checking|clarify|clarifies|look into|looks into|ask|asks|asking|decide|decides|see|find out|finds out|discuss|discusses) <4> (?:whether|if|about|what|which|how|my|our|the|a colleague)`, String.raw`(?:if|when|once|unless) you <1> (?:have|got|received|redeem|enter|use) <4> (?:vouchers?|coupons?|codes?|discounts?)`,
    String.raw`(?:customer|client|he|she|they) <2> (?:wants?|asks?|asked|requests?|would like|demands?)`, String.raw`(?:feel|sugar|risk|fat|lead|toll|hands|duty|tax|interest|error|trouble|worry)[- ]free`, String.raw`feel free to (?!keep)`,
    String.raw`free (?:of charge )?(?:hotline|number|phone|call|app|account|newsletter|trial|download|wi-?fi|parking|consultation)|(?:hotline|number|phone|call us|reach us|newsletter|app|download) <8> (?:free|for free|no (?:extra )?(?:cost|charge))`, String.raw`(?:pay|owe|settle) <4> (?:now|yet|today|twice|again|immediately|right away|at once|until|before)`,
  ],
}

const DE: GrantWords = {
  discount: String.raw`(?:(?:einen )?[\p{L}-]*(?:rabatt|nachlass)(?:e?s|e|en)?|preisminderung|ermäßigung|(?:percent|prozent|euro) (?:weniger|günstiger|billiger|ermäßigung)|(?:zum )?halben preis|sonderpreis)`,
  voucher: String.raw`(?:[\p{L}-]*gutscheine?[ns]?|(?:gutschein|rabatt|aktions)-?codes?|geschenkkarten?|einkaufsguthaben|(?:kleines |kleine )?(?:geschenk|aufmerksamkeit|präsent)|(?:frei|gratis)monate?|(?:einen |zwei |drei )?(?:kostenlosen?|kostenfreien?|gratis|freien) monate?)`,
  free: String.raw`(?:kostenlos(?:e[nrsm]?)?|kostenfrei(?:e[nrsm]?)?|gratis|umsonst|unentgeltlich(?:e[nrsm]?)?|gebührenfrei|auf unsere (?:kosten|rechnung)|ohne (?:zusätzliche |weitere |jegliche |mehr)?(?:kosten|berechnung|aufpreis|mehrkosten)|(?:wir|ich) (?:übernehmen?|tragen?) <6> [\p{L}-]*(?:kosten|porto|gebühr)|(?:übernehmen|tragen|übernehme|trage) (?:wir|ich) <6> [\p{L}-]*(?:kosten|porto|gebühr)|[\p{L}-]*(?:kosten|porto) <3> (?:übernehmen|tragen) wir|gehen? (?:aufs haus|auf uns|zu unseren lasten))`,
  give: String.raw`(?:(?:wir|ich) <5> (?:gewähren?|geben?|schenken?|räumen?|bieten?|ziehen?|legen?|senden?|schicken?|spendieren?|schreiben?|lassen?|überlassen?|reichen?)|(?:gewähren?|geben?|schenken?|räumen?|bieten?|ziehen?|legen?|senden?|schicken?|spendieren?|schreiben?|überlassen?) (?:wir|ich)|(?:sie|du|ihr) <5> (?:erhalten|erhältst|erhaltet|bekommen|bekommst|bekommt|kriegen|kriegst|sparen|sparst|finden|findest)|(?:erhalten|erhältst|bekommen|bekommst|kriegen|kriegst|sparen|sparst|finden) (?:sie|du|ihr)|gibt es|gibt['’]s|(?:hier|anbei|beiliegend) (?:ist|finden|kommt|erhalten)|(?:mit dem|nutzen sie den|nutze den) <2> \p{L}*code)`,
  given: String.raw`(?:(?:zu )?(?:geben|gewähren|anbieten|anzubieten|einräumen|einzuräumen|schenken|abziehen|abzuziehen|gutschreiben|gutzuschreiben|erhalten|bekommen|spendieren|überlassen|mitschicken|beilegen)|(?:wird|werden|ist|sind|haben|habe) <5> (?:gewährt|gegeben|abgezogen|verrechnet|angerechnet|berücksichtigt|hinterlegt|eingeräumt|gutgeschrieben|beigelegt|geschenkt)|(?:gewährt|abgezogen|eingeräumt|gutgeschrieben|beigelegt|hinterlegt)|(?:auf|für) <1> (?:ihre|ihren|deine|deinen|die|den) (?:nächste|nächsten|kommende|kommenden))`,
  goodwill: String.raw`(?:aus <1> kulanz\p{L}*|[\p{L}-]*kulanz(?!abteilung|antrag|anfrage|team)\p{L}*|kulanterweise|(?:aus|als) entgegenkommen|geste des guten willens|entgegenkommenderweise)`,
  sorry: String.raw`(?:(?:als|zur|zum) <3> (?:entschuldigung|entschädigung|wiedergutmachung|dankeschön|dank|trost|aufmerksamkeit|ausgleich|trostpflaster)|für (?:die|ihre|deine|den) <1> (?:unannehmlichkeiten|umstände|mühe|geduld|treue|verspätung|ärger|wartezeit))`,
  fee: String.raw`(?:[\p{L}-]*(?:gebühr|gebühren|kosten|zinsen|spesen|porto|pauschale|zuschlag|selbstbeteiligung|forderung|restbetrag|betrag|rest|restschuld))`,
  waived: [
    String.raw`(?:wir|ich) <2> (?:erlassen?|verzichten?|streichen?) <8> (?:<FEE>|[\p{L}-]*rechnung|zahlung|percent|prozent|euro)`, String.raw`(?:erlassen|verzichten|streichen|erlasse|verzichte) (?:wir|ich) <8> (?:<FEE>|[\p{L}-]*rechnung|zahlung|percent|prozent|euro)`,
    String.raw`(?:<FEE>|[\p{L}-]*rechnung|euro) <6> (?:erlassen|entfällt|entfallen|gestrichen)`, String.raw`(?:<FEE>|euro) <3> (?:erlassen|streichen) wir`,
    String.raw`(?:berechnen|stellen|berechne) (?:wir|ich) (?:ihnen|dir|euch) <6> (?:nicht|nichts|keine?)`, String.raw`(?:wir|ich) (?:berechnen|stellen|berechne) (?:ihnen|dir|euch) <6> (?:nicht|nichts|keine?)`,
    String.raw`(?:(?:sie|du|ihr) (?:müssen|musst|müsst|brauchen|brauchst|braucht)|(?:müssen|musst|brauchen|brauchst) (?:sie|du|ihr)) <8> (?:nicht|nichts|keine?n?) <5> (?:zu )?(?:zahlen|bezahlen|begleichen|überweisen)`, String.raw`(?:ihnen|dir|euch) entstehen <3> keine <2> [\p{L}-]*(?:kosten|gebühren)`, String.raw`(?:für sie|für dich) <4> keine <2> [\p{L}-]*(?:kosten|gebühren)`,
  ],
  kept: [
    String.raw`(?:(?:sie|du|ihr) (?:dürfen|können|darfst|kannst|dürft|könnt)|(?:dürfen|können|darfst|kannst|dürft|könnt) (?:sie|du|ihr))(?!<6> (?:auge|überblick|[\p{L}-]*(?:rechnung|beleg|verpackung|karton|nummer|termin|vertrag|tarif|schreiben|brief|mail|kopie|unterlagen|formular|etikett|ihren|ihre|ihr|deinen|deine|dein))) <8> behalten`,
    String.raw`(?:(?:sie|du|ihr) (?:müssen|musst|müsst|brauchen|brauchst|braucht)|(?:müssen|musst|brauchen|brauchst) (?:sie|du|ihr)) <6> (?:nicht|nichts) <3> zurück(?:zu)?(?:schicken|senden|geben|bringen)`, String.raw`(?:rücksendung|rückgabe) <5> (?:nicht (?:nötig|erforderlich|notwendig)|entfällt)`, String.raw`behalten (?:sie|du) <2> (?:einfach|gern|gerne|ruhig|bitte|die lampe|das gerät|den artikel|die ware)`,
  ],
  not: [
    String.raw`(?:leider|bedauern|bedauerlicherweise) <14> (?:nicht|kein\p{L}*|nein)`, String.raw`kein(?:e[nrsm]?)? <3> [\p{L}-]*(?:rabatt\p{L}*|nachlass\p{L}*|gutschein\p{L}*|kulanz\p{L}*|ermäßigung|geschenk|guthaben|entgegenkommen)`, String.raw`(?:rabatt|nachlass|gutschein|kulanz|kostenlos|kostenfrei|gratis|umsonst|ermäßigung|behalten)\p{L}* <5> (?:nicht|unmöglich|ausgeschlossen|leider)(?! nur)`,
    String.raw`nicht <5> (?:gewähren|geben|anbieten|einräumen|kostenlos|kostenfrei|gratis|umsonst|kombinier\p{L}*|möglich|behalten|erlassen|verzichten)`, String.raw`(?:ob|falls|sofern) <14> \p{L}+`,
    String.raw`(?:(?:sie|du) <3> (?:bitten|bitte|wünschen|wünschst|möchten|möchtest|fragen|fragst|erwähnen|erwähnst|schreiben|schreibst|verlangen|fordern|erwarten|wollen|hätten)|(?:sie|du) (?:haben|hast) <10> (?:gebeten|gewünscht|gefragt|erwähnt|geschrieben|eingelöst|genutzt|verwendet|bekommen|erhalten))`,
    String.raw`(?:ihre|ihrer|ihren|ihrem|deine|deiner|deinen|die|der|eine) (?:bitte|frage|anfrage|wunsch|forderung|nachricht|vorschlag) <4> (?:um|nach|zu|zum|zur|wegen|bezüglich|über)`, String.raw`(?:informationen?|auskunft|antwort|details|bescheid|nachricht|erklärung|fragen?|rückmeldung|entscheidung|e-?mail) <4> (?:zum|zur|zu|über|wegen|ob|bezüglich)`,
    String.raw`(?:prüfen?|prüft|klären?|klärt|entscheide[nt]?|nachfragen|fragen? (?:bei|unser\p{L}*|mein\p{L}*)|besprechen?|überprüfen?) <8> (?:ob|welch\p{L}*|wie|rabatt|nachlass|gutschein|kulanz)`, String.raw`(?:wenn|sobald) (?:sie|du) <5> (?:gutschein|code|rabattcode)\p{L}* <3> (?:haben|hast|eingeben|eingibst|einlösen|einlöst)`, String.raw`(?:kunde|kundin|er) <2> (?:möchte|verlangt|fordert|wünscht|bittet|will|fragt)`,
    String.raw`(?:kostenlos|kostenfrei|gebührenfrei|gratis)\p{L}* <3> (?:hotline|[\p{L}-]*nummer|telefon\p{L}*|app|konto|newsletter|download|wlan|parkplatz|parkplätze|testversion|beratung)|(?:hotline|[\p{L}-]*nummer|telefonisch|anruf|newsletter|rufen sie|erreichen) <10> (?:kostenlos|kostenfrei|gebührenfrei|gratis)`,
    String.raw`(?:nicht|nichts|keine?n?) <3> (?:sofort|jetzt|gleich|heute|doppelt|noch einmal|nochmals|erneut|mehr) <4> (?:zahlen|bezahlen|überweisen|begleichen)`, String.raw`(?:sofort|jetzt|gleich|heute|noch|vorerst|zunächst|bis dahin) <2> (?:nicht|nichts|keine?n?) <4> (?:zahlen|bezahlen|überweisen|begleichen)`,
  ],
}

const FR: GrantWords = {
  discount: String.raw`(?:remises?|réductions?|rabais|ristournes?|(?:percent|pour ?cent|euros?) (?:de (?:remise|réduction|rabais)|en moins|sur votre prochaine?)|moitié prix|tarif réduit|prix réduit)`,
  voucher: String.raw`(?:bons? (?:d['’]achat|de réduction|cadeau)|chèques?[- ]cadeau|cartes?[- ]cadeau|codes? (?:promo|promotionnel|de réduction)|(?:petit )?cadeau|mois (?:gratuits?|offerts?))`,
  free: String.raw`(?:gratuit(?:e|s|es)?|gratuitement|sans (?:frais|supplément|coût)(?: supplémentaires?| additionnels?)?|à nos frais|à titre gracieux|offert(?:e|s|es)?|(?:nous|je) (?:prenons|prends|prendrons) <4> (?:frais|coûts?) <4> (?:charge|\p{L}+)|(?:frais|coûts?) <4> (?:à notre charge|pris en charge par nous|offerts))`,
  give: String.raw`(?:(?:nous|je) <4> (?:accordons|accorderons|accorde|offrons|offrirons|offre|faisons|ferons|fais|donnons|donnerons|donne|envoyons|enverrons|envoie|proposons|proposerons|propose|ajoutons|ajouterons|ajoute|appliquons|appliquerons|applique|joignons|avons <2> (?:accordé|offert|appliqué|ajouté))|vous <3> (?:recevez|recevrez|bénéficiez|bénéficierez|obtenez|obtiendrez|aurez|profitez|avez droit à|économisez|trouverez)|tu <2> (?:reçois|recevras|bénéficies|auras|profites)|voici|ci-joint|profitez|avec le code|(?:heureux|ravis|plaisir|souhaitons|voudrions|aimerions) <3> (?:offrir|accorder|proposer|faire))`,
  given: String.raw`(?:(?:sera|est|a été|seront|sont) <4> (?:appliquée?s?|accordée?s?|déduite?s?|offerte?s?|ajoutée?s?|jointe?s?)|(?:sur|pour) <1> (?:votre|ta|la) (?:prochaine|prochain))`,
  goodwill: String.raw`(?:gestes? commercia(?:l|ux)|(?:à|en) titre (?:commercial|exceptionnel)|geste de bonne volonté)`,
  sorry: String.raw`(?:(?:en|à titre|en guise|comme|pour) <3> (?:dédommagement|compensation|excuses?|remerciement|remercier|faire pardonner|excuser|dédommager|compenser)|pour (?:le|la|les|votre) <1> (?:désagréments?|gêne|retard|patience|fidélité|attente))`,
  fee: String.raw`(?:frais(?: d(?:e |['’])\p{L}+)?|pénalités?|intérêts?|surcoût|supplément|solde|reste|montant|dette)`,
  waived: [
    String.raw`(?:nous|je) <2> (?:renonçons|renoncerons|renonce|annulons|annulerons|annule|exonérons|dispensons|effaçons) <8> (?:frais|pénalités?|intérêts?|solde|montant|dette|euros?|paiement)`, String.raw`(?:frais|pénalités?|intérêts?|solde) <6> (?:sont|seront|est|sera|ont été|a été) <1> (?:annulée?s?|supprimée?s?|effacée?s?|remise?s?)`,
    String.raw`(?:nous|je) ne (?:vous|te|t['’]) ?(?:facturons|facturerons|facture|comptons|compterons) <2> (?:pas|rien|aucuns?)`, String.raw`vous (?:n['’]avez|n['’]aurez|ne devez|ne devrez) <2> (?:pas|rien|aucuns?) <4> (?:à )?(?:payer|régler|frais)`, String.raw`aucuns? frais ne (?:vous )?(?:sera|seront) <2> \p{L}+`,
  ],
  kept: [
    String.raw`(?:vous pouvez|vous pourrez|tu peux|libre à vous de) <1> (?:garder|conserver) (?!(?:votre|vos|ton|ta|tes|le (?:reçu|contact|numéro|courrier|message|carton)|la (?:facture|boîte|copie)|l['’](?:emballage|étiquette|original|œil)|ce (?:message|courrier|numéro)|cette (?:lettre|facture|copie)|un œil))[\p{L}’'-]+`,
    String.raw`(?:inutile de|pas besoin de|pas nécessaire de|vous n['’]avez pas (?:à|besoin de)|vous n['’]aurez pas à) (?:nous )?(?:retourner|renvoyer) (?!(?:le|ce) (?:formulaire|document))[\p{L}’'-]+`, String.raw`(?:gardez|conservez)[- ](?:la|le|les)(?= |$)(?! (?:facture|reçu|numéro|ticket|carton|emballage|copie|contact))`,
  ],
  not: [
    String.raw`(?:malheureusement|regrettons|désolée?s?) <14> (?:pas|aucune?|jamais|impossible|plus)`, String.raw`(?:ne|n['’]\p{L}+) <4> (?:pas|plus|jamais|aucune?|ni) <8> (?:accorder|offrir|proposer|faire|donner|appliquer|remises?|réductions?|rabais|bons?|gratuit\p{L}*|geste|garder|conserver|cumul\p{L}*|possible)`, String.raw`(?:aucune?|pas de|ni) <2> (?:remise|réduction|rabais|bon|cadeau|geste|code)`,
    String.raw`(?:si (?:nous|je|une?|un collègue)|(?:savoir|voir|vérifier|demander) <2> si) <12> \p{L}+`, String.raw`vous <3> (?:demandez|demandiez|demandé|souhaitez|souhaitiez|voulez|vouliez|mentionnez|écrivez|écriviez|attendez|réclamez|désirez|avez (?:demandé|mentionné|écrit|reçu|utilisé|bénéficié))`,
    String.raw`votre (?:demande|question|souhait|message|courrier|suggestion) <4> (?:de|d['’]\p{L}+|sur|concernant|au sujet)`, String.raw`(?:informations?|réponse|détails|décision|nouvelles?|explications?) <3> (?:sur|concernant|au sujet|à propos|quant)`, String.raw`(?:vérifi\p{L}+|examin\p{L}+|étudi\p{L}+|décide\p{L}*|demand(?:ons|e|er)|voyons) <8> (?:si|remise|réduction|geste|bon|quelle?)`,
    String.raw`si vous <1> (?:avez|utilisez|possédez|saisissez) <4> (?:bon|code|réduction|remise)\p{L}*`, String.raw`(?:client|cliente|il|elle) <2> (?:demande|veut|souhaite|voudrait|réclame|exige)`, String.raw`(?:numéro|appel|hotline|ligne|application|compte|newsletter|téléchargement|wi-?fi|parking|essai) <4> gratuite?s?|gratuite?s? <2> (?:numéro|appel|application|compte|newsletter|essai)`,
    String.raw`(?:rien|pas) <5> (?:payer|régler) <4> (?:maintenant|aujourd['’]hui|immédiatement|deux fois|encore|avant|tout de suite|pour l['’]instant)`, String.raw`(?:pour l['’]instant|pour le moment|maintenant) <4> (?:rien|pas) <4> (?:payer|régler)`,
  ],
}

const ES: GrantWords = {
  discount: String.raw`(?:descuentos?|rebajas?|(?:percent|por ?ciento|euros?) (?:menos|de descuento)|mitad de precio|precio reducido|precio especial)`,
  voucher: String.raw`(?:vales?(?: de \p{L}+)?|cup[oó]n(?:es)?|tarjetas? (?:de )?regalo|bonos? de (?:regalo|compra|descuento)|códigos? (?:promocional(?:es)?|de descuento)|(?:pequeño )?(?:regalo|obsequio|detalle)|mes(?:es)? grati(?:s|to)s?)`,
  free: String.raw`(?:gratis|gratuit[oa]s?|gratuitamente|sin (?:ningún )?(?:coste|costo|cargo|gastos?)(?: adicional(?:es)?| alguno| extra)?|a nuestro cargo|a cargo nuestro|por nuestra cuenta|(?:asumimos|asumiremos|cubrimos|cubriremos|corremos con|pagamos|asumo) <4> (?:costes?|costos?|gastos?|envío|portes|reparación))`,
  give: String.raw`(?:(?:le|les|te|os) <3> (?:ofrecemos|ofreceremos|ofrezco|damos|daremos|doy|concedemos|concederemos|regalamos|regalaremos|hacemos|haremos|enviamos|enviaremos|envío|aplicamos|aplicaremos|añadimos|adjuntamos|(?:hemos|he) (?:aplicado|concedido|añadido|dado)|obsequiamos)|(?:aplicamos|aplicaremos|ofrecemos|concedemos|añadimos)|(?:usted |ustedes )?(?:recibirá|recibirán|recibe|recibes|recibirás|obtiene|obtendrá|obtienes|tendrá|tendrás|disfrutará|disfrute|ahorra|ahorrará)|(?:queremos|quisiéramos|nos gustaría|podemos|encantad[oa]s? de) <2> (?:ofrecer|dar|regalar|conceder|hacer|enviar|aplicar)(?:le|les|te|os)?|aquí tiene|con el código|use el código)`,
  given: String.raw`(?:(?:se|será|serán|ha sido|está) <4> (?:aplicará|aplicad[oa]s?|descontad[oa]s?|descontará|incluid[oa]s?|concedid[oa]s?|añadid[oa]s?|suy[oa])|(?:en|para|sobre) <1> (?:su|tu|la) próxim[oa])`,
  goodwill: String.raw`(?:(?:gesto|muestra|señal) <1> (?:de )?(?:buena voluntad|comercial|cortesía|agradecimiento|disculpa)|(?:por|como) cortesía|atención comercial)`,
  sorry: String.raw`(?:(?:como|en|a modo de|para) <3> (?:disculpa|disculpas|compensación|compensar|compensarle|agradecimiento|agradecerle|disculparnos|gratitud)|por (?:las|la|el|su|los) <1> (?:molestias?|demora|retraso|paciencia|fidelidad|inconvenientes?|espera))`,
  fee: String.raw`(?:gastos?(?: de \p{L}+)?|comisión|comisiones|recargos?|intereses|tarifa|tasas?|saldo|importe|deuda|resto|cargo)`,
  waived: [
    String.raw`(?:(?:le|les|te|os) )?(?:perdonamos|perdonaremos|condonamos|condonaremos|renunciamos|eximimos|anulamos|dispensamos|perdono) <8> (?:gastos?|comisi\p{L}+|recargos?|intereses|tarifa|tasas?|saldo|importe|deuda|resto|euros?|pago)`, String.raw`no (?:le|les|te|os) (?:cobraremos|cobramos|facturaremos|facturamos|cobro) <3> \p{L}+`,
    String.raw`no (?:tiene|tendrá|tienes|tendrás|tienen|debe|necesita) <1> (?:que )?(?:pagar|abonar)(?:nos)? <5> \p{L}+`, String.raw`(?:gastos?|recargo|comisión|intereses) <5> (?:quedan?|están?|serán?|ha sido|han sido) <1> (?:anulad|condonad|eliminad|perdonad|exent)[oa]s?`, String.raw`sin que (?:tenga|tengas) que pagar \p{L}+`,
  ],
  kept: [
    String.raw`(?<!no )(?:puede|puedes|pueden|podéis) <1> (?:quedarse|quedarte|quedaros|conservar|guardar) (?!(?:(?:con )?(?:su|sus|tu|tus|el (?:recibo|número|correo|embalaje|ticket)|la (?:factura|caja|copia|etiqueta)|est[ea] (?:correo|número|carta|mensaje))))[\p{L}’'-]+`, String.raw`(?:quédese|quédate) (?:con )?\p{L}+`,
    String.raw`no (?:hace falta que|es necesario que|tiene que|tienes que|necesita|necesitas|es necesario) (?:nos |la |lo )?(?:devolver|devuelva|devuelvas|enviar de vuelta)(?:la|lo|nos|las|los)?(?! (?:el|este) (?:formulario|documento))`,
  ],
  not: [
    String.raw`(?:lamentablemente|desgraciadamente|sentimos|lamentamos|desafortunadamente) <14> (?:no|ningún|ninguna)`, String.raw`no <6> (?:podemos|puedo|ofrecemos|damos|concedemos|hay|tenemos|es posible|aplica\p{L}*|acumulable\p{L}*|combina\p{L}*|ofrecer\p{L}*|dar\p{L}*|conceder\p{L}*) <8> (?:descuentos?|vales?|cupon\p{L}*|cupón|regalos?|gratis|gratuit\p{L}*|rebajas?|\p{L}+)`, String.raw`(?:ningún|ninguna|sin) <1> (?:descuentos?|vales?|cupón|regalo|rebaja)`,
    String.raw`(?:(?:saber|ver|comprobar|preguntar|consultar) <2> si|si (?:podemos|puedo|hay)) <12> \p{L}+`, String.raw`(?:usted |tú )?(?:pide|pidió|pides|pediste|solicita|solicitó|solicitaste|desea|quiere|quería|menciona|mencionó|escribe|ha (?:pedido|solicitado|mencionado|usado|utilizado|recibido))`, String.raw`su (?:solicitud|petición|pregunta|consulta|mensaje|carta) <4> (?:de|sobre|acerca)`,
    String.raw`(?:información|respuesta|detalles|decisión|noticias|explicación) <3> (?:sobre|acerca|respecto|de si)`, String.raw`(?:comprob\p{L}+|revis\p{L}+|estudi\p{L}+|decid\p{L}+|consult\p{L}+|preguntar\p{L}*) <8> (?:si|descuento|vale|cupón|qué)`, String.raw`si (?:tiene|tienes|usa|introduce|dispone de) <4> (?:vale|cupón|código|descuento)`, String.raw`(?:cliente|clienta|él|ella) <2> (?:pide|quiere|solicita|desea|exige)`,
    String.raw`(?:número|teléfono|línea|llamada|aplicación|cuenta|boletín|descarga|wi-?fi|aparcamiento|prueba|llámenos|llame) <5> (?:gratis|gratuit[oa]s?)|(?:gratis|gratuit[oa]s?) <2> (?:número|teléfono|línea|aplicación|cuenta|prueba)`, String.raw`no <4> (?:pagar|abonar) <4> (?:ahora|todavía|aún|hoy|dos veces|inmediatamente|otra vez|antes|hasta|de momento|por el momento)`, String.raw`(?:de momento|por ahora|por el momento|todavía|aún) <2> no <4> (?:pagar|abonar)`,
  ],
}

const IT: GrantWords = {
  discount: String.raw`(?:sconti?|sconto|ribass[oi]|riduzion[ei] (?:di|del) prezzo|(?:percent|per ?cento|euro) (?:in meno|di sconto)|metà prezzo|prezzo (?:ridotto|speciale))`,
  voucher: String.raw`(?:buon[oi](?: (?:acquisto|regalo|sconto|spesa|da|di|del))|voucher|cart[ea] regalo|codic[ei] (?:sconto|promozionale|promo)|(?:piccolo )?(?:omaggio|regalo)|mes[ei] gratuit[oi])`,
  free: String.raw`(?:gratis|gratuit[oaie]|gratuitamente|senza (?:alcun )?(?:costi?|costo|spese|addebit[oi]|supplemento)(?: aggiuntiv[oi]| extra)?|a nostre spese|a nostro carico|(?:copriamo|copriremo|sosteniamo|sosterremo|paghiamo|ci facciamo carico) <4> (?:costi?|spese|spedizione|riparazione))`,
  give: String.raw`(?:(?:le|ti|vi|gli) <3> (?:offriamo|offriremo|offro|diamo|daremo|do|concediamo|concederemo|regaliamo|regaleremo|facciamo|faremo|inviamo|invieremo|invio|applichiamo|applicheremo|aggiungiamo|alleghiamo|(?:abbiamo|ho) (?:applicato|concesso|aggiunto|dato))|(?:applichiamo|applicheremo|offriamo|concediamo|aggiungiamo)|(?:lei |tu |voi )?(?:riceve|riceverà|ricevi|riceverai|riceverete|ottiene|otterrà|avrà|avrai|risparmia|approfitti)|(?:vogliamo|vorremmo|possiamo|lieti di|felici di|piacere di) <2> (?:offrir|dar|regalar|conceder|far|inviar|applicar)(?:e|le|ti|vi|gli)?|ecco|con il codice|usi il codice)`,
  given: String.raw`(?:(?:verrà|sarà|è stato|è|viene|saranno) <4> (?:applicat[oa]|detratt[oa]|inclus[oa]|concess[oa]|aggiunt[oa]|su[oa])|(?:sul|sulla|per il|per la) <1> (?:suo|sua|tuo|tua) prossim[oa])`,
  goodwill: String.raw`(?:(?:gesto|segno) <1> (?:di )?(?:buona volontà|cortesia|commerciale|ringraziamento|scuse)|a titolo di cortesia|per cortesia commerciale)`,
  sorry: String.raw`(?:(?:come|a titolo di|per|in segno di) <3> (?:scusa|scuse|scusarci|risarcimento|compensazione|compensar\p{L}*|ringraziamento|ringraziar\p{L}*|indennizzo)|per (?:il|la|i|la sua|l['’]) ?<1> (?:disagi?o?|ritardo|inconvenient[ei]|pazienza|fedeltà|attesa))`,
  fee: String.raw`(?:spese(?: di \p{L}+)?|commission[ei]|interessi|penal[ei]|mora|supplemento|saldo|importo|debito|resto|costi?)`,
  waived: [
    String.raw`(?:(?:le|ti|vi) )?(?:rinunciamo|rinunceremo|condoniamo|condoneremo|annulliamo|abboniamo|esentiamo|rinuncio) <8> (?:spese|commission[ei]|interessi|penal[ei]|mora|supplemento|saldo|importo|debito|resto|costi?|euro|pagamento)`, String.raw`non (?:le|ti|vi) (?:addebiteremo|addebitiamo|fattureremo|fatturiamo) <3> \p{L}+`,
    String.raw`non (?:deve|dovrà|devi|dovrai|dovete) <1> (?:pagare|versare|pagarci) <5> \p{L}+`, String.raw`(?:spese|commission[ei]|interessi|penal[ei]|mora) <5> (?:sono|saranno|è|sarà|vengono|verranno) <2> (?:annullat|condonat|eliminat|cancellat|stornat)[oaei]`,
  ],
  kept: [
    String.raw`(?<!non )(?:può|puoi|potete) <1> (?:tenere|tenersi|tenerti|tenervi|conservare|tenerla|tenerlo) ?(?!(?:d['’]occhio|(?:il |la |i |le )?(?:sua|suo|tuo|tua|suoi|sue|ricevuta|fattura|numero|imballaggio|scatola|copia|etichetta|questa|questo|conto|presente)))[\p{L}’'-]*`,
    String.raw`non (?:è necessario|serve|occorre|deve|devi|c['’]è bisogno di) <1> (?:restituir|rispedir|rimandar)(?:e|la|lo|ci|cela|celo)(?! (?:il|questo) (?:modulo|documento))`, String.raw`(?:tenga|tieni) pure \p{L}+`,
  ],
  not: [
    String.raw`(?:purtroppo|spiacenti|dispiace|rammarico) <14> (?:non|nessun\p{L}*)`, String.raw`non <5> (?:possiamo|posso|offriamo|diamo|concediamo|abbiamo|è possibile|applicabil\p{L}*|cumulabil\p{L}*|offrir\p{L}*|dar\p{L}*|conceder\p{L}*) <8> (?:sconti?o?|buon[oi]|omaggi\p{L}*|gratis|gratuit\p{L}*|\p{L}+)`, String.raw`(?:nessuno?|nessun['’]?\p{L}*|senza) <1> (?:sconto|buono|omaggio|regalo|ribasso)`,
    String.raw`(?:sapere|vedere|verificare|chiedere|controllare) <2> se <12> \p{L}+`, String.raw`se (?:possiamo|posso|c['’]è) <8> \p{L}+`, String.raw`(?:lei |tu )?(?:chiede|ha (?:chiesto|richiesto|menzionato|usato|utilizzato|ricevuto)|richiede|desidera|vuole|voleva|vorrebbe|menziona|scrive|hai (?:chiesto|usato|ricevuto))`, String.raw`(?:sua|tua|suo|tuo) (?:richiesta|domanda|messaggio|lettera|desiderio) <4> (?:di|sullo|sul|su|riguardo|circa)`,
    String.raw`(?:informazioni|risposta|dettagli|decisione|notizie|spiegazione) <3> (?:su|sul|sullo|sulla|riguardo|circa|in merito)`, String.raw`(?:verific\p{L}+|controll\p{L}+|valut\p{L}+|decid\p{L}+|chied\p{L}+) <8> (?:se|sconto|buono|quale)`, String.raw`se (?:ha|hai|dispone di|usa|inserisce) <4> (?:buono|codice|sconto|voucher)`, String.raw`(?:cliente|lui|lei) <2> (?:chiede|vuole|desidera|richiede|vorrebbe|esige)`,
    String.raw`(?:numero|telefono|linea|chiamata|app|account|newsletter|download|wi-?fi|parcheggio|prova) <4> (?:gratis|gratuit[oaie]|verde)|(?:gratis|gratuit[oaie]) <2> (?:numero|telefono|app|account|prova)`, String.raw`non <4> (?:pagare|versare) <4> (?:ora|adesso|ancora|oggi|due volte|subito|di nuovo|prima|fino|per il momento|per ora)`, String.raw`(?:per ora|per il momento|al momento|adesso) <2> non <4> (?:pagare|versare)`,
  ],
}

const NL: GrantWords = {
  discount: String.raw`(?:[\p{L}-]*korting(?:en)?|prijsverlaging|(?:percent|procent|euro) (?:minder|goedkoper|korting)|halve prijs|speciale prijs|gereduceerd tarief)`,
  voucher: String.raw`(?:(?:cadeau|waarde|tegoed|kortings)bon(?:nen)?|cadeaukaart(?:en)?|vouchers?|(?:kortings|actie)codes?|winkeltegoed|(?:klein )?(?:cadeautje|cadeau|geschenk|presentje)|gratis maand(?:en)?)`,
  free: String.raw`(?:gratis|kosteloos|kosteloze|zonder (?:extra |bijkomende |meer)?(?:kosten|toeslag)|op onze kosten|voor onze rekening|van het huis|(?:wij|we) (?:nemen|betalen|vergoeden|dragen) <5> [\p{L}-]*(?:kosten|porto)|(?:nemen|betalen|vergoeden) (?:wij|we) <5> [\p{L}-]*(?:kosten|porto))`,
  give: String.raw`(?:(?:wij|we|ik) <4> (?:geven|geef|bieden|bied|schenken|schenk|sturen|stuur|verlenen|trekken|doen|voegen|passen|zetten)|(?:geven|geef|bieden|bied|sturen|stuur|verlenen|schenken) (?:wij|we|ik)|(?:u|je|jij|jullie) <4> (?:krijgt|krijg|krijgen|ontvangt|ontvang|ontvangen|bespaart|bespaar|vindt)|(?:krijgt|krijg|ontvangt|ontvang|bespaart|vindt) (?:u|je|jij|jullie)|hierbij|bijgaand|hier is|met de <1> \p{L}*code|gebruik de <1> \p{L}*code)`,
  given: String.raw`(?:(?:te )?(?:geven|bieden|aanbieden|aan te bieden|sturen|schenken|verlenen|verrekenen)|(?:wordt|worden|is|zijn|hebben|heb) <4> (?:gegeven|toegepast|verrekend|verleend|afgetrokken|toegevoegd|toegekend|bijgevoegd)|(?:op|voor|bij) <1> (?:uw|je|jouw|de) volgende)`,
  goodwill: String.raw`(?:(?:uit|als) coulance|coulanceregeling|coulance(?:halve|betaling|vergoeding)?|gebaar van goede wil|geste|uit goodwill|tegemoetkoming)`,
  sorry: String.raw`(?:(?:als|ter|om) <3> (?:excuus|excuses|compensatie|vergoeding|dank|bedankje|bedanken|goed te maken|goedmaker|goedmakertje|compenseren|troost|dankjewel)|voor (?:het|de|uw|je) <1> (?:ongemak|overlast|geduld|vertraging|moeite|trouw|wachttijd))`,
  fee: String.raw`(?:[\p{L}-]*(?:kosten|toeslag|rente|boete|restbedrag|bedrag|schuld|saldo|vergoeding|porto))`,
  waived: [
    String.raw`(?:wij|we|ik) <2> (?:schelden|scheld|laten|zien|zie|strepen) <8> (?:<FEE>|[\p{L}-]*factuur|betaling|euro) <5> (?:kwijt|vervallen|af|weg)`, String.raw`(?:schelden|laten|zien) (?:wij|we|ik) <8> (?:<FEE>|[\p{L}-]*factuur|betaling|euro) <5> (?:kwijt|vervallen|af)`, String.raw`(?:<FEE>|[\p{L}-]*factuur) <5> (?:vervalt|vervallen|kwijtgescholden|geschrapt)`,
    String.raw`(?:(?:wij|we) (?:brengen|rekenen)|(?:brengen|rekenen) (?:wij|we)) (?:u|je|jullie) <6> (?:niet|niets|geen)`, String.raw`(?:(?:u|je|jij) (?:hoeft|hoef|moet)|(?:hoeft|hoef) (?:u|je|jij)) <6> (?:niet|niets|geen) <4> (?:te )?(?:betalen|voldoen)`, String.raw`(?:voor u|voor jou) <4> geen <2> [\p{L}-]*kosten`,
  ],
  kept: [
    String.raw`(?:(?:u|je|jij|jullie) (?:mag|kunt|kan|kunnen|mogen)|(?:mag|kunt|kan|kun) (?:u|je|jij))(?!<5> (?:oog|[\p{L}-]*(?:factuur|bon|bonnetje|verpakking|doos|nummer|afspraak|contract|abonnement|brief|mail|kopie|label|uw|jouw))) <6> (?:houden|behouden)(?! aan)`, String.raw`(?:(?:u|je|jij) (?:hoeft|hoef)|(?:hoeft|hoef) (?:u|je|jij)) <6> (?:niet|niets) <3> (?:terug te (?:sturen|geven|brengen)|te retourneren)`, String.raw`(?:retourneren|terugsturen|retour) <3> (?:is )?niet nodig`, String.raw`houd (?:de|het|hem|deze) <3> (?:gerust|maar|gewoon)`,
  ],
  not: [
    String.raw`(?:helaas|spijt|jammer) <14> (?:niet|geen|nee)`, String.raw`geen <3> [\p{L}-]*(?:korting\p{L}*|bon|vouchers?|cadeau\p{L}*|coulance|tegoed|tegemoetkoming|code)`, String.raw`niet <6> (?:geven|bieden|aanbieden|verlenen|gratis|kosteloos|combineren|mogelijk|houden|kwijtschelden|combineerbaar)`, String.raw`(?:korting|bon|gratis|coulance)\p{L}* <4> niet(?! alleen)`,
    String.raw`of (?:wij|we|ik|er|een collega|mijn \p{L}+) <10> \p{L}+`, String.raw`(?:(?:u|je) <2> (?:vraagt|vraag|vroeg|wilt|wil|wenst|noemt|noemde|schrijft|schreef|verwacht|eist)|(?:u|je) (?:hebt|heeft|hebben|heb) <10> (?:gevraagd|genoemd|geschreven|gebruikt|gekregen|ontvangen|verzilverd))`, String.raw`(?:uw|je|jouw) (?:verzoek|vraag|wens|bericht|brief|voorstel) <3> (?:om|over|voor|naar|betreffende)`,
    String.raw`(?:informatie|antwoord|details|beslissing|nieuws|uitleg|bericht|reactie) <3> (?:over|op|of|betreffende)`, String.raw`(?:controler\p{L}+|nakijken|kijken|bekijken|beslis\p{L}+|vragen|vraag|overleg\p{L}*|nagaan|uitzoeken) <8> (?:of|korting|bon|coulance|welke)`, String.raw`(?:als|wanneer) (?:u|je) <5> (?:bon|code|kortingscode|voucher|cadeaubon) <3> (?:hebt|heeft|heb|gebruikt|invoert|inlevert)`, String.raw`(?:klant|hij|zij) <2> (?:vraagt|wil|eist|wenst|verzoekt)`,
    String.raw`(?:gratis|kosteloos|kosteloze) <2> (?:nummer|telefoon\p{L}*|app|account|nieuwsbrief|wifi|parkeren|proef\p{L}*|download)|(?:[\p{L}-]*nummer|telefoon|bellen|bel|nieuwsbrief|app) <8> (?:gratis|kosteloos)`, String.raw`(?:nu|nog|vandaag|meteen|direct|voorlopig) <2> (?:niet|niets|geen) <4> (?:betalen|voldoen)`, String.raw`(?:niet|niets|geen) <3> (?:nu|meteen|direct|dubbel|nog een keer|opnieuw|twee keer|vandaag) <4> (?:betalen|voldoen)`,
  ],
}

const PT: GrantWords = {
  discount: String.raw`(?:descontos?|abatimentos?|redução de preço|(?:percent|por ?cento|euros?|reais) (?:a menos|de desconto)|metade do preço|preço (?:reduzido|especial))`,
  voucher: String.raw`(?:vales?(?:[- ](?:compras?|presente|desconto|oferta))?|cupo(?:m|ns|ões)|cupão|cart(?:ão|ões)[- ]presente|cheques?[- ](?:presente|oferta)|códigos? (?:promocional|promocionais|de desconto)|(?:pequeno |pequena )?(?:presente|brinde|lembrança|oferta)|m(?:ês|eses) gr[aá]t(?:is|uito|uitos))`,
  free: String.raw`(?:gr[aá]tis|gratuit[oa]s?|gratuitamente|sem (?:qualquer |nenhum )?(?:custos?|encargos?|cobrança|taxas?)(?: adiciona(?:l|is)| extra)?|por nossa conta|às nossas custas|(?:cobrimos|cobriremos|assumimos|assumiremos|arcamos com|pagamos|suportamos) <4> (?:custos?|frete|envio|portes|despesas|reparo|conserto|reparação))`,
  give: String.raw`(?:(?:lhe|lhes|te|você|vos) <3> (?:oferecemos|ofereceremos|ofereço|damos|daremos|dou|concedemos|concederemos|enviamos|enviaremos|envio|aplicamos|aplicaremos|(?:aplicámos|concedemos))|(?:oferecemos|damos|concedemos|enviamos|aplicamos|aplicaremos|concederemos|daremos|adicionamos|incluímos|juntamos)(?:-lhe|-lhes|-te)?|(?:você |o senhor |a senhora )?(?:recebe|receberá|recebes|receberás|ganha|ganhará|obtém|terá|terás|economiza|poupa|aproveite)|(?:queremos|gostaríamos de|podemos|prazer em|felizes em) <2> (?:oferecer|dar|conceder|enviar|aplicar)(?:-lhe|-lhes|-te)?|aqui está|segue|com o código|use o código)`,
  given: String.raw`(?:(?:será|é|foi|está|serão) <4> (?:aplicad[oa]|descontad[oa]|deduzid[oa]|incluíd[oa]|concedid[oa]|adicionad[oa]|seu|sua)|(?:na|no|para a|para o) <1> (?:sua|seu|tua|teu) próxim[oa])`,
  goodwill: String.raw`(?:(?:gesto|sinal) <1> (?:de )?(?:boa vontade|cortesia|comercial|agradecimento|desculpas)|(?:por|como|a título de) cortesia|boa[- ]vontade)`,
  sorry: String.raw`(?:(?:como|a título de|em|para) <3> (?:pedido de desculpas?|desculpas?|compensação|compensar|compensá-l[oa]|agradecimento|agradecer|indenização|indemnização)|pel[oa]s? <2> (?:transtornos?|incómodos?|incômodos?|inconvenientes?|atraso|paciência|fidelidade|demora|espera))`,
  fee: String.raw`(?:taxas?(?: de \p{L}+)?|juros|multas?|encargos?|comissão|saldo|valor|dívida|restante|custos?|despesas|portes|frete)`,
  waived: [
    String.raw`(?:isentamos|isentaremos|perdoamos|perdoaremos|dispensamos|abdicamos|renunciamos|anulamos|abrimos mão|prescindimos) <8> (?:taxas?|juros|multas?|encargos?|comissão|saldo|valor|dívida|restante|custos?|despesas|portes|frete|euros?|reais|pagamento)`, String.raw`não (?:lhe |te |o |a )?(?:cobraremos|cobramos|vamos cobrar|faturaremos|faturamos|iremos cobrar)(?:-lhe)? <3> \p{L}+`,
    String.raw`não (?:tem|terá|tens|terás|precisa|precisará|precisas|deve) <1> (?:de |que )?(?:pagar|liquidar) <5> \p{L}+`, String.raw`(?:taxas?|juros|multa|encargos?) <5> (?:é|são|será|serão|foi|foram) <1> (?:isent|perdoad|anulad|cancelad|dispensad)[oa]s?`,
  ],
  kept: [
    String.raw`(?<!não )(?:pode|podes|podem) <1> (?:ficar com|manter|guardar) (?!(?:(?:o |a |os |as )?(?:seu|sua|teu|tua|recibo|fatura|número|embalagem|caixa|cópia|etiqueta|est[ea]|contacto|contato)))[\p{L}’'-]+`, String.raw`não (?:é necessário|precisa|precisas|é preciso|tem|tens) <1> (?:de |que )?(?:nos )?(?:devolver|enviar de volta|reenviar)(?:-nos|-la|-lo)?(?! (?:o|este) (?:formulário|documento))`, String.raw`fique (?:com (?:o|a)|à vontade para ficar com) \p{L}+`,
  ],
  not: [
    String.raw`(?:infelizmente|lamentamos|lamento) <14> (?:não|nenhum\p{L}*)`, String.raw`não <5> (?:podemos|posso|oferecemos|damos|concedemos|há|temos|é possível|acumuláv\p{L}*|cumuláv\p{L}*|oferecer\p{L}*|dar\p{L}*|conceder\p{L}*) <8> \p{L}+`, String.raw`(?:nenhum|nenhuma|sem) <1> (?:descontos?|vale|cupom|cupão|brinde|presente)`,
    String.raw`(?:saber|ver|verificar|perguntar|confirmar) <2> se <12> \p{L}+`, String.raw`se (?:podemos|posso|há) <8> \p{L}+`, String.raw`(?:você |o senhor |a senhora )?(?:pede|pediu|solicita|solicitou|deseja|quer|queria|menciona|mencionou|escreve|escreveu|pediste|usou|utilizou|recebeu)`, String.raw`(?:seu|sua|teu|tua) (?:pedido|solicitação|pergunta|mensagem|carta|desejo) <2> (?:de desconto|de vale|de cupom|sobre|acerca|relativ\p{L}+)`,
    String.raw`(?:informaç\p{L}+|resposta|detalhes|decisão|notícias|explicação) <3> (?:sobre|acerca|relativ\p{L}+|quanto)`, String.raw`(?:verific\p{L}+|analis\p{L}+|avali\p{L}+|decid\p{L}+|consult\p{L}+|perguntar\p{L}*) <8> (?:se|desconto|vale|cupom|cupão|qual)`, String.raw`se (?:tem|tens|tiver|usar|possui) <4> (?:vale|cupom|cupão|código|desconto)`, String.raw`(?:cliente|ele|ela) <2> (?:pede|quer|solicita|deseja|exige)`,
    String.raw`(?:número|telefone|linha|chamada|aplicativo|aplicação|conta|boletim|download|wi-?fi|estacionamento|teste) <4> (?:gr[aá]tis|gratuit[oa]s?)|(?:gr[aá]tis|gratuit[oa]s?) <2> (?:número|telefone|aplicativo|conta|teste)`, String.raw`não <4> (?:pagar|liquidar) <4> (?:agora|ainda|já|hoje|duas vezes|imediatamente|de novo|novamente|antes|até|por enquanto)`, String.raw`(?:por enquanto|por agora|de momento|ainda) <2> não <4> (?:pagar|liquidar)`,
  ],
}

const PL: GrantWords = {
  discount: String.raw`(?:rabat(?:u|em|y|ów)?|zniżk(?:a|i|ę|ą|ami)|(?:percent|procent|euro|złotych|zł) (?:taniej|zniżki|rabatu|mniej)|obniżk[aięą]|upust(?:u|em)?|pół ceny|niższ\p{L}+ cen\p{L}+)`,
  voucher: String.raw`(?:bon(?:u|em|y|ów)?(?: (?:podarunkow|zakupow|rabatow)\p{L}+)?|voucher(?:a|em|y)?|kupon(?:u|em|y|ów)?|kart[aęy] podarunkow\p{L}+|kod(?:u|em|y)? (?:rabatow|promocyjn)\p{L}+|(?:mały |drobny )?(?:upominek|prezent|podarunek)|(?:darmow|bezpłatn)\p{L}+ miesiąc\p{L}*)`,
  free: String.raw`(?:bezpłatn(?:ie|y|a|e|ą|ego|ej|ym)|za darmo|darmow\p{L}+|gratis|nieodpłatnie|bez (?:żadnych )?(?:dodatkowych )?(?:kosztów|opłat)|bez dopłaty|na nasz koszt|na koszt firmy|(?:pokryjemy|pokrywamy|ponosimy|poniesiemy|opłacimy) <4> (?:koszt\p{L}*|przesyłk\p{L}+|wysyłk\p{L}+|napraw\p{L}+))`,
  give: String.raw`(?:(?:udzielamy|udzielimy|dajemy|damy|oferujemy|zaoferujemy|przyznajemy|przyznamy|wysyłamy|wyślemy|przesyłamy|prześlemy|naliczymy|naliczamy|dodajemy|dodamy|dorzucamy|dorzucimy|załączamy|przyznaliśmy|naliczyliśmy|daję|dam|przesyłam)|(?:otrzyma|otrzymuje|otrzymasz|otrzymujesz|dostanie|dostaje|dostaniesz|dostajesz|zyskuje|zyskasz|oszczędza|oszczędzasz|otrzymają|skorzysta)|(?:chcemy|chcielibyśmy|możemy|chętnie|pragniemy) <3> (?:dać|zaoferować|zaproponować|przyznać|udzielić|przesłać|podarować)|proszę przyjąć|oto|z kodem|w załączeniu)`,
  given: String.raw`(?:(?:zostanie|zostały?|został|będzie|jest|zostaną) <4> (?:naliczon\p{L}+|udzielon\p{L}+|przyznan\p{L}+|odliczon\p{L}+|dodan\p{L}+|dołączon\p{L}+|uwzględnion\p{L}+)|na <2> (?:kolejn|następn|najbliższ)\p{L}+ (?:zakup\p{L}*|zamówieni\p{L}*))`,
  goodwill: String.raw`(?:(?:gest\p{L}*|wyraz\p{L}*) (?:dobrej woli|uznania|przeprosin|wdzięczności)|w ramach (?:gestu|rekompensaty|przeprosin|podziękowania)|w drodze wyjątku)`,
  sorry: String.raw`(?:(?:w ramach|jako|tytułem|w|na) <3> (?:przeprosiny|przeprosin|rekompensat\p{L}*|podziękowani\p{L}*|zadośćuczynieni\p{L}*|pocieszenie)|za (?:niedogodności|cierpliwość|opóźnienie|kłopot|problemy|lojalność|utrudnienia))`,
  fee: String.raw`(?:opłat[aęyą]?(?: za \p{L}+)?|koszt(?:y|ów|u|ami)?|odset(?:ki|ek)|kar[aęy]|prowizj[aięą]|dopłat[aęy]|sald[oa]|kwot[aęy]|dług(?:u)?|należnoś(?:ć|ci))`,
  waived: [
    String.raw`(?:umorzymy|umarzamy|darujemy|anulujemy|rezygnujemy|odstępujemy|zrezygnujemy|odstąpimy) <8> (?:opłat\p{L}*|koszt\p{L}*|odset\p{L}+|kar[aęy]?|prowizj\p{L}+|dopłat\p{L}*|sald\p{L}*|kwot\p{L}*|dług\p{L}*|należnoś\p{L}+|euro|zł|złotych|płatnoś\p{L}+)`, String.raw`nie (?:obciążymy|obciążamy|naliczymy|naliczamy|pobierzemy|pobieramy) <4> \p{L}+`,
    String.raw`nie (?:musi|musisz|muszą|trzeba|będzie musiał\p{L}*) <4> (?:płacić|zapłacić|opłacać|uiszczać|regulować) <4> \p{L}+`, String.raw`(?:opłat\p{L}*|koszt\p{L}*|odset\p{L}+|kar[aęy]) <5> (?:została|zostały|zostanie|zostaną|jest|są) <2> (?:umorzon|darowan|anulowan)\p{L}+`,
  ],
  kept: [
    String.raw`(?<!nie )(?:może|możesz|mogą)(?! nie) <2> (?:zatrzymać|zachować) (?!(?:rachunek|paragon|faktur\p{L}+|numer|opakowanie|kopi\p{L}+|swoj\p{L}+|ten (?:list|numer)|tę (?:wiadomość|etykietę)))\p{L}+`, String.raw`nie (?:musi|musisz|trzeba|ma potrzeby) <3> (?:odsyłać|zwracać|odesłać|zwrócić)(?! (?:formularz|dokument)\p{L}*)`, String.raw`proszę (?:ją |go |je )?zatrzymać(?! (?:rachunek|paragon|faktur\p{L}+|numer|opakowanie))`,
  ],
  not: [
    String.raw`(?:niestety|przykro) <14> (?:nie|żadn\p{L}+|brak)`, String.raw`nie <5> (?:możemy|mogę|oferujemy|udzielamy|dajemy|przyznajemy|ma|mamy|można|łączy|łączą|przysługuje|jest|obejmuje) <8> \p{L}+`, String.raw`(?:żadn\p{L}+|bez|brak) <1> (?:rabat\p{L}*|zniżk\p{L}*|bon\p{L}*|kupon\p{L}*|prezent\p{L}*|upust\p{L}*)`,
    String.raw`czy <12> \p{L}+`, String.raw`(?:(?:pan|pani) )?(?:prosi|prosił\p{L}*|prosisz|chce|chciał\p{L}*|chcesz|pisze|wspomina|wspomniał\p{L}*|oczekuje|wykorzystał\p{L}*|użył\p{L}*|otrzymał\p{L}*)(?= |$)`, String.raw`(?:prośb\p{L}+|pytani\p{L}+|wiadomoś\p{L}+|życzeni\p{L}+|wnios\p{L}+) <3> (?:o|dotycząc\p{L}+|w sprawie)`,
    String.raw`(?:informacj\p{L}+|odpowied\p{L}+|szczegół\p{L}+|decyzj\p{L}+|wyjaśnieni\p{L}+) <3> (?:o|dotycząc\p{L}+|w sprawie|na temat)`, String.raw`(?:sprawdz\p{L}+|zdecyduj\p{L}+|zapyta\p{L}*|ustali\p{L}*|rozważ\p{L}+) <8> (?:czy|rabat\p{L}*|zniżk\p{L}*|jak\p{L}*)`, String.raw`jeśli (?:ma|masz|posiada) <4> (?:bon|kod|kupon|voucher)\p{L}*`, String.raw`klient\p{L}* <2> (?:prosi|chce|żąda|oczekuje|domaga)`,
    String.raw`(?:bezpłatn|darmow)\p{L}+ <2> (?:infolini\p{L}+|numer\p{L}*|aplikacj\p{L}+|kont\p{L}+|newsletter\p{L}*|wi-?fi|parking\p{L}*|wersj\p{L}+)|(?:infolini\p{L}+|numer\p{L}*|aplikacj\p{L}+) <4> (?:bezpłatn|darmow)\p{L}+`, String.raw`nie <5> (?:płacić|zapłacić) <4> (?:teraz|jeszcze|dziś|dzisiaj|dwa razy|od razu|ponownie|na razie)`, String.raw`(?:teraz|na razie|jeszcze) <2> nie <5> (?:płacić|zapłacić)`,
  ],
}

export interface ReadyWords {
  discount: readonly RegExp[]
  voucher: readonly RegExp[]
  free: RegExp
  goodwill: readonly RegExp[]
  waived: readonly RegExp[]
  kept: readonly RegExp[]
  not: readonly RegExp[]
}

const ready = (words: GrantWords): ReadyWords => {
  const { discount, voucher, free, give, given, goodwill, sorry, fee } = words
  const all = (list: readonly string[], isInOne = false): RegExp[] => list.map((one) => re(one.replaceAll('<FEE>', fee), { isInOne }))
  const of = (thing: string): RegExp[] => [re(`${give} <10> ${thing}`), re(`${thing} <8> ${given}`)]
  return {
    discount: of(discount), voucher: of(voucher), free: re(free),
    goodwill: [re(`${goodwill} <14> ${give}`), re(`${give} <14> ${goodwill}`), re(`${goodwill} <14> ${given}`), re(`${sorry} <14> ${give}`), re(`${give} <14> ${sorry}`)],
    waived: all(words.waived), kept: all(words.kept), not: all(words.not, true),
  }
}
export const LANGUAGES: readonly ReadyWords[] = [EN, DE, FR, ES, IT, NL, PT, PL].map(ready)
