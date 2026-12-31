/**
 * Sentences for the training of the second small model, in German. `{T}` is a town, `{C}` a country, `{R}` a region, `{O}` an organisation, `{J}` a job,
 * `{P}` a person, `{F}` a first name, `{f}` one that is often a town or a country too, `{N}` a family name; `{t}`, `{j}` are family names that are a town or a job as well (`Herr Hamburger`, `Frau Koch`);
 * `[Paris Hilton]` is a person with that name; `{d}` a date, `{n}` a number, `{z}` a postal code, `{s}` a street, `{w}` a word, `{E}` a region with what stands before it (`im Harz`, `aus der Eifel`), `{G}` one with its article (`das Allgäu`), `{a}` one that can be a town or a firm elsewhere, `{x}` a town in the name of a thing. What stands in no slot is nothing of these.
 */
export const DE: readonly string[] = `
Ich wohne in {T}.
ich wohne seit {n} Jahren in {T} und will jetzt nach {T} ziehen
Wir sind im {d} von {T} nach {T} umgezogen.
Ich komme aus {T}, arbeite aber in {T}.
Geboren wurde ich in {T}, aufgewachsen bin ich in {T}.
Mein Sohn studiert in {T}, meine Tochter in {T}.
{z} {T}
{s}, {z} {T}
{s}
{z} {T}, {C}
Adresse: {s}, {z} {T}
Wohnort: {T}
Ort: {T}
Stadt: {T}
Geburtsort: {T}
PLZ/Ort: {z} {T}
Lieferort: {T}, {C}
{T}, den {d}
{T}, {d}
Zwischen {T} und {T} war die Autobahn gesperrt.
Die Filiale in {T} hat heute geschlossen.
Gibt es bei Ihnen auch einen Laden in {T}?
Das Paket liegt seit {d} in {T}.
Das Paket ging von {T} über {T} nach {T}.
Können Sie mir die Lampe nach {T} schicken?
Der Zug nach {T} hatte {n} Minuten Verspätung.
Ich bin gerade in {T} und komme erst am {d} zurück.
{T} ist eine Stadt in {R}.
{T} liegt in {R}, {C}.
In {T} regnet es seit gestern.
{T} hat etwa {n} Einwohner.
Unser Lager steht in {T}.
Der {S} kommt aus {T} und ist gegen {n} Uhr da.
Das Hotel in {T} war schön, das in {T} weniger.
Unser Büro in {T} erreichen Sie von 9 bis 17 Uhr.
Ich habe früher in {T} gelebt, dann in {T}, {T} und {T}.
Wir treffen uns am {d} in {T}.
Meine Mutter lebt allein in {T}.
Seit ich in {T} wohne, kommt keine Post mehr an.
Bitte an die Adresse in {T} liefern, nicht nach {T}.
Mein Mann hat eine Stelle in {T} gefunden.
{P} aus {T} hat am {d} angerufen.
{P} ({T}) bittet um Rückruf.
Frau {N} aus {T} fragt nach ihrer Bestellung.
Ich fahre morgen nach {T}
Abholung in {T} möglich?
Kommt ihr auch bis {T}?
Bei uns in {T} gibt es das nicht.
Rund um {T} ist das Netz schlecht.
Das Werk {T} liefert erst im {d}.
Sie erreichen {T} in {n} Stunden.
Von {T} aus sind es {n} km.
Die Stadt {T} hat mir geschrieben.
in der Nähe von {T}
Raum {T}
Umzug nach {T}, neue Adresse folgt
{T}
{T} - {T}
Route: {T} – {T} – {T}
Wir liefern nach {T}, {T}, {T} und {T}.
Kundin aus {T}, {n} Jahre alt, ruft wegen einer Rechnung an.
Nach {T} oder {T}?
War schon jemand in {T}?
Mein neuer Wohnort ist {T} in {R}.
Er hat in {T} die Schule besucht und in {T} studiert.
Sie zog mit {n} Jahren nach {T}.
Seine Eltern stammen aus {T} bei {T}.
Das war letzten Sommer in {T}, kurz vor {d}.
{T} gefällt mir besser als {T}.
Ich möchte, dass Sie die Filiale {T} informieren.
Ich lebe in {C}.
Ich komme aus {C} und wohne seit {n} Jahren in {C}.
Land: {C}
Herkunftsland: {C}
Staatsangehörigkeit: {C}
Geburtsland: {C}
Liefern Sie auch nach {C}?
Der Versand nach {C} dauert {n} Tage.
Wir ziehen im {d} nach {C}.
Meine Familie lebt in {C}.
In {C} gilt ein anderes Recht.
Die Ware kommt aus {C}.
Wir waren im Urlaub in {C} und {C}.
Zoll für Sendungen nach {C}
Kunden aus {C}, {C} und {C} zahlen keinen Zoll.
{C} hat {n} Millionen Einwohner.
Mein Konto ist in {C}.
Er ist aus {C} geflohen.
Sie hat einen Pass aus {C}.
{P}, geboren in {C}, lebt heute in {T}.
Unser Partner in {C} meldet sich bis {d}.
Ich rufe aus {C} an
Gilt die Garantie auch in {C}?
Das Visum für {C} ist da.
{C} und {C} haben gestern gespielt.
Die Strecke führt durch {C} und {C}.
Rückreise aus {C} am {d}
{T} ({C})
{T}, {C}
{O}, {T}, {C}
Ich bin in {C} geboren und habe lange in {C} gearbeitet.
Sie ist letztes Jahr aus {C} gekommen.
Mein Vater ist in {C} begraben.
{C}
Aus welchem Land? {C}.
Wir haben ein Haus in {R}.
Meine Eltern wohnen in {R}.
Bundesland: {R}
Region: {R}
Kanton: {R}
Landkreis: {R}
Bundesstaat: {R}
{R} ist ein Teil von {C}.
Die Ferien in {R} beginnen am {d}.
Wir machen Urlaub in {R}.
In {R} ist am {d} Feiertag.
Ich komme aus {R}.
Der Händler sitzt in {R}, nicht in {R}.
Kunden in {R} bekommen die Ware einen Tag später.
{T} in {R}
{T}, {R}
Sie arbeitet in {R} und lebt in {R}.
Er stammt aus einem Dorf in {R}.
Das Unwetter in {R} hat die Lieferung aufgehalten.
Unser {S} fährt nur in {R}.
Wir leben auf dem Land in {R}.
Die Schulen in {R} haben noch zu.
Für {R} gilt das nicht.
Von {R} bis {R}
Sie wechselt von {R} nach {R}.
Vertrieb {R}
Zuständig für {R} ist {P}.
Ich arbeite bei {O}.
Ich arbeite seit {n} Jahren bei {O} in {T}.
Er ist bei der {O} angestellt.
Sie war früher bei {O}, jetzt ist sie bei {O}.
Firma: {O}
Arbeitgeber: {O}
Unternehmen: {O}
Kunde: {O}
Auftraggeber: {O}
Rechnung an: {O}, {s}, {z} {T}
Die {O} hat die Rechnung nicht bezahlt.
{O} hat uns am {d} gekündigt.
Mein Vertrag läuft über {O}.
Ich rufe im Namen der {O} an.
Wir sind die {O} aus {T}.
{O} und {O} arbeiten zusammen.
Die {O} mit Sitz in {T} beschäftigt {n} Menschen.
Der Vertrag mit {O} endet am {d}.
{P}, {O}
{P} von {O} hat angerufen.
{P} von der {O} bittet um Rückruf.
Frau {N} von {O}
Mit freundlichen Grüßen
{P}
{O}
Ansprechpartner bei {O} ist {P}.
Ich habe mich bei {O} beworben.
Sie studiert an der {O}.
Wir haben ein Angebot von {O} bekommen.
{O} liefert uns die Schrauben.
Die Lampen hat uns {O} geschickt.
Bitte schicken Sie die Rechnung an {O}.
Geschäftsführerin der {O} ist {P}.
Seit {d} gehört {O} zu {O}.
Mein Chef bei {O} weiß noch nichts davon.
Kennen Sie {O}?
{O} ist unser größter Kunde.
Bei {O} hatte ich weniger Ärger.
Mein Konto bei der {O} wurde gesperrt.
Ich bin bei der {O} versichert.
Im Auftrag von {O}
{O} · {s} · {z} {T}
Lieferant {O}, Kundennummer {n}
{O} in {T}
Ich habe bei {O} bestellt und warte seit {d}.
Der Fahrer von {O} hat nicht geklingelt.
Meine Frau leitet eine Abteilung bei {O}.
{O}
Wir haben {O} den Auftrag gegeben.
Von {O} kam bisher keine Antwort.
Praktikum bei {O}, {T}, {d}
Gestern schrieb mir {O}, dass der Vertrag endet.
Das Angebot der {O} ist günstiger als das von {O}.
Die Werkstatt {O} hat das Rad repariert.
Ich bin {J}.
ich bin {J} und arbeite nachts
Ich arbeite als {J}.
Ich arbeite als {J} bei {O}.
Beruf: {J}
Tätigkeit: {J}
Position: {J}
Stelle: {J}
Funktion: {J}
Berufsbezeichnung: {J}
Sie ist {J} in {T}.
Er ist {J} und {n} Jahre alt.
Mein Mann ist {J}, ich bin {J}.
Meine Frau arbeitet als {J} im Krankenhaus.
Von Beruf bin ich {J}.
Früher war sie {J}, heute ist sie {J}.
{P}, {J}
{P}, {J} bei {O}
{P} ist {J} bei {O}.
{P} arbeitet als {J} in {T}.
{P}
{J}
{O}
{P} | {J} | {O}
Sie macht eine Ausbildung zur {J}.
Er lernt {J}.
Ich habe {J} gelernt.
Als {J} verdiene ich zu wenig für den Kredit.
Als gelernter {J} kenne ich mich aus.
Seit {d} bin ich {J} bei {O}.
Unsere {J}, Frau {N}, ist krank.
Der {J} {P} hat unterschrieben.
Die {J} {P} aus {T}
Sie wurde zur {J} befördert.
Er wurde {J}.
Mein Vater war {J}, meine Mutter {J}.
Meine Schwester ist {J} geworden.
Wir suchen für Herrn {N}, {J}, ein Hotel.
{P} (Dipl.-Ing.), {J}
Als {J} bei {O} hat er viel zu tun.
Selbstständig als {J} seit {d}
Ich bin gelernte {J} und seit {n} Jahren arbeitslos.
Bewerbung als {J}
Seine Stelle als {J} hat er zum {d} verloren.
{F} ist {J}, {n}, und lebt in {T}.
{n} Jahre, {J}, verheiratet, zwei Kinder
Sie arbeitet als {J} und wohnt in {T}.
Sie arbeitet in {T} als {J}.
Beruflich bin ich {J}, privat male ich gern.
Der Kunde ist {J} und braucht helles Licht.
Mein Nachbar, {J} bei {O}, hat es mir empfohlen.
Hallo, ich bin {F}, {J} aus {T}
Patient: {P}, {J}, {T}
{P} war von 2011 bis 2019 {J} der {O}.
Das Essen war gut.
Das Essen in der Kantine schmeckt mir nicht.
Nach dem Essen gehe ich spazieren.
Zum Essen gibt es heute Suppe.
Wann gibt es Essen?
Wir gehen essen und danach nach Hause.
Beim Regen hält das Dach nicht dicht.
Bei Regen fällt der Termin aus.
Der Hof ist abgesperrt.
Der Zug hat {n} Minuten Verspätung.
Im Zug war kein Platz.
Im Buch steht es auf Seite {n}.
Die Halle ist {n} Meter lang.
Die Lage ist ernst.
Wir haben {n} Stück auf Lager.
In dieser Lage hilft nur ein Neustart.
Unter den Linden im Garten steht eine Bank.
Die Weiden am Bach sind alt.
Die Buchen im Wald werden gefällt.
Bitte buchen Sie {n} Euro ab.
Wir singen am {d} im Chor.
Das Haar ist nass.
Im Norden wird es kälter, im Süden bleibt es warm.
Der Berg ist {n} Meter hoch.
Im Bad brennt das Licht nicht.
Die Lampe im Bad ist kaputt.
Das Bad braucht neue Fliesen.
Der Speicher ist voll.
Im Wald ist es dunkel.
Die Brücke ist gesperrt.
Die Wiese ist nass.
Die Insel hat keinen Hafen.
Die Burg hat heute geöffnet.
Der Leiter der Maßnahme bin nicht ich, es ist die Leiter im Keller.
Die Leiter ist {n} Meter hoch und wackelt.
Der Drucker druckt nicht.
Der Treiber für den Drucker fehlt.
Der Rechner startet nicht mehr.
Der Staubsauger ist kaputt, der Rasenmäher auch.
Der Wecker klingelt nicht.
Der Schalter ist defekt.
Der Kocher wird zu heiß.
Der Schlüssel passt nicht.
Der Ofen bäckt ungleich.
Der Assistent hat meine Frage nicht verstanden.
Der Agent antwortet nicht.
Welcher Agent ist für Rechnungen zuständig?
Der Nutzer kann sich nicht anmelden.
Der Kunde möchte sein Geld zurück.
Der Empfänger war nicht zu Hause.
Der Absender fehlt.
Fragen Sie bitte Ihren Vermieter.
Der Vermieter hat nicht geantwortet.
Ich möchte mit einem Mitarbeiter sprechen.
Bitte verbinden Sie mich mit einem Menschen.
Ein Mitarbeiter ruft Sie zurück.
Der Kundendienst war freundlich.
Die Hotline ist seit {n} Minuten besetzt.
Die Buchhaltung hat die Rechnung noch nicht.
Unsere Buchhaltung meldet sich.
Die Lieferung kommt am {d}.
Der Lieferant hat nicht geliefert.
Der Fahrer hat nicht geklingelt.
Der Paketbote war schon da.
Gibt es einen Rabatt für Lehrer?
Fragen Sie Ihren Arzt oder Apotheker.
Ich muss morgen zum Arzt.
Das soll ein Fachmann machen.
Dafür brauche ich einen Elektriker.
Der {S} kommt am {d}.
Herr {t} hat angerufen.
Frau {t} bittet um Rückruf.
Herr {t} und Frau {t} sind verreist.
{F} {t} hat am {d} bestellt.
{F} {t} wartet auf Antwort.
Guten Tag, mein Name ist {F} {t}.
Mein Name ist {t}.
Hallo Frau {t},
Sehr geehrter Herr {t},
Herr {j} hat angerufen.
Frau {j} aus {T} fragt nach.
{F} {j} hat die Rechnung bezahlt.
Sehr geehrte Frau {j},
Mein Name ist {F} {j}.
Ansprechpartner: {F} {j}
Kundin: {F} {t}
Name: {t}
Name: {j}
Frau {j} ist {J}.
Herr {j}, {J} bei {O}
Familie {j} wohnt in {T}.
Ich hätte gern ein Wiener Schnitzel und ein Berliner Weiße.
Zwei Hamburger mit Käse bitte.
Einen Berliner und einen Amerikaner, bitte.
Die Frankfurter sind heiß.
Ich trinke Darjeeling und Assam.
Ein Glas Champagner und ein Bordeaux
Der Emmentaler ist alle.
Ein Stück Gouda und {n} g Edamer
Dazu passt Dijon-Senf.
Die Serie {w} gibt es in Weiß und Schwarz.
Das Modell Oslo ist ausverkauft.
Haben Sie das Sofa Malmö auch in Grau?
Der Schirm {w} passt zu der Lampe {w}.
Ist der türkische Kaffee noch da?
Ich lerne Spanisch und Französisch.
Die deutsche Anleitung fehlt.
Sprechen Sie Englisch?
Ich hätte gern die italienische Fassung.
Der schwedische Hersteller antwortet nicht.
Die {w} ist kaputt.
Die Farbe {w} gefällt mir nicht.
Meine {w} kam ohne {w} an.
Bitte tauschen Sie die {w} um.
Wo finde ich {w} und {w}?
Die {w} im {w} ist seit {d} defekt.
Ich habe am {d} eine {w} gekauft, Rechnung {n}.
Wie viele Tage habe ich Zeit?
Vielen Dank für die schnelle Antwort!
Können Sie mir helfen?
Guten Morgen, ich habe eine Frage zu meiner Bestellung {n}.
Die Bestellnummer lautet {n}.
Das hat {n} Euro gekostet.
Ich warte seit drei Wochen auf mein Geld.
Betreff: {w} zurückgeben
Status: offen
Farbe: Schwarz
Marke: {w}
Ort: Küche
Ort: Lager 3, Regal {n}
Titel: Die {w}
Region: alle
Ihre {w}
Unser {w} ist neu
{w}
{w} {w}
{w}, {w} und {w}
Das {w} am {w} ist zu laut.
Heute im {w}: {w} und {w}.
Am Montag habe ich das {w} bestellt.
Im August war es zu warm.
Am {d} war {P} da.
{P} hat unterschrieben.
{P} und {P} haben die {w} geprüft.
Herr {N} hat die {w} am {d} abgeholt.
[Paris Hilton] war gestern im Fernsehen.
{F} mag {w}.
Liebe Grüße, {F}
Hallo {F}, danke für die {w}.
Die Stadt ist schön, das Land auch.
In welcher Stadt wohnen Sie?
In welchem Land leben Sie?
Welche Firma ist das?
Was sind Sie von Beruf?
Diese Firma kenne ich nicht.
Meine Firma zahlt das nicht.
Der Konzern hat Schulden.
Die Gemeinde zahlt den Zuschuss.
Das Unternehmen wächst.
Die Bank hat geschlossen.
Meine Bank hat das Geld zurückgebucht.
Die Krankenkasse zahlt nicht.
Die Universität hat Ferien.
Mein Chef ist im Urlaub.
Die Chefin entscheidet am {d}.
Meine Kollegin kommt später.
`.trim().split('\n')

/** Sentences with a choice at many places, `(a|b)`: a few of them make thousands. They need not make sense, only be built like ones that do. */
export const DE_WIDE: readonly string[] = `
(Ich|Er|Sie|Mein Mann|Meine Frau|Mein Bruder|Meine Schwester|Unser Nachbar|Eine Freundin|{F}|{P}) (arbeitet|jobbt|fährt|verkauft|putzt|lernt|kellnert|programmiert|war lange|ist jetzt|sitzt|beginnt|kündigt) (bei|für) {O}(.|, aber nur bis {d}.| und verdient dort gut.| in {T}.|)
(Die|Eine|Diese|Keine) (Rechnung|Mahnung|Lieferung|Garantie|Absage|Zusage|Nachricht|Kündigung|Gutschrift|Bestellung|Ware|Maschine|Lampe) (von|an|für) {O} (ist|war|kam|fehlt|liegt hier|stimmt nicht|ging verloren|wurde bezahlt)(.| seit {d}.)
(Gestern|Heute|Letzte Woche|Im {d}|Am {d}|Vorhin|Leider) (hat|hatte|wollte|will|muss) {O} (den Auftrag|das Geld|unsere Daten|die Ware|den Termin|das Angebot) (abgelehnt|bekommen|verlangt|zurückgeschickt|verschoben|geprüft).
(Unser {S}|Der Verband|Meine Chefin|{P}|Das Amt|Niemand|Die Behörde) (hat|hatte|will|muss|wird) {O} (nie|zweimal|gestern|noch|schon|schriftlich) (gemahnt|verklagt|angerufen|informiert|gewarnt|empfohlen|besucht).
(Die {w}|Das {w}|Der Aufzug|Das Dach|Die Küche|Der Zaun|Die Anlage) (wurde|wird|ist|war) (von|bei) {O} (gebaut|geliefert|repariert|bestellt|verkauft|geprüft|gemietet)(.| und hält.)
(Er|Sie|{F}|{P}|Mein Onkel|Die Fahrerin) (fährt|steht|sitzt|putzt|kocht|packt|filmt|plant) (abends|täglich|am Wochenende|jeden {n}. Tag|seit {d}) für {O}.
(Der Brief|Ein Paket|Die Werbung|Eine Mail|Das Angebot|Der Katalog|Der Gutschein) von {O} (lag|ist|war|steckt|kam) (im {w}|offen|zerrissen|heute da|falsch).
(Bei|Von|Mit|Gegen|Über|Ohne) {O} (habe ich|haben wir|gab es|hört man|war ich) (nichts|nur Ärger|immer Glück|schon {n} Mal eingekauft|lange zu tun)(.|, leider.)
(Hat|Kann|Will|Wird|Darf|Gehört) {O} (das|uns|mir|ihnen) (auch|noch|schon|wirklich) (anbieten|bezahlen|gesagt|erlaubt|geschickt)?
(Wir|Sie|Die Kollegen) (kaufen|mieten|beziehen|haben|bekommen|bestellen) (alles|die Teile|den Strom|das Papier|unsere Lampen) (von|bei) {O}.
(mit|bei|von|für|gegen|an|durch|über|ohne) {O}
(Streit|Ärger|Vertrag|Termin|Gespräch|Probleme|Treffen) mit {O}
{P}, {O}, (hat angerufen|bittet um Rückruf|wartet auf Antwort|möchte ein Angebot|kommt am {d})
{P} (arbeitet|ist|war) (für|bei) {O} (tätig|beschäftigt|angestellt|im Einkauf|in der Technik).
(Auf|Neben|In|Vor) (der Kiste|dem Schild|der Quittung|dem Auto|der Tür) (steht|stand|klebt) {O}.
(Der Chef|Die Chefin|Ein {S}|Der Kundendienst|Die Hotline|Der {S}|Die Filiale|Eine {S}|Eine Mitarbeiterin) (von|der) {O} (war unfreundlich|hat das versprochen|ist nicht erreichbar|kommt morgen).
{O} (schickt|liefert|baut|vermietet|verkauft|prüft|versichert|sucht|verlangt|behauptet|antwortet|meldet sich) (nichts|das|uns|alles|nicht|nie|Leute|keine Belege)(.| mehr.| seit {d}.)
(Unser Kunde|Unser Partner|Der Händler|Der Vermieter|Der Hersteller|Der Mieter) (heißt|ist|war) {O}(.| in {T}.)
(Ich|Er|Sie|Mein Mann|Meine Frau|Mein Bruder|Meine Schwester|Unsere Tochter|Unser Sohn|Meine Nachbarin|{F}|{P}|Der Patient|Die Mieterin|Der Zeuge) (bin|ist|war|wird|wurde|bleibt) (ja |eigentlich |jetzt |leider |schon lange |seit {d} |immer noch |auch |früher |nebenbei |)(ein |eine |)(gelernter |gelernte |ausgebildete |)(|){J}(.|, daher weiß ich das.| und {n} Jahre alt.| in {T}.| bei {O}.|, genau wie {F}.|)
(Ich|Er|Sie|Meine Tochter|Mein Mann|{F}|{P}) (arbeite|arbeitet|jobbt|begann|kam|verdient|schuftet|reist|bewirbt sich|kündigte|half aus) (dort |hier |nachts |jetzt |früher |seit {d} |)als {J}(.| und lebt in {T}.| bei {O}.| in {T}.|, aber nur noch bis {d}.|)
(Mit|Trotz|Wegen) (meinem Lohn|der Stelle|dem Beruf|meiner Arbeit|der Prüfung|dem Vertrag) als {J} (bekomme ich keinen Kredit|bin ich zufrieden|geht das nicht|ist das schwierig).
{P}, {J}, (hat angerufen|bittet um Rückruf|wartet auf Antwort|möchte ein Angebot|kommt am {d}|{n} Jahre|aus {T}|verheiratet)
(Der|Die|Ein|Eine) {J} (aus|in|von) {T} (hat das gemeldet|war gestern hier|wartet|klagt|fragt nach).
(der|die|ein|eine|als|unser|unsere|meine|jede|kein) {J}
(Vater|Mutter|Beruf der Mutter|Beruf des Vaters|Ausgeübter Beruf|Letzte Tätigkeit|Jobtitel|Rolle): {J}
(Weil|Da|Obwohl) (ich|sie|er) {J} (bin|ist|war), (kenne ich das|geht das|passt das nicht).
(gelernt|ausgebildet|angestellt|beschäftigt|eingestellt|tätig) als {J}
(Ich|Er|Sie|Mein Enkel|Ihre Tochter|{F}|{P}|Fast jeder hier) (möchte|will|wollte|sollte|könnte|kann) (gern |immer |einmal |bald |doch |eigentlich |)(wieder |)(ein |eine |){J} (werden|sein|bleiben)(.|, sagt {F}.| und nach {T} ziehen.)
(Hier wohnt|Es gibt|Wir haben|Ich kenne|Sie suchen|Nebenan lebt) (jemanden|einen|eine|jemand|einen Mann|eine Frau), (der|die) {J} (ist|war|wird|geworden ist)(.| und {w} sammelt.| und viel arbeitet.)
(ihren Posten|seine Stelle|den Beruf|ihre Arbeit|eine Lehre|das Studium|ein Praktikum) als {J} (aufgegeben|verloren|begonnen|gekündigt|abgebrochen|beendet)
{J} (wie ich|von Beruf|im Ruhestand|in Rente|auf Reisen|mit Familie|ohne Vertrag) (brauchen|haben|kennen|bekommen|sucht|braucht) (das|so etwas|keinen {w}|eine {w}|Hilfe)(.|?)
(Ich|Wir|Sie|Meine Eltern|{P}|Der Kunde|Die Patientin) (wohnen|lebt|leben|wohnt|bin|sind|kommt|waren|bleiben|arbeiten|studiert|bauen|suchen) (jetzt |seit {d} |gerade |leider |schon lange |)(in|bei|nach|aus|nahe|hinter|über|von|um) {T}(.| und {T}.|, das ist weit.|, {R}.|)
(Der Laden|Das Büro|Die Praxis|Das Lager|Der Termin|Die Messe|Der Stau|Das Hotel|Die Klinik|Der Bahnhof|Die Schule|Das Rathaus) (in|bei|von) {T} (ist|war|bleibt|hat|macht) (geschlossen|voll|zu|offen|kalt|umgezogen)(.| bis {d}.)
(Morgen|Heute|Am {d}|Danach|Dann|Bald) (fahre|muss|will|fliegen|reist|ziehen) (ich|wir|sie|er) (nach|über|bis|von) {T}(.| weiter.| und zurück.)
{T} (ist|war|bleibt|wird|liegt|hat|gefällt|kostet) (schön|teuer|mir zu laut|weit weg|voller Touristen|am Fluss|keinen Bahnhof|zu klein)(.|, sagt {F}.)
(Wegen|Trotz|Seit) (des Sturms|des Umzugs|der Baustelle|der Messe|dem Brand) in ({T}|{R}|{C}) (kommt nichts an|ist alles zu|warten wir|fehlt die Ware).
(Ich|Wir|Sie|Meine Eltern|{P}|Der Kunde|Die Patientin) (wohnen|lebt|leben|wohnt|kommt|waren|bleiben|arbeiten|studiert|bauen|suchen) (jetzt |seit {d} |gerade |leider |schon lange |)(in|nach|aus|nahe|über|von) {C}(.| und {C}.|, das ist weit.|)
(Der Pass|Die Ware|Der Führerschein|Der Zoll|Die Botschaft|Die Vorwahl|Die Post|Das Visum|Der Strom) (aus|in|nach|für|von) {C} (ist|war|bleibt|gilt|fehlt|kostet) (teuer|ungültig|noch da|nicht|hier|abgelaufen).
(Bürger|Staatsbürger|Einwohner|Kunden|Besucher|Gäste|Pakete|Nachrichten) (von|aus|in) {C}
(Ich|Wir|Sie|Meine Eltern|{P}|Der Kunde|Die Patientin) (wohnen|lebt|leben|wohnt|kommt|waren|bleiben|arbeiten|studiert|bauen|suchen|wandern) (jetzt |seit {d} |gerade |leider |schon lange |)(in|nach|aus|nahe|quer durch|über|von) {R}(.| und {R}.|, das ist weit.|)
(Die Schulen|Die Preise|Die Gesetze|Die Straßen|Die Felder|Der Wein|Das Wetter|Die Kliniken|Der Händler|Die Wahl) (in|aus|von) {R} (ist|sind|war|bleiben|werden) (anders|gut|teuer|gesperrt|schlecht|bekannt).
(ganz|in ganz|im Norden von|im Süden von|der Osten von|weite Teile von|innerhalb von|außerhalb von|jenseits von) ({R}|{C})
(Ich|Wir|Sie|Meine Eltern|{P}|Der Kunde|Die Patientin) (wohnen|lebt|leben|wohnt|kommt|waren|bleiben|arbeiten|studiert|bauen|suchen|wandern) (jetzt |seit {d} |gerade |leider |schon lange |){E}(.|, das ist weit.| und haben dort ein {w}.|)
(Die Schulen|Die Preise|Die Straßen|Die Felder|Der Wein|Das Wetter|Die Kliniken|Der Händler|Die Lieferung|Der Honig|Das Haus|Die Ferien) {E} (ist|sind|war|bleiben|werden|gehen) (anders|gut|teuer|gesperrt|schlecht|bekannt|kostenlos|zu Ende)(.|?)
(Mein Onkel|Meine Tante|Unsere Firma|{F}) hat (mir |uns |)(ein Haus|einen Hof|eine Wohnung|eine Hütte|Freunde|Verwandte) {E}(.| gekauft.| vererbt.| verkauft.)
{E} (gibt es|liegt|fehlt|war|scheint|wächst|kostet) (das nicht|noch Schnee|der {w}|die Sonne|alles)(.|, sagt {F}.)
(Tante|Onkel|Schule|Kunden|Betriebe|Urlaub|Ausflug|Wohnung|Pension) {E}
(Auf der Rechnung|Im Pass|Auf dem Paket|Im Vertrag|Auf dem Schild|Im Formular) (muss|soll|steht|kann|darf) {C} (stehen|sein|stehen, nicht {C}|stehen und nicht {C})(.|)
(Gelten|Gibt es|Liegen|Fehlen|Bleiben) in {R} (dieselben Regeln|andere Preise|auch Läden|noch Plätze|die Schulen zu)?
(Meine Steuern|Den Antrag|Das Geld|Die Miete) (zahle|stelle|bekomme|überweise) ich in ({R}|{C}|{T}).
(Der|Die|Unser|Unsere|Mein|Meine|Ihr|Ihre|Der erste|Die neue|Der zweite|Die andere) {J} (sagt|sagte|meint|kam|kommt|braucht|hat|war|ist|möchte|verbietet mir|rät mir|schreibt|wartet|kennt) (nichts|das|ein Visum|die {w}|aus {T}|bis {d}|morgen|auf Antwort|krank|kein {w}|zu spät)(.|, und jetzt?| und ging wieder.)
(Der|Die|Unser|Unsere|Mein|Meine|Ein|Eine) {J} (aus|in|von|bei) ({T}|{O}|{R}) (hat angerufen|kennt das|weiß Bescheid|braucht die {w}|sagt etwas anderes).
(Wir hatten|Es kam|Mir half|Uns schrieb|Dort sitzt|Es fehlt|Geholfen hat) (ein|eine|der|die|unser|unsere) {J}(.| aus {T}.| von {O}.)
(Eine|Ein|Die|Der) {J} (hat|war|kam|ist) (geweint|nicht da|sofort|gekommen|gegangen|dabei|freundlich|uns geholfen)(.| und {F} auch.)
(Den {w}|Die {w}|Das {w}|Ein {w}) (habe ich|haben wir|hat sie) von (einem|einer|unserem|der) {J} (in {T}|aus {T}|gekauft|geliehen|bekommen).
{J} hier(.|, {F} mein Name.|, seit {n} Jahren.| aus {T}.)
(dreimal|zweimal|montags|abends|nebenbei) (in der Woche |)(als |){J}, (sonst|dann|danach) (in {T}|bei {O}|{J}|daheim)
(Früher|Vorher|Damals|Danach|Dort) war (er|sie|ich|mein Vater|{F}) {J}(.| in {T}.| bei {O}.)
(Der Käufer|Die Verkäuferin|Der Mieter|Der Zeuge|Die Kundin|Der Halter|Meine Freundin|Ihr Mann), (ein|eine) {J}, (sagt|meint|hat|zahlt|wartet|schreibt) (das|nichts|schon lange|anderes)(.| seit {d}.)
{P} ist (der|die) {J} (vom|von der|von|bei|im|am) ({w}|{O}|{T}).
({O}|{O}) (sucht|braucht|schickt|bezahlt|hat|hatte|entließ) (einen|eine|den|die|unseren) {J} (geschickt|für {T}|für ein Jahr|ab {d}|).
(Das|Die|Der) {O} (sagt|zahlt|sucht|hat|will|möchte|führt|bekommt|hält|bietet|bittet|schickt|braucht|fängt) (nichts|das|mir ein {w} an|unsere Daten|keine {w}|die {w} für echt|um sieben an|alles|es für ein {w}|ein neues {w}).
(Ich|Er|Sie|Wir|Mein Sohn|{F}) (arbeitet|lernt|lebt|spielt|war|ist|singt|hilft|spart|schreibt) (beim|bei der|im|in der|an der|für das|für die|für den|vom|zum|zur|ans) {O}(.| in {T}.| seit {d}.| und zahlt dafür.)
(Sie|Er|Ich|Die Gäste|Unsere Tochter|{F}) (kam|ging|zog|fuhr|muss|will|wechselt) (ins|zum|zur|in das|in die|vom|aus dem) {O}(.| und blieb bis {d}.| in {T}.)
(als|die {w}|der Vertrag|das Ende|Mitglied|{J}) (des|der|vom|beim|im) {O} (in {T}|seit {d}|ist weg|hat geschrieben|)
(Heute|Morgen|Sonst|Dort|Hier|Zum Glück|Leider|Dann) (braucht|bietet|liefert|hilft|bezahlt|sucht|verlangt|baut|hat) {O} (mir |uns |)({n} Tage|einen {w}|die {w}|das {w}|zu lange|nichts)(.| für {T}.)
{O} (bietet|schickt|hat|gibt|verkauft|schuldet|bringt) (mir|uns|dem Kunden|{P}) (einen {w}|die {w}|ein {w}|kein {w}|{n} Euro)(.| an.| geschickt.| seit {d}.)
(Die {w}|Das {w}|Der {w}|Alles hier) (riecht nach|ist aus|schmeckt nach|besteht aus|sieht aus wie|kommt mit) {w}(.| und {w}.|, nicht aus {w}.)
Dr. {t} (hat|war|kommt|schickt|sagt) (das Bild geschickt|nicht da|morgen|die {w}|nichts)(.| Die {w} auch.)
(Danke|Hallo|Liebe Grüße|Bis bald), {N}!
(Bitte|Dann|Und|Also) (sagen Sie|schreiben Sie|fragen Sie|überweisen Sie|bringen Sie) (es |das |)(der |dem |){O}(.|, dass die {w} fehlt.| bis {d}.)
{O} (sagt|hält|führt|fängt|bietet|zahlt|hat|will|braucht|möchte|schreibt|verlor|sucht), (die {w}|das {w}|der {w}|dass alles) (ist|sei|war|fehlt|stimmt) (aus {T}|neu|da|zu alt|nicht).
{O}: (die {w} ist da|bitte anrufen|Rechnung offen|Der {w} fehlt|Termin am {d}|{n} Stück)
(Das|Unser|Ein|Mein) (Regal|Sofa|Modell|Bett|Rad|Set|Kissen|Muster|Paket) {x} (in Weiß|in Blau|ist ausverkauft|gefällt mir|wackelt|passt nicht|kostet {n} Euro)(.|, das andere nicht.)
(Lampe|Tisch|Stuhl|Schrank|Tapete|Modell|Serie|Farbe) {x}(, {n} Stück|: ausverkauft| in Schwarz|, Größe {n})
(Nachbarin|Kollege|Kollegin|Kunde|Kundin|Patient|Onkel|Tante|Zeugin|Schwester|Bruder|Vermieter) ({N}|{P}|{j}|{t}) (war da|hat angerufen|weiß Bescheid|kommt morgen).
({F}|{P}|{t}|{F} {t}|{F} {j}) (hat noch nicht unterschrieben|braucht den Schlüssel|ist krank|weiß das|kommt später|hat die {w} kaputt gemacht|wartet).
(Mein Sohn|Meine Tochter|Mein Kollege|Ihre Mitarbeiterin|Meine Frau|Der Junge) ({F}|{P}) (hat das gemacht|ist {n}|fragt danach|braucht Hilfe).
{N}, {F}
{j}, {F}
{t}, {F}
Am (Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag) (war|ist|kommt|habe|hat|geht) (ich|er|sie|der {S}|die {w}|nichts|{P}) (da|hier|krank|nicht|gekauft|bestellt).
(Der|Die|Das|Ein|Eine|Mein|Unser|Ihr) {w} (ist|war|hat|geht|kommt|liegt|steht|macht|braucht) (nicht|kaputt|zu groß|zu klein|blau|ein {w}|keinen {w}|im {w}|neben dem {w})(.|, was nun?| seit {d}.)
(Der|Ein|Mein|Unser|Jeder) (Verkäufer|Käufer|Mieter|Vermieter|Anrufer|Besitzer|Empfänger|Kunde|Nutzer|Leser|Teilnehmer|Bewerber|Schüler|Student|Fahrgast|Gast|Zeuge|Nachbar) (hat|will|muss|zahlt|unterschreibt|wartet|bekommt|klagt) (nichts|das Geld|einen {w}|die {w}|noch)(.| bis {d}.)
(Der|Ein|Mein|Unser) (Lüfter|Toaster|Trockner|Mixer|Filter|Stecker|Adapter|Akkuschrauber|Beamer|Router|Scanner|Kopierer|Fernseher|Lautsprecher|Bohrer|Hammer|Kühler|Heizkörper|Schraubenzieher|Rasierer|Roller|Trecker|Anhänger|Koffer|Teller) (ist|war|geht|läuft|klemmt|brummt|fehlt|passt) (nicht|laut|kaputt|zu heiß|im Keller).
Gibt es (Rabatt|Hilfe|Karten|Plätze) für (Rentner|Studenten|Schüler|Kinder|Lehrer|Ärzte|Künstler|Mieter|Eltern)?
(Rufen Sie|Fragen Sie|Ich brauche|Holen Sie) (einen|Ihren|bitte einen) (Klempner|Elektriker|Arzt|Anwalt|Schlosser|Techniker)(.|!|, bevor Sie die {w} nehmen.)
(Der|Die|Das|Ein|Eine|Mein|Unser|Ihr|Kein|Dieser|Jede) {a} (ist|war|hat|geht|kommt|liegt|steht|macht|braucht|fehlt|bleibt) (nicht|kaputt|zu groß|zu klein|blau|im {w}|neben dem {w}|leer|teuer|kalt)(.|, was nun?| seit {d}.)
(Beim|Vor dem|Nach dem|Im|Am|Zum|Vom|Ohne|Trotz|Mit dem|Hinter dem|Unter dem|Kein|Viel|Mehr) {a} (war|ist|hat|haben|gibt es|kommt|bleibt|wird) (ich|er|sie|nichts|alles|es) (krank|nicht|gut|noch|{w}|kalt|still).
{a} (und|oder|statt|um) {a}
(Viel|Wenig|Mehr|Kein|Etwas|Genug) {a}(.|, bitte.| für {n} Personen.)
(Der Käufer|Der Kunde|Er|Sie|Wer) (zahlt|trägt|holt|sucht|bringt|braucht|will) (das|den|die|einen|ein) {a}(.| bis {d}.)
(ein|eine|kein|der|die|das|mein) (alter|altes|neue|neuer|großes|kleine|roter|guter|türkischer|italienische) {a}
(Bei|Zu|Mit|Ohne|Trotz) (starkem|viel|wenig|gutem|schlechtem|) {a} (geht das nicht|bleibt es zu|hilft das {w}|fällt alles aus).
(Der|Ein|Mein|Unser) (Läufer|Reiniger|Träger|Ständer|Halter|Melder|Zähler|Regler|Wächter|Sender|Empfänger|Schieber|Öffner|Spender|Binder|Ordner|Hocker|Leser|Lader|Starter|Verteiler|Schlitten|Zeiger|Wandler|Verstärker|Kleber|Entkalker|Weichspüler|Untersetzer|Topflappen|Flaschenöffner|Staubfänger) (im {w}|am {w}|von {d}|aus Holz|) (ist|war|geht|rutscht|klemmt|fehlt|passt|klebt|leckt) (nicht|kaputt|weg|zu groß|nass|noch).
`.trim().split('\n')
