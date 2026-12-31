/**
 * 200 entries as agents and programs write them, each with the kind that a person has given it (REM-3, #2167): the nine usual ones, `warranty`, which is a
 * kind of this area alone, and null, where none fits. English, German, French, and Spanish. `scripts/memory-kinds-measure.ts` asks a real model.
 */
import type { MemoryRules } from '../index.ts'
import { NO_KIND_RULE, USUAL_KINDS } from '../owners.ts'

export const KINDS_OF_SET: Pick<MemoryRules, 'usualKinds' | 'kinds' | 'ofKind'> = { ...USUAL_KINDS, kinds: ['warranty'], ofKind: { warranty: { ...NO_KIND_RULE, words: ['warranty', 'guarantee', 'Garantie'] } } }

const OF_KIND: Record<string, readonly string[]> = {
  person: [
    'Runs the purchasing department at Harbour Mills.', 'Is the managing director and owns half of the company.', 'Works in the night shift and answers before nine in the evening.', 'Has been the head of the warehouse since spring.',
    'Speaks Dutch and a little German.', 'Is deaf and uses a relay service for calls.', 'Used to work for the forwarding agent before.', 'Prefers the name Sam; the passport says Samuela.',
    'Leitet den Einkauf und entscheidet bis 5.000 Euro allein.', 'Ist seit März die neue Buchhalterin.', 'Hat zwei Kinder und arbeitet halbtags.', 'Ist der Bruder der Geschäftsführerin.', 'Spricht am liebsten Polnisch, versteht aber Deutsch.', 'Ist Meister in der Schlosserei.',
    'Est responsable de la logistique à Lyon.', 'Elle remplace le directeur pendant son congé.', 'Il est comptable et travaille à mi-temps.',
    'Es la jefa del taller y lleva veinte años en la empresa.', 'Trabaja como enfermero en el turno de noche.', 'Es nueva en el departamento de compras.',
  ],
  preference: [
    'Prefers letters on paper to mails.', 'Wants to be called in the morning only.', 'Does not want any advertising.', 'Likes short answers without greetings.',
    'Would rather get one invoice a month than one for each order.', 'Wants the parcel to be left with the neighbour.', 'Does not like it when somebody calls twice on the same day.', 'Favours grey over black for every new device.',
    'Möchte Rechnungen nur per Post bekommen.', 'Will keine Anrufe am Freitag.', 'Mag es, geduzt zu werden.', 'Wünscht sich die Lieferung lieber am Nachmittag.', 'Will Angebote immer mit Bildern sehen.', 'Bevorzugt recycelte Verpackung.',
    'Préfère être contacté par courriel.', 'Ne souhaite pas recevoir de publicité.', 'Aime mieux les livraisons le matin.',
    'Prefiere que le hablen en español.', 'No quiere llamadas durante la comida.', 'Le gusta recibir las facturas agrupadas.',
  ],
  decision: [
    'We decided to repair the pump and not to replace it.', 'The board has chosen the second offer.', 'It was settled that the pilot goes on until summer.', 'They have decided against the extended service.',
    'Management approved the move to the new system.', 'The refund was turned down after the second review.', 'Both sides chose to end the project.', 'The committee has voted for the larger hall.',
    'Es wurde entschieden, die alte Anlage weiter zu nutzen.', 'Der Vorstand hat den Umzug abgelehnt.', 'Wir haben beschlossen, zuerst Halle zwei umzustellen.', 'Die Kulanz wurde einmalig genehmigt.', 'Man hat sich für das kleinere Paket entschieden.', 'Die Kündigung wurde zurückgenommen.',
    'La direction a décidé de garder le fournisseur actuel.', 'Il a été décidé de reporter le lancement.', 'Le comité a retenu la troisième proposition.',
    'Se decidió cambiar de proveedor.', 'La junta aprobó la compra de dos camiones.', 'Han resuelto no ampliar el pedido.',
  ],
  date: [
    'The contract ends on 30 June 2027.', 'The office is closed from 24 December to 2 January.', 'The next audit is on 14 March.', 'Moves to the new building in the second week of May.',
    'The trial runs out on Friday.', 'Is on holiday until the 18th.', 'The inspection takes place every year in September.', 'The delivery has to be there before 1 April.',
    'Der Vertrag läuft am 31. Dezember 2027 aus.', 'Betriebsferien vom 2. bis 20. August.', 'Der nächste Termin ist am 9. Februar um 14 Uhr.', 'Die Frist für den Widerspruch endet in zwei Wochen.', 'Das Audit findet im Oktober statt.', 'Ab dem 1. März gilt die neue Anschrift.',
    'La réunion a lieu le 12 avril à dix heures.', "Le contrat prend fin le 30 septembre.", "Le magasin est fermé jusqu'au 15 août.",
    'La auditoría será el 3 de noviembre.', 'El plazo termina el viernes.', 'La mudanza está prevista para mediados de junio.',
  ],
  product: [
    'Has three label printers of the type LP-40.', 'Uses the accounting module and the mobile app.', 'Bought a cargo bike in autumn.', 'Runs version 7 of the planning software on two servers.',
    'Owns the large press with the second table.', 'Has the premium plan with 40 seats.', 'Ordered twelve chairs with armrests.', 'Their fleet has nine electric vans.',
    'Nutzt zwei Kaffeemaschinen der Reihe K 300.', 'Hat das Paket Komfort mit 15 Lizenzen.', 'Im Lager stehen vier Hubwagen von uns.', 'Setzt die Waage mit Etikettendrucker ein.', 'Hat im Mai einen gebrauchten Stapler gekauft.', 'Betreibt drei Ladestationen im Hof.',
    'Possède deux imprimantes de la série M.', "Utilise le module de paie depuis l'an dernier.", 'A acheté six tables pliantes.',
    'Tiene cinco cajas registradoras del modelo C2.', 'Usa la versión básica del programa de rutas.', 'Compró una máquina de coser industrial.',
  ],
  process: [
    'Orders go to the site first and are checked there, then the head office releases them.', 'Every invoice needs an order number before it can be booked.', 'Returns are first photographed, then packed, then collected.', 'New users are set up by their own IT within two days.',
    'Before each visit the guard at gate two has to be told the number plate.', 'Complaints are opened in their portal and closed by us after the reply.', 'The driver calls half an hour before he arrives, and somebody opens the ramp.', 'Quotes above 10,000 go through two signatures.',
    'Bestellungen werden erst vom Werk geprüft und dann vom Einkauf freigegeben.', 'Rechnungen gehen immer zuerst an die Prüfstelle.', 'Vor jeder Lieferung muss das Zeitfenster im Portal gebucht werden.', 'Neue Geräte werden zuerst inventarisiert und danach verteilt.', 'Reklamationen laufen über das Formular im Intranet.', 'Der Zählerstand wird jeden Monat gemeldet und dann abgerechnet.',
    "Chaque commande est d'abord validée par le siège, puis envoyée.", 'Les retours passent par le quai numéro trois après contrôle.', "Pour entrer, il faut s'inscrire à l'accueil puis attendre un accompagnateur.",
    'Primero se confirma el pedido por teléfono y luego se envía.', 'Cada factura se revisa dos veces antes de pagarse.', 'Las devoluciones se registran en el portal y después se recogen.',
  ],
  agreement: [
    'Pays within 45 days instead of 30.', 'Gets 7 percent off spare parts.', 'Both sides agreed on a fixed price of 4,200 a month.', 'Support answers within four hours, as signed in the frame contract.',
    'Shipping is free from 500 on, as agreed.', 'The yearly volume of 2,000 units brings a bonus of 3 percent.', 'Agreed: no cancellation fee in the first year.', 'They may pay in three parts without interest.',
    'Es gilt ein Rabatt von 12 Prozent auf alle Ersatzteile.', 'Vereinbart ist ein Zahlungsziel von 60 Tagen.', 'Laut Rahmenvertrag kostet die Stunde 95 Euro.', 'Die Lieferung ist ab 300 Euro frei, so ist es vereinbart.', 'Skonto von 2 Prozent bei Zahlung in zehn Tagen.', 'Beide Seiten können mit drei Monaten Frist kündigen.',
    'Une remise de 5 % est accordée sur chaque commande.', 'Le paiement se fait à 60 jours, selon le contrat.', 'Le tarif est fixe pour deux ans, comme convenu.',
    'Se acordó un descuento del 8 por ciento.', 'El precio por hora es de 70 euros según el contrato.', 'Pagan a 90 días, como se pactó.',
  ],
  contact: [
    'For questions about invoices ask the accounts team, extension 214.', 'The keys are with the caretaker in house B.', 'Outside office hours the stand-by desk answers.', 'Technical questions go to the plant office, not to the shop.',
    'Reach the site manager over the radio channel four.', 'The person to talk to about contracts sits in Building 7, second floor.', 'Mails about orders go to the shared mailbox of purchasing.', 'In an emergency call the gate, not the switchboard.',
    'Ansprechpartner für Rechnungen ist die Buchhaltung, Durchwahl 31.', 'Bei Störungen den Bereitschaftsdienst anrufen.', 'Technische Fragen bitte an die Werkstatt richten.', 'Der Schlüssel liegt beim Hausmeister in Haus C.', 'Zuständig für Verträge ist die Rechtsabteilung in Zimmer 12.', 'Den Lagerleiter erreicht man am besten über das Funkgerät.',
    "Pour les factures, s'adresser au service comptable, poste 18.", "En cas d'urgence, appeler le gardien.", 'Les questions techniques vont au bureau des méthodes.',
    'Para pedidos, escribir al buzón común de compras.', 'Las llaves las tiene el conserje del edificio A.', 'En caso de avería, llamar al servicio de guardia.',
  ],
  problem: [
    'The door of the oven does not close any more.', 'Two parcels were lost on the way in one month.', 'Complained that nobody called back.', 'The app stops when more than ten orders are open.',
    'Received the wrong size three times.', 'The heating in hall two fails when it is below zero.', 'The invoice had a wrong address again.', 'The scanner reads every second label only.',
    'Die Pumpe verliert Öl.', 'Hat sich über die langen Wartezeiten beschwert.', 'Die Anmeldung schlägt seit dem Update fehl.', 'Zwei Paletten kamen beschädigt an.', 'Der Drucker zieht das Papier schief ein.', 'Die Lieferung war zum dritten Mal unvollständig.',
    "L'écran reste noir après le démarrage.", 'Le colis est arrivé ouvert et abîmé.', "Se plaint de n'avoir reçu aucune réponse.",
    'La máquina se para cada dos horas.', 'El pedido llegó incompleto por segunda vez.', 'Se quejó de que el portal va muy lento.',
  ],
  warranty: [
    'The warranty for the press was made two years longer.', 'Repairs under warranty go to the service centre alone.', 'Opened the housing, so the warranty is void.', 'The seller gives a guarantee of ten years on the frame.', 'The warranty covers the motor but no wearing parts.',
    'Die Garantie für den Stapler gilt noch achtzehn Monate.', 'Ohne Wartungsheft verfällt die Garantie.', 'Die Garantie wurde auf das Ersatzgerät übertragen.', 'Die Garantie deckt auch die Anfahrt.', 'Eine Garantie auf Akkus gibt es nicht.',
  ],
  none: [
    'ok', '42', 'Was here.', 'See above.', 'Test, please ignore.', 'Siehe oben.', 'Nichts weiter.', 'Rien à signaler.', 'Sin comentarios.', '—',
  ],
}

export const SET: ReadonlyArray<{ text: string; kind: string | null }> = Object.entries(OF_KIND).flatMap(([kind, texts]) => texts.map((text) => ({ text, kind: kind === 'none' ? null : kind })))
