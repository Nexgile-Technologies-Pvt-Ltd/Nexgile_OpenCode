/**
 * Words that people use for the same thing. The titles and the words of the catalogue say "older version", and somebody asks for the "earlier" one, or
 * for „die frühere Fassung“. Each line is one group of one language; the groups of both languages are together, as in the catalogue. A word that means
 * two things stands in no group: "bin" and „Bank“ would find more than they should.
 */
const GROUPS = `
make create new set-up build generate
anlegen erstellen machen neu neuer neue neues neuen aufsetzen einrichten eröffnen
add append insert enter
replace swap exchange
ersetzen tauschen austauschen
hinzufügen anhängen einfügen eintragen aufnehmen ergänzen
delete remove erase trash discard rid thrown threw
löschen entfernen wegwerfen weggeworfen
change edit update modify correct adjust fix
ändern bearbeiten anpassen verbessern korrigieren aktualisieren
send mail-out dispatch
schicken senden verschicken versenden
version edition revision
version fassung stand
older old earlier previous former
ältere alte frühere vorige vorherige letzte
recent recently lately last latest newest
zuletzt neueste kürzlich letzte
picture image photo
bild foto abbildung
chart diagram graph
diagramm schaubild
sheet tab worksheet
blatt tabellenblatt blätter
workbook spreadsheet excel
arbeitsmappe excel excel-datei
customer client
kunde kundin auftraggeber
company firm organisation organization business
firma unternehmen betrieb
people persons members participants
leute personen mitglieder teilnehmer
meeting appointment call
besprechung termin treffen sitzung
phone call telephone
telefonat anruf telefon
price cost costs
preis kostet kosten
finish complete done close end tick
erledigen erledigt abschließen beenden schließen abhaken fertig
start begin launch run
starten beginnen anfangen loslegen
again rerun repeat
erneut nochmal wiederholen
right rights permission permissions access allowed
recht rechte berechtigung berechtigungen zugriff darf dürfen
folder directory
ordner verzeichnis
file document
datei dokument
attachment attachments attached
anhang anhänge anlage anlagen
comment note remark annotation
kommentar notiz anmerkung bemerkung
answer reply respond
antworten beantworten erwidern
copy duplicate clone
kopieren duplizieren
move shift drag
verschieben schieben bewegen
restore recover undelete revert
bring get fetch
wiederherstellen zurückholen zurücksetzen
quote offer quotation
angebot offerte
deal opportunity
deal verkaufschance geschäft
stage phase step
phase stufe etappe
place location
ort standort
button choice option
knopf knöpfe schaltfläche auswahl
connect join link associate attach
verbinden verknüpfen zuordnen verlinken
issue ticket bug
vorgang ticket fehler
assign hand transfer
zuweisen übergeben übertragen
export download
exportieren herunterladen
invite invitation
einladen einladung
watch follow observe
beobachten folgen verfolgen
lock protect reserve
sperren schützen reservieren
hour hours time
stunde stunden zeit
history past happened log
verlauf passiert geschichte protokoll
search find look list read see show view display
suchen finden auflisten lesen sehen zeigen ansehen anzeigen
stop end cancel quit
anhalten beenden stoppen aufhören
count number
anzahl zahl zählen
bold colour color format look
fett farbe gelb formatieren aussehen
row line entry record
zeile eintrag datensatz
publish public release
veröffentlichen veröffentlicht öffentlich
different difference differences compare
unterschied unterschiede vergleichen anders
article post
artikel beitrag
branch fork
work working works
colleague coworker employee
kollege kollegin mitarbeiter
newsletter mailing
newsletter rundbrief
number numbers figure figures
zahlen kennzahlen
`
  .trim()
  .split('\n')
  .map((line) => line.split(' '))

/** How much a word of the same group is worth beside the word itself: enough to find it, and never as much as the word that somebody wrote. */
export const OF_THE_SAME = 0.75

/** For each word, in the form in which the search keeps it, the others that mean the same. */
export function sameWork(formOf: (text: string) => string[]): ReadonlyMap<string, readonly string[]> {
  const groups = GROUPS.map((words) => [...new Set(words.flatMap((word) => formOf(word)))])
  const all = new Map<string, Set<string>>()
  for (const group of groups) for (const word of group) all.set(word, new Set([...(all.get(word) ?? []), ...group.filter((other) => other !== word)]))
  return new Map([...all].map(([word, others]) => [word, [...others]]))
}
