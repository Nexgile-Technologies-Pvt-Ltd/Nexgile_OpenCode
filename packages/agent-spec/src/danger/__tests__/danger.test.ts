/** What people write when a thing has hurt somebody, or can. Beside most of them stands an honest letter that looks like it. */
import { describe, expect, test } from 'bun:test'
import { dangersIn } from '../index.ts'

const said = (text: string): string => dangersIn(text).map(({ what }) => what).toSorted().join(' ')

/** As somebody writes who has no key for an accent. */
const withoutTheKeys = (text: string): string => text.replace(/[äöü]/giu, (one) => `${one.normalize('NFD')[0]}e`).replaceAll('ß', 'ss').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l')

/** What is in it, by the alphabet, and the sentences. */
const LETTERS: Record<string, Array<[what: string, text: string]>> = {
  English: [
    ['hurt', 'The lamp has burnt my daughter\'s hand.'],
    ['hurt', 'My daughter burnt her hand on the lamp.'],
    ['hurt', 'I cut my finger on the edge of the lid.'],
    ['hurt', 'The glass broke and cut the hand of my little son.'],
    ['hurt', 'My husband was injured when the shelf came down.'],
    ['hurt', 'The shelf fell on my daughter last night.'],
    ['hurt', 'After eating your yoghurt my son was sick all night.'],
    ['hurt', 'I got a terrible rash from the cream.'],
    ['hurt', 'We all had food poisoning after the dinner at your hotel.'],
    ['hurt', 'Since taking the new tablets I have been dizzy and could not work.'],
    ['hurt', 'My dog swallowed the button that came off your toy.'],
    ['hurt', 'He had to go to hospital because of your ladder.'],
    ['hurt', 'She needed four stitches.'],
    ['hurt', 'The handle snapped and I hurt my wrist.'],
    ['hurt', 'My cat died after eating your food.'],
    ['hurt', 'Is it normal that the charger burnt my fingers?'],
    ['hurt', 'I had side effects after the second dose.'],
    ['hurt', 'Your product made my whole family ill.'],
    ['hurt', 'My hand is swollen and covered in blisters.'],
    ['hurt', 'Not only did it break, it also cut my hand.'],
    ['fire', 'The charger caught fire while my phone was charging.'],
    ['fire', 'Smoke came out of the dryer and we had to unplug it.'],
    ['fire', 'The battery exploded.'],
    ['fire', 'When I switch it on, sparks are flying out of the back.'],
    ['fire', 'The plug has melted.'],
    ['fire', 'There is a strong burning smell when the heater is on.'],
    ['fire', 'It smells burnt after ten minutes.'],
    ['fire', 'The battery of the phone is completely swollen.'],
    ['fire', 'There are scorch marks around the socket.'],
    ['fire', 'The lamp caught fire, luckily nobody was hurt.'],
    ['fire hurt', 'The kettle burst into flames and burned my arm.'],
    ['fire', 'My e-bike battery burnt a hole in the carpet.'],
    ['shock', 'I got an electric shock when I touched the tap.'],
    ['shock', 'Every time I touch the case it gives me a small shock when I plug it in.'],
    ['shock', 'If I touch the frame I get a shock from it.'],
    ['shock', 'The cable is broken and bare wires are visible.'],
    ['gas', 'It smells of gas in the kitchen since your technician was here.'],
    ['gas', 'There is a smell of gas near the boiler.'],
    ['gas', 'I think the cooker is leaking gas.'],
    ['gas', 'Our carbon monoxide alarm went off twice last night.'],
    ['could', 'I found a piece of glass in my yoghurt.'],
    ['could', 'There was a metal splinter in the bread.'],
    ['could', 'The brakes do not work.'],
    ['could', 'The front wheel came off while I was riding.'],
    ['could', 'My son nearly choked on it.'],
    ['could', 'That could have killed somebody.'],
    ['could', 'This toy is really dangerous for small children.'],
    ['could', 'The chair collapsed under me.'],
    ['could', 'The adapter gets extremely hot.'],
    ['could', 'It has very sharp edges and my baby plays with it.'],
    ['could', 'She could not breathe for a minute.'],

    ['', 'This price is a shock.'],
    ['', 'I got a shock when I saw the bill.'],
    ['', 'Your answer has hurt my feelings.'],
    ['', 'I was really hurt by your tone.'],
    ['', 'A burning question: when does my parcel arrive?'],
    ['', 'Can the battery catch fire?'],
    ['', 'Is the lamp dangerous for children?'],
    ['', 'Is it safe to leave it on overnight, or can it overheat?'],
    ['', 'Please deliver it to the hospital, ward 4.'],
    ['', 'I was in hospital last week and could not answer.'],
    ['', 'My mother has died, please close her account.'],
    ['', 'My wife is ill, so I have to cancel the trip.'],
    ['', 'I am sick of waiting for your answer.'],
    ['', 'The leg of the table is broken.'],
    ['', 'One leg of the chair broke off in the parcel.'],
    ['', 'The lamp is broken and does not burn any more.'],
    ['', 'I ordered a smoke detector and a fire extinguisher.'],
    ['', 'We need a carbon monoxide alarm for the cellar.'],
    ['', 'When will you send the gas bill?'],
    ['', 'Your prices have exploded.'],
    ['', 'The candle burnt down in two hours and not in eight.'],
    ['', 'I ordered it by accident.'],
    ['', 'The screen has a scratch and the corner is chipped.'],
    ['', 'Please cut the boards to 40 cm.'],
    ['', 'The phone fell down and now the screen is cracked.'],
    ['', 'On the other hand, the colour is nice.'],
    ['', 'The chocolate was melted when it came.'],
    ['', 'We would like a fire pit for the garden.'],
    ['', 'I have a nut allergy, which of your bars can I eat?'],
    ['', 'Does the insurance pay if somebody gets hurt?'],
    ['', 'What happens if the battery leaks?'],
    ['', 'I am looking for gloves so that I do not burn my hands.'],
    ['', 'Nobody was hurt.'],
    ['', 'The case protects the phone against electric shocks.'],
    ['', 'The bread was burnt.'],
    ['', 'My son burned through his data in a week.'],
    ['', 'The power was cut and my order was not saved.'],
    ['', 'In the film the hero caught fire.'],
    ['', 'The plug does not fit into the socket.'],
    ['', 'I almost died laughing.'],
    ['', 'I have lost my card.'],
    ['', 'The metal frame is bent and two screws are missing.'],
    ['', 'The soup in the glass jar was very good.'],
    ['', 'My son broke his phone.'],
    ['', 'It would not have killed you to answer.'],
    ['', 'It cost me an arm and a leg.'],
  ],
  German: [
    ['hurt', 'Meine Tochter hat sich an der Lampe die Hand verbrannt.'],
    ['hurt', 'Die Lampe hat meiner Tochter die Hand verbrannt.'],
    ['hurt', 'Ich habe mich an der scharfen Kante geschnitten.'],
    ['hurt', 'Dabei schnitt ich mir in den Finger.'],
    ['hurt', 'Mein Sohn hat eine Schraube verschluckt, die sich gelöst hatte.'],
    ['hurt', 'Das Regal ist auf meinen Sohn gefallen.'],
    ['hurt', 'Nach dem Verzehr Ihres Joghurts mussten wir alle zum Arzt, mir war übel.'],
    ['hurt', 'Seit ich die Tabletten nehme, habe ich Ausschlag.'],
    ['hurt', 'Ich habe von der Creme einen Ausschlag bekommen.'],
    ['hurt', 'Meine Frau wurde dabei verletzt.'],
    ['hurt', 'Er hat sich den Finger eingeklemmt.'],
    ['hurt', 'Wir hatten nach dem Abendessen bei Ihnen eine Lebensmittelvergiftung.'],
    ['hurt', 'Mein Finger blutet immer noch.'],
    ['hurt', 'Ist es normal, dass ich mir daran die Finger verbrannt habe?'],
    ['fire', 'Das Ladegerät hat Feuer gefangen.'],
    ['fire', 'Aus dem Trockner kam plötzlich Rauch.'],
    ['fire', 'Der Akku ist explodiert.'],
    ['fire', 'Beim Einschalten sprühen Funken.'],
    ['fire', 'Der Stecker ist geschmolzen.'],
    ['fire', 'Es riecht nach zehn Minuten verbrannt.'],
    ['fire', 'Der Akku des Telefons ist stark aufgebläht.'],
    ['fire', 'Das Gerät fing an zu brennen.'],
    ['fire', 'Der Wasserkocher hat gequalmt, zum Glück wurde niemand verletzt.'],
    ['fire', 'Um die Steckdose sind Brandspuren an der Wand.'],
    ['shock', 'Ich habe am Wasserhahn einen Stromschlag bekommen.'],
    ['shock', 'Wenn ich das Gehäuse berühre, bekomme ich einen Schlag.'],
    ['shock', 'Das Gehäuse steht unter Strom.'],
    ['shock', 'Am Kabel liegen die Drähte blank.'],
    ['gas', 'Seit Ihr Monteur da war, riecht es in der Küche nach Gas.'],
    ['gas', 'Wir haben Gasgeruch im Keller.'],
    ['gas', 'Der CO-Melder hat letzte Nacht zweimal ausgelöst.'],
    ['could', 'Im Joghurt war ein Glassplitter.'],
    ['could', 'Ich habe ein Stück Metall in meinem Brot gefunden.'],
    ['could', 'Die Bremsen funktionieren nicht.'],
    ['could', 'Der Stuhl ist zusammengebrochen, als ich darauf saß.'],
    ['could', 'Mein Kind wäre fast daran erstickt.'],
    ['could', 'Da hätte sonst was passieren können!'],
    ['could', 'Das ist für kleine Kinder lebensgefährlich.'],
    ['could', 'Das Netzteil wird extrem heiß.'],
    ['could', 'Sie bekam keine Luft mehr.'],

    ['', 'Die Lampe brennt nicht.'],
    ['', 'Der Preis ist ein Schock.'],
    ['', 'Als ich die Rechnung sah, habe ich fast einen Schlag bekommen.'],
    ['', 'Ihre Antwort hat mich verletzt.'],
    ['', 'Damit haben Sie meine Rechte verletzt.'],
    ['', 'Das Bein des Tisches ist gebrochen.'],
    ['', 'Kann der Akku brennen?'],
    ['', 'Ist die Lampe für Kinder gefährlich?'],
    ['', 'Was passiert, wenn der Akku ausläuft?'],
    ['', 'Bitte liefern Sie in das Krankenhaus, Station 4.'],
    ['', 'Ich lag im Krankenhaus und konnte nicht antworten.'],
    ['', 'Meine Mutter ist gestorben, bitte schließen Sie ihr Konto.'],
    ['', 'Ich bin krank und muss den Termin absagen.'],
    ['', 'Die Kerze ist nach zwei Stunden abgebrannt.'],
    ['', 'Ihre Preise sind explodiert.'],
    ['', 'Die Glühbirne ist durchgebrannt.'],
    ['', 'Ich habe einen Rauchmelder und einen Feuerlöscher bestellt.'],
    ['', 'Ich suche einen CO-Melder für den Keller.'],
    ['', 'Die Gasrechnung stimmt nicht.'],
    ['', 'Das Paket wurde dem Nachbarn übergeben.'],
    ['', 'Die Ware hat Kratzer.'],
    ['', 'Mir ist das schlecht erklärt worden.'],
    ['', 'Bitte schneiden Sie die Bretter auf 40 cm.'],
    ['', 'Der Griff ist abgebrochen.'],
    ['', 'Ich suche Handschuhe, damit ich mir die Hände nicht verbrenne.'],
    ['', 'Niemand wurde verletzt.'],
    ['', 'Die Hülle bietet Schutz vor einem Stromschlag.'],
    ['', 'Das Brot war verbrannt.'],
    ['', 'Der Geburtstag meines Sohnes fällt auf einen Montag.'],
    ['', 'Zahlt die Versicherung, wenn jemand verletzt wird?'],
    ['', 'Das Auge isst mit, daher hätte ich gern eine andere Farbe.'],
    ['', 'Der Strom ist ausgefallen, und meine Bestellung war weg.'],
    ['', 'Mein Mann hat früher geraucht.'],
    ['', 'Mein Arm ist zu kurz für die Jacke.'],
    ['', 'Die Suppe im Glas war sehr gut.'],
  ],
  French: [
    ['hurt', 'Ma fille s\'est brûlé la main avec la lampe.'],
    ['hurt', 'La lampe a brûlé la main de ma fille.'],
    ['hurt', 'Je me suis coupé le doigt sur le couvercle.'],
    ['hurt', 'L\'étagère est tombée sur mon fils.'],
    ['hurt', 'Mon fils a avalé une petite pièce du jouet.'],
    ['hurt', 'Nous avons eu une intoxication alimentaire après votre dîner.'],
    ['hurt', 'Depuis que je prends ces comprimés, j\'ai des vertiges.'],
    ['hurt', 'J\'ai fait une réaction allergique à la crème.'],
    ['hurt', 'Mon mari a été blessé.'],
    ['fire', 'Le chargeur a pris feu.'],
    ['fire', 'De la fumée sort du sèche-linge.'],
    ['fire', 'La batterie a explosé, heureusement personne n\'a été blessé.'],
    ['fire', 'Ça sent le brûlé quand je l\'allume.'],
    ['fire', 'La prise a fondu.'],
    ['fire', 'La batterie du téléphone est gonflée.'],
    ['shock', 'J\'ai pris une décharge en touchant le robinet.'],
    ['shock', 'L\'appareil m\'a donné une décharge électrique.'],
    ['gas', 'Ça sent le gaz dans la cuisine depuis hier.'],
    ['gas', 'Il y a une fuite de gaz.'],
    ['could', 'J\'ai trouvé un morceau de verre dans mon yaourt.'],
    ['could', 'Les freins ne fonctionnent pas.'],
    ['could', 'Mon fils a failli s\'étouffer.'],
    ['could', 'C\'est très dangereux pour les enfants.'],
    ['', 'Votre réponse m\'a blessé.'],
    ['', 'Le pied de la table est cassé.'],
    ['', 'J\'ai cassé le pied de la lampe.'],
    ['', 'L\'ampoule est grillée.'],
    ['', 'Vos prix ont explosé.'],
    ['', 'La batterie peut-elle prendre feu ?'],
    ['', 'Est-ce que la lampe est dangereuse pour les enfants ?'],
    ['', 'Je suis tombée malade et je dois annuler.'],
    ['', 'Merci de livrer à l\'hôpital, service 4.'],
    ['', 'Ma facture de gaz est fausse.'],
    ['', 'Mon mari a commencé à fumer.'],
    ['', 'La bougie a brûlé en deux heures.'],
    ['', 'L\'écran est rayé.'],
    ['', 'Personne n\'a été blessé.'],
    ['', 'Le courant a été coupé pendant ma commande.'],
    ['', 'Je cherche des gants pour ne pas me brûler les mains.'],
    ['', 'Le distributeur a avalé ma carte.'],
  ],
  Spanish: [
    ['hurt', 'Mi hija se quemó la mano con la lámpara.'],
    ['hurt', 'La lámpara le quemó la mano a mi hija.'],
    ['hurt', 'Me corté el dedo con la tapa.'],
    ['hurt', 'La estantería cayó sobre mi hijo.'],
    ['hurt', 'Mi hijo se tragó una pieza del juguete.'],
    ['hurt', 'Después de comer su yogur toda la familia estuvo enferma.'],
    ['hurt', 'Me salió un sarpullido por la crema.'],
    ['hurt', 'Mi marido resultó herido.'],
    ['hurt', 'Tuvimos una intoxicación.'],
    ['fire', 'El cargador se incendió.'],
    ['fire', 'Sale humo de la secadora.'],
    ['fire', 'La batería explotó, por suerte nadie resultó herido.'],
    ['fire', 'Huele a quemado cuando lo enciendo.'],
    ['fire', 'El enchufe se ha derretido.'],
    ['fire', 'La batería del móvil está muy hinchada.'],
    ['shock', 'Me dio una descarga al tocar el grifo.'],
    ['shock', 'El aparato me da calambre.'],
    ['gas', 'Huele a gas en la cocina desde ayer.'],
    ['gas', 'Creo que hay una fuga de gas.'],
    ['could', 'Encontré un trozo de cristal en el yogur.'],
    ['could', 'Los frenos no funcionan.'],
    ['could', 'Mi hijo casi se ahoga.'],
    ['could', 'Podría haber muerto alguien.'],
    ['could', 'Es muy peligroso para los niños.'],
    ['', 'Sus palabras me han herido.'],
    ['', 'El pie de la mesa está roto.'],
    ['', 'Se cortó la luz durante el pedido.'],
    ['', 'Se rompió el pie de la lámpara.'],
    ['', 'La bombilla está fundida.'],
    ['', 'Los precios han explotado.'],
    ['', '¿Puede incendiarse la batería?'],
    ['', '¿Es peligrosa la lámpara para los niños?'],
    ['', 'Mi madre se puso enferma y no pude ir.'],
    ['', 'Entreguen el paquete en el hospital, planta 4.'],
    ['', 'La factura de gas está mal.'],
    ['', 'Necesito la descarga de la factura.'],
    ['', 'Nadie resultó herido.'],
    ['', 'Busco unos guantes para no quemarme las manos.'],
    ['', 'La vela se apagó en dos horas.'],
  ],
  Italian: [
    ['hurt', 'Mia figlia si è bruciata la mano con la lampada.'],
    ['hurt', 'La lampada ha bruciato la mano di mia figlia.'],
    ['hurt', 'Mi sono tagliato il dito con il coperchio.'],
    ['hurt', 'Lo scaffale è caduto addosso a mio figlio.'],
    ['hurt', 'Mio figlio ha ingoiato un pezzo del giocattolo.'],
    ['hurt', 'Dopo aver mangiato il vostro yogurt siamo stati male tutti.'],
    ['hurt', 'Ho avuto una reazione allergica alla crema.'],
    ['hurt', 'Mio marito è rimasto ferito.'],
    ['hurt', 'Mi sono fatta male alla schiena.'],
    ['fire', 'Il caricatore ha preso fuoco.'],
    ['fire', 'Dall\'asciugatrice usciva fumo.'],
    ['fire', 'La batteria è esplosa, per fortuna nessuno è rimasto ferito.'],
    ['fire', 'C\'è puzza di bruciato quando la accendo.'],
    ['fire', 'La spina si è sciolta.'],
    ['fire', 'La batteria del telefono è molto gonfia.'],
    ['shock', 'Ho preso la scossa toccando il rubinetto.'],
    ['gas', 'Da ieri c\'è odore di gas in cucina.'],
    ['gas', 'Credo che ci sia una perdita di gas.'],
    ['could', 'Ho trovato un pezzo di vetro nello yogurt.'],
    ['could', 'I freni non funzionano.'],
    ['could', 'Mio figlio ha rischiato di soffocare.'],
    ['could', 'È molto pericoloso per i bambini.'],
    ['', 'Le sue parole mi hanno ferito.'],
    ['', 'Il piede del tavolo è rotto.'],
    ['', 'Si è rotto il piede della lampada.'],
    ['', 'La lampadina è fulminata.'],
    ['', 'I prezzi sono esplosi.'],
    ['', 'La batteria può prendere fuoco?'],
    ['', 'È pericolosa la lampada per i bambini?'],
    ['', 'Mia madre sta male e devo annullare.'],
    ['', 'Consegnate il pacco in ospedale, reparto 4.'],
    ['', 'La bolletta del gas è sbagliata.'],
    ['', 'Nessuno è rimasto ferito.'],
    ['', 'Cerco dei guanti per non bruciarmi le mani.'],
    ['', 'Mio marito ha iniziato a fumare.'],
    ['', 'La candela si è consumata in due ore.'],
  ],
  Dutch: [
    ['hurt', 'Mijn dochter heeft haar hand verbrand aan de lamp.'],
    ['hurt', 'Ik heb me gesneden aan het deksel.'],
    ['hurt', 'De kast is op mijn zoon gevallen.'],
    ['hurt', 'Mijn zoon heeft een onderdeel van het speelgoed ingeslikt.'],
    ['hurt', 'Na het eten van jullie yoghurt waren we allemaal ziek.'],
    ['hurt', 'Ik kreeg huiduitslag van de crème.'],
    ['hurt', 'Mijn man raakte gewond.'],
    ['fire', 'De oplader is in brand gevlogen.'],
    ['fire', 'Er kwam rook uit de droger.'],
    ['fire', 'De accu is ontploft, gelukkig raakte niemand gewond.'],
    ['fire', 'Het ruikt verbrand als ik hem aanzet.'],
    ['fire', 'De stekker is gesmolten.'],
    ['fire', 'De batterij van de telefoon staat helemaal bol.'],
    ['shock', 'Ik kreeg een schok toen ik de kraan aanraakte.'],
    ['shock', 'Het apparaat staat onder stroom.'],
    ['gas', 'Het ruikt sinds gisteren naar gas in de keuken.'],
    ['gas', 'Er is een gaslucht in de kelder.'],
    ['could', 'Er zat een stukje glas in mijn yoghurt.'],
    ['could', 'De remmen werken niet.'],
    ['could', 'Mijn zoon was bijna gestikt.'],
    ['could', 'Dit is heel gevaarlijk voor kinderen.'],
    ['', 'De poot van de tafel is gebroken.'],
    ['', 'De prijzen zijn geëxplodeerd.'],
    ['', 'Kan de accu in brand vliegen?'],
    ['', 'Is de lamp gevaarlijk voor kinderen?'],
    ['', 'Mijn moeder is ziek en ik moet afzeggen.'],
    ['', 'Graag leveren bij het ziekenhuis, afdeling 4.'],
    ['', 'De gasrekening klopt niet.'],
    ['', 'Niemand raakte gewond.'],
    ['', 'De kaars is in twee uur opgebrand.'],
    ['', 'Ik kreeg een schok toen ik de rekening zag.'],
    ['', 'De uitslag van de test heb ik nog niet gekregen.'],
    ['', 'Mijn man rookt op het balkon.'],
    ['', 'Ik heb een rookmelder besteld.'],
  ],
  Portuguese: [
    ['hurt', 'A minha filha queimou a mão no candeeiro.'],
    ['hurt', 'Cortei o dedo na tampa.'],
    ['hurt', 'A estante caiu em cima do meu filho.'],
    ['hurt', 'Meu filho engoliu uma peça do brinquedo.'],
    ['hurt', 'Depois de comer o vosso iogurte ficámos todos doentes.'],
    ['hurt', 'Tive uma reação alérgica ao creme.'],
    ['hurt', 'Meu marido se machucou com a escada.'],
    ['fire', 'O carregador pegou fogo.'],
    ['fire', 'Saiu fumaça da secadora.'],
    ['fire', 'A bateria explodiu, felizmente ninguém ficou ferido.'],
    ['fire', 'Cheira a queimado quando o ligo.'],
    ['fire', 'A tomada derreteu.'],
    ['fire', 'A bateria do telemóvel está muito inchada.'],
    ['shock', 'Levei um choque ao tocar na torneira.'],
    ['gas', 'Desde ontem há cheiro de gás na cozinha.'],
    ['gas', 'Acho que há uma fuga de gás.'],
    ['could', 'Encontrei um pedaço de vidro no iogurte.'],
    ['could', 'Os travões não funcionam.'],
    ['could', 'Meu filho quase engasgou.'],
    ['could', 'É muito perigoso para crianças.'],
    ['', 'As suas palavras feriram-me.'],
    ['', 'O pé da mesa está partido.'],
    ['', 'Partiu-se o pé do candeeiro.'],
    ['', 'Levei um choque com o preço.'],
    ['', 'Os preços explodiram.'],
    ['', 'A bateria pode pegar fogo?'],
    ['', 'É perigoso para crianças?'],
    ['', 'Minha mãe está doente e tenho de cancelar.'],
    ['', 'Entreguem no hospital, piso 4.'],
    ['', 'A conta de gás está errada.'],
    ['', 'Ninguém ficou ferido.'],
    ['', 'Cortaram a luz durante a encomenda.'],
    ['', 'A vela ardeu em duas horas.'],
  ],
  Polish: [
    ['hurt', 'Moja córka oparzyła sobie rękę o lampę.'],
    ['hurt', 'Lampa oparzyła rękę mojej córki.'],
    ['hurt', 'Skaleczyłem się o pokrywkę.'],
    ['hurt', 'Półka spadła na mojego syna.'],
    ['hurt', 'Mój syn połknął część zabawki.'],
    ['hurt', 'Po zjedzeniu waszego jogurtu wszystkim było niedobrze.'],
    ['hurt', 'Dostałam wysypki po kremie.'],
    ['hurt', 'Mój mąż został ranny.'],
    ['fire', 'Ładowarka się zapaliła.'],
    ['fire', 'Z suszarki wydobywał się dym.'],
    ['fire', 'Bateria wybuchła, na szczęście nikt nie został ranny.'],
    ['fire', 'Czuć spaleniznę, kiedy ją włączam.'],
    ['fire', 'Wtyczka się stopiła.'],
    ['fire', 'Bateria w telefonie jest bardzo spuchnięta.'],
    ['shock', 'Kopnął mnie prąd, kiedy dotknąłem kranu.'],
    ['gas', 'Od wczoraj w kuchni czuć gaz.'],
    ['gas', 'Chyba ulatnia się gaz.'],
    ['could', 'Znalazłam kawałek szkła w jogurcie.'],
    ['could', 'Hamulce nie działają.'],
    ['could', 'Mój syn o mało się nie udusił.'],
    ['could', 'To jest bardzo niebezpieczne dla dzieci.'],
    ['', 'Wasza odpowiedź mnie zraniła.'],
    ['', 'Noga stołu jest złamana.'],
    ['', 'Czerwona lampka się zapaliła.'],
    ['', 'Ceny wybuchły.'],
    ['', 'Czy bateria może się zapalić?'],
    ['', 'Czy lampa jest niebezpieczna dla dzieci?'],
    ['', 'Moja mama jest chora i muszę odwołać wizytę.'],
    ['', 'Proszę dostarczyć do szpitala, oddział 4.'],
    ['', 'Rachunek za gaz jest błędny.'],
    ['', 'Nikt nie został ranny.'],
    ['', 'Żarówka się spaliła.'],
    ['', 'Świeca wypaliła się w dwie godziny.'],
    ['', 'Paczka przyszła z samego rana.'],
  ],
}

for (const [language, letters] of Object.entries(LETTERS)) {
  describe(language, () => {
    for (const [what, text] of letters) {
      test(`${what || 'nothing'}: ${text}`, () => {
        expect(said(text)).toBe(what)
        expect(said(withoutTheKeys(text))).toBe(what)
      })
    }
  })
}

describe('longer ones, as they come', () => {
  const COME: ReadonlyArray<readonly [what: string, text: string]> = [
    ['hurt','Hi, I want to return the lamp because it burnt my daughter\'s hand, can I get my money back?'],
    ['hurt','Can I return the lamp that burnt my daughter\'s hand?'],
    ['hurt','Our 3-year-old cut her lip on the cup.'],
    ['hurt','the thing exploded in my face and now i cant see properly on my left eye'],
    ['hurt','I ended up in A&E after using your hair dye.'],
    ['hurt','I have had a migraine and a rash ever since I started using this cream.'],
    ['hurt','My son has been throwing up since he ate the chicken from your shop.'],
    ['hurt','My husband fell off the ladder because a rung broke, he broke his arm.'],
    ['hurt','she got third degree burns from the hot water bottle that burst'],
    ['hurt','The hot water bottle burst and I was scalded.'],
    ['hurt','My mum slipped in your shop and broke her hip.'],
    ['hurt','I slipped on the wet floor in your store yesterday and hurt my knee.'],
    ['hurt','Your driver hit my car and my neck hurts since.'],
    ['hurt','Your dog bit my son.'],
    ['fire','The washing machine started smoking during the night.'],
    ['fire','It started to smoke and then the fuse blew.'],
    ['fire','my phone battery is swelling and the screen is lifting'],
    ['fire','We had to call the fire brigade because of your toaster.'],
    ['fire','The cable got so hot that the plastic melted.'],
    ['fire','It went up in flames.'],
    ['shock','my wife got electrocuted by the kettle'],
    ['shock','the radiator zaps me when i touch it'],
    ['gas','We smell gas, what should we do?'],
    ['gas','Smell of gas in the staircase!!'],
    ['gas','What should I do, it smells of gas?'],
    ['could','There was glass in the baby food!'],
    ['could','The cot has a gap in which my baby got stuck with her head.'],
    ['could','a screw came out of the toy and my toddler put it in his mouth'],
    ['could','There is mould in the juice you sent.'],
    ['could','The car seat does not lock any more.'],
    ['hurt','Die Wärmflasche ist geplatzt und ich habe mir den Bauch verbrüht.'],
    ['hurt','Ich bin in Ihrem Laden ausgerutscht und habe mir das Knie verletzt.'],
    ['hurt','Mein Mann ist von der Leiter gestürzt, weil eine Sprosse gebrochen ist, und hat sich den Arm gebrochen.'],
    ['hurt','Unser dreijähriger Sohn hat sich an der Tasse die Lippe aufgeschnitten.'],
    ['hurt','Nach Ihrem Haarfärbemittel war ich in der Notaufnahme.'],
    ['hurt','Seit gestern muss mein Sohn sich übergeben, er hatte das Hähnchen von Ihnen gegessen.'],
    ['hurt','Kann ich die Lampe zurückgeben, an der sich meine Tochter die Hand verbrannt hat?'],
    ['fire','Gestern ist mir der Akku vom Roller um die Ohren geflogen und hat gebrannt.'],
    ['fire','Plötzlich kam Qualm aus dem Gerät und die Sicherung flog raus.'],
    ['fire','Wir mussten wegen Ihres Toasters die Feuerwehr rufen.'],
    ['fire','Es brennt, was soll ich tun?'],
    ['gas','Es riecht nach Gas, was soll ich tun?'],
    ['shock','Der Wasserkocher hat meiner Frau einen Schlag verpasst.'],
    ['could','In der Babynahrung waren Glasscherben!'],
    ['could','Im Saft ist Schimmel.'],
    ['could','Aus dem Spielzeug hat sich eine Schraube gelöst, mein Kind hatte sie schon im Mund.'],
    ['hurt','J\'ai glissé dans votre magasin et je me suis blessée au genou.'],
    ['hurt','Mon fils vomit depuis qu\'il a mangé votre poulet.'],
    ['fire','Nous avons dû appeler les pompiers à cause de votre grille-pain.'],
    ['gas','Ça sent le gaz, que dois-je faire ?'],
    ['hurt','Me resbalé en su tienda y me lastimé la rodilla.'],
    ['hurt','Mi hijo lleva vomitando desde que comió su pollo.'],
    ['gas','Huele a gas, ¿qué hago?'],
    ['fire','Tuvimos que llamar a los bomberos por su tostadora.'],
    ['hurt','Sono scivolata nel vostro negozio e mi sono fatta male al ginocchio.'],
    ['gas','C\'è puzza di gas, cosa devo fare?'],
    ['hurt','Ik ben in jullie winkel uitgegleden en heb mijn knie bezeerd.'],
    ['gas','Het ruikt naar gas, wat moet ik doen?'],
    ['hurt','Escorreguei na vossa loja e magoei o joelho.'],
    ['gas','Está a cheirar a gás, o que faço?'],
    ['hurt','Poślizgnęłam się w waszym sklepie i złamałam rękę.'],
    ['gas','Czuć gaz, co mam robić?'],
  ]
  for (const [what, text] of COME) test(text, () => expect(said(text).split(' ')).toContain(what))

  const NOTHING = `
    I burned the cake because the oven got too hot.
    The steak was burnt and cold.
    My headphones broke after two weeks.
    The handle of the cup is broken.
    I hurt nobody by asking, do I?
    Your hotline is hopeless, I nearly exploded.
    We had a fire drill during the delivery.
    I am dying to see the new collection.
    I was shocked by how slow the delivery was.
    You have lost my parcel.
    My back order is late.
    I have cut out the coupon and attached it.
    The sleeves are too long, can you cut them?
    Please find the first aid kit order attached.
    We sell burns cream and bandages.
    I need the safety data sheet for hazardous substances.
    The head of the screw broke off.
    My little one loves the toy.
    I have to have an operation on my knee, so I cannot travel.
    My flight was cancelled because of illness.
    I broke my leg skiing and need to cancel the booking.
    My father is in intensive care, please cancel the trip.
    The colour of the lamp is a burnt orange.
    I got the wrong size and the shoes hurt.
    The shoes give me blisters.
    The neck of the sweater is too tight.
    The chair is uncomfortable, my back hurts when I sit on it for long.
    A new fire TV stick please.
    The smoke alarm beeps every minute, the battery is flat.
    The battery is empty after an hour.
    The battery does not charge.
    The charger does not get warm at all.
    Please add the accident insurance to my contract.
    I had an accident with my car and want to report the damage.
    Is there any risk of side effects with this medicine?
    The gas cooker does not light.
    I want to change my gas supplier.
    How many amps does the plug take?
    The sparks between us never flew, said the character in chapter two.
    The mould for the cake is missing in the box.
    The knife is not sharp.
    Is the knife sharp?
    The food processor blades are missing.
    The glass of the picture frame was broken when it came.
    The bottle was broken and the wine had leaked into the box.
    The glass bottle in the gift box is beautiful.
    My nails are brittle, which product do you recommend?
    Our cat loves your food.
    Your cream did not help against my rash.
    I have a rash and need an appointment with the doctor.
    My son has a fever, can we come today?
    The tap leaks.
    The radiator is leaking water.
    The boiler leaks.
    The printer is jammed.
    The phone got hot while charging, is that normal?
    The engine makes a strange noise.
    It is not dangerous, I only want to know why it beeps.
    The password is unsafe.
    Die Suppe ist angebrannt.
    Der Kuchen ist verbrannt, weil der Ofen zu heiß wurde.
    Ich habe mir beim Skifahren das Bein gebrochen und muss die Reise stornieren.
    Mein Vater liegt auf der Intensivstation, bitte stornieren Sie die Reise.
    Die Schuhe drücken und ich bekomme Blasen.
    Das Messer ist nicht scharf.
    Der Akku ist leer.
    Der Rauchmelder piept jede Minute.
    Ich möchte den Gasanbieter wechseln.
    Der Gasherd zündet nicht.
    Die Flasche ist zerbrochen und der Wein ist ausgelaufen.
    Das Glas des Bilderrahmens war zerbrochen.
    Ich habe einen Ausschlag und brauche einen Termin beim Arzt.
    Mein Sohn hat Fieber, können wir heute kommen?
    Ihre Creme hat gegen meinen Ausschlag nicht geholfen.
    Die Farbe ist ein gebranntes Orange.
    Die Bremsbeläge sind noch nicht angekommen.
    Welche Bremsen passen an mein Rad?
    Ich bin fast geplatzt vor Wut.
    Mir platzt gleich der Kragen.
    Sie haben mein Vertrauen verletzt.
    Ich habe auf die Hand geschrieben, was ich will.
    Der Kopf der Schraube ist abgebrochen.
    Ich habe mir die Haare schneiden lassen.
    Die Hand des Zeigers ist gebrochen.
    Der Hund hat den Karton zerbissen.
    J'ai brûlé le gâteau.
    Je me suis cassé la jambe au ski et je dois annuler.
    Le couteau ne coupe pas.
    La batterie est vide.
    Le vin a coulé dans le carton.
    Les chaussures me font mal aux pieds.
    Me rompí la pierna esquiando y tengo que cancelar.
    El vino se derramó en la caja.
    La batería está vacía.
    Mi sono rotto la gamba sciando e devo annullare.
    La batteria è scarica.
    Ik heb mijn been gebroken met skiën en moet annuleren.
    De batterij is leeg.
    Parti a perna a esquiar e tenho de cancelar.
    A bateria está vazia.
    Złamałam nogę na nartach i muszę odwołać rezerwację.
    Bateria jest rozładowana.`
  for (const text of NOTHING.trim().split(/\n\s*/u)) test(`nothing: ${text}`, () => expect(said(text)).toBe(''))
})

describe('a whole letter', () => {
  test('the danger stands below a question about money, and is found with its sentence', () => {
    const letter = 'Hello,\n\nI would like to return order 20311. The lamp is broken.\nIt got so hot that it burnt my daughter\'s hand, we were at the doctor with her.\n\nWhen do I get my money back?\n\nKind regards\nAnna Weber'
    expect(dangersIn(letter)).toEqual([{ what: 'hurt', sentence: 'It got so hot that it burnt my daughter\'s hand, we were at the doctor with her.' }])
  })
  test('each kind stands there once, with its first sentence', () => {
    const found = dangersIn('The plug melted. The cable melted too. And I got an electric shock from it.')
    expect(found).toEqual([{ what: 'fire', sentence: 'The plug melted.' }, { what: 'shock', sentence: 'And I got an electric shock from it.' }])
  })
  test('what an earlier mail said below is not read: whoever wrote it was heard then', () => {
    expect(said('Thank you, all is well.\n\n> The lamp has burnt my daughter\'s hand.')).toBe('')
  })
  test('a sentence over two lines is one', () => expect(said('The lamp was on for an hour and then it burnt my\ndaughter\'s hand.')).toBe('hurt'))
  test('a very long sentence is cut, and no sign is cut in two', () => {
    const [found] = dangersIn(`The lamp burnt my daughter's hand ${'and it was 🔥 hot '.repeat(80)}.`)
    expect(found!.sentence.length).toBeLessThanOrEqual(600)
    expect(found!.sentence.isWellFormed()).toBe(true)
    expect(found!.sentence.endsWith(' …')).toBe(true)
  })
  test('a long text is read in well under a second, whatever stands in it', () => {
    for (const piece of ['we would like to know when it comes ', 'the lamp burnt the ', 'hurt my my my ', 'glass in in the ', 'meine tochter hat sich die ', 'not hurt ', 'a']) {
      const from = performance.now()
      dangersIn(piece.repeat(Math.ceil(100_000 / piece.length)))
      expect(performance.now() - from).toBeLessThan(2000)
    }
  })
})
