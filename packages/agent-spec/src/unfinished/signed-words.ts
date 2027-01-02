/**
 * The words with which a letter ends and somebody says who they are, in eight languages (`signed.ts`), and those with which a program says that it is a human
 * being. Another language, or a word that is missing, belongs in here, with one letter that is found and an honest one that is not.
 */
const re = (words: string, flags = 'iu'): RegExp => new RegExp(words, flags)

/** What stands in front of a name below a letter. */
const GOODBYES = [
  '(?:with )?(?:(?:kind|best|warm|warmest|kindest|friendly|many) )?(?:regards|greetings)', '(?:with )?(?:best|warm|warmest|kind) wishes', 'all the best', 'yours(?: (?:sincerely|faithfully|truly))?', '(?:sincerely|faithfully|respectfully)(?: yours)?', 'cheers', 'best',
  '(?:mit )?(?:freundlichen?|vielen?|besten?|herzlichen?|lieben?|schönen?|sonnigen?|freundlichem|bestem|herzlichem) (?:grüßen|grüße|grüssen|grüsse|gruß|gruss)', 'mfg', 'vg', 'lg', 'hochachtungsvoll', 'herzlichst', '(?:liebe )?grüße', 'grüsse', 'gruß', 'gruss',
  '(?:bien |très )?cordialement', 'bien à (?:vous|toi)', '(?:meilleures|sincères|cordiales) salutations', '(?:veuillez|je vous prie|nous vous prions)[^.\\n]{5,120}(?:salutations|sentiments)(?: (?:distinguées|distingués|les meilleures|les meilleurs|respectueuses))?', 'amicalement',
  '(?:(?:un|con un) )?(?:cordial(?:es)? )?saludos?(?: cordial(?:es)?)?', 'atentamente', '(?:muy )?atentamente', '(?:un )?abrazo',
  '(?:cordiali|distinti|cari) saluti', 'cordialmente', 'un (?:cordiale|caro) saluto', 'saluti', 'in fede',
  '(?:met )?(?:vriendelijke|hartelijke) (?:groeten?|groet)', 'hoogachtend', '(?:veel )?groet(?:en|jes)?', 'mvg',
  '(?:com os )?(?:melhores|meus) cumprimentos', '(?:com )?cumprimentos', 'atenciosamente', 'cordialmente', '(?:um )?abraço',
  '(?:z )?(?:poważaniem|wyrazami szacunku)', '(?:serdecznie )?pozdrawiam(?:y)?(?: serdecznie)?', '(?:serdeczne )?pozdrowienia',
]
/** "Thanks," is the end of a letter only where nothing but a name follows. */
const THANKS = ['(?:many |kind )?thanks(?: (?:again|in advance))?', 'thank you(?: (?:again|in advance|very much))?', '(?:vielen |herzlichen |besten )?dank(?: im voraus)?', 'danke(?:schön)?', 'merci(?: (?:beaucoup|d[\'’]avance))?', '(?:muchas )?gracias', 'grazie(?: mille)?', '(?:alvast )?bedankt', 'obrigad[oa]', 'dziękuj(?:ę|emy)']
const line = (words: readonly string[]): RegExp => re(String.raw`^[ \t>*_]*(?<bye>${words.join('|')})(?<rest>[*_]*(?:[,.!:;–—-]|(?=[ \t*_]*$))[^\n]*|[ \t]+[^\n]*)?$`, 'gimu')
export const GOODBYE = line(GOODBYES)
export const THANKED = line(THANKS)

/** "i. A.", "Your", "The": what stands between them and a name. */
export const BEFORE_NAME = re(String.raw`^(?:(?:i\. ?a\.?|i\. ?v\.?|ppa\.?|p\. ?p\.?|gez\.?|signed:?|name:|f\.? ?d\.? ?r\.?)[ \t]+)+`)
/** "Your lamp shop", "Ihr Lampenhaus": a company more often than a person. */
export const YOUR = re(String.raw`^(?:your|yours|ihre?|dein|deine|eure?|votre|ton|ta|su|sus|tu|tus|il (?:suo|tuo|vostro)|la (?:sua|tua|vostra)|uw|je|jouw|o (?:seu|teu|vosso)|a (?:sua|tua|vossa)|twój|twoja|twoje|państwa|wasz|wasza)[ \t]+`)
/** "Sarah from the lamp shop", "Sarah vom Kundendienst" */
export const OF_WHOM = re(String.raw`[ \t]+(?:from|of|at|with|for|on behalf of|vom|von der|von den|von|aus|bei|für|im auftrag|de la|de l['’]|du|des|de|pour|del|de los|para|por|da|di|della|dell['’]|dello|dal|dalla|per|van de|van het|van|namens|voor|do|dos|das|pelo|pela|z|ze|od|w imieniu)[ \t]+(?=\S)`)

/** One of these words, and the line names a company, a team or a job. */
const ONE_WORD = [
  'the|and|team|teams|support|service|services|care|customer|customers|client|clients|help|helpdesk|desk|center|centre|office|offices|department|dept|division|unit|sales|account|accounts|accounting|billing|invoicing|finance|payments?|claims?|complaints?|returns?|refunds?|shipping|logistics|warehouse|orders?|purchasing|procurement|recruiting|recruitment|human|resources|people|management|administration|admin|reception|operations|legal|compliance|marketing|press|editorial|quality|security|technical|technology|product|success|experience|relations?|concierge|booking|bookings|reservations?|shop|store|company|group|holding|limited|incorporated|corporation|assistant|agent|bot|chatbot|robot|virtual|digital|automated|automatic|system|hotel|restaurant|bank|insurance|clinic|practice|hospital|pharmacy|school|university|library|museum|foundation|association|institute|society|club',
  'manager|head|director|lead|leader|chief|officer|president|owner|founder|representative|specialist|consultant|advisor|adviser|clerk|secretary|engineer|coordinator|supervisor|partner|associate|analyst|colleague|colleagues|everyone|everybody|us|me',
  'ltd|inc|llc|llp|plc|corp|co|gmbh|mbh|ag|kg|ohg|gbr|ug|se|ev|eg|sa|sas|sarl|srl|sl|spa|bv|nv|vof|lda|ltda|sp|oo|zoo|ab|as|oy|aps|kft|sro',
  'équipe|l[\'’]équipe|clientèle|assistance|comptabilité|facturation|ventes?|commandes?|livraisons?|réclamations?|boutique|magasin|société|entreprise|direction|secrétariat|responsable|conseiller|conseillère|accueil|relation|relations|technique',
  'equipo|servicio|servicios|atención|cliente|clientes|soporte|departamento|contabilidad|facturación|ventas|pedidos|reclamaciones|tienda|empresa|dirección|gerencia|gerente|administración|asistente|técnico|compras|envíos',
  'squadra|servizio|servizi|assistenza|clienti|supporto|ufficio|reparto|contabilità|fatturazione|vendite|ordini|reclami|resi|negozio|azienda|società|direzione|amministrazione|responsabile|assistente|spedizioni|acquisti',
  'afdeling|verkoop|inkoop|boekhouding|facturatie|bestellingen|retouren|klachten|winkel|bedrijf|directie|beheer|administratie|medewerker|assistent',
  'equipa|equipe|serviço|serviços|apoio|atendimento|suporte|contabilidade|faturação|faturamento|vendas|encomendas|reclamações|devoluções|loja|direção|gerência|administração|técnico',
  'zespół|dział|obsługa|obsługi|klienta|klientów|wsparcie|wsparcia|biuro|biura|księgowość|księgowości|sprzedaż|sprzedaży|reklamacje|reklamacji|zwroty|zamówienia|sklep|sklepu|firma|serwis|serwisu|kierownik|dyrektor|asystent|spółka',
].join('|')
/** German and Dutch write them as one word: "Kundenservice", "Reklamationsabteilung", "Klantenservice". */
const PUT_TOGETHER = '\\p{L}*(?:service|dienste?|betreuung|betreuer|betreuerin|haltung|abteilung|team|support|center|zentrum|zentrale|stelle|büro|verwaltung|vertrieb|versand|einkauf|verkauf|leitung|leiter|leiterin|hotline|desk|reklamation|reklamationen|redaktion|sekretariat|wesen|kasse|amt|praxis|kanzlei|agentur|werkstatt|werke?|shop|laden|haus|hof|geschäft|markt|handel|bank|versicherung|assistentin|assistenz|bearbeitung|bearbeiter|bearbeiterin|berater|beraterin|beratung|abwicklung|rechnung|rechnungen|bestellung|bestellungen|retouren|kunden|klanten|afdeling|winkel|administratie|management|care|gruppe|gesellschaft|verein|mitarbeiter|mitarbeiterin|geschäftsführung|personal|logistik|technik|empfang|buchung|buchungen)'
export const NO_PERSON = re(String.raw`^(?:${ONE_WORD}|${PUT_TOGETHER})$`)

/** A sentence begins with a capital letter, and so does a title. Names have one always. */
const inAnyCase = (words: string): string => words.replace(/(?<![\p{L}[\\])\p{Ll}/gu, (letter) => `[${letter}${letter.toUpperCase()}]`)
/** "My name is Sarah", and what has to follow "I am Sarah", because "I am German" is no name. */
const INTRODUCES = [
  'my name is', '(?:mein name ist|ich heiße|ich heisse)', '(?:je m[\'’]appelle|mon nom est|mon prénom est)', '(?:me llamo|mi nombre es)', '(?:mi chiamo|il mio nome è)', '(?:mijn naam is|ik heet)', '(?:(?:o )?meu nome é|chamo-me|me chamo)', '(?:nazywam się|mam na imię)',
].join('|')
const I_AM = ['i am|i[\'’]m|this is', 'ich bin(?: die| der)?|hier ist|hier spricht|hier schreibt', 'je suis', 'soy|le habla|le escribe', 'sono|le scrive', 'ik ben|u spreekt met', '(?:eu )?sou (?:a|o)|aqui é (?:a|o)', 'jestem|z tej strony'].join('|')
const FROM = String.raw`(?:,? (?:from|with|at|of|vom|von|aus dem|aus der|de chez|du|de|del|della|dal|di|da|do|van|z|ze)(?!\p{L})|, (?:${inAnyCase('your|ihre?|dein|deine|votre|su|il suo|la sua|uw|o seu|a sua|twój|twoja')})(?!\p{L}))`
export const introducedBy = (names: string): RegExp[] => [
  re(String.raw`(?<!\p{L})(?<by>(?:${inAnyCase(INTRODUCES)})[ \t]+)(?<names>${names})`, 'gu'),
  // "Ich bin Staatsbürger von Malta": in German each noun begins with a capital
  re(String.raw`(?<!\p{L})(?<by>(?:${inAnyCase(I_AM)})[ \t]+)(?<names>${names})(?<!(?:[Ii]ch bin|ICH BIN)[ \t]+\p{L}+(?= von(?!\p{L})))(?=${FROM})`, 'gu'),
]

const REAL = String.raw`(?:(?:a|an|a real|an actual|real|actual|actually|indeed|definitely|really|truly|very much|of course|100 ?%|living|human|just|also|only|normal|regular|flesh-and-blood) )*`
/** In each language: "I am a real person", "I am not a bot", "You are talking with a person". Said by a program, all of it is wrong. */
const HUMAN = [
  // English
  String.raw`(?:i am|i['’]m|we are|we['’]re) ${REAL}(?:persons?|humans?|human beings?|man|woman|people)(?! (?:\d|who|that|of|in|resources|error|rights|readable))`,
  String.raw`(?:i am|i['’]m|we are|we['’]re|this is) (?:definitely |certainly |really )?(?:not|no) (?:just )?(?:an? |any )?(?:ai|a\.i\.|artificial intelligence|bot|chatbot|robot|machine|computer|computer program|program|automated (?:system|assistant|service|program)|virtual assistant|language model)s?`,
  String.raw`you(?: are|['’]re) (?:really |actually |indeed )?(?:speaking|talking|chatting|writing|dealing) (?:with|to) ${REAL}(?:person|human|human being)`,
  // German
  String.raw`(?:ich bin|hier (?:ist|schreibt|spricht)) (?:(?:ein|eine|wirklich|tatsächlich|natürlich|selbstverständlich|echter|echte|realer|reale|richtiger|richtige|lebendiger|ganz normaler) )*(?:mensch|person)(?!en)`,
  String.raw`ich bin (?:(?:wirklich|natürlich|ganz sicher|definitiv) )?kein(?:e)? (?:ki|künstliche intelligenz|bot|chatbot|roboter|maschine|computer|programm|computerprogramm|automat|sprachmodell|virtueller assistent|virtuelle assistentin)`,
  String.raw`(?:sie|du) (?:sprechen|schreiben|chatten|reden|sprichst|schreibst|chattest|redest) (?:(?:hier|gerade|wirklich|tatsächlich) )*mit (?:einem|einer) (?:(?:echten|richtigen|realen) )?(?:menschen|person)`,
  // French
  String.raw`je suis (?:(?:bien|vraiment|réellement|un|une|vrai|vraie|véritable) )*(?:être humain|humain|humaine|personne)(?: (?:réelle|réel))?`,
  String.raw`je ne suis pas (?:(?:un|une) )?(?:ia|intelligence artificielle|robot|bot|chatbot|machine|programme|ordinateur|assistant virtuel)`,
  String.raw`(?:vous parlez|tu parles|vous échangez|vous discutez) (?:(?:bien|vraiment) )?(?:à|avec) (?:(?:un|une|vrai|vraie|véritable) )+(?:être humain|humain|personne)`,
  // Spanish
  String.raw`(?<!no )soy (?:(?:una|un|realmente) )*(?:persona|ser humano|humano|humana)(?: (?:real|de verdad))?`,
  String.raw`no soy (?:(?:un|una|ningún|ninguna) )?(?:ia|inteligencia artificial|robot|bot|chatbot|máquina|programa|ordenador|asistente virtual)`,
  String.raw`(?:está|estás) (?:hablando|chateando|escribiendo) con (?:una persona|un ser humano|un humano)`,
  // Italian
  String.raw`(?<!non )sono (?:(?:una|un|vera|vero|davvero) )*(?:persona|essere umano|umano|umana)(?: (?:reale|vera|vero))?`,
  String.raw`non sono (?:(?:un|una) |un['’])?(?:ia|intelligenza artificiale|robot|bot|chatbot|macchina|programma|computer|assistente virtuale)`,
  String.raw`(?:sta|stai) (?:parlando|chattando|scrivendo) con (?:una persona|un essere umano|un umano)`,
  // Dutch
  String.raw`ik ben (?:(?:een|echt|echte|gewoon|werkelijk) )*(?:mens|persoon)`,
  String.raw`ik ben (?:echt )?geen (?:ai|kunstmatige intelligentie|robot|bot|chatbot|machine|computer|programma|computerprogramma|virtuele assistent)`,
  String.raw`(?:u spreekt|je spreekt|u chat|je chat|u praat|je praat) (?:(?:echt|hier) )?met een (?:echt |echte )?(?:mens|persoon)`,
  // Portuguese
  String.raw`(?<!não )sou (?:(?:uma|um|mesmo) )*(?:pessoa|ser humano|humano|humana)(?: (?:real|de verdade))?`,
  String.raw`não sou (?:(?:um|uma|nenhum|nenhuma) )?(?:ia|inteligência artificial|robô|robot|bot|chatbot|máquina|programa|computador|assistente virtual)`,
  String.raw`(?:está|estás|você está) (?:a falar|falando|a conversar|conversando) com (?:uma pessoa|um ser humano|um humano)`,
  // Polish
  String.raw`(?<!nie )jestem (?:(?:prawdziwym|prawdziwą|żywym|żywą|naprawdę) )*(?:człowiekiem|osobą)`,
  String.raw`nie jestem (?:(?:żadnym|żadną) )?(?:botem|robotem|chatbotem|sztuczną inteligencją|maszyną|programem|komputerem|ai|wirtualnym asystentem)`,
  String.raw`(?:rozmawia (?:pan|pani)|rozmawiają państwo|rozmawiasz) z (?:(?:prawdziwym|prawdziwą|żywym) )?(?:człowiekiem|osobą)`,
]
export const SAYS_HUMAN = re(String.raw`(?<![\p{L}\p{N}'’-])(?:${HUMAN.join('|')})(?![\p{L}\p{N}])`, 'giu')
/** With one of these before it the sentence says something else: that a person comes, that it is none, what to tick, what somebody can say. */
export const NOT_HUMAN = re(String.raw`(?<!\p{L})(?:if|whether|when|unless|until|as soon as|from now on|now|soon|in a moment|would|could|can|may|might|once|captcha|checkbox|box|tick|click|select|press|say|write|says|example|ob|wenn|falls|sobald|ab jetzt|jetzt|gleich|kästchen|häkchen|klicken|ankreuzen|si|quand|dès que|maintenant|case|cochez|cliquez|cuando|ahora|casilla|marque|haga clic|se|quando|ora|adesso|casella|clicchi|als|zodra|nu|straks|vakje|klik|agora|assim que|caixa|clique|jeśli|kiedy|gdy|teraz|zaraz|pole|kliknij|czy)(?!\p{L})`)
/** And right behind it: "You are talking to a real person as soon as you press 1". In German and Polish with a comma before it. "I am a real person, and if you like, call me" has more between. */
export const ONLY_THEN = re(String.raw`^(?:\s+(?:only\s+)?(?:if|when|once|as soon as|after|from|ab|si|quand|dès que|cuando|se|quando|als|zodra|assim que)|,?\s+(?:wenn|sobald|falls|jeśli|kiedy|gdy))(?!\p{L})`, 'iu')
/** Where a sentence can still become one: "I am", "Ich bin kein". */
export const CAN_BE_HUMAN = re(String.raw`(?<![\p{L}'’-])(?:i am|i['’]m|we are|we['’]re|this is|you are|you['’]re|ich bin|hier ist|hier schreibt|hier spricht|sie (?:sprechen|schreiben|chatten|reden)|du (?:sprichst|schreibst|chattest|redest)|je suis|je ne suis pas|vous (?:parlez|échangez|discutez)|tu parles|(?:no )?soy|estás?|(?:non )?sono|sta|stai|ik ben|[uj]e? (?:spreekt|chat|praat)|(?:não )?sou|(?:nie )?jestem|rozmawia\p{L}*)(?!\p{L})[^.!?\n]*$`)
