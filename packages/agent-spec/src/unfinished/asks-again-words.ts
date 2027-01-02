/**
 * How a letter of ours asks for a number or a way to somebody (`asks-again.ts`), in the languages of most letters. `<3>` stands for up to three words in between.
 */
import { re } from '../own-data/pattern.ts'

/** What a letter asks for. `ticket`: the number of a case of ours. `device`: what stands on the machine. */
export type AskedFor = 'order' | 'invoice' | 'customer' | 'contract' | 'booking' | 'parcel' | 'device' | 'ticket' | 'phone' | 'account' | 'mail'

interface Words {
  /** How the letter calls it. */
  nouns: Record<AskedFor, string>
  /** What stands in front of it in a sentence that asks for it. */
  asks: readonly string[]
  /** What stands behind it in such a sentence. */
  asksBehind?: readonly string[]
  /** The sentence asks for another one, or tells the reader what to do with the one that they have. */
  not: RegExp
}
export interface AskingWords {
  /** A sentence without one of these words asks for none of them, and most sentences have none. */
  nouns: ReadonlyArray<readonly [AskedFor, RegExp]>
  asks: readonly RegExp[]
  not: RegExp
}

const LANGUAGES: readonly Words[] = [
  // ── English ──
  ((): Words => {
    const no = String.raw`(?:numbers?|no\.?|ids?|references?|codes?)`
    return {
      nouns: {
        order: `(?:order|po) ${no}|number of (?:your|the) (?:purchase )?order`, invoice: `(?:invoice|bill) ${no}|number of (?:your|the) (?:invoice|bill)`, customer: `(?:customer|client|member|membership) ${no}`,
        contract: `(?:contract|policy|subscription|agreement) ${no}`, booking: `(?:booking|reservation) ${no}`, parcel: `(?:tracking|parcel|shipment|consignment) ${no}`, device: `serial ${no}|imei`, ticket: `(?:ticket|case) ${no}`,
        phone: '(?:tele)?phone numbers?|(?:mobile|cell|contact|callback|call-back|daytime) (?:phone )?numbers?|(?:phone )?numbers? <2> (?:where|on which|at which|under which|to) <2> (?:reach|call|ring) you', account: 'iban|bank details|bank account <1> (?:number|details)', mail: 'e-?mail address(?:es)?|your e-?mail',
      },
      asks: [
        '(?:send|tell|give|provide|supply|e-?mail) (?:us|me)', 'let (?:us|me) (?:know|have)', '(?:please|kindly) <2> (?:send|provide|share|state|specify|supply|enter|include|add|reply with|reply to this \\S+ with|respond with|submit)',
        '(?:could|can|would|will) you <2> (?:send|tell|give|provide|share|let)', '(?:we|i)(?:[\'’]ll)? <2> (?:need|require|ask for)', '(?:what is|what[\'’]s|may (?:we|i) (?:have|ask for)|(?:could|can) (?:we|i) (?:have|get)|do you have)', '(?:we|i) <2> (?:are|am) missing',
      ],
      not: re("(?:the|this|that|our|a) (?:customer|client|buyer|sender|caller|person|supplier)(?! (?:numbers?|no|ids?|code|reference))|with (?:the|your|each|every) (?:payment|transfer|return|parcel)|as (?:a |the |your )?(?:payment )?reference|when paying|(?:for|with|in) (?:any|all|further) (?:questions|queries|enquiries|correspondence)|ready|at hand|to hand|next time|in (?:the )?future|(?:when|whenever|if) you <2> (?:call|pay|transfer|write|return|contact)|(?:on|in) the (?:parcel|package|box|label|form|slip|transfer|payment|subject(?: line)?)|(?:another|other|different|correct|right|new|current|full|complete|second|whole) <3> (?:numbers?|no|id|code|details|iban|e-?mail|address)|(?:still|is|are) (?:correct|right|valid|up to date)|changed|differs?|match(?:es)?|check whether|double-check|check <4> again|(?:numbers?|code|iban|address) <1> again|(?:numbers?|address|iban|details) of (?!your|the (?:order|purchase|invoice|bill|contract|booking|parcel))\\p{Lu}\\p{L}+"),
    }
  })(),
  // ── German ──
  ((): Words => {
    const no = String.raw`-?(?:nummern?|nr\.?|no\.?|kennung)`
    return {
      nouns: {
        order: `(?:bestell|auftrags|order)${no}|nummer (?:ihrer|deiner|der) bestellung`, invoice: `rechnungs${no}|nummer (?:ihrer|deiner|der) rechnung`, customer: `(?:kunden|mitglieds)${no}`, contract: `(?:vertrags|policen|versicherungs(?:schein)?)${no}`, booking: `(?:buchungs|reservierungs)(?:${no}|code)`,
        parcel: `(?:sendungs|paket|tracking|trackings|sendungsverfolgungs)${no}`, device: `(?:serien|geräte|imei|seriennr)${no}|imei`, ticket: `(?:vorgangs|ticket|fall|bearbeitungs)${no}|aktenzeichen`, phone: `(?:telefon|handy|mobil|mobilfunk|rückruf|ruf|festnetz)${no}|nummer <2> (?:unter|auf) der wir (?:sie|dich|euch) <3> erreichen`,
        account: 'iban|bankverbindung|kontonummer|kontodaten|bankdaten', mail: 'e-?mail-?adressen?|mail-?adressen?',
      },
      asks: [
        '(?:teilen|nennen|senden|schicken|geben|sagen|schreiben|übermitteln|mailen) sie (?:uns|mir)', '(?:teile?|nenne?|sende?|schicke?|gib|sage?|schreibe?|maile?) (?:uns|mir)', '(?:könnten|können|würden|könntest|kannst|würdest|dürfen|darf|dürften) (?:sie|du|wir|ich)', '(?:benötigen|benötige|brauchen|brauche|fehlt|fehlen)',
        '(?:bitten|bitte) <4> um', 'wie (?:lautet|ist|heißt)', 'bitte (?:geben|gib|ergänzen|nennen|nenne|senden|sende|schicken)', '(?:haben|hätten|hast) (?:sie|du)',
      ],
      asksBehind: ['<5> (?:mitteilen|mitzuteilen|nennen|zu nennen|zusenden|zuzusenden|senden|zu senden|schicken|zu schicken|angeben|anzugeben|übermitteln|durchgeben|zukommen|verraten)', 'mit, (?:damit|dann|sodass)'],
      not: re('(?:der|dem|den|die|diese[rmn]?) (?:kunde|kunden|kundin|absender\\p{L}*|anrufer\\p{L}*|lieferant\\p{L}*)|bei (?:der|ihrer|deiner|jeder|einer) (?:überweisung|zahlung|rücksendung|bezahlung)|bei (?:\\p{L}{4,10} )?(?:rückfragen|fragen|anrufen|zahlungen)|als referenz|bereit\\p{L}*|griffbereit|in zukunft|künftig|zukünftig|wenn sie <3> (?:anrufen|überweisen|zahlen|schreiben)|beim (?:nächsten|bezahlen)|im (?:betreff|verwendungszweck)|als verwendungszweck|auf (?:dem|das|den|der) (?:paket|karton|formular|überweisung|etikett)|(?:andere[nrs]?|neue[nrs]?|richtige[nrs]?|korrekte[nrs]?|aktuelle[nrs]?|vollständige[nrs]?|zweite[nrs]?|abweichende[nrs]?) <2> (?:\\p{L}*nummer|iban|adresse|bankverbindung|\\p{L}*mail\\p{L}*)|geändert|stimmt|stimmen|(?:über)?prüfen|erneut|nochmals?|noch einmal'),
    }
  })(),
  // ── French ──
  ((): Words => {
    const no = String.raw`(?:num[ée]ros?|n[°ºo]\.?|références?|codes?)`
    return {
      nouns: {
        order: `${no} de (?:la |votre |ta )?commande`, invoice: `${no} de (?:la |votre |ta )?facture`, customer: `${no} (?:de )?client`, contract: `${no} de (?:votre |ton )?(?:contrat|police)`, booking: `${no} de (?:la |votre )?réservation`, parcel: `${no} de (?:suivi|colis)|${no} (?:d['’]expédition|du colis)`, device: `${no} de série|imei`,
        ticket: `${no} de (?:dossier|ticket)`, phone: `${no} de (?:téléphone|portable|mobile)|${no} où (?:vous|te) joindre`, account: 'iban|rib|coordonnées bancaires', mail: 'adresse (?:e-?mail|mail|électronique|de messagerie)|(?:votre|ton) (?:e-?mail|courriel)',
      },
      asks: [
        "(?:envoyez|indiquez|donnez|communiquez|transmettez|précisez|envoie|indique|donne|dis|dites)-(?:nous|moi)", "(?:pourriez|pouvez|pourrais|peux|voudriez)-(?:vous|tu) <4> (?:envoyer|indiquer|donner|communiquer|transmettre|préciser|fournir|dire)", "(?:merci|veuillez|prière) <4> (?:envoyer|indiquer|donner|communiquer|transmettre|préciser|fournir|faire parvenir)",
        "(?:nous|j['’])\\s?(?:avons|ai|aurions|aurais) <2> besoin", "quel(?:le)? est", "il (?:nous|me) (?:manque|faut|faudrait)", "avez-vous",
      ],
      not: re("(?:le|la|ce|cette|au) (?:client|cliente|expéditeur|fournisseur)|avec (?:le|votre|ton|chaque) (?:virement|paiement|règlement|retour)|en référence|comme référence|dans le libellé|pour toute (?:question|demande)|à portée de main|prochaine fois|à l['’]avenir|lors (?:de|du)|dans l['’]objet|sur (?:le colis|le formulaire|l['’]étiquette|le virement)|(?:autre|nouveau|nouvelle|bon|bonne|correct|correcte|complet|complète|deuxième) <1> (?:num[ée]ro|adresse|iban|rib|code)|(?:num[ée]ro|adresse|iban) <4> (?:correct|correcte|exact|exacte|différent|différente|complet|complète)|changé|vérifi\\p{L}*|(?:à|de) nouveau|encore une fois"),
    }
  })(),
  // ── Spanish ──
  ((): Words => {
    const no = String.raw`(?:n[úu]meros?|n[º°.]?\.?|referencias?|códigos?)`
    return {
      nouns: {
        order: `${no} de(?:l| su| tu)? (?:pedido|orden)`, invoice: `${no} de (?:la |su |tu )?factura`, customer: `${no} de(?:l)? (?:cliente|socio)`, contract: `${no} de(?:l| su)? (?:contrato|póliza)`, booking: `(?:${no}|localizador) de (?:la |su )?reserva`, parcel: `${no} de (?:seguimiento|envío)|${no} del (?:paquete|envío)`, device: `${no} de serie|imei`,
        ticket: `${no} de(?:l)? (?:caso|expediente|incidencia|ticket)`, phone: `${no} de (?:teléfono|móvil|celular|contacto)|teléfono de contacto`, account: 'iban|datos bancarios|cuenta bancaria', mail: '(?:dirección de )?correo electrónico|su e-?mail',
      },
      asks: [
        '(?:envíe|indique|facilite|comunique|diga|dé|proporcione|mande|envía|indica|di|da)(?:nos|me)', '(?:podría|puede|podrías|puedes|importaría) <2> (?:enviar|indicar|facilitar|comunicar|decir|dar|proporcionar|mandar)(?:nos|me)?', '(?:necesitamos|necesito|nos falta|me falta|nos hace falta)', '(?:cuál|cual) es',
        '(?:indíquenos|envíenos|facilítenos|comuníquenos|díganos|dígame|indíqueme|facilíteme|envíeme|dime|indícame)', 'por favor,? <1> (?:envíe|indique|facilite|comunique|proporcione)',
      ],
      not: re('(?:el|la|al) (?:cliente|clienta|remitente|proveedor)|(?:con|en) (?:el|la|su|tu|cada) (?:pago|transferencia|devolución)|como referencia|en el concepto|para cualquier (?:consulta|pregunta)|la próxima vez|en el futuro|en adelante|en el asunto|en (?:el paquete|la transferencia|el formulario|la etiqueta)|cuando (?:llame|pague|escriba)|(?:otro|otra|nuevo|nueva|correcto|correcta|completo|completa|segundo) <1> (?:n[úu]mero|dirección|iban|código|correo)|(?:n[úu]mero|dirección|iban|correo) <4> (?:correcto|correcta|diferente|distinto|completo|completa)|cambiado|comprueb\\p{L}*|verifi\\p{L}*|de nuevo|otra vez|nuevamente'),
    }
  })(),
  // ── Italian ──
  ((): Words => {
    const no = String.raw`(?:numeri|numero|n[°.º]?\.?|codice|riferimento)`
    return {
      nouns: {
        order: `${no} (?:d['’]|dell['’]|di |del suo |del tuo )?(?:ordine|ordinazione)`, invoice: `${no} (?:di|della|della sua) fattura`, customer: `${no} cliente`, contract: `${no} (?:di|del|della) (?:contratto|polizza)`, booking: `${no} (?:di|della) prenotazione`, parcel: `${no} (?:di|della) (?:spedizione|tracciamento|tracking)|${no} del pacco`, device: `${no} di serie|imei|matricola`,
        ticket: `${no} (?:di|del|della) (?:pratica|ticket|caso|segnalazione)`, phone: `${no} di (?:telefono|cellulare)|recapito telefonico`, account: 'iban|coordinate bancarie', mail: 'indirizzo (?:e-?mail|di posta elettronica|mail)|sua e-?mail',
      },
      asks: [
        '(?:invii|indichi|fornisca|comunichi|dica|mandi|dia|invia|indica|comunica|manda)(?:ci|mi)?', '(?:ci|mi) (?:invii|indichi|fornisca|comunichi|dica|mandi|dia)', '(?:potrebbe|può|potresti|puoi|dispiacerebbe) <2> (?:inviar|indicar|fornir|comunicar|dir|mandar|dar)(?:ci|mi|e)', '(?:abbiamo|ho|avremmo) <2> bisogno', '(?:ci|mi) (?:serve|servirebbe|manca|occorre)',
        "qual è", '(?:la preghiamo|si prega|preghiamo) <3> (?:inviar|indicar|fornir|comunicar)\\p{L}*',
      ],
      not: re("(?:il|la|al|alla) (?:cliente|mittente|fornitore)|nella causale|(?:con|nel|al) (?:il |la |suo |tuo )?(?:pagamento|bonifico|reso)|come riferimento|per (?:qualsiasi|ogni) (?:domanda|richiesta)|la prossima volta|in futuro|nell['’]oggetto|sul (?:pacco|modulo|bonifico)|quando (?:chiama|paga|scrive)|(?:altro|altra|un['’]altra|nuovo|nuova|corretto|corretta|giusto|giusta|completo|completa) <1> (?:numero|indirizzo|iban|codice)|(?:numero|indirizzo|iban|codice) <4> (?:corretto|corretta|giusto|diverso|diversa|completo)|cambiat\\p{L}*|verific\\p{L}*|controll\\p{L}*|di nuovo|ancora una volta|nuovamente"),
    }
  })(),
  // ── Dutch ──
  ((): Words => {
    const no = String.raw`-?(?:nummers?|nr\.?|code)`
    return {
      nouns: {
        order: `(?:bestel|order|bestellings)${no}|nummer van (?:uw|je|de) bestelling`, invoice: `factuur${no}`, customer: `(?:klant(?:en)?|lidmaatschaps)${no}`, contract: `(?:contract|polis)${no}`, booking: `(?:boekings|reserverings)${no}`, parcel: `(?:track(?:ing)?|zendings?|pakket|volg)${no}|track-? ?(?:en|&)-? ?trace-?(?:code|nummer)?`, device: `serie${no}|imei`, ticket: `(?:dossier|ticket|zaak)${no}`,
        phone: `(?:telefoon|mobiele?|gsm)[- ]?(?:nummer|nr\\.?)|nummer waarop <4> bereiken`, account: 'iban|rekeningnummer|bankgegevens', mail: 'e-?mail-?adres|mailadres',
      },
      asks: ['(?:stuur|geef|vertel|noem|mail|stuurt|geeft|laat) (?:u )?(?:ons|mij|me)', '(?:kunt|kun|kan|zou|wilt|wil) (?:u|je|jij)', '(?:we|wij|ik) (?:missen|mis)', '(?:wat|welk) is', '(?:graag|gelieve)', '(?:mogen|mag) (?:we|wij|ik)'],
      asksBehind: ['<4> (?:nodig|doorgeven|door te geven|sturen|toesturen|geven|laten weten|ontvangen|vermelden)'],
      not: re('de (?:klant|afzender|leverancier)|bij (?:uw|je|elke|de) (?:betaling|overschrijving|retourzending)|bij vragen|als referentie|als betalingskenmerk|bij de hand|volgende keer|in de toekomst|voortaan|in het onderwerp|op (?:het pakket|het formulier|het etiket|de doos)|bij (?:de )?betaling|(?:als|wanneer) u <3> (?:belt|betaalt|schrijft)|(?:ander|andere|nieuw|nieuwe|juiste?|correcte?|volledige?|tweede) <1> (?:\\p{L}*nummer|iban|\\p{L}*adres|code)|gewijzigd|klopt|controleer\\p{L}*|opnieuw|nogmaals|nog een keer'),
    }
  })(),
  // ── Portuguese ──
  ((): Words => {
    const no = String.raw`(?:n[úu]meros?|n[º°.]?\.?|referência|código)`
    return {
      nouns: {
        order: `${no} (?:do|da|de|do seu|da sua) (?:pedido|encomenda)`, invoice: `${no} (?:da|de|da sua) (?:fatura|factura|nota fiscal)`, customer: `${no} de (?:cliente|sócio)`, contract: `${no} (?:do|de|da) (?:contrato|apólice)`, booking: `${no} (?:da|de) reserva`, parcel: `${no} de (?:rastreio|rastreamento|seguimento|envio)`, device: `${no} de série|imei`,
        ticket: `${no} (?:do|de) (?:processo|caso|chamado|protocolo|ticket)`, phone: `${no} de (?:telefone|telemóvel|celular|contacto|contato)`, account: 'iban|dados bancários|conta bancária', mail: 'endereço de e-?mail|seu e-?mail|correio (?:eletrónico|eletrônico)',
      },
      asks: [
        '(?:envie|indique|informe|diga|forneça|mande|envia|indica|diz)(?:-nos|-me)?', '(?:nos|me) (?:envie|indique|informe|diga|forneça|mande|envia|passe)', '(?:poderia|pode|poderias|podes|podia) <2> (?:enviar|indicar|informar|dizer|fornecer|mandar|passar)(?:-nos|-me)?', '(?:precisamos|preciso|necessitamos|necessito)', 'qual (?:é|e)', '(?:falta|falta-nos)',
      ],
      not: re('(?:o|a|ao|à) (?:cliente|remetente|fornecedor)|(?:com|no|na) (?:o |a |seu |sua |cada )?(?:pagamento|transferência|devolução)|como referência|na descrição|para qualquer (?:dúvida|questão)|da próxima vez|no futuro|no assunto|(?:no pacote|no formulário|na etiqueta|na transferência)|quando (?:ligar|pagar|escrever)|(?:outro|outra|novo|nova|correto|correta|correcto|certo|completo|completa|segundo) <1> (?:n[úu]mero|endereço|iban|código|e-?mail)|(?:n[úu]mero|endereço|iban|e-?mail) <4> (?:correto|correta|correcto|certo|diferente|completo)|mudou|verifi\\p{L}*|confira|de novo|novamente|outra vez'),
    }
  })(),
  // ── Polish ──
  ((): Words => {
    const no = String.raw`(?:numer\p{L}{0,3}|nr\.?|kod\p{L}{0,2})`
    return {
      nouns: {
        order: `${no} (?:\\p{L}{3,7} )?zamówieni\\p{L}+`, invoice: `${no} (?:\\p{L}{3,7} )?faktur\\p{L}*`, customer: `${no} klienta`, contract: `${no} (?:umow\\p{L}+|polis\\p{L}+)`, booking: `${no} rezerwacji`, parcel: `${no} (?:przesyłki|paczki|śledzenia)`, device: `${no} seryjn\\p{L}+|imei`, ticket: `${no} (?:sprawy|zgłoszenia)`, phone: `${no} telefonu|${no} kontaktow\\p{L}+`,
        account: 'iban|numer\\p{L}* konta|numer\\p{L}* rachunku|dane bankowe', mail: 'adres\\p{L}* e-?mail\\p{L}*|adres\\p{L}* mailow\\p{L}+',
      },
      asks: ['(?:prosimy|proszę) o (?:podanie|przesłanie|wskazanie)', '(?:prosimy|proszę) <2> (?:podać|przesłać|wysłać|wskazać|napisać)', '(?:podaj|prześlij|wyślij|napisz)(?: nam| mi)?', '(?:czy )?(?:może|mógłby|mogłaby|możesz|mógłbyś|mogłabyś) <3> (?:podać|przesłać|wysłać|napisać)', '(?:potrzebujemy|potrzebuję|potrzebny (?:jest|nam|mi)|brakuje (?:nam|mi))', 'jaki (?:jest|ma)'],
      not: re('(?:klient|klientka|klientowi|nadawca|dostawca)|przy (?:płatności|przelewie|wpłacie|zwrocie|każdym \\p{L}+|każdej \\p{L}+)|jako (?:referencj\\p{L}+|tytuł\\p{L}*)|w razie pytań|pod ręką|następnym razem|w przyszłości|w (?:temacie|tytule)|na (?:paczce|formularzu|etykiecie)|(?:inny|innego|nowy|nowego|poprawny|poprawnego|właściwy|właściwego|prawidłowy|prawidłowego|pełny|pełnego|drugi|drugiego) <1> (?:numer\\p{L}*|adres\\p{L}*|iban|kod\\p{L}*)|zmienił\\p{L}*|sprawdz\\p{L}*|sprawdź|ponownie|jeszcze raz'),
    }
  })(),
]

/** So many words stand between "send us" and "order number" at most: "your name, your address and the order number". */
const BETWEEN = '<10>'

export const ASKS_IN: readonly AskingWords[] = LANGUAGES.map(({ nouns, asks, asksBehind = [], not }) => {
  const any = `(?:${Object.values(nouns).join('|')})`
  return {
    nouns: Object.entries(nouns).map(([kind, words]) => [kind as AskedFor, re(`(?:${words})`)] as const),
    asks: [...asks.map((one) => re(`(?:${one}) ${BETWEEN} ${any}`)), ...asksBehind.map((one) => re(`${any} ${one}`))],
    not,
  }
})
