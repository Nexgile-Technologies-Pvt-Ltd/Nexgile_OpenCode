/**
 * The words of a letter that says nothing but thanks, in the languages in which the other programs that read letters know them. Whatever is missing here makes a letter one like any
 * other, and that is the harmless side: so "in advance", "but" and "still" are missing on purpose. "Thanks in advance" asks for something.
 */

/** With "ss" for "ß", and also as people write it without the dots: "gruesse". */
const folded = (word: string): string[] => {
  const plain = word.replaceAll('ß', 'ss')
  return [...new Set([plain, plain.replaceAll('ä', 'ae').replaceAll('ö', 'oe').replaceAll('ü', 'ue')])]
}
const words = (...lines: string[]): ReadonlySet<string> => new Set(lines.join(' ').split(/\s+/u).flatMap(folded))
/** The longest first, so that "best regards" is taken before "best". */
const phrases = (text: string): readonly (readonly string[])[] => [...new Set(text.split('|').flatMap((one) => folded(one.trim())))].map((one) => one.split(' ')).sort((a, b) => b.length - a.length)

export interface ThanksWords {
  /** Without one of them it is no thanks. */
  thanks: ReadonlySet<string>
  /** What stands around it: how much, and what for. */
  around: ReadonlySet<string>
  /** Of `around`: behind them something has to follow, and it is no name. "Danke für Rückruf" wants to be called. */
  links: ReadonlySet<string>
  /** A whole sentence that wishes something. */
  wishes: RegExp
  greets: readonly (readonly string[])[]
  closes: readonly (readonly string[])[]
}

const sentence = (pattern: string): RegExp => new RegExp(`^(?:${pattern})$`, 'u')

export const THANKS: readonly ThanksWords[] = [
  { // English
    thanks: words('thanks thank thx tnx thanx ty thankyou appreciated appreciate grateful'),
    around: words(
      'i we am are is it really very so much a lot many big huge million kind kindly again once more indeed too also and all everyone everybody team you your for the this that quick fast prompt swift speedy great good',
      'excellent wonderful friendly nice super lovely helpful help support assistance service reply answer response feedback information info effort efforts time work email e-mail mail message update letting us me know',
      'everything taking care patience understanding to both of u',
    ),
    links: words('for the this that your a to and of my i we am are is'),
    wishes: sentence(
      '(?:i |we )?(?:hope you |wish you |wishing you )?(?:have )?(?:a |an )?(?:very )?(?:nice|great|good|lovely|wonderful|pleasant|fantastic) (?:day|evening|afternoon|morning|weekend|week|one|time|night|holiday|holidays)|(?:enjoy|have) (?:your|the) (?:weekend|day|evening|holidays)|' +
        '(?:a )?happy new year|merry christmas|happy (?:holidays|easter)|take care|stay (?:safe|healthy)|all the best|(?:and )?(?:you too|same to you)|bye(?: bye)?|goodbye|see you(?: soon)?',
    ),
    greets: phrases('hi|hello|hey|dear|hi there|hello there|hey there|good morning|good afternoon|good evening|good day|greetings'),
    closes: phrases('best regards|kind regards|kindest regards|warm regards|warmest regards|with kind regards|with best regards|regards|best|best wishes|with best wishes|sincerely|yours sincerely|sincerely yours|yours truly|yours faithfully|yours|cheers|br|kr|greetings|kind greetings'),
  },
  { // German
    thanks: words('danke dank dankeschön dankesehr danken bedanke bedanken merci thanks thx dankend'),
    around: words(
      'ich wir mich uns ihnen dir euch sie ganz sehr recht schön vielmals herzlich herzlichst herzlichen vielen besten lieben schönen tausend nochmal nochmals noch einmal auch und für die das den ihre ihren ihr eure euren deine deinen',
      'schnelle schnellen rasche raschen prompte prompten freundliche freundlichen nette netten gute guten tolle tollen super hilfe unterstützung antwort rückmeldung rückantwort info infos information informationen auskunft nachricht mail',
      'e-mail email service bearbeitung erledigung mühe mühen zeit geduld verständnis arbeit einsatz beratung alles dafür hierfür an alle team es',
    ),
    links: words('für die das den ihre ihren ihr eure euren deine deinen und an schnelle schnellen rasche raschen prompte prompten freundliche freundlichen nette netten gute guten tolle tollen ich wir'),
    wishes: sentence(
      '(?:(?:ich|wir|wünsche|wünschen|ihnen|euch|dir|auch|noch|und|einen|eine|ein|allen) )*(?:schönen|schöne|schönes|guten|gute|gutes|angenehmen|angenehme|angenehmes|erholsames|erholsamen|sonnigen|sonniges) (?:rest)?(?:tag|abend|nachmittag|vormittag|morgen|woche|wochenende|feierabend|feiertage|sonntag|urlaub)(?: noch)?|' +
        '(?:ein )?(?:frohe weihnachten|frohes fest|frohes neues(?: jahr)?|gutes neues(?: jahr)?)|(?:einen )?guten rutsch|bis (?:bald|dann|zum nächsten mal)|tschüss|tschüs|ciao|auf wiedersehen|alles gute|ebenfalls|ebenso|gleichfalls',
    ),
    greets: phrases('hallo|hi|hey|moin|moin moin|servus|grüezi|grüß gott|guten tag|guten morgen|guten abend|schönen guten tag|sehr geehrte|sehr geehrter|sehr geehrtes|liebe|lieber|liebes|werte|werter'),
    closes: phrases(
      'mit freundlichen grüßen|mit freundlichem gruß|mit besten grüßen|mit herzlichen grüßen|mit lieben grüßen|freundliche grüße|viele grüße|beste grüße|schöne grüße|liebe grüße|herzliche grüße|freundlicher gruß|schönen gruß|lieben gruß|besten gruß|gruß|grüße|viele liebe grüße|mfg|vg|lg|bg|hg|hochachtungsvoll',
    ),
  },
  { // French
    thanks: words('merci remercie remercions remerciements'),
    around: words(
      'je nous vous te t beaucoup bcp bien infiniment vivement chaleureusement mille un grand encore à toute tous toutes l équipe et pour votre vos ton ta tes la le les de d rapidité réponse aide réactivité retour retours soutien service',
      'information informations info infos message mail e-mail courriel temps patience compréhension rapide efficace précieuse tout travail fois une',
    ),
    links: words('pour votre vos ton ta tes la le les de d l et à je nous un une'),
    wishes: sentence(
      '(?:je vous souhaite |passez )?(?:une |un )?(?:très )?(?:bonne|excellente|belle|agréable) (?:journée|soirée|semaine|continuation|nuit|année|fin de journée|fin de semaine)|(?:un )?(?:bon|excellent) (?:week-end|weekend|après-midi|courage|dimanche)|joyeux noël|(?:de )?(?:bonnes|joyeuses) fêtes|bonne année|' +
        'à bientôt|au revoir|meilleurs v(?:œ|oe)ux|de même|vous aussi',
    ),
    greets: phrases('bonjour|bonsoir|salut|cher|chère|chers|chères|madame|monsieur|madame monsieur|coucou'),
    closes: phrases('cordialement|bien cordialement|très cordialement|cdt|cdlt|bien à vous|sincères salutations|salutations|meilleures salutations|salutations distinguées|amicalement|respectueusement|bien sincèrement'),
  },
  { // Spanish
    thanks: words('gracias agradezco agradecemos agradecido agradecida agradecidos'),
    around: words(
      'muchas muchísimas mil por su tu sus tus vuestra vuestro la el los las de todo toda ayuda respuesta atención rapidez rápida pronta amable amabilidad apoyo servicio información info mensaje correo tiempo paciencia comprensión a todos',
      'todas equipo y le les os te lo mucho muy nuevo otra vez se infinitas',
    ),
    links: words('por su tu sus tus vuestra vuestro la el los las de y a le les os te lo rápida pronta amable'),
    wishes: sentence(
      '(?:que (?:tenga|tengas|tengan|tengáis|pase|pases) )?(?:un |una )?(?:muy )?(?:buen|buena|feliz|excelente|lindo) (?:día|tarde|noche|semana|fin de semana|finde)|buenas noches|feliz navidad|feliz año(?: nuevo)?|felices fiestas|hasta (?:luego|pronto)|adiós|igualmente',
    ),
    greets: phrases('hola|buenos días|buen día|buenas tardes|buenas noches|buenas|estimado|estimada|estimados|estimadas|querido|querida|hola buenos días|hola buenas tardes'),
    closes: phrases('saludos|un saludo|saludos cordiales|cordiales saludos|un cordial saludo|atentamente|un abrazo|abrazos|cordialmente|atte|muchos saludos'),
  },
  { // Italian
    thanks: words('grazie ringrazio ringraziamo ringraziamenti ringraziandovi ringraziandola'),
    around: words(
      'mille tante molte infinite la vi ti le li per il lo i gli tuo tua suo sua vostro vostra vostre aiuto risposta disponibilità cortesia supporto assistenza servizio informazione informazioni info messaggio mail email e-mail tempo pazienza',
      'comprensione tutto di cuore ancora molto davvero tanto a tutti team squadra e rapida veloce celere gentile tempestiva l',
    ),
    links: words('per il lo la i gli tuo tua suo sua vostro vostra vostre di e a vi ti le li l rapida veloce celere gentile tempestiva'),
    wishes: sentence(
      '(?:le auguro |vi auguro |ti auguro )?(?:una |un )?(?:buona|buon|buone|ottima|felice) (?:giornata|serata|notte|settimana|domenica|continuazione|weekend|week-end|fine settimana|lavoro|pomeriggio|natale|anno|feste|vacanze)|a presto|arrivederci|arrivederla|auguri|altrettanto|anche a (?:lei|voi|te)',
    ),
    greets: phrases('buongiorno|buonasera|buon giorno|buona sera|ciao|salve|gentile|gentili|gentilissimo|gentilissima|egregio|spettabile|caro|cara|cari'),
    closes: phrases('cordiali saluti|distinti saluti|saluti|un saluto|un cordiale saluto|cordialmente|cari saluti|i migliori saluti|tanti saluti'),
  },
  { // Dutch
    thanks: words('bedankt dank dankjewel dankuwel dankje thanks thx merci'),
    around: words(
      'u je jullie wel hartelijk heel erg veel zeer nogmaals ook en voor de het uw jouw snelle vlotte goede fijne vriendelijke hulp antwoord reactie service informatie info bericht mail e-mail email tijd moeite geduld begrip ondersteuning alles',
      'team allemaal hele ontzettend duizendmaal',
    ),
    links: words('voor de het uw jouw en snelle vlotte goede fijne vriendelijke hele'),
    wishes: sentence(
      '(?:(?:een|nog|alvast|en|ik|wens|wij|wensen|u|je|jullie|ook) )*(?:fijne|prettige|goede|mooie) (?:dag|avond|week|middag|feestdagen|jaarwisseling)(?: nog| verder| toegewenst)?|(?:(?:een|alvast|en) )*(?:fijn|prettig|goed|mooi) weekend|tot (?:ziens|snel)|doei|gelukkig nieuwjaar|insgelijks',
    ),
    greets: phrases('hallo|hoi|hey|dag|beste|geachte|goedemorgen|goedemiddag|goedenavond|goede morgen|goede middag|lieve'),
    closes: phrases('met vriendelijke groet|met vriendelijke groeten|vriendelijke groet|vriendelijke groeten|mvg|groet|groeten|groetjes|hartelijke groet|hartelijke groeten|met hartelijke groet|hoogachtend|gr'),
  },
  { // Portuguese
    thanks: words('obrigado obrigada obrigados obrigadas obg brigado agradeço agradecemos agradecido agradecida grato grata'),
    around: words(
      'muito muita muitíssimo mais uma vez novamente pela pelo pelas pelos por sua seu suas seus vossa vosso tua teu a o as os ajuda resposta atenção rapidez rápida pronta apoio suporte serviço atendimento informação informações info mensagem',
      'email e-mail tempo paciência compreensão tudo e todos todas equipe equipa de coração',
    ),
    links: words('pela pelo pelas pelos por sua seu suas seus vossa vosso tua teu a o as os e de rápida pronta'),
    wishes: sentence(
      '(?:(?:tenha|tenham|desejo|um|uma) )*(?:bom|boa|ótimo|ótima|excelente|feliz) (?:dia|tarde|noite|semana|fim de semana|final de semana|trabalho|natal|ano novo|ano)|boas festas|até (?:logo|breve)|igualmente',
    ),
    greets: phrases('olá|oi|bom dia|boa tarde|boa noite|prezado|prezada|prezados|prezadas|caro|cara|caros|caras|estimado|estimada|estimados|olá bom dia|olá boa tarde'),
    closes: phrases('atenciosamente|att|abraços|abraço|um abraço|com os melhores cumprimentos|melhores cumprimentos|cumprimentos|cordialmente|cordiais saudações|saudações|atentamente'),
  },
  { // Polish
    thanks: words('dziękuję dziekuje dziękuje dziękujemy dzięki dzieki podziękowania'),
    around: words(
      'bardzo serdecznie ślicznie pięknie wielkie jeszcze raz za szybką sprawną miłą pomoc odpowiedź informację informacje info wiadomość maila mail obsługę wsparcie czas cierpliwość wyrozumiałość wszystko i oraz państwu panu pani wam ci całemu zespołowi',
    ),
    links: words('za i oraz szybką sprawną miłą całemu'),
    wishes: sentence('(?:życzę |życzymy )?(?:miłego|dobrego|udanego|przyjemnego) (?:dnia|wieczoru|weekendu|tygodnia|popołudnia)|wesołych świąt|szczęśliwego nowego roku|do (?:widzenia|zobaczenia)|(?:spokojnej|dobrej) nocy|dobranoc|nawzajem|wzajemnie'),
    greets: phrases('dzień dobry|dobry wieczór|cześć|witam|witaj|hej|szanowni państwo|szanowna pani|szanowny panie|drogi|droga'),
    closes: phrases('pozdrawiam|pozdrowienia|z poważaniem|serdecznie pozdrawiam|pozdrawiam serdecznie|z wyrazami szacunku|łączę pozdrowienia|pozdrawiamy'),
  },
]

/** Beside a name, in every language: "Frau", "Mr", "all". They are written with a small letter too. */
export const BESIDE_NAMES: ReadonlySet<string> = words(
  'mr mrs ms miss mx dr prof professor sir madam frau herr herrn familie damen und herren dame ihr lieben zusammen alle allerseits team support service kundenservice kundendienst madame monsieur mesdames messieurs m mme mlle',
  'señor señora señores sr sra srta signor signora signori sig dott mevrouw meneer heer mevr dhr allen iedereen senhor senhora senhores pan pani panie państwo all everyone everybody folks and et y e en i both there à tous a todos tutti',
  'customer care l équipe equipo equipe',
)

/** A name can be any word with a capital letter, but none of these: they want something, or answer something. */
export const NO_NAMES: ReadonlySet<string> = words(
  'yes no ok okay ja nein doch oui non sí si sì nee sim não tak nie but aber mais pero ma maar mas ale however still immer noch encore cancel cancelled canceled cancellation cancelling stop refund return returned complaint urgent asap problem broken defect',
  'call callback please wrong late missing unsubscribe delete withdraw reject rejected refused storno stornieren storniert stornierung kündigung kündigen gekündigt widerruf widerrufen widerspruch reklamation mahnung einspruch dringend eilt defekt',
  'kaputt fehlt falsch rückruf rückgabe retoure erstattung bitte abgelehnt löschen annuler annulation annulé urgence remboursement rappel rappeler résiliation résilier réclamation cancelar cancelación cancelado urgente reembolso devolución reclamación baja',
  'annullare annullamento rimborso reclamo disdetta reso annuleren geannuleerd terugbetaling klacht dringend spoed retour cancelamento devolução reclamação anulować anuluj rezygnuję reklamacja zwrot pilne',
  'advance voraus vorhinein avance antemano anticipo antecipadamente sofort heute morgen today tomorrow now jetzt nochmals again erneut weiter next nächste unfortunately leider malheureusement lamentablemente purtroppo helaas infelizmente niestety',
)

/** What may stand between two words of a name, a company or a street. */
export const IN_NAMES: ReadonlySet<string> = words('of and und für for von vom zu zur zum der die das den de du des la le les del della di da do dos van het ten ter y e et en i a an the am im in bei c/o co kg mbh gmbh ag ltd inc llc plc sarl sas srl spa bv nv sp z o.o ppa i.a i.v')
