/**
 * How a company says that it will do something, in the languages of most letters. `<3>` stands for up to three words in between. Who does it is the company:
 * "we", "I", "a colleague". A parcel that comes on Friday, and a wish that somebody else calls on Friday, are no promise of anybody here.
 */
import { re } from '../own-data/pattern.ts'
import type { PromiseKind } from './index.ts'

export interface WordsOfPromises {
  /** With a day beside it. */
  kinds: Readonly<Record<PromiseKind, readonly RegExp[]>>
  /** "You will get", whatever it is. A parcel that comes, and a discount until Friday, are none: `NOTHING_OF_OURS`. */
  gets: RegExp
  /** "A colleague will get back to you": a promise without any day, and the one that is forgotten first. */
  someTime: readonly RegExp[]
  /** In the words of the promise itself: it is none, or nobody knows yet. */
  not: RegExp
  /** In front of it, or behind it: it hangs on something that has not happened. "As soon as possible" does not. */
  when: RegExp
}

const all = (...words: readonly string[]): RegExp[] => words.map((one) => re(one, { isInOne: true }))

// ── English ──
const EN = ((): WordsOfPromises => {
  const team = String.raw`(?:colleagues?|teams?|staff|technicians?|engineers?|drivers?|fitters?|experts?|specialists?|managers?|departments?|office|support|service|warehouse|accountants?|advisers?|advisors?|representatives?)`
  const we = String.raw`(?:we|i|(?:one of )?(?:my|our|the) (?:\p{L}+ ){0,2}${team}|an? (?:\p{L}+ )?(?:colleague|technician|engineer|fitter|expert|specialist|manager|adviser|advisor|agent|representative|member of (?:the|our) (?:team|staff))|some(?:one|body)(?: (?:from|of|in) (?:our|the) \p{L}+(?: \p{L}+)?)?)`
  const will = String.raw`(?:(?:${we})(?:['’]ll| will| shall| am going to| are going to| is going to)|(?:${we}) <12> and (?:will|then))`
  const you = String.raw`you(?:['’]ll| will| are going to)`
  const money = '(?:money|refund|amount|payment|credit|credit note|reimbursement|compensation|sum|deposit|difference)'
  return {
    kinds: {
      answer: all(
        `${will} <3> (?:call|phone|ring|contact|reach out|write(?! off)|reply|respond|answer|get back|come back to|get in touch|be in touch|let you know|let you have an answer|inform you|notify you|update you|tell you|email|e-mail|text you|follow up|keep you (?:posted|informed|updated)|confirm|give you (?:a call|a ring|an answer|an update|feedback|a date))`,
        `${you} <2> (?:hear (?:from|back)|(?:get|receive|have) <2> (?:answer|reply|response|call|feedback|update|confirmation)|be (?:contacted|called|informed|notified))`,
        '(?:expect|count on) (?:an|our|my|a) <1> (?:answer|reply|call|response|feedback)',
      ),
      money: all(
        `${will} <4> (?:refund|reimburse|transfer|pay|credit|repay|compensate|return the money|give you your money back)`, `${you} <2> (?:get|receive|have|be (?:refunded|reimbursed|paid|credited)) <5> ${money}`, `${you} <2> be (?:refunded|reimbursed|paid|credited)`,
        `${money} <5> (?:will|is going to|should) <2> (?:be (?:refunded|reimbursed|transferred|paid|paid out|credited|returned|(?:in|on|back in) your)|arrive|reach you)`,
      ),
      send: all(
        `${will} <4> (?:send|ship|deliver|dispatch|post|mail you|forward|hand over|provide|supply|replace|exchange|swap|bring|get you|let you have)`, String.raw`\p{L}+ will <2> be (?:sent|shipped|dispatched|replaced|exchanged|forwarded|provided)`,
      ),
      do: all(
        String.raw`${will} <4> (?:check|look (?:into|at|after)|investigate|examine|review|clarify|correct|fix|repair|mend|change|update (?!you)|cancel|process|book|arrange|organi[sz]e|take care of|handle|deal with|resolve|solve|sort|settle|pick up|collect|visit|come (?:to|by|and|over|round)|prepare|complete|finish|set up|install|activate|issue|create|open|close|decide|extend|waive|remove|delete|speak to|talk to|discuss|escalate|make sure|see to)`,
        String.raw`\p{L}+ will <2> be (?:corrected|fixed|repaired|changed|cancelled|canceled|processed|resolved|checked|reviewed|clarified|done|completed|settled|picked up|collected|booked|deleted)`,
      ),
    },
    gets: re(`${you} <2> (?:get|receive)`, { isInOne: true }),
    someTime: all(String.raw`${will} <2> (?:call you|phone you|ring you|contact you|reach out|write to you|get back to you|come back to you|get in touch|be in touch)`, `${you} <1> hear from (?:us|me|him|her|them|a colleague)`),
    not: /(?<!\p{L})(?:not|never|no|cannot|won['’]t|can['’]t|try|tries|hope|usually|normally|generally|always|only|please|whether)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:if|unless|once|before|when|whenever|until we|provided|as soon as(?! (?:possible|we can|i can|they can|he can|she can))|after (?:you|we|i|the|your)|in case|should you|depending|upon receipt|on receipt)(?!\p{L})/iu,
  }
})()

// ── German ──
const DE = ((): WordsOfPromises => {
  const team = String.raw`(?:kolleg(?:e|in|en|innen)|mitarbeiter(?:in|innen)?|techniker(?:in)?|monteur(?:in)?|fahrer(?:in)?|berater(?:in)?|sachbearbeiter(?:in)?|experten?|expertin|spezialist(?:in)?|team|abteilung|fachabteilung|buchhaltung|kundendienst|kundenservice|service|support|büro|lager|werkstatt|außendienst)`
  const we = String.raw`(?:wir|ich|man|(?:eine?[rs]?|unsere?[rs]?|meine?[rs]?|der|die|das) (?:(?!und )\p{L}+ ){0,2}${team}|jemand(?: (?:aus|von) (?:dem|unserem|der|unserer) \p{L}+)?)`
  // "Wir rufen Sie bis Freitag an", "Bis Freitag rufen wir Sie an", "Ein Kollege wird Sie bis Freitag anrufen"
  const says = (verbs: string, behind = ''): string[] => [`${we} <12> (?:${verbs})${behind}`, `(?:${verbs}) (?:sich )?${we}${behind}`]
  const money = '(?:geld|betrag|erstattung|rückerstattung|rückzahlung|gutschrift|zahlung|summe|kaution|differenz|entschädigung)'
  const get = '(?:erhalten|bekommen|haben|erhältst|bekommst|hast)'
  const you = `(?:(?:sie|du) <3> ${get}|${get} (?:sie|du)|(?:sie|du) <8> ${get})`
  return {
    kinds: {
      answer: all(
        ...says(String.raw`melden|melde|meldet|rufe|rufen|ruft|anrufen|anruft|zurückrufen|zurückruft|kontaktieren|kontaktiere|kontaktiert|schreib(?:e|en|t)(?![^.]{0,160} gut(?!\p{L}))|antworten|antworte|antwortet|beantworten|beantworte|beantwortet|informieren|informiere|informiert|benachrichtigen|benachrichtige|benachrichtigt|bestätigen|bestätige|bestätigt`),
        ...says('geben|gebe|gibt', ' <8> (?:bescheid|rückmeldung|auskunft|antwort|nachricht)'), ...says('teilen|teile|teilt', ' <10> mit'), ...says('kommen|komme|kommt|gehen|gehe', ' <6> auf (?:sie|dich) zu'), ...says('setzen|setze|setzt', ' <8> in verbindung'),
        `${you} <8> (?:antwort|nachricht|rückmeldung|rückruf|bescheid|auskunft|bestätigung)`, String.raw`(?:sie|du) <4> (?:hören|hörst) <4> von (?:uns|mir)|(?:hören|hörst) (?:sie|du) <4> von (?:uns|mir)`, `(?:sie|du) <8> (?:benachrichtigt|informiert|kontaktiert|angerufen|zurückgerufen)(?: werden)?`,
      ),
      money: all(
        ...says('überweisen|überweise|überweist|erstatten|erstatte|erstattet|zurückerstatten|zurücküberweisen|zahlen|zahle|zahlt|auszahlen|zurückzahlen|rückvergüten|vergüten|vergüte|vergütet|gutschreiben'), ...says('schreiben|schreibe|schreibt', String.raw` <8> gut`),
        `${you} <8> ${money}`, `(?:${money} <6> (?:wird|werden)|(?:wird|werden) <4> ${money}) <8> (?:überwiesen|erstattet|zurückerstattet|ausgezahlt|zurückgezahlt|gutgeschrieben|zurücküberwiesen)`, `${money} (?:ist|sollte) <4> (?:auf|bei) (?:ihrem|deinem|ihnen|dir)`,
      ),
      send: all(
        ...says('senden|sende|sendet|schicken|schicke|schickt|zuschicken|zusenden|zukommen|versenden|versende|versendet|verschicken|verschicke|verschickt|nachliefern|liefern|liefere|liefert|austauschen|tauschen|tausche|tauscht|ersetzen|ersetze|ersetzt|übergeben|übergebe|nachreichen|bringen|bringe|bringt|mitbringen'),
        ...says('reichen|reiche|reicht', ' <8> nach'), ...says('stellen|stelle|stellt', ' <8> zur verfügung'), String.raw`(?:wird|werden) <8> (?:versendet|versandt|verschickt|zugeschickt|zugesandt|zugestellt|nachgeliefert|ausgetauscht|ersetzt|nachgereicht)`,
      ),
      do: all(
        ...says(String.raw`prüfen|prüfe|prüft|überprüfen|überprüfe|klären|kläre|klärt|korrigier(?:en|e|t)|berichtig(?:en|e|t)|reparier(?:en|e|t)|änder(?:n|e|t)|stornier(?:en|e|t)|kündig(?:en|e|t)|bearbeite[nt]?|buchen|buche|bucht|umbuchen|organisier(?:en|e|t)|kümmer(?:n|e|t)|erledig(?:en|e|t)|holen|hole|holt|abholen|vorbeikommen|aktualisier(?:en|e|t)|löschen|lösche|löscht|verlänger(?:n|e|t)|entscheide[nt]?|vorbereiten|ausstellen|weiterleiten|weitergeben|einrichten|vereinbaren|besprechen|erstellen|erstelle|erstellt|beheben|behebe|behebt`),
        ...says('kommen|komme|kommt', ' <10> (?:vorbei|zu (?:ihnen|dir))'), ...says('stellen|stelle|stellt', ' <8> (?:aus|richtig)'), ...says('leiten|leite|leitet', ' <8> weiter'), ...says('geben|gebe|gibt', ' <8> weiter'), ...says('richten|richte|richtet', ' <8> ein'), ...says('bereiten|bereite', ' <8> vor'), ...says('sorgen|sorge|sorgt', ' <3> dafür'),
        String.raw`(?:wird|werden) <8> (?:geprüft|überprüft|geklärt|korrigiert|berichtigt|repariert|geändert|storniert|bearbeitet|erledigt|abgeholt|behoben|gelöscht|gebucht|umgebucht|abgeschlossen|fertiggestellt)`,
      ),
    },
    gets: re('(?:(?:sie|du) <8> (?:erhalten|bekommen|erhältst|bekommst)|(?:erhalten|bekommen|erhältst|bekommst) (?:sie|du))', { isInOne: true }),
    someTime: all(
      ...says('melden|melde|meldet', ' <8> bei (?:ihnen|dir)'), `${we} (?:wird|werden|werde) <8> (?:bei (?:ihnen|dir) melden|(?:sie|dich|ihnen|dir) <5> (?:anrufen|zurückrufen|kontaktieren|antworten|schreiben))`, ...says('rufen|rufe|ruft', ' (?:sie|dich) <5> (?:an|zurück)'), ...says('kommen|komme|kommt|gehen|gehe', ' <4> auf (?:sie|dich) zu'),
      ...says('setzen|setze|setzt', ' <4> (?:mit (?:ihnen|dir)) <3> in verbindung'), String.raw`(?:sie|du) (?:hören|hörst) <4> von (?:uns|mir)`,
    ),
    not: /(?<!\p{L})(?:nicht|kein(?:e[nmrs]?)?|nie|niemals|können|könnten?|könnte|kann|würden?|möchten?|dürfen|darf|sollen|sollten?|wollen|versuchen?|versucht|hoffen|hoffe|normalerweise|üblicherweise|in der regel|meist(?:ens)?|immer|erst|nur|bitte|müssen sie|ob)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:wenn|falls|sofern|sobald(?! (?:wie )?möglich)|nachdem|bevor|solange|nach (?:eingang|erhalt|prüfung|zahlung|ihrer)|vorausgesetzt|je nach(?:dem)?|sollten? (?:sie|du|wir|es))(?!\p{L})/iu,
  }
})()

// ── French ──
const FR = ((): WordsOfPromises => {
  const team = String.raw`(?:coll[èe]gues?|technicien(?:ne)?s?|conseill(?:er|ère)s?|équipe|service|collaborat(?:eur|rice)s?|livreur|atelier|comptabilité|support)`
  const we = String.raw`(?:nous|je|on|(?:une?|notre|mon|ma|nos|mes|le|la) (?:\p{L}+ ){0,1}${team}(?: (?:technique|client|clients|comptable|après-vente))?|une? de (?:nos|mes) ${team}|l['’](?:équipe|atelier)|quelqu['’]un)`
  /** "contactons", "contacterons", "allons contacter" */
  const er = (...stems: string[]): string => `(?:${stems.join('|')})(?:e|ons|ent|er|erai|era|erons|eront)`
  /** "j'appelle", "nous vous l'envoyons" */
  const says = (verbs: string): string => `(?:${we} <6> (?:[lmt]['’])?|j['’])(?:${verbs})`
  const money = '(?:remboursement|montant|argent|somme|virement|paiement|avoir|caution|différence|indemnité)'
  const you = String.raw`(?:vous|tu) (?:recev(?:rez|ez|ras)|reçois|aurez|auras|obtiendrez)`
  return {
    kinds: {
      answer: all(
        says(`${er('contact', 'recontact', 'téléphon', 'inform', 'confirm', 'notifi')}|rappel(?:le|lent|ons|er|lerai|lera|lerons|leront)|appel(?:le|lent|ons|er|lerai|lera|lerons|leront)|écri(?:s|t|vons|vent|re|rai|ra|rons|ront)|répond(?:s|ons|ent|re|rai|ra|rons|ront)?|(?:tien(?:s|t|drai|dra|drons|dront)|tenons|tenir) <3> (?:informée?s?|au courant)|(?:reviens|revient|revenons|revenir|reviendrai|reviendra|reviendrons) <2> vers (?:vous|toi)|(?:fais|fait|faisons|faire|ferai|fera|ferons) <3> (?:retour|savoir)|(?:donne|donnons|donner|donnerai|donnera|donnerons) <3> (?:réponse|nouvelles|retour)`),
        `${you} <4> (?:réponse|nouvelles?|appel|retour|confirmation)`, String.raw`(?:vous|tu) ser(?:ez|as) <2> (?:contactée?s?|rappelée?s?|informée?s?|recontactée?s?)`,
      ),
      money: all(says(`${er('rembours', 'vers', 'crédit', 'vir', 'dédommag', 'indemnis', 'rétrocéd')}|remboursons|pay(?:e|ons|er|erai|era|erons)|restitu(?:e|ons|er|erai|era|erons)`), `${you} <5> ${money}`, String.raw`(?:vous|tu) ser(?:ez|as) <2> (?:remboursée?s?|payée?s?|créditée?s?)`, String.raw`${money} <4> ser(?:a|ont) <3> (?:versée?s?|remboursée?s?|virée?s?|créditée?s?|sur votre compte|effectuée?s?)`),
      send: all(says(`env(?:oie|oient|oyons|oyer|errai|erra|errons|erront)|expédi(?:e|ons|ent|er|erai|era|erons|eront)|${er('livr', 'adress', 'apport', 'échang')}|échangeons|remplaç(?:ons)|remplac(?:e|er|erai|era|erons)|fourni(?:s|t|ssons|r|rai|ra|rons)|transmett(?:ons|re|rai|ra|rons)|transmets|(?:fais|fait|faisons|faire|ferai|fera|ferons) <1> parvenir`), String.raw`ser(?:a|ont) <3> (?:envoyée?s?|expédiée?s?|remplacée?s?|échangée?s?|transmise?s?|adressée?s?)`),
      do: all(
        says(`${er('vérifi', 'contrôl', 'corrig', 'répar', 'chang', 'modifi', 'annul', 'trait', 'réserv', 'organis', 'occup', 'régl', 'pass', 'prépar', 'clôtur', 'supprim', 'prolong', 'décid', 'clarifi', 'regard', 'examin', 'étudi', 'complét')}|corrigeons|changeons|prolongeons|(?:viens|vient|venons|venir|viendrai|viendra|viendrons)|résou(?:s|t|dre|drai|dra|drons)|résolvons|établi(?:s|t|ssons|r|rai|ra|rons)|(?:fais|fait|faisons|faire|ferai|fera|ferons) <1> (?:le nécessaire|le point)`),
        String.raw`ser(?:a|ont) <3> (?:vérifiée?s?|corrigée?s?|réparée?s?|changée?s?|modifiée?s?|annulée?s?|traitée?s?|réglée?s?|résolue?s?|supprimée?s?|réservée?s?)`,
      ),
    },
    gets: re('(?:vous|tu) (?:recevrez|recevez|recevras|reçois)', { isInOne: true }),
    someTime: all(String.raw`${we} <2> (?:recontactera|recontacterons|recontacterai|contactera|contacterons|rappellera|rappellerons|rappellerai|répondra|répondrons|reviendra|reviendrons|reviendrai|reviens|revient|revenons)`, String.raw`vous serez (?:bientôt |rapidement )?(?:contactée?s?|rappelée?s?|recontactée?s?)`),
    not: /(?<!\p{L})(?:ne|n['’]\p{L}+|pas|jamais|pouvons|peux|peut|pourrons|pourrions|pourrais|voudrions|souhait\p{L}+|essa(?:yons|ierons|ie)|espér\p{L}+|normalement|habituellement|généralement|toujours|devons|devrions|veuillez|pouvez|devez|prière|merci de|s['’]il vous plaît)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:si|s['’]il|dès (?:que(?! possible)|réception|votre)|lorsque?|quand|une fois|après (?:réception|votre|avoir)|à réception|sous réserve|à condition|en cas)(?!\p{L})/iu,
  }
})()

// ── Spanish ──
const ES = ((): WordsOfPromises => {
  const team = '(?:compañer[oa]s?|coleg[ao]s?|técnic[oa]s?|agentes?|asesor(?:a|es)?|equipo|departamento|servicio|especialistas?|gestor(?:a|es)?|responsable|transportista)'
  const they = String.raw`(?:(?:un[oa]?|nuestr[oa]s?|mi|el|la|los|las) (?:\p{L}+ ){0,1}${team}|un[oa] de (?:nuestr[oa]s|mis) ${team}|alguien(?: de nuestro equipo)?|nosotros|yo)`
  /** "llamamos", "llamaremos", "llamaré": the word says who does it. Of anybody else, they have to stand there. */
  const ar = (...stems: string[]): [own: string, other: string] => [`(?:${stems.join('|')})(?:amos|aré|aremos)`, `(?:${stems.join('|')})(?:an?|ará|arán)`]
  const er = (...stems: string[]): [own: string, other: string] => [`(?:${stems.join('|')})(?:emos|imos|eré|iré|eremos|iremos)`, `(?:${stems.join('|')})(?:en?|erá|irá|erán|irán)`]
  const says = ([own, other]: [string, string], go: string, behind = ''): string[] => [`(?:${own})${behind}`, `${they} <4> (?:${other})${behind}`, `(?:vamos|voy) a <1> (?:${go})${behind}`, `${they} <2> va a <1> (?:${go})${behind}`]
  const money = '(?:dinero|importe|reembolso|abono|pago|devolución|cantidad|diferencia|fianza|indemnización)'
  const you = '(?:recibirá|recibirás|recibirán|tendrá|tendrás|obtendrá|obtendrás|le llegará|te llegará)'
  return {
    kinds: {
      answer: all(
        ...says(ar('llam', 'contact', 'inform', 'avis', 'contest', 'confirm', 'notific'), '(?:llamar|contactar|informar|avisar|contestar|confirmar|escribir|responder|notificar)(?:le|te|les|lo|la)?'), ...says(er('respond', 'escrib'), '(?:responder|escribir)(?:le|te|les)?'),
        '(?:nos pondremos|nos ponemos|me pondré|me pongo|se pondrá|se pone) <2> en contacto', '(?:le|te|les) <1> (?:diremos|diré|daremos|daré) <3> (?:respuesta|algo|noticias)?', `${you} <3> (?:respuesta|noticias|llamada|confirmación)`,
      ),
      money: all(...says(ar('reembols', 'abon', 'ingres', 'pag', 'compens', 'reintegr'), '(?:reembolsar|abonar|ingresar|pagar|devolver|reintegrar|transferir)(?:le|te|les)?'), ...says(er('transfer', 'transf', 'devolv', 'devuelv'), 'devolver(?:le|te|les)? <2> dinero', ` <4> ${money}`), `${you} <4> ${money}`, `${money} <4> (?:será|se le) <2> (?:reembolsad[oa]|abonad[oa]|ingresad[oa]|abonará|ingresará|devuelto|pagad[oa])`),
      send: all(...says(ar('envi', 'envío', 'mand', 'entreg', 'cambi', 'reemplaz', 'facilit', 'remit'), '(?:enviar|mandar|entregar|cambiar|reemplazar|sustituir|facilitar|remitir|hacer llegar)(?:le|te|les|lo|la|los|las|selo|sela)?'), ...says(er('remit', 'sustitu', 'sustituy'), '(?:remitir|sustituir)(?:le|te|lo)?'), 'será <2> (?:enviad[oa]|sustituid[oa]|cambiad[oa]|remitid[oa])'),
      do: all(...says(ar('revis', 'comprob', 'comprueb', 'verific', 'aclar', 'arregl', 'repar', 'cambi', 'modific', 'cancel', 'anul', 'tramit', 'reserv', 'organiz', 'gestion', 'solucion', 'prepar', 'termin', 'complet', 'actualiz', 'elimin', 'prolong', 'consult', 'pas'), '(?:revisar|comprobar|verificar|aclarar|arreglar|reparar|cambiar|modificar|cancelar|anular|tramitar|reservar|organizar|gestionar|solucionar|preparar|terminar|completar|actualizar|eliminar|resolver|recoger|corregir|encargar|ocupar|visitar|ir)(?:lo|la|los|las|nos|me|se|le)?'), ...says(er('resolv', 'resuelv', 'recog', 'correg', 'corrig', 'decid'), '(?:resolver|recoger|corregir|decidir)(?:lo|la)?'), '(?:nos ocuparemos|nos encargaremos|me ocuparé|me encargaré|haremos|haré)', 'será <2> (?:corregid[oa]|resuelt[oa]|reparad[oa]|cancelad[oa]|anulad[oa]|tramitad[oa]|recogid[oa]|modificad[oa])'),
    },
    gets: re('(?:recibirá|recibirás|recibirán|le llegará|te llegará)', { isInOne: true }),
    someTime: all('(?:nos pondremos|me pondré|se pondrá) <3> en contacto', '(?:le|te|les) (?:llamaremos|llamaré|llamará|contactaremos|contactaré|contactará|responderemos|responderé|escribiremos|contestaremos)', `${they} (?:le|te|les|lo|la) (?:llamará|contactará|responderá)`),
    not: /(?<!\p{L})(?:no(?! (?:prazo|dia|próximo|seu|início|fim|final|máximo)(?!\p{L}))|nunca|jamás|podemos|puedo|puede|podríamos|podremos|podrá|intentaremos|intentaré|esperamos|normalmente|habitualmente|generalmente|siempre|queremos|quisiéramos|por favor)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:si|antes de que|cuando|en cuanto(?! (?:sea posible|podamos|pueda))|una vez|tras (?:recibir|la recepción)|al recibir|después de|siempre que|en caso de)(?!\p{L})/iu,
  }
})()

// ── Italian ──
const IT = ((): WordsOfPromises => {
  const team = '(?:collegh?[aei]|collaborat(?:ore|rice|ori)|tecnic[oai]|consulente|addett[oai]|squadra|team|servizio|reparto|ufficio|assistenza|responsabile|corriere)'
  const they = String.raw`(?:(?:un[oa]?|un['’]|il|la|il nostro|la nostra|il mio|la mia|i nostri|lo|l['’]) ?(?:\p{L}+ ){0,1}${team}|un[oa] dei (?:nostri|miei) ${team}|qualcuno(?: del nostro team)?|noi|io)`
  const are = (...stems: string[]): [own: string, other: string] => [`(?:${stems.join('|')})(?:h?iamo|h?erò|h?eremo)`, `(?:${stems.join('|')})(?:a|ano|h?erà|h?eranno)`]
  const says = ([own, other]: [string, string], behind = ''): string[] => [`(?:${own})${behind}`, `${they} <4> (?:${other})${behind}`]
  const money = '(?:denaro|soldi|importo|rimborso|accredito|pagamento|somma|differenza|cauzione|risarcimento)'
  const you = '(?:riceverà|riceverai|riceverete|avrà|avrai|otterrà|le arriverà|ti arriverà)'
  return {
    kinds: {
      answer: all(...says(are('chiam', 'richiam', 'ricontatt', 'contatt', 'inform', 'telefon', 'avvis', 'conferm', 'avvert')), ...says(['(?:rispondiamo|risponderò|risponderemo|scriviamo|scriverò|scriveremo)', '(?:risponde|risponderà|scrive|scriverà)']), '(?:le|ti|vi) <1> (?:faremo|farò|farà) sapere', '(?:ci metteremo|mi metterò|si metterà|ci mettiamo) <3> in contatto', '(?:ci faremo|mi farò|si farà) <2> (?:vivi|sentire|viv[oa])', `${you} <3> (?:risposta|notizie|chiamata|telefonata|conferma|riscontro)`, '(?:sarà|sarai|sarete) <2> (?:contattat[oai]|richiamat[oai]|informat[oai]|ricontattat[oai])'),
      money: all(...says(are('rimbors', 'accredit', 'pag', 'vers', 'bonific')), ...says(['(?:trasferiamo|trasferirò|trasferiremo|restituiamo|restituirò|restituiremo)', '(?:restituisce|restituirà|trasferirà)'], ` <4> ${money}`), `${you} <4> ${money}`, `${money} <4> (?:sarà|verrà) <2> (?:rimborsat[oa]|accreditat[oa]|versat[oa]|pagat[oa]|restituit[oa]|effettuat[oa])`),
      send: all(...says(are('invi', 'mand', 'consegn', 'cambi', 'port', 'inoltr', 'rimpiazz')), ...says(['(?:inviamo|invierò|invieremo|spediamo|spedirò|spediremo|sostituiamo|sostituirò|sostituiremo|forniamo|forniremo|trasmettiamo|trasmetteremo)', '(?:spedisce|spedirà|sostituisce|sostituirà|fornirà|trasmetterà)']), '(?:sarà|verrà) <2> (?:inviat[oa]|spedit[oa]|sostituit[oa]|inoltrat[oa])'),
      do: all(...says(are('verific', 'controll', 'ripar', 'modific', 'cambi', 'annull', 'prenot', 'organizz', 'sistem', 'prepar', 'complet', 'aggiorn', 'cancell', 'elabor', 'valut', 'pass', 'occup', 'termin')), ...says(['(?:correggiamo|correggerò|correggeremo|risolviamo|risolverò|risolveremo|chiariamo|chiarirò|chiariremo|gestiamo|gestirò|gestiremo|decidiamo|decideremo|veniamo|verrò|verremo|ritiriamo|ritireremo|provvediamo|provvederò|provvederemo|emettiamo|emetteremo)', '(?:corregge|correggerà|risolve|risolverà|gestirà|verrà a|viene a|ritira|ritirerà|provvederà)']), '(?:sarà|verrà) <2> (?:corrett[oa]|risolt[oa]|riparat[oa]|annullat[oa]|elaborat[oa]|ritirat[oa]|modificat[oa])'),
    },
    gets: re('(?:riceverà|riceverai|riceverete|le arriverà|ti arriverà)', { isInOne: true }),
    someTime: all('(?:la|ti|vi) (?:richiameremo|richiamerò|richiamerà|ricontatteremo|ricontatterò|ricontatterà|contatteremo|contatterò|contatterà|chiameremo|chiamerò|chiamerà)', '(?:ci metteremo|mi metterò|si metterà) <3> in contatto', '(?:le|ti|vi) (?:risponderemo|risponderò|risponderà|faremo sapere|farò sapere)', 'sar(?:à|ete|ai) <2> (?:contattat[oai]|richiamat[oai]|ricontattat[oai])'),
    not: /(?<!\p{L})(?:non|mai|possiamo|posso|può|potremmo|potremo|potrà|cercheremo|cercherò|proveremo|proverò|speriamo|normalmente|solitamente|di solito|sempre|vorremmo|dobbiamo|per favore)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:se(?! possibile)|quando|(?:non )?appena(?! possibile)|una volta|dopo (?:aver|la|il|che)|al ricevimento|a condizione|in caso|qualora)(?!\p{L})/iu,
  }
})()

// ── Dutch ──
const NL = ((): WordsOfPromises => {
  const team = "(?:collega['’]?s?|medewerk(?:er|ster)s?|monteurs?|technicus|adviseurs?|specialist(?:en)?|team|afdeling|klantenservice|helpdesk|servicedienst|boekhouding|magazijn)"
  const we = String.raw`(?:wij|we|ik|(?:een|onze|ons|mijn|de|het) (?:\p{L}+ ){0,1}${team}|een van (?:onze|mijn) ${team}|iemand(?: van ons team)?)`
  const says = (verbs: string, behind = ''): string[] => [`${we} <10> (?:${verbs})${behind}`, `(?:${verbs}) ${we}${behind}`]
  const money = '(?:geld|bedrag|terugbetaling|creditnota|betaling|vergoeding|verschil|borg|restitutie)'
  const you = '(?:(?:u|je|jij) <3> (?:ontvangt|krijgt|hebt|heeft|ontvangen|krijgen)|(?:ontvangt|krijgt|hebt|heeft|krijg|ontvang) (?:u|je|jij))'
  return {
    kinds: {
      answer: all(...says('bellen|bel|belt|opbellen|terugbellen|antwoorden|antwoord|antwoordt|beantwoorden|mailen|mail|mailt|schrijven|schrijf|schrijft|informeren|informeer|informeert|bevestigen|bevestig|bevestigt|contacteren|contacteer|contacteert'), ...says('nemen|neem|neemt', ' <8> contact'), ...says('laten|laat', ' <8> weten'), ...says('komen|kom|komt', ' <8> op terug|terugkomen'), ...says('geven|geef|geeft', ' <8> (?:antwoord|bericht|reactie)'), `${you} <6> (?:antwoord|bericht|reactie|telefoontje|bevestiging)`, '(?:u|je|jij) <3> (?:hoort|hoor) <4> van (?:ons|mij)|(?:hoort|hoor) (?:u|je) <4> van (?:ons|mij)', '(?:u|je) wordt <6> (?:gebeld|teruggebeld|geïnformeerd|gecontacteerd)'),
      money: all(...says('terugbetalen|betalen|betaal|betaalt|overmaken|terugstorten|storten|stort|vergoeden|vergoed|vergoedt|crediteren|crediteer'), ...says('maken|maak|maakt', ' <8> over'), `${you} <8> ${money}`, `${money} <8> (?:terugbetaald|overgemaakt|gestort|teruggestort|uitbetaald|op (?:uw|je) rekening)`),
      send: all(...says('sturen|stuur|stuurt|opsturen|toesturen|zenden|zend|verzenden|verzend|verzendt|leveren|lever|levert|nasturen|vervangen|vervang|vervangt|omruilen|ruilen|ruil|bezorgen|brengen|breng|brengt|aanleveren'), 'wordt <8> (?:verstuurd|verzonden|opgestuurd|toegestuurd|vervangen|omgeruild|nageleverd)'),
      do: all(...says('controleren|controleer|controleert|nakijken|uitzoeken|onderzoeken|onderzoek|onderzoekt|corrigeren|corrigeer|corrigeert|repareren|repareer|repareert|wijzigen|wijzig|wijzigt|aanpassen|annuleren|annuleer|annuleert|verwerken|verwerk|verwerkt|boeken|boek|boekt|regelen|regel|regelt|oplossen|ophalen|langskomen|bijwerken|verwijderen|verwijder|verwijdert|verlengen|verleng|beslissen|beslis|beslist|voorbereiden|afhandelen|doorgeven|behandelen|behandel|behandelt'), ...says('zoeken|zoek|zoekt', ' <8> uit'), ...says('kijken|kijk|kijkt', ' <8> na'), ...says('passen|pas|past', ' <8> aan'), ...says('lossen|los|lost', ' <8> op'), ...says('halen|haal|haalt', ' <8> op'), ...says('komen|kom|komt', ' <8> langs'), ...says('zorgen|zorg|zorgt', ' <3> (?:ervoor|voor)'), 'wordt <8> (?:gecontroleerd|nagekeken|uitgezocht|gecorrigeerd|gerepareerd|gewijzigd|aangepast|geannuleerd|verwerkt|opgelost|opgehaald|afgehandeld)'),
    },
    gets: re('(?:(?:u|je|jij) <3> (?:ontvangt|krijgt)|(?:ontvangt|krijgt|krijg|ontvang) (?:u|je|jij)|(?:u|je) (?:zal|zult) <6> (?:ontvangen|krijgen))', { isInOne: true }),
    someTime: all(...says('nemen|neem|neemt', ' <6> contact (?:met (?:u|je) )?op|contact op met (?:u|je)'), `${we} (?:zal|zullen) <6> (?:contact <4> opnemen|(?:u|je) <4> (?:bellen|terugbellen|antwoorden|mailen))`, ...says('bellen|bel|belt', ' (?:u|je) <4> terug'), '(?:u|je) hoort <4> van (?:ons|mij)', ...says('komen|kom|komt', ' <4> (?:bij (?:u|je) )?(?:hier )?op terug')),
    not: /(?<!\p{L})(?:niet|geen|nooit|kunnen|kan|kunt|zouden|zou|willen|wil|mogen|mag|proberen|probeer|hopen|hoop|normaal gesproken|meestal|altijd|pas|alleen|alstublieft|graag)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:als|wanneer|indien|zodra(?! mogelijk)|nadat|na (?:ontvangst|uw|betaling)|mits|tenzij|in geval)(?!\p{L})/iu,
  }
})()

// ── Portuguese ──
const PT = ((): WordsOfPromises => {
  const team = '(?:coleg[ao]s?|técnic[oa]s?|agentes?|consultor(?:a|es)?|equipa|equipe|departamento|serviço|especialistas?|gestor(?:a|es)?|responsável|atendente)'
  const they = String.raw`(?:(?:uma?|o|a|os|as|(?:o |a )?noss[oa]s?|(?:o )?meu|(?:a )?minha) (?:\p{L}+ ){0,1}${team}|uma? d[oa]s (?:noss[oa]s|me[ui]s|minhas) ${team}|alguém(?: da nossa equip[ae])?|nós|eu)`
  const ar = (...stems: string[]): [own: string, other: string] => [`(?:${stems.join('|')})(?:amos|arei|aremos)`, `(?:${stems.join('|')})(?:a|am|ará|arão)`]
  const er = (...stems: string[]): [own: string, other: string] => [`(?:${stems.join('|')})(?:emos|imos|erei|irei|eremos|iremos)`, `(?:${stems.join('|')})(?:e|em|erá|irá|erão|irão)`]
  const says = ([own, other]: [string, string], go: string, behind = ''): string[] => [`(?:${own})${behind}`, `${they} <4> (?:${other})${behind}`, `(?:vamos|vou|iremos|irei) <1> (?:${go})${behind}`, `${they} (?:vai|irá) <1> (?:${go})${behind}`]
  const money = '(?:dinheiro|valor|reembolso|estorno|crédito|pagamento|montante|diferença|caução|indemnização|indenização)'
  const you = '(?:receberá|receberás|receberão|terá|terás|vai receber|irá receber)'
  return {
    kinds: {
      answer: all(...says(ar('lig', 'telefon', 'contact', 'contat', 'inform', 'avis', 'confirm', 'retorn'), '(?:ligar|telefonar|contactar|contatar|informar|avisar|confirmar|retornar|responder|escrever)(?:-lhe|-te)?'), ...says(er('respond', 'escrev'), '(?:responder|escrever)(?:-lhe|-te)?'), '(?:entraremos|entrarei|entrará|entramos|vamos entrar|vou entrar|vai entrar) <2> em contac?to', '(?:daremos|darei|damos) <3> (?:resposta|retorno|notícias)', `${you} <3> (?:resposta|notícias|ligação|chamada|contac?to|confirmação|retorno)`, 'será <2> (?:contactad[oa]|contatad[oa]|informad[oa])'),
      money: all(...says(ar('reembols', 'estorn', 'credit', 'pag', 'deposit'), '(?:reembolsar|estornar|creditar|pagar|depositar|devolver|transferir)'), ...says(er('devolv', 'transfer', 'transf'), 'devolver', ` <4> ${money}`), `${you} <4> ${money}`, `${money} <4> (?:será|vai ser) <2> (?:reembolsad[oa]|estornad[oa]|creditad[oa]|pag[oa]|depositad[oa]|devolvid[oa])`),
      send: all(...says(ar('envi', 'mand', 'troc', 'entreg', 'encaminh'), '(?:enviar|mandar|trocar|entregar|encaminhar|substituir|fornecer)(?:-lhe|-te)?'), ...says(er('remet', 'substitu', 'fornec'), 'substituir'), 'será <2> (?:enviad[oa]|trocad[oa]|substituíd[oa]|encaminhad[oa])'),
      do: all(...says(ar('verific', 'analis', 'repar', 'alter', 'cancel', 'anul', 'trat', 'reserv', 'organiz', 'prepar', 'termin', 'complet', 'atualiz', 'actualiz', 'elimin', 'process', 'mud', 'consert', 'pass'), '(?:verificar|analisar|reparar|alterar|cancelar|anular|tratar|reservar|organizar|preparar|terminar|completar|atualizar|eliminar|processar|resolver|recolher|corrigir|esclarecer|consertar|visitar|buscar)'), ...says(er('resolv', 'recolh', 'corrig', 'esclarec', 'decid'), 'resolver'), '(?:cuidaremos|cuidarei|faremos|farei)', 'será <2> (?:corrigid[oa]|resolvid[oa]|reparad[oa]|cancelad[oa]|anulad[oa]|processad[oa]|recolhid[oa]|alterad[oa])'),
    },
    gets: re('(?:receberá|receberás|receberão|vai receber|irá receber)', { isInOne: true }),
    someTime: all('(?:entraremos|entrarei|entrará|vamos entrar|vou entrar|vai entrar) <2> em contac?to', '(?:ligaremos|ligarei|ligará|contactaremos|contactarei|contactará|contataremos|responderemos|responderei|responderá)(?:-lhe)?', 'ligar-lhe-(?:emos|ei|á)', 'será <2> (?:contactad[oa]|contatad[oa])'),
    not: /(?<!\p{L})(?:não|nunca|jamais|podemos|posso|pode|poderíamos|poderemos|poderá|tentaremos|tentarei|esperamos|normalmente|geralmente|sempre|gostaríamos|queremos|por favor)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:se(?! possível)(?= (?:o|a|os|as|você|quiser|for|houver|precisar|nos|não|tiver|receber|recebermos))|caso|quando|assim que(?! possível)|logo que(?! possível)|após (?:a|o|receber|recebermos)|depois de|uma vez|desde que|mediante)(?!\p{L})/iu,
  }
})()

// ── Polish ──
const PL = ((): WordsOfPromises => {
  const they = String.raw`(?:(?:nasz(?:a|e)?|mój|moja|jeden z naszych|jedna z naszych) (?:\p{L}+ ){0,1}(?:koleg(?:a|ów)|koleżan(?:ka|ek)|pracownik(?:ów)?|technik|konsultant(?:ka|ów)?|doradca|zespół|dział|serwis|specjalista|kurier|biuro)|kolega|koleżanka|konsultant(?:ka)?|technik|pracownik|ktoś(?: z naszego zespołu)?)`
  /** "zadzwonimy", "zadzwonię": the word says who does it. */
  const says = (own: string, other: string, behind = ''): string[] => [`(?:${own})${behind}`, `${they} <5> (?:${other})${behind}`]
  const money = '(?:pieniądze|kwot[aęy]|zwrot|płatność|należność|środki|różnic[aę]|kaucj[aę]|odszkodowanie)'
  const you = '(?:otrzyma(?:sz|ją)?|dostanie(?:sz)?|dostaną)'
  return {
    kinds: {
      answer: all(...says('zadzwoni(?:my|ę)|oddzwoni(?:my|ę)|skontaktujemy|skontaktuję|odpowiemy|odpowiem|odpiszemy|odpiszę|napiszemy|napiszę|poinformujemy|poinformuję|powiadomi(?:my|ę)|potwierdzi(?:my|ę)|odezwiemy|odezwę|damy znać|dam znać', 'zadzwoni|oddzwoni|skontaktuje|odpowie|odpisze|napisze|poinformuje|powiadomi|potwierdzi|odezwie|da znać'), `${you} <4> (?:odpowiedź|informacj[ęe]|wiadomość|telefon|potwierdzenie)`),
      money: all(...says('zwrócimy|zwrócę|przelejemy|przeleję|wypłacimy|wypłacę|zapłacimy|zapłacę|zrefundujemy', 'zwróci|przeleje|wypłaci|zapłaci'), `${you} <5> ${money}`, `${money} <4> (?:zostan(?:ie|ą)|będ(?:zie|ą)) <3> (?:zwrócon[aey]|przelan[aey]|wypłacon[aey]|na (?:pana|pani|państwa|twoim) koncie)`),
      send: all(...says('wyślemy|wyślę|prześlemy|prześlę|przekażemy|przekażę|dostarczymy|dostarczę|wymienimy|wymienię|przywieziemy|przywiozę|doślemy|udostępnimy|udostępnię', 'wyśle|prześle|przekaże|dostarczy|wymieni|przywiezie'), 'zostan(?:ie|ą) <3> (?:wysłan[aey]|przesłan[aey]|wymienion[aey]|przekazan[aey])'),
      do: all(...says('sprawdzi(?:my|ę)|wyjaśni(?:my|ę)|poprawi(?:my|ę)|napraw(?:imy|ię)|zmieni(?:my|ę)|anulujemy|anuluję|rozpatrzymy|rozpatrzę|zarezerwujemy|zarezerwuję|załatwi(?:my|ę)|zajmiemy|zajmę|rozwiążemy|rozwiążę|odbierzemy|odbiorę|przygotujemy|przygotuję|przyjedziemy|przyjadę|usuniemy|usunę|przedłużymy|przedłużę|zdecydujemy|zaktualizujemy|zaktualizuję|wystawi(?:my|ę)|zorganizujemy|zorganizuję', 'sprawdzi|wyjaśni|poprawi|naprawi|zmieni|anuluje|rozpatrzy|załatwi|zajmie|rozwiąże|odbierze|przygotuje|przyjedzie|wystawi'), 'zostan(?:ie|ą) <3> (?:sprawdzon[aey]|poprawion[aey]|naprawion[aey]|zmienion[aey]|anulowan[aey]|rozpatrzon[aey]|załatwion[aey]|rozwiązan[aey]|odebran[aey]|usunięt[aey])'),
    },
    gets: re(you, { isInOne: true }),
    someTime: all(...says('skontaktujemy|skontaktuję|oddzwoni(?:my|ę)|zadzwoni(?:my|ę)|odezwiemy|odezwę|odpowiemy|odpiszemy', 'skontaktuje|oddzwoni|zadzwoni|odezwie|odpowie')),
    not: /(?<!\p{L})(?:nie|nigdy|możemy|mogę|może|moglibyśmy|spróbujemy|spróbuję|postaramy|postaram|zwykle|zazwyczaj|zawsze|chcielibyśmy|proszę|prosimy)(?!\p{L})/iu,
    when: /(?<!\p{L})(?:jeśli|jeżeli|gdy|kiedy|jak tylko(?! (?:to możliwe|będzie to możliwe))|gdy tylko|po (?:otrzymaniu|wpłynięciu|dokonaniu)|pod warunkiem|w przypadku|o ile)(?!\p{L})/iu,
  }
})()

export const LANGUAGES: readonly WordsOfPromises[] = [EN, DE, FR, ES, IT, NL, PT, PL]

/** What a carrier or a shop brings by itself, and what somebody can have until a day. */
export const NOTHING_OF_OURS = /%|(?<!\p{L})(?:discounts?|rabatte?|remises?|descuentos?|sconti?|sconto|korting|descontos?|parcels?|packages?|shipments?|orders?|delivery|deliveries|paket(?:e|et)?|päckchen|sendung|lieferung|bestellung|colis|livraison|commande|paquetes?|envío|pedido|pacco|spedizione|ordine|pakket(?:je)?|bestelling|zending|encomenda|paczk\p{L}+|przesyłk\p{L}+|zamówieni\p{L}+)(?!\p{L})/iu
