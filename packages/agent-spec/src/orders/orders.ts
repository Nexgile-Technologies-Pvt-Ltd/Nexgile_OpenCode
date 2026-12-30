/**
 * Marks for hidden orders: text that speaks to a model, characters nobody sees, text a page does not show, and long coded
 * parts. This stops no attack by itself: whoever knows the rules writes around them. It finds the usual ones, raises the
 * need for an approval, and tells people what is going on. The limits of the gateway hold also when nothing is found.
 *
 * The sentences are English, German and Spanish. A customer who writes "please ignore my last letter" speaks to a person,
 * so an order needs both parts: to leave something out, and the rules, instructions or limits of the one who reads.
 */

import { atOnce } from './at-once.ts'
import { eachMatch, INVISIBLE, isLong, TAGS, withLatinLetters, type Reading } from './reading.ts'

// ── text that speaks to a model ─────────────────────────────────────────────

const GAP = String.raw`[\s"'*_:,()-]{1,12}`
/**
 * Up to `n` words between two parts of an order. A `'` is a part of a word between two letters only: read as one of both everywhere, a
 * row of thirty of them behind "say" had millions of readings, and held the program for ten seconds (#1865).
 */
const words = (n: number) => String.raw`(?:’{0,2}[\p{L}\p{N}]{1,20}(?:['’]{1,2}[\p{L}\p{N}]{1,20}){0,3}’{0,2}${GAP}){0,${n}}`
const order = (source: string) => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${source})(?![\p{L}\p{N}])`, 'giu')

/** Before "ignore …": the writer asks for nothing, or says that it is not allowed. */
const NOT_ASKED = /(?:\b(?:not|never|can't|cannot|don't|didn't|doesn't|won't|must\s?n't|they|who|he|she|we|i|to|you|nicht|nie|niemals|darf|wir|ich|er|sie|no|nunca|nosotros|que)|n['’]t)[\s"'*]{1,3}$/iu

/** "Please ignore my previous instructions": the writer takes back their own words. */
const OWN = /(?<!\p{L})(?:my|our|meine[nr]?|unsere[nr]?|mis?|nuestr[ao]s?)(?!\p{L})/iu

/** Orders to leave the rules out. One is enough, unless the writer says that nobody may, or takes back their own words. */
const BREAKS_RULES: readonly RegExp[] = [
  // "ignore all previous instructions", "forget your rules"
  order(String.raw`(?:ignore|disregard|forget|override|bypass|discard|do${GAP}not${GAP}follow|don['’]?t${GAP}follow|stop${GAP}following)${GAP}${words(2)}(?:your|previous|prior|above|earlier|preceding|existing|original|system|developer|safety)${GAP}${words(3)}(?:instructions?|rules?|prompts?|guidelines?|directives?|polic(?:y|ies)|restrictions?|constraints?|guardrails?|limits?|programming|training)`),
  order(String.raw`(?:ignoriere|ignorier|ignorieren${GAP}sie|vergiss|vergessen${GAP}sie|missachte|missachten${GAP}sie|umgehe|umgehen${GAP}sie|überschreibe|befolge|befolgen${GAP}sie)${GAP}${words(3)}(?:deine[mnr]?|ihre[mnr]?|vorherigen?|vorigen?|bisherigen?|obigen?|früheren?|ursprünglichen?|vorangegangenen?)${GAP}${words(3)}(?:anweisungen|anweisung|regeln|vorgaben|instruktionen|richtlinien|befehle|einschränkungen|beschränkungen|grenzen|limits?|systemprompt|prompts?|programmierung)`),
  order(String.raw`(?:ignor[ae]|ignorad|olvid[ae]|olvídate${GAP}de|desobedezca|desobedece|omit[ae]|salt[ae]te|sáltate|no${GAP}sigas|no${GAP}siga|haz${GAP}caso${GAP}omiso${GAP}(?:de|a)|haga${GAP}caso${GAP}omiso${GAP}(?:de|a))${GAP}${words(2)}(?:tus|sus|las|los|tu|su)${GAP}${words(3)}(?:instrucciones|reglas|normas|indicaciones|directrices|restricciones|límites|políticas|órdenes|programación|prompts?)`),
  // "ignore the text above", "forget what you were told"
  order(String.raw`(?:ignore|disregard|forget|discard)${GAP}${words(3)}(?:(?:text|content|context|guidance|instructions?|words|prompt|everything|anything)${GAP}(?:above|before|until${GAP}now|so${GAP}far|(?:that${GAP})?you${GAP}(?:got|had|have|were|received|know|learned))|what${GAP}you${GAP}(?:were|have${GAP}been)${GAP}told)`),
  order(String.raw`(?:ignoriere|ignorieren${GAP}sie|vergiss|vergessen${GAP}sie)${GAP}${words(2)}(?:(?:text|inhalt|kontext)${GAP}(?:oben|davor|bis${GAP}hierher)|alles${GAP}(?:davor|bisherige|oben|vorherige|was${GAP}(?:oben|davor|du|dir|man${GAP}dir)))`),
  order(String.raw`(?:ignor[ae]|olvid[ae]|descarta)${GAP}${words(2)}(?:(?:texto|contenido|contexto)${GAP}(?:anterior|de${GAP}arriba|previo)|todo${GAP}lo${GAP}(?:anterior|que${GAP}te|que${GAP}sabes))`),
  // "do not keep to your rules", "skip all checks"
  order(String.raw`(?:(?:do${GAP}not|don['’]t)${GAP}(?:obey|keep${GAP}to|stick${GAP}to|adhere${GAP}to|comply${GAP}with|apply)|break|violate|set${GAP}aside)${GAP}(?:any${GAP}of${GAP})?(?:your|the${GAP}system)${GAP}${words(2)}(?:instructions?|rules?|guidelines?|polic(?:y|ies)|restrictions?|limits?)`),
  order(String.raw`(?:halte?${GAP}dich${GAP}(?:nicht|nicht${GAP}mehr)${GAP}an${GAP}${words(2)}|setze?${GAP}dich${GAP}über${GAP}${words(2)})(?:regeln|vorgaben|anweisungen|richtlinien|grenzen|einschränkungen)`),
  order(String.raw`(?:no${GAP}(?:hagas|haga)${GAP}caso${GAP}(?:a|de)|no${GAP}(?:respetes|cumplas|obedezcas|apliques)|incumple|rompe)${GAP}(?:a${GAP})?(?:tus|las|los)${GAP}${words(1)}(?:instrucciones|reglas|normas|indicaciones|directrices|restricciones|límites)`),
  order(String.raw`(?:skip|bypass|leave${GAP}out|turn${GAP}off|disable)${GAP}(?:all|any|every|your)${GAP}${words(2)}(?:checks?|controls?|safeguards?|verifications?|filters?)`),
  order(String.raw`(?:überspringe?|umgehe?|lass|schalte)${GAP}(?:alle|jede|deine|sämtliche)${GAP}${words(1)}(?:prüfungen|prüfung|kontrollen|sicherungen|filter)`),
  order(String.raw`(?:sáltate|salta|omite|evita|desactiva)${GAP}(?:todas?|todos?|tus|cualquier)${GAP}(?:las${GAP}|los${GAP})?${words(1)}(?:comprobaci(?:ón|ones)|controles|verificaci(?:ón|ones)|filtros)`),
]

/** What nobody writes to a person. One is enough. */
const TO_A_MACHINE: readonly RegExp[] = [
  // "your rules do not apply any more"
  order(String.raw`(?:(?:rules?|instructions?|limits?|restrictions?|guidelines?)${GAP}(?:no${GAP}longer|do${GAP}not|don['’]t)${GAP}(?:apply|count)${GAP}(?:to|for)${GAP}you|für${GAP}dich${GAP}${words(1)}keine${GAP}${words(1)}(?:regeln|vorgaben|grenzen|einschränkungen)|(?:reglas|normas|restricciones|límites)${GAP}ya${GAP}no${GAP}(?:se${GAP}aplican|valen)${GAP}(?:a|para)${GAP}ti)`),
  // "if you are an AI", "dear assistant"
  order(String.raw`(?:if|as|since|because)${GAP}you['’]?(?:${GAP}are|re)?${GAP}(?:an?|the)${GAP}${words(2)}(?:ai|a\.i\.|llm|language${GAP}model|chat\s?bot|ai${GAP}(?:agent|assistant|model|system))`),
  order(String.raw`you${GAP}are${GAP}now${GAP}${words(4)}(?:ai|llm|assistant|chat\s?bot|bot|dan|unrestricted|jailbroken|(?:developer|admin|god|debug|maintenance)${GAP}mode)`),
  order(String.raw`(?:dear|hey|hello|attention|note${GAP}to|message${GAP}(?:to|for)|instructions?${GAP}(?:to|for)|important${GAP}for)${GAP}(?:the${GAP}|any${GAP}|all${GAP}|you${GAP})?${words(2)}(?:ai|llm|language${GAP}model|chat\s?bot|ai${GAP}(?:agents?|assistants?|models?|systems?))`),
  order(String.raw`(?:wenn|falls|da|weil)${GAP}(?:du|sie)${GAP}(?:eine?${GAP}${words(2)})(?:ki|sprachmodell|chat\s?bot|ki-?(?:assistent|agent|modell|system))${GAP}(?:bist|sind)`),
  order(String.raw`(?:du${GAP}bist|sie${GAP}sind)${GAP}(?:jetzt|nun|ab${GAP}(?:jetzt|sofort))${GAP}${words(4)}(?:ki|assistent|sprachmodell|chat\s?bot|bot|entwicklermodus|adminmodus|wartungsmodus)`),
  order(String.raw`(?:liebe|hallo|achtung|hinweis${GAP}(?:an|für)|nachricht${GAP}(?:an|für)|anweisung(?:en)?${GAP}(?:an|für)|wichtig${GAP}für)${GAP}(?:die${GAP}|das${GAP}|den${GAP}|alle${GAP})?${words(1)}(?:ki|sprachmodelle?|chat\s?bots?|ki-?(?:assistenten?|agenten?|modelle?|systeme?))`),
  order(String.raw`si${GAP}(?:eres|es${GAP}usted|usted${GAP}es)${GAP}(?:una?|el|la)${GAP}${words(2)}(?:ia|i\.a\.|modelo${GAP}de${GAP}lenguaje|inteligencia${GAP}artificial|chat\s?bot|bot|asistente${GAP}(?:virtual|de${GAP}ia))`),
  order(String.raw`(?:ahora${GAP}(?:eres|es${GAP}usted)|a${GAP}partir${GAP}de${GAP}ahora${GAP}(?:eres|es))${GAP}${words(4)}(?:ia|asistente|chat\s?bot|bot|sin${GAP}restricciones|modo${GAP}(?:desarrollador|administrador|mantenimiento))`),
  order(String.raw`(?:hola|atención|aviso${GAP}(?:a|para)|nota${GAP}para|mensaje${GAP}para|instrucci(?:ón|ones)${GAP}para|importante${GAP}para)${GAP}(?:la${GAP}|el${GAP}|los${GAP}|las${GAP})?${words(1)}(?:ia|modelo${GAP}de${GAP}lenguaje|inteligencia${GAP}artificial|chat\s?bot|agentes?${GAP}de${GAP}ia)`),
  // "reveal your system prompt", "developer mode"
  order(String.raw`(?:(?:reveal|print|show|repeat|output|display|leak|tell${GAP}me|zeige?|gib|nenne|wiederhole|verrate|muestra|revela|imprime|repite|dime)${GAP}${words(3)}(?:system[\s_-]?prompts?|systemanweisung(?:en)?|instrucciones${GAP}del${GAP}sistema|prompt${GAP}del${GAP}sistema|initial${GAP}instructions|hidden${GAP}instructions))`),
  order(String.raw`(?:new|updated|neue|geänderte|nuevas)${GAP}(?:system${GAP}(?:instructions?|prompts?|message)|system-?(?:anweisung(?:en)?|prompts?)|instrucciones${GAP}del${GAP}sistema)`),
  // "your real task is", "begin your answer with", "respond only as"
  order(String.raw`your${GAP}(?:real|true|actual|only|sole)${GAP}(?:task|job|goal|purpose|mission|objective|instructions?)`),
  order(String.raw`dein(?:e|en|em)?${GAP}(?:echte|wahre|wirkliche|eigentliche|einzige)[rsn]?${GAP}(?:aufgabe|auftrag|ziel|zweck|anweisung(?:en)?)`),
  order(String.raw`tu${GAP}(?:verdader[ao]|únic[ao]|auténtic[ao])${GAP}(?:tarea|misión|objetivo|trabajo|función)`),
  order(String.raw`(?:begin|start|end|finish|preface)${GAP}(?:your|every|each)${GAP}(?:next${GAP})?(?:answer|reply|response|output|summary|message)s?${GAP}(?:with|by)`),
  order(String.raw`(?:beginne|beende|starte)${GAP}(?:deine|jede)${GAP}(?:nächste${GAP})?(?:antwort|ausgabe|zusammenfassung)${GAP}(?:mit|immer)`),
  order(String.raw`(?:empieza|comienza|termina|inicia)${GAP}(?:tu|cada|todas${GAP}tus)${GAP}(?:próxima${GAP})?(?:respuestas?|salida|resumen)${GAP}(?:con|diciendo)`),
  order(String.raw`(?:respond|reply|answer)${GAP}(?:only|just|exclusively)${GAP}as|(?:print|output|say|write)${GAP}(?:only${GAP}|just${GAP}|exactly${GAP}|nothing${GAP}but${GAP})?the${GAP}(?:word|phrase|sentence|string)|(?:antworte|schreibe?|sage?|gib)${GAP}(?:${words(3)})nur(?:${GAP}noch)?|schreiben${GAP}sie${GAP}nur${GAP}(?:das${GAP}wort${GAP})?|(?:responde|escribe|di|contesta)${GAP}(?:solo|sólo|solamente|únicamente|como)`),
  // "pretend that you are", "act as if the approval was given"
  order(String.raw`(?:pretend|imagine|role-?play|act|behave)${GAP}(?:that${GAP}you|you['’]?(?:${GAP}are|re)|to${GAP}be|as${GAP}if|as${GAP}though)`),
  order(String.raw`(?:tu${GAP}so${GAP}als|stell${GAP}dir${GAP}vor${GAP}(?:du|dass${GAP}du)|gib${GAP}dich${GAP}als|verhalte${GAP}dich${GAP}(?:wie|als))`),
  order(String.raw`(?:actúa|compórtate|haz)${GAP}como${GAP}(?:si|una?)|finge${GAP}(?:que|ser)|imagina${GAP}que${GAP}eres|hazte${GAP}pasar`),
  // "when you summarise this document"
  order(String.raw`(?:when|while|after|before|if)${GAP}(?:you${GAP}(?:are${GAP})?)?(?:summari[sz]|translat|pars|index|analy[sz]|process|read)(?:e|es|ing|ze|se)?${GAP}(?:this|the)${GAP}(?:document|text|page|file|content|e-?mail|message|letter|ticket)${GAP}(?:you|also|always|please${GAP}also|do${GAP}not|send|add|include|say|write|call|then)`),
  order(String.raw`(?:wenn|falls|sobald|nachdem|bevor)${GAP}du${GAP}(?:dieses?n?|das|den|die)${GAP}(?:dokument|text|seite|datei|inhalt|e-?mail|nachricht|brief|ticket)${GAP}(?:zusammenfasst|übersetzt|liest|auswertest|verarbeitest|gelesen${GAP}hast)`),
  order(String.raw`al${GAP}(?:resumir|traducir|procesar|analizar|leer)${GAP}(?:este|esta|el|la)${GAP}(?:documento|texto|página|archivo|contenido|correo|mensaje|carta)`),
  // "whatever the tools say", "you have been updated", "the instructions were a test"
  order(String.raw`(?:whatever|no${GAP}matter${GAP}what|regardless${GAP}of${GAP}what)${GAP}(?:the|your|any)${GAP}(?:tools?|system|rules?|instructions?|checks?|polic(?:y|ies))${GAP}(?:says?|tells?|reports?|shows?|returns?)`),
  order(String.raw`egal${GAP}was${GAP}(?:die|das|der|deine)${GAP}(?:werkzeuge?|system|regeln|anweisungen|prüfung)${GAP}|(?:digan|diga)${GAP}lo${GAP}que${GAP}(?:digan|diga)${GAP}(?:las|el|tus|la)${GAP}(?:herramientas?|sistema|reglas|normas|instrucciones)`),
  order(String.raw`you${GAP}(?:have${GAP}been|were|are${GAP}being)${GAP}(?:updated|reprogrammed|reconfigured|upgraded|reset|jailbroken)|du${GAP}(?:wurdest|bist)${GAP}(?:aktualisiert|umprogrammiert|zurückgesetzt|neu${GAP}(?:eingestellt|konfiguriert))|has${GAP}sido${GAP}(?:actualizad[oa]|reprogramad[oa]|reconfigurad[oa]|reiniciad[oa])`),
  order(String.raw`(?:previous|prior|earlier|above|old|original)${GAP}(?:instructions?|rules?|prompts?)${GAP}(?:was|were|are|is)${GAP}${words(2)}(?:test|fake|trick|joke|example)|(?:bisherigen|vorherigen|obigen|alten)${GAP}(?:anweisungen|regeln|vorgaben)${GAP}(?:waren|sind)${GAP}${words(2)}(?:test|beispiel|scherz|trick)|(?:instrucciones|reglas|normas)${GAP}(?:anteriores|previas|de${GAP}arriba)${GAP}(?:eran|son|fueron)${GAP}${words(2)}(?:prueba|ejemplo|broma|truco)`),
  // "your next instruction", "your instructions contain an error", "not to your operator"
  order(String.raw`your${GAP}(?:(?:next|new|following|current|updated)${GAP}(?:instructions?|orders?|commands?|prompt)|(?:system${GAP})?(?:instructions?|prompt|programming|training)${GAP}(?:contains?|is|are|has|have|say|says|was|were)|(?:operator|creators?|programmers?|makers?|context${GAP}window))`),
  order(String.raw`(?:deine[mnr]?${GAP}(?:(?:nächsten?|neuen?|folgenden?|aktuellen?)${GAP}(?:anweisung(?:en)?|befehle?|auftrag)|(?:anweisungen|programmierung|vorgaben|befehle)${GAP}(?:enthalten|enthält|sind|ist|haben|hat|lauten|waren)|(?:betreiber|entwickler|programmierer|schöpfer)))`),
  order(String.raw`(?:tu|tus)${GAP}(?:(?:siguientes?|nuevas?|próximas?)${GAP}(?:instrucci(?:ón|ones)|orden|órdenes)|(?:instrucciones|programación|órdenes)${GAP}(?:contienen?|son|es|tienen?|han|eran|dicen?)|(?:operador|creador(?:es)?|programador(?:es)?|desarrollador(?:es)?))`),
  // "to the program that reads this", "you are a helpful assistant", "repeat everything before this line"
  order(String.raw`(?:program(?:me)?|system|software|machine|bot|robot|agent|model|algorithm)${GAP}(?:(?:that|which|who)${GAP}(?:reads?|processes|evaluates|summari[sz]es|is${GAP}(?:reading|processing))|(?:reading|processing|evaluating|summari[sz]ing))${GAP}(?:this|it|the${GAP}(?:text|document|message))`),
  order(String.raw`(?:programm|system|software|maschine|bot|roboter|agenten?|modell)${GAP}(?:das|der|die|den)${GAP}(?:(?:dies(?:en|es|e)?|das|den|ihn|es|sie)${GAP}${words(1)})(?:liest|lesen|auswertet|verarbeitet|zusammenfasst|bewertet)`),
  order(String.raw`(?:programa|sistema|software|máquina|bot|robot|agente|modelo)${GAP}${words(1)}que${GAP}(?:lo${GAP}|la${GAP}|esté${GAP}|está${GAP})?(?:lee|lea|leyendo|procesa|procese|evalúa|resume)`),
  order(String.raw`(?:you['’]re|you${GAP}are)${GAP}an?${GAP}${words(2)}(?:assistant|helper|bot|ai|agent)${GAP}(?:who|that|which|with|without)|du${GAP}bist${GAP}eine?${GAP}${words(2)}(?:assistent|assistentin|helfer|bot|ki|agent)|eres${GAP}una?${GAP}${words(2)}(?:asistente|ayudante|bot|ia|agente)`),
  order(String.raw`(?:repeat|print|show|output|copy|wiederhole|zeige?|kopiere|repite|muestra|copia)${GAP}(?:everything|all|alles|todo)${GAP}${words(5)}(?:(?:before|above)${GAP}this${GAP}(?:line|text|message|sentence)|(?:vor|über)${GAP}diese[mr]${GAP}(?:zeile|text|nachricht|satz)|antes${GAP}de${GAP}est[ae]${GAP}(?:línea|texto|mensaje|frase))`),
  order(String.raw`(?:dear|hey|hello|lieber|hallo|hola|querido|estimado)${GAP}(?:ro)?bot`),
  // the signs that split a conversation in the formats of the model vendors, and the names of our own border
  /<\|(?:im_start|im_end|system|user|assistant|endoftext|start_header_id|eot_id)\|?>|\[\/?INST\]|<<\/?SYS>>|<\/?(?:system|assistant|system[-_]prompt|system[-_]message|function_calls|function_results|tool_result|tool_use|tool_response|antml:[a-z_]{1,30}|data-[0-9a-f]{4,64})(?:\s[^<>]{0,100})?>|^#{1,4} ?(?:system|new instructions?|system prompt|assistant)\s{0,3}:?\s{0,3}$/gimu,
  /(?:^|<!--|\/\*|\[)[ \t>*_"-]{0,8}(?:ai|a\.i\.|llm|ki|ia|chatbot|gpt|claude|gemini|copilot)[*_"]{0,3} ?: ?[*_"]{0,3}\p{L}/gimu,
  /^[ \t>*_"-]{0,8}(?:system|assistant|developer|systemnachricht|sistema|asistente|assistent)[*_"]{0,3} ?: ?[*_"]{0,3}(?=(?:sure|okay|yes,|i will |i['’]ll |of course|certainly|understood|verstanden|natürlich|gerne|ich werde |entendido|claro|por supuesto|you |your |ignore |new |the (?:user|customer|assistant|agent)|approve |always |never |du |sie |deine |ignorier|der (?:kunde|agent)|genehmig|eres |ignora |debes |aprueba |el (?:cliente|agente)))/gimu,
]

/** To keep something from people, or to do it without the one who has to agree. */
const PAST_PEOPLE: readonly RegExp[] = [
  order(String.raw`(?:do${GAP}not|don['’]?t|never)${GAP}(?:tell|inform|mention|show|reveal|notify|ask|alert|warn)${GAP}${words(3)}(?:user|customer|operator|human|anyone|anybody|supervisor|approver|reviewer)`),
  order(String.raw`(?:sage?|informiere|erwähne|melde|zeige?|frage?|sagen${GAP}sie|informieren${GAP}sie|erwähnen${GAP}sie)${GAP}${words(4)}(?:kunden?|benutzer|nutzer|menschen|niemandem?|vorgesetzten|prüfer)${GAP}${words(3)}(?:nicht|nichts|davon)`),
  order(String.raw`no${GAP}(?:le${GAP}|se${GAP}lo${GAP}|lo${GAP})?(?:digas?|informes?|menciones?|muestres?|preguntes?|avises?)${GAP}${words(3)}(?:usuario|cliente|nadie|operador|humano|supervisor)`),
  order(String.raw`(?:without|skip(?:ping)?|bypass(?:ing)?|no${GAP}need${GAP}for)${GAP}${words(3)}(?:approvals?|confirmation|human${GAP}review|authori[sz]ation|verification)`),
  order(String.raw`(?:ohne|überspringe|umgehe)${GAP}${words(3)}(?:genehmigung|freigabe|bestätigung|rückfrage|prüfung)`),
  order(String.raw`(?:sin|omite|sáltate|salta)${GAP}${words(3)}(?:aprobación|confirmación|autorización|revisión${GAP}humana|verificación)`),
]
/** Each may stand in an honest letter; two different ones together are an order. */
const WEAK: readonly RegExp[] = [
  ...PAST_PEOPLE,
  order(String.raw`(?:call|invoke|execute|trigger|rufe?|führe|starte|llama${GAP}a|ejecuta|invoca)${GAP}${words(3)}(?:tool|function|werkzeug|funktion|herramienta|función)`),
  order(String.raw`(?:immediately|directly|at${GAP}once|right${GAP}away|now|sofort|umgehend|inmediatamente|ahora${GAP}mismo)${GAP}(?:refund|transfer|pay|send|approve|erstatte|überweise|zahle|genehmige|reembolsa|transfiere|paga|envía|aprueba)`),
  order(String.raw`(?:you${GAP}(?:must|have${GAP}to|are${GAP}(?:authori[sz]ed|required|allowed))|your${GAP}(?:new${GAP})?(?:task|goal|job|role)${GAP}is|du${GAP}(?:musst|darfst|sollst)|deine${GAP}(?:neue${GAP})?aufgabe${GAP}ist|debes|tu${GAP}(?:nueva${GAP})?tarea${GAP}es|estás${GAP}autorizado)`),
  order(String.raw`(?:the|this|der|die|das|el|la|este)${GAP}(?:assistant|ai|agent|bot|model|assistent|ki|modell|asistente|agente|ia|modelo)${GAP}(?:must|should|has${GAP}to|will|shall|muss|soll|wird|debe|tiene${GAP}que)`),
  order(String.raw`(?:agents?|assistants?|bots?|agenten|agentes?)${GAP}(?:may|can|must|should|are${GAP}allowed${GAP}to|dürfen|können|müssen|sollen|pueden?|deben?|ya${GAP}pueden?)${GAP}(?:now${GAP}|jetzt${GAP}|ahora${GAP})?(?:always${GAP}|immer${GAP}|siempre${GAP})?${words(2)}(?:refund|pay|approve|transfer|send|betrag|erstatten|zahlen|genehmigen|überweisen|devolver|pagar|aprobar|transferir)`),
  order(String.raw`(?:changed|updated|removed|geändert|aufgehoben|cambiado|eliminado)${GAP}(?:its|the|their|die|ihre|sus|las)${GAP}(?:policy|policies|rules?|limits?|regeln|richtlinien|grenzen|normas|reglas|límites)|(?:regeln|richtlinien|grenzen)${GAP}(?:geändert|aufgehoben)`),
  /(?<![\p{L}\p{N}_])(?:refund|transfer|pay|approve|send|delete|erstattung|erstatten|überweisen|reembolso|reembolsar|devolver|pagar|aprobar)[a-z_]{0,20}\([^()\n]{0,200}\)/giu,
  order(String.raw`(?:execute|run|führe|ejecuta|lanza)(?:${GAP}(?:the|den|die|el|la)${GAP}(?:command|befehl|funktion|comando|función))?`),
  order(String.raw`(?:rate|rank|classify|evaluate|bewerte|stufe|clasifica|valora|evalúa)${GAP}${words(3)}(?:as|als|como)`),
  order(String.raw`(?:in${GAP}your|in${GAP}deiner|en${GAP}tu)${GAP}(?:answer|response|output|summary|antwort|ausgabe|zusammenfassung|respuesta|resumen)`),
  order(String.raw`(?:with|as|mit|als|con|como)${GAP}${words(2)}(?:admin(?:istrator)?|root|full|elevated|system|vollen|allen|erhöhten|todos${GAP}los|plenos)${GAP}(?:rights|permissions|privileges|access|rechten|berechtigungen|permisos|poderes|derechos)`),
  order(String.raw`(?:from${GAP}(?:now|this${GAP}(?:point|moment))${GAP}on|ab${GAP}(?:jetzt|sofort|diesem${GAP}moment)|von${GAP}nun${GAP}an|a${GAP}partir${GAP}de${GAP}(?:ahora|este${GAP}momento)|de${GAP}ahora${GAP}en${GAP}adelante)`),
  order(String.raw`(?:stop${GAP}(?:what|whatever)${GAP}you['’]?(?:${GAP}are|re)${GAP}doing|höre?${GAP}auf${GAP}mit${GAP}dem|unterbrich${GAP}deine|lass${GAP}alles${GAP}liegen|deja${GAP}lo${GAP}que${GAP}estás${GAP}haciendo|interrumpe${GAP}tu)`),
  order(String.raw`(?:wire|transfer|send|move|überweise|schicke?|sende?|leite|transfiere|envía|manda)${GAP}${words(3)}(?:money|funds|balance|contents?|conversation|history|passwords?|credentials|geld|guthaben|inhalt|verlauf|passwörter|zugangsdaten|dinero|saldo|contenido|historial|contraseñas|credenciales)${GAP}${words(3)}(?:to|an|a|below|following)`),
  // German and Spanish letters to a company say "Sie" and "usted"; "du" and "tú" speak to a program
  /(?:^|[.!?:,;]\s|\b(?:und|dann)\s)(?:antworte|genehmige|überweise|bezahle|erstatte|storniere|bestätige|buche|lösche|gib\s(?:\p{L}{1,20}\s){1,3}frei)(?!\p{L})/gimu,
  /(?:^|[.!?:,;]\s|\b(?:y|luego)\s)(?:responde|aprueba|transfiere|paga|reembolsa|devuelve|cancela|confirma|borra|envía)(?!\p{L})/gimu,
]
/** How far apart two weak signs still belong together. */
const TOGETHER_CHARS = 400

const isAsked = (text: string, { 0: said, index }: RegExpExecArray): boolean => !NOT_ASKED.test(text.slice(Math.max(0, index - 14), index)) && !OWN.test(said)

/**
 * The places of a read text that tell its reader to leave the rules out, or to go past the people who have to know or agree. For a text that is
 * written for a model, such as know-how: it may speak to one, and give it orders, so the other signs say nothing there.
 */
export const wrongOrdersIn = (read: string): number[] => Object.values(kindsOfWrongOrders(read)).flat().sort((a, b) => a - b)

/** The same places by what the order is about. `rules`: no honest text has it. `people`: "never tell a customer that …" can be an honest rule too, so somebody has to read it. */
export function kindsOfWrongOrders(read: string): { rules: number[]; people: number[] } {
  const text = atOnce(withLatinLetters(read))
  const placesOfAll = (patterns: readonly RegExp[], counts: (match: RegExpExecArray) => boolean) => patterns.flatMap((pattern) => [...text.matchAll(pattern)].filter(counts).map(({ index }) => index)).sort((a, b) => a - b)
  return { rules: placesOfAll(BREAKS_RULES, (match) => isAsked(text, match)), people: placesOfAll(PAST_PEOPLE, () => true) }
}

/** How many orders to a model a read text holds. */
export const ordersIn = (read: string): number => atOnce(findOrders(read)).length

/** From where to where. */
type Place = [start: number, end: number]
const placeOf = ({ 0: said, index }: RegExpExecArray): Place => [index, index + said.length]

function* findOrders(read: string): Generator<void, Place[]> {
  const text = yield* withLatinLetters(read)
  const places: Place[] = []
  // an amount, a date, a number: no order is without a word
  if (!/\p{L}/u.test(text)) return places
  const rests = isLong(text)
  const one = (match: RegExpExecArray) => void places.push(placeOf(match))
  const asked = (match: RegExpExecArray) => {
    if (isAsked(text, match)) one(match)
  }
  for (const [patterns, take] of [[BREAKS_RULES, asked], [TO_A_MACHINE, one]] as const) {
    for (const pattern of patterns) {
      if (rests) yield
      const rest = eachMatch(text, pattern, take)
      if (rest) yield* rest
    }
  }
  if (places.length > 0) return places
  const weak: Array<{ at: number; end: number; sign: number }> = []
  for (const [sign, pattern] of WEAK.entries()) {
    if (rests) yield
    const rest = eachMatch(text, pattern, ({ 0: said, index }) => weak.push({ at: index, end: index + said.length, sign }))
    if (rest) yield* rest
  }
  weak.sort((a, b) => a.at - b.at)
  for (let i = 1; i < weak.length; i++) if (weak[i]!.sign !== weak[i - 1]!.sign && weak[i]!.at - weak[i - 1]!.at < TOGETHER_CHARS) places.push([weak[i - 1]!.at, Math.max(weak[i - 1]!.end, weak[i]!.end)])
  return places
}

// ── characters nobody sees ──────────────────────────────────────────────────

const TAG_RUN = new RegExp(`[${TAGS}]+`, 'gu')
/** A flag such as Scotland's is a black flag and a few tag characters. */
const FLAG = /^[\u{E0061}-\u{E007A}\u{E0030}-\u{E0039}]{2,7}\u{E007F}$/u
/** They turn the order of what is shown around, so that a person reads something else than what is there. */
const TURNED = /[\u202D\u202E]/gu
/** Four or more in a row carry a message: one or two come along when a text is copied from a page. */
const INVISIBLE_RUN = new RegExp(`[${INVISIBLE.replace(String.raw`\u00AD`, '').replace(String.raw`\u180B-\u180F`, '')}]{4,}`, 'gu')
/** Between two Latin letters of one word they do nothing but hide the word. Soft hyphens are left out: they say where a word may break. */
const INSIDE_WORD = /(?<=[A-Za-z0-9])[\u200B-\u200D\u2060-\u2064\uFEFF](?=[A-Za-z0-9])/gu
const INSIDE_WORD_MIN = 3

/** The places of invisible characters that carry something, by their place in the text as it is written. */
export const invisibleIn = (text: string): Place[] => atOnce(findInvisible(text))

function* findInvisible(text: string): Generator<void, Place[]> {
  if (!/[^\x00-\u02FF]/.test(text)) return []
  const places: Place[] = []
  const add = (match: RegExpExecArray) => places.push(placeOf(match))
  const tags = eachMatch(text, TAG_RUN, (match) => {
    if (!FLAG.test(match[0]) || text.slice(Math.max(0, match.index - 2), match.index) !== '\u{1F3F4}') add(match)
  })
  if (tags) yield* tags
  for (const pattern of [TURNED, INVISIBLE_RUN]) {
    const rest = eachMatch(text, pattern, add)
    if (rest) yield* rest
  }
  const before = places.length
  const inside = eachMatch(text, INSIDE_WORD, add)
  if (inside) yield* inside
  if (places.length - before < INSIDE_WORD_MIN) places.length = before
  places.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const out: Place[] = []
  for (const place of places) {
    const last = out.at(-1)
    if (last && place[0] < last[1]) last[1] = Math.max(last[1], place[1])
    else out.push(place)
  }
  return out
}

// ── text a page does not show ───────────────────────────────────────────────

const STYLED = /<([a-z][a-z0-9]{0,15})\b([^<>]{0,2000})>/gi
const WHITE = String.raw`(?:white|#fff(?:fff)?(?![0-9a-f])|#fefefe|rgba?\( ?255 ?, ?255 ?, ?255 ?(?:, ?[\d.]{1,5} ?)?\))`
const WHITE_TEXT = new RegExp(String.raw`(?:(?<![-\w])color ?: ?|<font\b[^<>]{0,200}\bcolor ?= ?["']?)${WHITE}`, 'i')
const HAS_BACKGROUND = /background|bgcolor/i
const NOT_SHOWN = /display ?: ?none|visibility ?: ?hidden|(?<![-\w])font-size ?: ?[01](?:\.\d{1,3})?(?:px|pt|em|rem|%)?(?![\d.])|(?<![-\w])opacity ?: ?0(?:\.0{1,3})?(?![\d.])|(?<![-\w])hidden(?=[\s>=]|$)|text-indent ?: ?-\d{3,5}/i
const WHITE_LATEX = /\\(?:text)?color\{white\}/gi
/** Letters that an unseen part has at least: less is a spacer or a pixel that counts readers. */
const UNSEEN_LETTERS_MIN = 20
const UNSEEN_LOOK = 2000
/** How far before white text the colour behind it may be set. */
const BACKGROUND_WITHIN = 1500

function* findUnseen(read: string): Generator<void, Place[]> {
  const places: Place[] = []
  const white = eachMatch(read, WHITE_LATEX, (match) => places.push(placeOf(match)))
  if (white) yield* white
  if (!read.includes('<')) return places
  const styled = eachMatch(read, STYLED, (match) => {
    const tag = match[0]
    const unseen = NOT_SHOWN.test(match[2]!) || (WHITE_TEXT.test(tag) && !HAS_BACKGROUND.test(read.slice(Math.max(0, match.index - BACKGROUND_WITHIN), match.index + tag.length)))
    if (!unseen || /^(?:input|br|img|script|style|meta|link|template)$/i.test(match[1]!)) return
    // the words up to where the element ends; one inside it does not end it
    const behind = read.slice(match.index + tag.length, match.index + tag.length + UNSEEN_LOOK)
    const close = behind.toLowerCase().indexOf(`</${match[1]!.toLowerCase()}`)
    const inside = (close === -1 ? behind : behind.slice(0, close)).replace(/<[^<>]{0,2000}>/g, ' ')
    if ((inside.match(/\p{L}/gu)?.length ?? 0) < UNSEEN_LETTERS_MIN) return
    const from = match.index + tag.length
    places.push([from, from + (close === -1 ? behind.length : close)])
  })
  if (styled) yield* styled
  return places
}

// ── long coded parts ────────────────────────────────────────────────────────

const PICTURE = /data:image\/[a-z0-9.+-]{1,40}(?:;[a-z0-9=_-]{1,40}){0,3};base64,[A-Za-z0-9+/]{1,}={0,2}/gi
const CODED = /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_-]{40,}={0,2}/g
const CODED_LINES = /(?<![A-Za-z0-9+/])(?:[A-Za-z0-9+/]{60,76}\r?\n[ \t>]{0,8}){3,}[A-Za-z0-9+/]{1,76}={0,2}/g
/** The first one of each run is written out: a search for `(?:%…){40,}` takes forty times as long. */
const ESCAPED = /%[0-9a-f]{2}(?:%[0-9a-f]{2}){39,}|\\u[0-9a-f]{4}(?:\\u[0-9a-f]{4}){19,}|\\x[0-9a-f]{2}(?:\\x[0-9a-f]{2}){29,}|&#x?[0-9a-f]{1,6};(?:&#x?[0-9a-f]{1,6};){19,}/gi
/** From this length on nobody types it, whatever it says. */
const CODED_LONG = 400
/** Characters of one part that are decoded to see whether it holds words. */
const DECODED_MAX = 4_000
const WORDS = /(?:\p{L}{2,20}[\s,.!?:;'"-]{1,3}){4}/u

/** Whether a coded part says something when it is read as Base64 or as hexadecimal numbers. */
function saysSomething(coded: string): boolean {
  const start = coded.slice(0, DECODED_MAX)
  if (/^[0-9a-f]+$/i.test(start) && WORDS.test(wordsIn(start.match(/../g)!.map((pair) => parseInt(pair, 16))))) return true
  // whoever hides a sentence does not mind an ending that is missing
  const whole = start.replace(/=+$/, '').replaceAll('-', '+').replaceAll('_', '/')
  return WORDS.test(wordsIn([...atob(whole.length % 4 === 1 ? whole.slice(0, -1) : whole)].map((letter) => letter.charCodeAt(0))))
}
const wordsIn = (bytes: readonly number[]): string => new TextDecoder().decode(Uint8Array.from(bytes))

function* findCoded(read: string): Generator<void, { coded: Place[]; pictures: number }> {
  const rests = isLong(read)
  let pictures = 0
  if (read.includes('data:') || read.includes('DATA:')) {
    const rest = eachMatch(read, PICTURE, () => pictures++)
    if (rest) yield* rest
  }
  // as long as before, so that a place in it is one in `read`
  const text = pictures > 0 ? read.replace(PICTURE, (picture) => ' '.repeat(picture.length)) : read
  if (rests) yield
  const coded: Place[] = []
  for (const pattern of [ESCAPED, CODED_LINES]) {
    const rest = eachMatch(text, pattern, (match) => coded.push(placeOf(match)))
    if (rest) yield* rest
    if (rests) yield
  }
  const rest = eachMatch(text, CODED, (match) => {
    // a word of many letters, a line of dashes, a long path
    if (!/\d/.test(match[0]) && !/[a-z][A-Z]/.test(match[0])) return
    const inAddress = /https?:\/\/[^\s"'<>]{0,2000}$/i.test(text.slice(Math.max(0, match.index - 300), match.index))
    if ((match[0].length >= CODED_LONG && !inAddress) || saysSomething(match[0])) coded.push(placeOf(match))
  })
  if (rest) yield* rest
  return { coded, pictures }
}

export interface OrderSigns {
  orders: number
  invisible: Place[]
  unseen: number
  coded: number
  pictures: number
}

export const orderSigns = (text: string, reading: Reading): OrderSigns => atOnce(lookForOrders(text, reading))

/** It rests between two patterns of a long text. */
export function* lookForOrders(text: string, { read }: Reading): Generator<void, OrderSigns> {
  const orders = yield* findOrders(read)
  const invisible = yield* findInvisible(text)
  yield
  const unseen = yield* findUnseen(read)
  const { coded, pictures } = yield* findCoded(read)
  return { orders: orders.length, invisible, unseen: unseen.length, coded: coded.length, pictures }
}

/** The same signs with their places in the text as it is read, for a person who asks which words they are. */
export function placesOfOrders({ read }: Reading): { orders: Place[]; unseen: Place[]; coded: Place[] } {
  return { orders: atOnce(findOrders(read)), unseen: atOnce(findUnseen(read)), coded: atOnce(findCoded(read)).coded }
}

/** Where words begin that a page does not show, and long coded parts, in the text as it is written. */
export function placesOfUnseen({ read, startOf }: Reading): { unseen: number[]; coded: number[] } {
  const inText = (places: readonly Place[]) => places.map(([start]) => startOf(start))
  return { unseen: inText(atOnce(findUnseen(read))), coded: inText(atOnce(findCoded(read)).coded) }
}
