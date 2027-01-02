/**
 * How somebody says by when they want something from us, in the languages of most letters. Two words have to come together beside the day: that they want
 * something ("please", "we expect"), and what it is ("answer", "pay"). `<3>` stands for up to three words in between.
 */
import { re } from '../own-data/pattern.ts'
import type { PromiseKind } from '../promises/index.ts'

export interface WordsOfDays {
  /** That they want something from us. */
  asks: RegExp
  /** What we shall do. */
  does: Readonly<Record<PromiseKind, RegExp>>
  /** The same as a thing: "your answer", "the payment". Only with "by" or "within" in front of the day: "your payment of Friday" wants nothing. */
  things: Readonly<Partial<Record<PromiseKind, RegExp>>>
  /** "I need the lamp", and "you have until Friday". Whatever it is. */
  needs: RegExp
  /** "If we do not hear from you": they want an answer, and say so by what happens without one. */
  silence: RegExp
  /** "Payable by", "due on". */
  due: RegExp
  /** An offer or a price that we can take until then. */
  holds: RegExp
  /** They do it themselves: "I will send it back by Friday". */
  own: RegExp
  /** "Please do not call before Friday." */
  never: RegExp
  /** "If you have any questions, please call us by Friday." */
  questions: RegExp
}

const all = (...words: readonly string[]): RegExp => new RegExp(words.map((one) => re(one, { isInOne: true }).source).join('|'), 'iu')

const EN: WordsOfDays = {
  asks: all('please', 'kindly', 'pls', "(?:we|i) <1> (?:ask|request|require|expect|urge|insist|demand|await|want|need|would like|would ask|must ask|look forward)", 'you <1> (?:must|have to|need to|should|are <1> (?:asked|requested|required|obliged))', '(?:can|could|would|will) you', 'we would be grateful', 'i would be grateful', "i['’]d like", "we['’]d like", '(?:last|final|second|third) (?:reminder|notice|warning|request)', 'we <1> must <1> (?:receive|have|get)', 'i must <1> (?:receive|have|get)', '(?:must|has to|have to|needs? to|is to|are to) <1> be'),
  does: {
    answer: all('(?:call|phone|ring|reply|respond|answer|contact|confirm|inform|advise|tell)', 'let (?:me|us) know', 'let (?:me|us) have <2> (?:answer|reply|response|decision)', 'get (?:back|in touch)', '(?:write|come) back', 'decide'),
    money: all('(?:pay|settle|transfer|remit|refund|reimburse|credit|repay)'),
    send: all('(?:send|provide|submit|forward|deliver|return|supply|ship|upload|resend|replace|hand in|hand over)', 'let (?:me|us) have'),
    do: all('(?:correct|repair|fix|change|cancel|remove|delete|collect|sign|come|visit|book|complete|resolve|rectify|check|update|stop|pick <2> up|vacate|renew|extend|install|approve|register|comply|withdraw)'),
  },
  things: {
    answer: all("(?:your|an|a) <2> (?:answer|reply|response|confirmation|decision|comments?|statement|feedback|objections?|appeal|position)", '(?:answer|reply|response|confirmation) from you'),
    money: all('(?:the|your|full|this|my|our) <3> (?:payment|amount|balance|sum|refund|money)', 'payment'),
    send: all('(?:the|your|these|all|a|an) <4> (?:documents?|papers?|information|details|evidence|proof|forms?|invoices?|certificates?|records|copy|copies|data|goods|replacement|delivery)'),
  },
  needs: all("(?:we|i) <1> (?:need|require|must have|have to have)", 'you have (?:until|till|up to)', 'deadline <4> (?:is|ends)', 'we (?:set|give|grant|allow) you'),
  silence: all("(?:if|unless|should) <1> (?:we|i) <4> (?:hear|receive|received|get|have) <4> (?:you|your|answer|reply|response|payment|anything|nothing)", '(?:without|in the absence of) <2> (?:answer|reply|response|payment)', '(?:if|unless) <2> (?:payment|answer|reply|amount|invoice|balance) <5> (?:paid|received|settled|made|arrive[sd]?)'),
  due: all('(?:payable|due|to be paid) <2>(?:by|on|until|before|within|no later than)', 'payment (?:date|deadline)', 'due date'),
  holds: all('(?:offer|quote|quotation|proposal|prices?|terms) <4> (?:valid|binding|open|firm|guaranteed|holds?|stands?)', '(?:quote|quotation) <2> expires?'),
  own: all("(?:i|we|she|he|they)(?:['’]ll| will| shall| am going to| are going to| have| had| would have)"),
  never: all("(?:do not|don['’]t|never|need not|needn['’]t|not before|no need|not until|no longer)"),
  questions: all('(?:if|should) you <1> (?:have (?:any )?<1> questions?|need help|wish|would like|are interested)'),
}

const DE: WordsOfDays = {
  asks: all('bitte', '(?:wir|ich) <1> (?:bitten?|ersuchen?|fordern?|erwarten?|verlangen?|wünschen?|möchten?|brauchen?|benötigen?|hoffen?|freuen?)', '(?:bitten?|ersuchen?|fordern?|erwarten?|verlangen?|möchten?|brauchen?|benötigen?|erbitten?) (?:wir|ich)', 'sie (?:müssen|sollten|haben|sind verpflichtet|werden (?:gebeten|aufgefordert))', '(?:können|könnten|würden|wollen|möchten) sie', '(?:müssen|haben) sie', 'um <5> (?:wird gebeten|gebeten)', '(?:letzte|zweite|dritte|erste)[nr]? (?:mahnung|zahlungserinnerung|aufforderung|erinnerung)', '(?:antworten|überweisen|zahlen|schicken|senden|melden|rufen|teilen|begleichen|reichen|geben|legen|weisen|erstatten|korrigieren|prüfen) sie', 'wir setzen ihnen', '(?:muss|müssen|sind|ist) <8> (?:werden|einzureichen|vorzulegen|eingehen|vorliegen|zu \\p{L}+)'),
  does: {
    answer: all('(?:antworten?|beantworten?|melden|melde|anrufen|anzurufen|zurückrufen|zurückzurufen|bestätigen|mitteilen|mitzuteilen|äußern|entscheiden|informieren|rückmelden|erklären)', '(?:rufen|ruf) <6> (?:an|zurück)', 'teilen <8> mit', '(?:bescheid|rückmeldung|rückantwort|stellungnahme|antwort) <3> (?:geben|zu geben|gebeten|wird|nehmen)?', 'geben <6> (?:bescheid|antwort|rückmeldung)'),
    money: all('(?:zahlen|bezahlen|begleichen|überweisen|erstatten|zurückzahlen|zurückzuzahlen|ausgleichen|auszugleichen|anweisen|anzuweisen|gutschreiben|gutzuschreiben)', 'weisen <8> an', 'gleichen <8> aus', 'zahlen <8> zurück'),
    send: all('(?:schicken|senden|zusenden|zuzusenden|zuschicken|zuzuschicken|einreichen|einzureichen|übersenden|übermitteln|vorlegen|vorzulegen|liefern|nachreichen|nachzureichen|zurücksenden|zurückschicken|bereitstellen|austauschen|ersetzen|umtauschen)', 'reichen <8> (?:ein|nach)', 'legen <8> vor'),
    do: all('(?:korrigieren|berichtigen|reparieren|ändern|stornieren|kündigen|löschen|entfernen|abholen|abzuholen|unterschreiben|unterzeichnen|kommen|buchen|erledigen|beheben|prüfen|nachbessern|verlängern|freigeben|freizugeben|einstellen|räumen|genehmigen|unterlassen|widerrufen|nachholen)', 'holen <6> ab', 'geben <6> frei'),
  },
  things: {
    answer: all('(?:ihre[rn]?|eine[rn]?|um|der|die) <3> (?:antwort|rückmeldung|rückantwort|stellungnahme|entscheidung|bestätigung|äußerung|nachricht|erklärung|widerspruch)'),
    money: all('(?:die|den|ihre|der|des|das|mein|unser|um|offene[nr]?) <4> (?:geld|zahlung|betrag|betrags|betrages|rechnungsbetrag|summe|überweisung|ausgleich|begleichung|erstattung)', 'zahlungseingang', 'eingang <3> (?:zahlung|betrags|betrages)'),
    send: all('(?:die|den|das|ihre|alle|um|folgende[nr]?|eine?n?) <4> (?:unterlagen|dokumente?|nachweise?n?|belege?n?|informationen|angaben|rechnung|formulare?|bescheinigung(?:en)?|kopien?|daten|lieferung|ersatz|ware|übersendung|zusendung)'),
  },
  needs: all('(?:wir|ich) <1> (?:brauchen?|benötigen?)', '(?:brauchen?|benötigen?) (?:wir|ich)', 'sie haben <2> (?:bis|zeit)', '(?:eine )?frist', 'setzen <3> (?:frist|nachfrist)', 'muss <6> (?:da|hier|bei uns|bei mir|fertig) sein'),
  silence: all('(?:sollten?|wenn|falls|sofern) <2> (?:wir|ich) <8> (?:nicht|nichts|keine[nr]?)', '(?:hören|erhalten|bekommen|höre|erhalte|bekomme) (?:wir|ich) <8> (?:nicht|nichts|keine[nr]?)', '(?:sollte|wenn|falls|sofern|geht|erfolgt) <8> (?:nicht|keine?) <5> (?:eingehen|eingegangen|eingeht|erfolgen|erfolgt|beglichen|gezahlt|bezahlt|ein|vorliegen|vorliegt)', 'ohne <2> (?:antwort|rückmeldung|nachricht|zahlung)'),
  due: all('(?:zahlbar|fällig|zu zahlen|zu begleichen) <2>(?:bis|am|zum|innerhalb|binnen|spätestens)', '(?:zahlungsziel|zahlungsfrist|fälligkeit|fälligkeitsdatum)'),
  holds: all('(?:angebot|preise?|kostenvoranschlag|konditionen|offerte) <5> (?:gültig|bindend|verbindlich|gebunden|gilt|gelten|halten)', '(?:an (?:das|dieses|unser) angebot) <6> gebunden', 'bindefrist'),
  own: all('(?:ich|wir) (?:werde|werden|habe|haben|hatten?|würden?|bin|sind|zahle|überweise|schicke|sende|melde|rufe|komme|bringe)(?:n)?', '(?:werde|werden|habe|haben|zahle|überweise|schicke|sende|melde|rufe|komme|bringe|schicken|senden|zahlen|überweisen|rufen|melden|kommen|bringen)n? (?:ich|wir)'),
  never: all('(?:bitte <4> nicht|nicht vor|erst (?:ab|am|nach)|nicht mehr)'),
  questions: all('(?:bei fragen|wenn sie <2> fragen|falls sie <2> fragen|sollten sie <3> fragen|bei rückfragen|haben sie <2> fragen|bei interesse)'),
}

const FR: WordsOfDays = {
  asks: all('merci de', 'merci d[’\']avance', 'veuillez', 's[’\']il vous pla[iî]t', 'svp', '(?:nous|je) vous <1> (?:prions|prie|demandons|demande|invitons|invite|saurais|saurions|mettons|serais|serions)', '(?:pouvez|pourriez|voulez)[- ]vous', '(?:doit|doivent)', 'vous (?:devez|êtes tenus?|êtes priés?|êtes invités?)', '(?:nous|j[’\']) ?(?:attendons|attends|exigeons|exige|souhaitons|souhaite|avons besoin|ai besoin)', 'mise en demeure', '(?:dernier|deuxième|second|premier) (?:rappel|avertissement)'),
  does: {
    answer: all('(?:répondre|rappeler|contacter|confirmer|informer|appeler|indiquer|recontacter|téléphoner|dire|décider)', '(?:faire|faites)[- ](?:nous |moi |me )?(?:savoir|part|parvenir votre réponse)', 'nous (?:répondre|confirmer|rappeler)', '(?:répondez|rappelez|confirmez|appelez|contactez)'),
    money: all('(?:payer|régler|virer|rembourser|verser|acquitter|créditer)', 'procéder <2> (?:paiement|règlement|virement|remboursement)', '(?:payez|réglez|remboursez)'),
    send: all('(?:envoyer|transmettre|fournir|retourner|renvoyer|livrer|remettre|adresser|communiquer|déposer|remplacer|échanger)', '(?:faire|faites)[- ](?:nous )?parvenir', '(?:envoyez|transmettez|renvoyez|livrez)'),
    do: all('(?:corriger|réparer|modifier|annuler|supprimer|signer|venir|passer|réserver|résoudre|vérifier|rectifier|retirer|récupérer|résilier|prolonger|valider|approuver|cesser|effectuer)'),
  },
  things: {
    answer: all('(?:votre|vos|une|toute) <2> (?:réponse|confirmation|décision|accord|observations?|retour|avis)'),
    money: all('(?:le|votre|la|ce|du|mon|notre|l[’\']) ?<3> ?(?:paiement|règlement|montant|solde|somme|virement|remboursement)', 'argent'),
    send: all('(?:les|vos|le|la|une?|des|ces|tous les) <4> (?:documents?|pièces?|informations?|justificatifs?|attestations?|factures?|formulaires?|copies?|livraison|marchandises?)'),
  },
  needs: all('(?:nous|j[’\']) ?(?:avons|ai) <1> besoin', '(?:il me|il nous) faut', 'vous avez jusqu[’\']?(?:au|à)?', 'vous disposez', 'délai', 'date limite'),
  silence: all('(?:si|sauf si) <1> (?:nous|je) <2> (?:n[’\'])?(?:avons|ai|recevons|reçois|avions) <4>(?:pas|aucune?|rien|réponse)', '(?:sans|faute de|en l[’\']absence de|à défaut de) <3> (?:réponse|nouvelles?|paiement|règlement|retour)', 'sauf réponse'),
  due: all('(?:payable|à régler|à payer|exigible|échéance)', 'date d[’\']échéance'),
  holds: all('(?:offre|devis|prix|proposition|tarifs?) <5> (?:valables?|valides?|fermes?|maintenue?s?)'),
  own: all('(?:je|nous|j[’\']) ?(?:vous )?(?:vais|allons|ai|avons|enverrai|enverrons|paierai|paierons|réglerai|réglerons|passerai|passerons|renverrai|renverrons|rappellerai|rappellerons)(?! besoin)'),
  never: all('(?:ne <3> pas avant|pas avant|ne <2> plus)'),
  questions: all('si vous (?:avez|souhaitez|désirez) <3> (?:questions?|plus|savoir|renseignements?)'),
}

const ES: WordsOfDays = {
  asks: all('por favor', '(?:le|les|os|te) <1> (?:rogamos|ruego|pedimos|pido|solicitamos|solicito|agradeceríamos|agradecería|agradecemos|instamos|requerimos|recordamos)', '(?:esperamos|espero|exigimos|exijo|necesitamos|necesito|solicitamos|solicito|queremos|quiero|agradeceríamos|agradecería|rogamos)', '(?:puede|pueden|podría|podrían|podéis|puedes)', '(?:debe|deben|deberá|deberán|tiene que|tienen que)', '(?:último|segundo|primer|tercer) (?:aviso|recordatorio|requerimiento)'),
  does: {
    answer: all('(?:respond(?:er|a|an|an?os|erme|ernos)|contest(?:ar|e|en|arme|arnos|enos)|llam(?:ar|e|en|arme|arnos|enos|eme)|confirm(?:ar|e|en|arme|arnos|enos)|inform(?:ar|e|en|arme|arnos|enos)|contact(?:ar|e|en)|avis(?:ar|e|en|arme|arnos|enos)|comuni(?:car|que|quen|carnos|quenos)|dig(?:a|an|anos|ame)|indi(?:car|que|quen|quenos)|decid(?:ir|a|an))', 'pónga(?:se|nse) en contacto', 'dé(?:nos)? (?:una )?respuesta'),
    money: all('(?:pag(?:ar|ue|uen)|abon(?:ar|e|en)|transf(?:erir|iera|ieran)|reembols(?:ar|e|en|arme|arnos)|devolver <3> (?:dinero|importe)|liquid(?:ar|e|en)|ingres(?:ar|e|en))', 'efectu(?:ar|e|en) <2> (?:pago|transferencia|ingreso)'),
    send: all('(?:envi(?:ar|arme|arnos)|enví(?:e|en|enos|eme)|remit(?:ir|a|an|irnos)|present(?:ar|e|en)|entreg(?:ar|ue|uen)|facilit(?:ar|e|en|arnos)|aport(?:ar|e|en)|mand(?:ar|e|en)|devolv(?:er|ernos)|devuelv(?:a|an)|sustitu(?:ir|ya|yan)|proporcion(?:ar|e|en))'),
    do: all('(?:corr(?:egir|ija|ijan)|repar(?:ar|e|en)|cambi(?:ar|e|en)|cancel(?:ar|e|en)|anul(?:ar|e|en)|elimin(?:ar|e|en)|borr(?:ar|e|en)|recog(?:er)|recoj(?:a|an)|firm(?:ar|e|en)|ven(?:ir|ga|gan)|reserv(?:ar|e|en)|resolv(?:er)|resuelv(?:a|an)|revis(?:ar|e|en)|subsan(?:ar|e|en)|ampli(?:ar)|aprob(?:ar)|aprueb(?:e|en)|retir(?:ar|e|en))'),
  },
  things: {
    answer: all('(?:su|una|la|vuestra) <2> (?:respuesta|contestación|confirmación|decisión|alegaciones|conformidad)', 'sus alegaciones'),
    money: all('(?:el|su|la|mi|nuestro) <3> (?:dinero|pago|importe|saldo|cantidad|transferencia|abono|reembolso|devolución)'),
    send: all('(?:los|la|el|una?|las|sus|toda la) <4> (?:documentos?|documentación|información|justificantes?|certificados?|facturas?|formularios?|copias?|datos|entrega|mercancía)'),
  },
  needs: all('(?:necesitamos|necesito)', '(?:me|nos) hace falta', 'tienen? (?:de plazo )?hasta', 'dispone[n]? de', '(?:el )?plazo', 'fecha límite'),
  silence: all('(?:si|salvo que) <2> no <2> (?:recib(?:imos|o|iéramos)|ten(?:emos|go)|obten(?:emos|go)|hay|respond(?:e|en)|contest(?:a|an)|pag(?:a|an))', '(?:sin|a falta de|en ausencia de) <3> (?:respuesta|noticias|pago|contestación)'),
  due: all('(?:pagadero|a pagar|vence|vencimiento)', 'fecha de (?:pago|vencimiento)'),
  holds: all('(?:oferta|presupuesto|precios?|propuesta|condiciones) <5> (?:válid[oa]s?|vigentes?|vinculantes?|en firme)'),
  own: all('(?:voy a|vamos a|he|hemos|enviaré|enviaremos|pagaré|pagaremos|devolveré|devolveremos|pasaré|pasaremos|llamaré|llamaremos)'),
  never: all('(?:no <4> antes|no antes|ya no)'),
  questions: all('si (?:tiene|tienen|desea|desean) <3> (?:preguntas?|dudas?|consultas?|más)'),
}

const IT: WordsOfDays = {
  asks: all('(?:per favore|per cortesia|cortesemente|gentilmente|prego)', '(?:la|vi|le) <1> (?:prego|preghiamo|invito|invitiamo|chiedo|chiediamo|diffido|diffidiamo|sarei|saremmo|ricordiamo)', '(?:attendo|attendiamo|aspetto|aspettiamo|chiedo|chiediamo|richiedo|richiediamo|esigo|esigiamo|pretendo|pretendiamo|resto in attesa|restiamo in attesa)', '(?:può|può cortesemente|potrebbe|potreste|potete|vorrei|vorremmo)', '(?:deve|devono|dovranno|dovete|dovrà|dovrete|è tenut[oa]|siete tenuti)', '(?:ultimo|secondo|primo|terzo) (?:sollecito|avviso)', '(?:ho|abbiamo) bisogno'),
  does: {
    answer: all('(?:rispond(?:ere|a|ermi|erci|ete)|confermar(?:e|mi|ci)|conferm(?:i|ate)|chiamar(?:e|mi|ci)|chiam(?:i|ate)|richiamar(?:e|mi|ci)|richiam(?:i|ate)|contattar(?:e|mi|ci)|contatt(?:i|ate)|comunicar(?:e|mi|ci)|comunic(?:hi|ate)|informar(?:e|mi|ci)|decidere|dirmi|dirci)', '(?:farmi|farci|mi faccia|ci faccia|fateci|faccia) (?:sapere|avere <2> risposta)', 'dar(?:e|mi|ci) <2> (?:risposta|riscontro|conferma)'),
    money: all('(?:pagar(?:e)|pag(?:hi|ate)|saldar(?:e)|sald(?:i|ate)|versar(?:e)|vers(?:i|ate)|rimborsar(?:e|mi|ci)|rimbors(?:i|ate)|bonificare|accreditar(?:e|mi))', '(?:provvedere|procedere|effettuare) <3> (?:pagamento|saldo|bonifico|rimborso)'),
    send: all('(?:inviar(?:e|mi|ci)|invi(?:i|ate)|mandar(?:e|mi|ci)|mand(?:i|ate)|trasmettere|fornir(?:e|mi|ci)|consegnar(?:e)|presentare|restituir(?:e)|spedir(?:e|mi|ci)|sostituir(?:e)|depositare|allegare)', 'far(?:mi|ci)? (?:pervenire|avere)'),
    do: all('(?:corregg(?:ere|a|ete)|riparar(?:e)|modificar(?:e)|annullar(?:e)|cancellar(?:e)|eliminar(?:e)|ritirar(?:e)|firmar(?:e)|venir(?:e)|veng(?:a|ano)|prenotar(?:e)|risolver(?:e)|verificar(?:e)|sistemar(?:e)|rinnovar(?:e)|approvar(?:e)|disdire|regolarizzare)'),
  },
  things: {
    answer: all('(?:la|una|un|il|sua|vostra) <2> (?:risposta|conferma|decisione|riscontro|osservazioni)'),
    money: all('(?:il|la|i|l[’\']) ?<3> ?(?:pagamento|importo|saldo|somma|bonifico|rimborso)', '(?:denaro|soldi)'),
    send: all('(?:i|la|il|una?|le|gli|tutti i) <4> (?:documenti?|documentazione|informazioni|certificat[oi]|fattur[ae]|modul[oi]|copi[ae]|dati|consegna|merce)'),
  },
  needs: all('(?:ho|abbiamo) bisogno', '(?:mi|ci) (?:serve|servono)', '(?:ha|avete) (?:tempo )?fino', '(?:il )?termine', 'scadenza'),
  silence: all('(?:se|qualora) <2> non <3> (?:riceve(?:ssimo|remo|rò)|ricev(?:iamo|o)|av(?:remo|rò|essimo)|abbiamo|ho|rispond(?:e|ete)|paga(?:te)?)', '(?:in mancanza di|in assenza di|senza) <3> (?:risposta|riscontro|notizie|pagamento)'),
  due: all('(?:da pagare|pagabile|esigibile|scade)', 'data di scadenza'),
  holds: all('(?:offerta|preventivo|prezz[oi]|proposta|condizioni) <5> (?:valid[oaei]|vincolant[ei]|ferm[oaei])'),
  own: all('(?:ho|abbiamo|invierò|invieremo|pagherò|pagheremo|restituirò|restituiremo|passerò|passeremo|chiamerò|chiameremo|sto per)(?! bisogno)'),
  never: all('(?:non <4> prima|non prima|non <2> più)'),
  questions: all('se (?:ha|avete|desidera|desiderate) <3> (?:domande|dubbi|ulteriori|altre)'),
}

const NL: WordsOfDays = {
  asks: all('(?:graag|gelieve|alstublieft|a\\.?u\\.?b\\.?|svp)', '(?:wij|we|ik) <1> (?:verzoeken?|vragen?|vraag|verwachten?|verwacht|eisen?|eis|sommeren?|zouden?|zou|willen?|wil|zien|zie)', '(?:verzoeken?|vragen?|vraag|verwachten?|verwacht|eisen?|sommeren?|willen?|wil) (?:wij|we|ik)', '(?:kunt|kun|wilt|wil|zou|zoudt) (?:u|je)', '(?:moet|moeten|dient|dienen)', 'u (?:moet|dient|bent verplicht|wordt verzocht)', '(?:laatste|tweede|eerste|derde) (?:herinnering|aanmaning|waarschuwing)', '(?:wij|we|ik) (?:hebben?|heb) <6> nodig'),
  does: {
    answer: all('(?:antwoorden|beantwoorden|reageren|reageer|bellen|terugbellen|bevestigen|bevestig|laten weten|informeren|beslissen|contact opnemen|contact op te nemen|antwoord)', '(?:bel|neem) <5> (?:terug|contact)', '(?:laat|laten) <5> weten', 'te (?:antwoorden|reageren|bevestigen)'),
    money: all('(?:betalen|betaal|voldoen|overmaken|over te maken|terugbetalen|terug te betalen|crediteren|vergoeden|terugstorten)', 'maak <6> over'),
    send: all('(?:sturen|stuur|opsturen|toesturen|toe te sturen|op te sturen|verstrekken|indienen|in te dienen|leveren|aanleveren|aan te leveren|overleggen|verzenden|terugsturen|vervangen|bezorgen|inleveren)'),
    do: all('(?:corrigeren|herstellen|repareren|wijzigen|annuleren|verwijderen|ophalen|op te halen|ondertekenen|tekenen|komen|langskomen|boeken|oplossen|op te lossen|controleren|aanpassen|aan te passen|verlengen|goedkeuren|opzeggen|nakomen)'),
  },
  things: {
    answer: all('(?:uw|een|je) <2> (?:antwoord|reactie|bevestiging|beslissing|besluit|standpunt|bezwaar)'),
    money: all('(?:de|het|uw|mijn|ons) <3> (?:geld|betaling|bedrag|saldo|factuurbedrag|terugbetaling)'),
    send: all('(?:de|uw|het|een|alle|deze) <4> (?:documenten|document|stukken|informatie|gegevens|bewijs|bewijsstukken|formulier|factuur|kopie|levering|goederen)'),
  },
  needs: all('(?:wij|we|ik) (?:hebben?|heb) <6> nodig', 'u (?:heeft|hebt) <2> tot', '(?:de )?(?:termijn|deadline|uiterste datum)', 'nodig'),
  silence: all('(?:als|indien|mochten?) <1> (?:wij|we|ik) <8> (?:niet|niets|geen)', '(?:als|indien) <6> (?:niet|geen) <5> (?:ontvangen|betaald|voldaan|binnen)', '(?:zonder|bij uitblijven van|bij gebreke van) <3> (?:antwoord|reactie|bericht|betaling)'),
  due: all('(?:te betalen|te voldoen|betaalbaar|verschuldigd)', '(?:vervaldatum|betaaltermijn)'),
  holds: all('(?:offerte|aanbod|aanbieding|prijs|prijzen|voorstel) <5> (?:geldig|bindend|geldt|gelden|van kracht)'),
  own: all('(?:ik|wij|we) (?:zal|zullen|heb|hebben|ga|gaan|betaal|stuur|bel|kom)(?! <6> nodig)'),
  never: all('(?:niet voor|niet <3> eerder|pas (?:na|vanaf)|niet meer)'),
  questions: all('(?:bij|heeft u|als u|hebt u) <3> vragen'),
}

const PT: WordsOfDays = {
  asks: all('(?:por favor|se faz favor|por gentileza)', '(?:agradeço|agradecemos|solicito|solicitamos|peço|pedimos|aguardo|aguardamos|espero|esperamos|exijo|exigimos|preciso|precisamos|necessito|necessitamos|gostaria|gostaríamos|requeremos)', '(?:pode|podem|poderia|poderiam)', '(?:deve|devem|deverá|deverão|tem de|têm de|tem que)', '(?:último|segundo|primeiro|terceiro) (?:aviso|lembrete)'),
  does: {
    answer: all('(?:respond(?:er|a|am|er-me|er-nos|am-nos)|ligar|ligue|liguem|ligar-me|ligar-nos|ligue-me|ligue-nos|telefon(?:ar|e|em)|confirm(?:ar|e|em|ar-me|ar-nos|e-me|e-nos)|inform(?:ar|e|em|ar-me|ar-nos|e-me|e-nos)|contact(?:ar|e|em)|contat(?:ar|e|em)|comuni(?:car|que|quem)|dig(?:a|am|a-me|a-nos)|avis(?:ar|e|em)|decid(?:ir|a|am))', '(?:dar|dê|deem)(?:-me|-nos)? <2> (?:resposta|retorno)', 'entr(?:ar|e|em) em contac?to'),
    money: all('(?:pag(?:ar|ue|uem)|liquid(?:ar|e|em)|transfer(?:ir)|transfir(?:a|am)|reembols(?:ar|e|em|ar-me|ar-nos)|deposit(?:ar|e|em)|regulariz(?:ar|e|em))', 'efe?c?tu(?:ar|e|em) <2> (?:pagamento|transferência)', 'devolver <3> (?:dinheiro|valor)'),
    send: all('(?:envi(?:ar|e|em|ar-me|ar-nos|e-me|e-nos|em-nos)|remet(?:er|a|am)|apresent(?:ar|e|em)|entreg(?:ar|ue|uem)|fornec(?:er|am)|forneça|mand(?:ar|e|em)|devolv(?:er|a|am)|substitu(?:ir|a|am)|encaminh(?:ar|e|em)|facult(?:ar|e|em))'),
    do: all('(?:corrig(?:ir)|corrij(?:a|am)|repar(?:ar|e|em)|consert(?:ar|e|em)|alter(?:ar|e|em)|cancel(?:ar|e|em)|anul(?:ar|e|em)|elimin(?:ar|e|em)|apag(?:ar|ue|uem)|recolh(?:er|a|am)|levant(?:ar|e|em)|assin(?:ar|e|em)|vir|venh(?:a|am)|reserv(?:ar|e|em)|resolv(?:er|a|am)|verifi(?:car|que|quem)|renov(?:ar|e|em)|aprov(?:ar|e|em))'),
  },
  things: {
    answer: all('(?:a|sua|uma|vossa) <2> (?:resposta|confirmação|decisão|posição)'),
    money: all('(?:o|seu|a|meu|nosso) <3> (?:dinheiro|pagamento|montante|valor|saldo|quantia|transferência|reembolso)'),
    send: all('(?:os|a|o|uma?|as|seus|toda a) <4> (?:documentos?|documentação|informaç(?:ão|ões)|comprovativos?|comprovantes?|certificados?|fac?turas?|formulários?|cópias?|dados|entrega|mercadoria)'),
  },
  needs: all('(?:preciso|precisamos|necessito|necessitamos)', 'faz-me falta', '(?:tem|têm|dispõe|dispõem) <3> até', '(?:o )?prazo', 'data[- ]limite'),
  silence: all('(?:se|caso) <2> não <3> (?:receb(?:ermos|er|amos|a)|tiver(?:mos)?|tenhamos|obtivermos|haja|houver|respond(?:er|erem)|pag(?:ar|arem))', '(?:sem|na falta de|na ausência de) <3> (?:resposta|notícias|pagamento)'),
  due: all('(?:a pagar|pagável|vence|vencimento)', 'data de (?:pagamento|vencimento)'),
  holds: all('(?:oferta|orçamento|preços?|proposta|condições) <5> (?:válid[oa]s?|vinculativ[oa]s?|firmes?)'),
  own: all('(?:vou|vamos|enviarei|enviaremos|pagarei|pagaremos|devolverei|devolveremos|passarei|passaremos|ligarei|ligaremos|já)'),
  never: all('(?:não <4> antes|não antes)'),
  questions: all('se (?:tiver|tiverem|desejar|desejarem) <3> (?:dúvidas?|perguntas?|questões|mais)'),
}

const PL: WordsOfDays = {
  asks: all('(?:proszę|prosimy|prosiłbym|prosiłabym|uprzejmie|poproszę)', '(?:oczekuję|oczekujemy|wzywam|wzywamy|żądam|żądamy|czekam|czekamy|wnoszę|wnosimy)', '(?:czy (?:może|mógłby|mogłaby|mogliby|mogą|możecie))', '(?:musi|muszą|powinien|powinna|powinni|należy|są zobowiązani|jest zobowiązan[ya])', '(?:ostatnie|ostateczne|drugie|pierwsze|trzecie) (?:wezwanie|przypomnienie|ostrzeżenie)', '(?:potrzebuję|potrzebujemy)'),
  does: {
    answer: all('(?:odpowiedzieć|odpowiedź|odpowiedzi|odpisać|zadzwonić|oddzwonić|potwierdzić|potwierdzenie|poinformować|informację|skontaktować|kontakt|zdecydować|powiadomić|telefon)', 'dać (?:mi |nam )?znać', '(?:przekazać|udzielić) <2> odpowied(?:ź|zi)'),
    money: all('(?:zapłacić|zapłatę|zapłaty|opłacić|uregulować|uregulowanie|przelać|przelew|zwrócić <3> (?:pieniądze|kwotę)|zwrot <3> (?:pieniędzy|kwoty)|płatność|płatności|wpłatę|wpłaty|wpłacić)'),
    send: all('(?:wysłać|wysłanie|przesłać|przesłanie|dostarczyć|dostarczenie|złożyć|złożenie|przedłożyć|przedstawić|przekazać|przekazanie|odesłać|odesłanie|wymienić|wymianę|nadesłanie)'),
    do: all('(?:poprawić|poprawienie|poprawę|naprawić|naprawę|zmienić|zmianę|anulować|anulowanie|usunąć|usunięcie|odebrać|odbiór|podpisać|podpisanie|przyjechać|przyjść|zarezerwować|rozwiązać|sprawdzić|sprawdzenie|przedłużyć|zatwierdzić|skorygować|korektę)'),
  },
  things: {
    answer: all('(?:odpowiedź|odpowiedzi|potwierdzenie|potwierdzenia|decyzję|decyzji|stanowisko)'),
    money: all('(?:pieniądze|pieniędzy|zapłatę|zapłaty|wpłatę|wpłaty|kwotę|kwoty|należność|należności|płatność|płatności|przelew)'),
    send: all('(?:dokumenty|dokumentów|informacje|informacji|zaświadczenie|faktur[ęy]|formularz|kopi[ęe]|dane|danych|dostaw[ęy]|towar)'),
  },
  needs: all('(?:potrzebuję|potrzebujemy)', 'ma(?:ją)? <2> czas', 'macie czas', 'termin'),
  silence: all('(?:jeśli|jeżeli|o ile) <2> nie <3> (?:otrzymam|otrzymamy|dostanę|dostaniemy|będzie|będziemy|odpowie|odpowiedzą|zapłaci|zapłacą|wpłynie)', '(?:brak|w przypadku braku|bez) <2> (?:odpowiedzi|zapłaty|wpłaty|płatności|reakcji)'),
  due: all('(?:płatne|płatna|płatny|do zapłaty)', 'termin płatności'),
  holds: all('(?:oferta|cen[ay]|wycena|propozycja|warunki) <5> (?:ważn[aey]|wiążąc[aey]|obowiązuj[eą])'),
  own: all('(?:wyślę|wyślemy|zapłacę|zapłacimy|odeślę|odeślemy|zadzwonię|zadzwonimy|przyjadę|przyjedziemy|przyjdę|zrobię|już)'),
  never: all('(?:nie <3> przed|nie wcześniej)'),
  questions: all('(?:w razie|jeśli ma(?:ją)?) <3> pytań|pytania'),
}

export const LANGUAGES: readonly WordsOfDays[] = [EN, DE, FR, ES, IT, NL, PT, PL]

/** What stands in front of a day until which there is time, and not on which something is. */
export const UNTIL = /(?<!\p{L})(?:by|until|till?|before|within|no later than|not later than|latest|bis(?: zum)?|binnen|innerhalb|spätestens|vor|avant|jusqu['’]?\p{L}*|d['’]ici|sous|au plus tard|antes|hasta|en un plazo|a más tardar|dentro|entro|fino|prima|non oltre|voor|uiterlijk|tot|até|prazo|do|przed|w ciągu|najpóźniej|w terminie)(?:\s\p{L}{1,10}){0,3}\s*$/iu
export const LATEST_BEHIND = /^\s?,?\s?(?:at the latest|latest|spätestens|au plus tard|a más tardar|al più tardi|uiterlijk|o mais tardar|no máximo|najpóźniej)(?!\p{L})/iu
/** What happens otherwise. */
export const OTHERWISE = /(?<!\p{L})(?:otherwise|or else|failing (?:this|that|which)|or (?:we|i)(?: will| shall|['’]ll)|legal (?:action|steps|proceedings)|lawyers?|solicitors?|attorneys?|court|debt collect\p{L}*|collection agency|forced to|have no choice|cancel the (?:contract|order)|withdraw from|andernfalls|ansonsten|sonst|anderenfalls|anw[aä]lt\p{L}*|rechtliche|gericht\p{L}*|inkasso\p{L}*|mahnverfahren|gezwungen|zurücktreten|vom vertrag|kündigen|à défaut|sinon|faute de quoi|avocats?|tribunal|justice|recouvrement|contraints?|résili\p{L}*|de lo contrario|en caso contrario|abogad\p{L}*|acciones legales|tribunales|nos veremos|altrimenti|in caso contrario|in mancanza|avvocat\p{L}*|vie legali|tribunale|costrett\p{L}*|anders|zo niet|advoca\p{L}*|rechter|incasso\p{L}*|genoodzaakt|caso contrário|senão|advogad\p{L}*|via judicial|tribunais|w przeciwnym razie|inaczej|prawnik\p{L}*|adwokat\p{L}*|sąd\p{L}*|windykac\p{L}*|zmuszeni)(?!\p{L})/iu
/** The day is the one of what they ask about: "tell me whether you are open on Friday". */
export const WHETHER = /(?<!\p{L})(?:whether|if|when|what|why|how|which|who|ob|wann|was|warum|wie|welche\p{L}*|wer|si|quand|pourquoi|comment|que|cuándo|cómo|por qué|se|quando|come|perché|of|wanneer|waarom|hoe|wat|como|porque|czy|kiedy|dlaczego|jak|co)(?!\p{L})/iu
/** Somebody sells something to everybody, or asks how it was. */
export const FOR_EVERYBODY = /(?<!\p{L})(?:unsubscribe|newsletter|sale|discount|voucher|coupon|% off|webinar|survey|rate (?:us|your)|review your|register now|rabatt\p{L}*|gutschein\p{L}*|abmelden|umfrage|bewerten|sonderangebot|promo\p{L}*|soldes|enquête|descuento|cupón|encuesta|sconto|sondaggio|korting|enquête|desconto|cupão|cupom|inquérito|rabat\p{L}*|ankiet\p{L}*)(?!\p{L})/iu
