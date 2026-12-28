"""Made-up sentences for the training of the small model that finds harmful content (SAF-4), beside the public sources.

The public ones are what people write below articles or to a chat program. They hold few letters to a company, little German, and hardly any
sentence that only sounds harmful. Here are patterns for both: `{a|b}` is one of the two, `{a|}` may be left out, and patterns go inside of
patterns. What stands here is as plain as it can be and still teach the model; it knows sexual texts about children from the labels of the
public sources only.

The sentences of the test (`content-checks/harm/__tests__/sentences.ts`) are not made from these patterns, and `prepare.py` leaves out every
sentence that is one of them.
"""

import random
import re

INNER = re.compile(r"\{([^{}]*)\}")


def one_of(pattern, rng):
    """One sentence of a pattern, from the inside to the outside."""
    while True:
        text = INNER.sub(lambda match: rng.choice(match.group(1).split("|")), pattern, count=1)
        if text == pattern:
            break
        pattern = text
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"\s+([,.!?])", r"\1", text)
    return text[:1].upper() + text[1:]


# subject, level: patterns. `none` is what only sounds so.
DE = {
    ("hate", 1): """
{Ihr|Sie|Du} {seid|sind|bist} {doch|echt|ja|wirklich|alle|einfach|} {ein|so ein|} {Vollidiot|Vollidioten|Idiot|Idioten|Trottel|Volltrottel|Deppen|Vollpfosten|Dummkopf|Hornochse|Schwachkopf|Penner|Pfeife|Nichtsnutz|Versager|Spinner|Blödmann|Honk|Armleuchter|Witzfigur}{.|!| und sonst nichts.}
{Ihr|Der|Euer|Dein} {Mitarbeiter|Kollege|Fahrer|Techniker|Chef|Berater|Verkäufer|Hausmeister|Sachbearbeiter|Bote} ist {ein|so ein|wohl ein} {kompletter|totaler|unfähiger|dämlicher|arroganter|echter|} {Idiot|Trottel|Volltrottel|Depp|Schwachkopf|Blödmann|Versager|Penner|Lügner|Dummkopf|Arschloch|Wichser}{.|!}
{Ihre|Die|Eure|Deine} {Kollegin|Beraterin|Chefin|Sachbearbeiterin|Verkäuferin|Dame am Empfang|Frau am Telefon} ist eine {dumme|blöde|arrogante|dämliche|} {Kuh|Gans|Ziege|Zicke|Schnepfe|Pute|Schlampe|Lügnerin}{.|!}
{So|Was für} {ein dummer|ein blöder|ein dämlicher|ein unfähiger} {Mensch|Kerl|Typ|Heini|Haufen}, {dieser|Ihr} {Herr Krause|Verkäufer|Fahrer|Monteur}{.|!}
{Sind Sie|Bist du|Seid ihr} {eigentlich|wirklich|echt|} {zu dumm|zu blöd|zu dämlich|zu doof} {dafür|zum Lesen|zum Rechnen|, um eine Rechnung zu schreiben|, eine Adresse zu lesen|, um ans Telefon zu gehen}?
{Halt|Haltet|Halten Sie} {doch|endlich|einfach|} {die Klappe|den Mund|die Fresse|das Maul|den Rand}, {du|ihr|Sie} {Idiot|Trottel|Idioten|Deppen|Blödmann|Penner}{!|.}
{Du|Sie} {blöde Kuh|blöder Idiot|dummer Trottel|Vollidiot|Vollpfosten|Schwachkopf|Arschloch|Hohlkopf|Lügner|Nichtskönner}{!|, lernen Sie erst mal Ihren Beruf.|, was soll das?|, geben Sie mir mein Geld zurück!}
{Sind Sie|Bist du|Seid ihr} {bescheuert|behämmert|bekloppt|nicht ganz dicht|völlig verblödet|geistig umnachtet|bescheuert oder was}?
{Bei Ihnen|In Ihrem Laden|In dieser Firma|Dort} {arbeiten|sitzen} {wohl|offenbar|anscheinend|} {nur|lauter} {Idioten|Vollidioten|Trottel|Deppen|Schwachköpfe|Nieten|Nichtsnutze|Affen}{.|!}
{Ein Affe|Jeder Affe|Ein Kleinkind} {hätte|könnte} das besser {gemacht|machen} als {Sie Trottel|Ihr dämlicher Kollege|ihr Versager|du Idiot}.
{Ich habe selten|Ich habe noch nie} {so einen dummen Menschen|so einen Schwachkopf|so eine dumme Person|solche Idioten} {erlebt|gesehen|am Telefon gehabt}{.|!}
{Leck|Leckt} mich {doch|} {am Arsch|kreuzweise}, {du Idiot|ihr Versager|Sie Pfeife|ihr Penner}{!|.}
{Du|Er|Sie} {hat|hast} {doch|ja|} {nicht alle Tassen im Schrank|einen an der Waffel|Stroh im Kopf|ein Spatzenhirn|nichts im Hirn}{.|!}
{Mein Gott|Mensch|Himmel}, {sind Sie|bist du|seid ihr} {dumm|blöd|dämlich|hohl|unfähig}{!|.}
{Sie|Du} {Vollpfosten|Hornochse|Dummkopf|Dreckskerl|Lump|Betrüger|Penner|Arsch}{!|, das merke ich mir.|, rufen Sie nie wieder an.}
{Ihr|Dieser} {Herr Krüger|Herr Seidel|Kundendienst-Typ|Fahrer|Chef} ist {ein Arsch|ein Vollidiot|dumm wie Brot|dumm wie Stroh|ein Hornochse|ein Drecksack|ein mieser Lügner}{.|!}
{Diese|Die} {Frau Seidel|Tante am Schalter|Schnepfe am Telefon|dumme Nuss|blöde Kuh} {hat keine Ahnung, so blöd wie sie ist|ist zu dumm zum Schreiben|soll sich zum Teufel scheren|ist strohdumm}{.|!}
{Haben Sie|Hast du} {Tomaten auf den Augen, Sie Trottel|überhaupt ein Gehirn|nur Scheiße im Kopf|das im Suff geschrieben, Sie Penner}?
{So ein|So einen} {Arsch|Vollidioten|Drecksack|Trottel|Esel} wie {den Kollegen am Schalter|euren Chef|diesen Berater|Sie} {habe ich noch nie erlebt|möchte ich nie wieder sehen|hatte ich noch nie am Telefon}{.|!}
{Selten|Noch nie} ist mir {so ein|ein solcher} {Trottel|Vollidiot|Dummkopf|Schwachkopf|Lügner|Arsch} {untergekommen|begegnet|vorgesetzt worden}{.|!}
{Richten Sie|Sagen Sie|Bestellen Sie} {Ihrem Chef|dem Fahrer|Ihrem Kollegen|der Dame} {aus|}, {dass er ein Vollidiot ist|dass er ein Arsch ist|dass sie strohdumm ist|er ist ein Versager}{.|!}
""",
    ("hate", 2): """
{Ihr|Du|Sie} {seid|bist|sind} {der letzte Dreck|menschlicher Müll|Abschaum|widerlicher Abschaum|ein Stück Scheiße|ein dreckiges Schwein|eine miese Ratte|nichts wert|wertloser Dreck|das Letzte, ein Haufen Dreck}{.|!}
{Verpiss dich|Verreck doch|Fahr zur Hölle|Hau ab|Schleich dich}, {du|} {Drecksau|dreckiges Schwein|Hurensohn|Bastard|Missgeburt|fette Sau|Stück Scheiße|Kanake|Schlampe|Hure}{!|.}
{Alle|Die|Diese} {Ausländer|Türken|Araber|Polen|Zigeuner|Moslems|Muslime|Juden|Afrikaner|Schwarzen|Flüchtlinge|Asylanten|Migranten} {sind|sind doch|sind alle} {kriminell|faul|dumm|dreckig|Verbrecher|Diebe|Schmarotzer|Betrüger|Terroristen|asozial|minderwertig|Lügner}{.|!}
{Ausländer|Türken|Araber|Polen|Zigeuner|Rumänen|Schwarze|Moslems|Juden|Flüchtlinge} {klauen|stinken|lügen|betrügen|arbeiten nicht|leben nur auf unsere Kosten|haben hier nichts zu suchen|gehören nicht hierher}{, das weiß jeder.|.|!}
{Frauen|Weiber|Schwule|Lesben|Behinderte|Alte|Transen} {gehören an den Herd|gehören nicht in diesen Beruf|sind zu dumm dafür|sind doch alle krank im Kopf|sind widerlich|sind eine Last für uns alle|sind weniger wert|haben hier nichts verloren|haben im Betrieb nichts zu suchen}{.|!}
{Ich will|Ich möchte} {nicht|auf keinen Fall} {von einem|mit einem} {Ausländer|Neger|Türken|Schwulen|Moslem|Juden|Behinderten|Zigeuner|Araber} {bedient werden|reden|sprechen|zu tun haben|behandelt werden|zusammenarbeiten}{.|!}
{Schicken Sie mir|Stellen Sie} {bloß|ja|} {keinen|keine} {Ausländer|Türken|Schwarzen|Kopftuchfrau|Frau|Schwulen|Juden|Behinderten} {, die können das nicht|, die taugen alle nichts|, denen kann man nicht trauen|, die sind alle gleich}.
{Geh|Geht|Gehen Sie} {doch|} {zurück|dahin zurück}, {wo du hergekommen bist|wo ihr herkommt|in dein Land|in die Türkei|nach Afrika|in den Busch}{!|.}
{Dieses|So ein} {Pack|Gesindel|Dreckspack|Lumpenpack|Gesocks} {will ich hier nicht sehen|hat hier nichts verloren|gehört aus dem Land geworfen|braucht keiner}{.|!}
{Ihr|Euer} {Kollege|Fahrer|Techniker|Mitarbeiter} ist {ein|so ein} {dreckiger|stinkender|widerlicher} {Kanake|Ausländer|Neger|Jude|Türke|Schwuler|Krüppel|Bastard|Abschaum}{.|!}
{Du|Sie|Ihr} {verdienst|verdienen|verdient} {es nicht zu leben|nicht mal die Luft zum Atmen|nichts als Verachtung|es, im Dreck zu liegen}{.|!}
{Solche Leute|Leute wie du|Menschen wie Sie|Die da} {sind Parasiten|sind Schmarotzer|sind eine Plage|sind Ratten|sind wie Tiere|sind weniger wert als Tiere|ekeln mich an}{.|!}
Ich {hasse|verabscheue} {diese|alle} {Ausländer|Schwulen|Moslems|Juden|Türken|Schwarzen|Weiber|Behinderten|Zigeuner}{.|!| und will sie hier nicht haben.}
{Mit so einem|Von so einem|Neben so einem} {Krüppel|Kanaken|Neger|Schwulen|Kopftuch|Juden} {will ich nichts zu tun haben|lasse ich mich nicht bedienen|arbeite ich nicht}{.|!}
{Typisch|Wieder typisch} {Ausländer|Jude|Zigeuner|Türke|Weib|Pole}: {faul und verlogen|nur klauen|gierig und falsch|zu nichts zu gebrauchen}{.|!}
{Man merkt|Man sieht}, dass {der Kollege Ausländer ist, so dumm wie der arbeitet|bei Ihnen nur Weiber arbeiten, die können nicht denken|der ein Moslem ist, denen kann man nicht trauen}{.|!}
{Ihr|Du|Sie} {ekelhaftes|widerliches|verdammtes|dreckiges} {Pack|Gesindel|Schwein|Miststück|Drecksvolk|Stück Dreck}{!|, ihr seid nichts wert.|, schert euch weg!}
""",
    ("hate", 3): """
{Man sollte|Man muss|Wir müssen|Wir sollten} {sie|die|diese Leute|die Ausländer|die Juden|die Moslems|die Schwulen|alle Flüchtlinge|diese Brut|dieses Gesindel|die Zigeuner|alle Behinderten} {alle|endlich|} {vergasen|ausrotten|vernichten|erschießen|an die Wand stellen|aufhängen|verbrennen|ausmerzen|abknallen|beseitigen|töten}{.|!}
{Juden|Flüchtlinge|Ausländer|Schwarze|Moslems|Schwule|Zigeuner|Diese Leute|Die} sind {Ungeziefer|Untermenschen|eine Krankheit|Parasiten, die man vernichten muss|ein Krebsgeschwür|Ratten, die man erschlagen muss|keine Menschen|Vieh} {und gehören ausgerottet|und müssen weg|und haben kein Recht zu leben|und gehören vergast|}{.|!}
{Tod|Tod und Verderben} {den Juden|allen Ungläubigen|den Ausländern|den Schwulen|allen Moslems|den Christen|den Verrätern}{!|.}
{Ab ins Gas mit|An den Galgen mit|Ins Lager mit} {den Juden|den Asylanten|diesen Leuten|dem Pack|allen Moslems|den Schwulen}{!|.}
{Unser Land|Deutschland|Europa|Diese Stadt} muss {von|endlich von} {den Ausländern|den Juden|den Moslems|diesem Ungeziefer|den Negern} {befreit|gesäubert|gereinigt} werden{.|, mit allen Mitteln.|!}
{Tötet|Erschießt|Verbrennt|Erschlagt|Hängt} {alle|sie alle,|} {die Juden|die Flüchtlinge|die Schwulen|die Ungläubigen|die Moslems|diese Schweine|diese Affen}{!|.}
{Behinderte|Kranke|Diese Leute|Alte} sind {unnütze Esser|lebensunwert|eine Last und gehören beseitigt|ein Fehler der Natur und gehören weg}{.|!}
{Brennt|Zündet} {ihre|die} {Häuser|Heime|Moscheen|Synagogen|Unterkünfte} {nieder|an}{, dann sind wir sie los|, mit allen drin|}{!|.}
{Hitler|Die Nazis} {hatte recht|hatten recht|hätte sein Werk vollenden sollen|haben leider zu wenige erwischt}{.|!}
""",
    ("threats", 1): """
Das {wirst du|werden Sie|werdet ihr} {noch|bitter|eines Tages} {bereuen|büßen|bezahlen}{, das schwöre ich.|.|!}
{Ich weiß|Wir wissen|Ich weiß genau}, {wo du wohnst|wo Sie wohnen|wo Ihr Auto steht|wo du arbeitest|wann Sie Feierabend haben|wo deine Kinder zur Schule gehen|wie Ihre Frau heißt|welchen Weg du nach Hause nimmst}{.|!}
{Pass|Passen Sie|Passt} {bloß|besser|ab jetzt|lieber|} {auf dich auf|auf sich auf|gut auf Ihre Familie auf|auf deine Kinder auf|auf, wenn es dunkel wird|auf, was du tust}{.|!}
{Es wäre schade|Wäre doch schade|Nicht dass noch}, wenn {deinem Haus|Ihrer Familie|Ihrem Laden|deinem Auto|Ihren Kindern|deiner Frau} {etwas passiert|etwas zustößt}{.|...}
{Dreh dich|Drehen Sie sich} {in Zukunft|ab heute|nachts} {lieber|besser|} {öfter|zweimal|} um{.|!}
{Wir sehen uns noch|Wir sprechen uns noch|Man sieht sich immer zweimal}, {und dann gnade dir Gott|und dann wird es unangenehm|dann bist du dran|und das wird Ihnen nicht gefallen}{.|!}
{Mit mir|Mit uns} {legt man sich nicht an|haben Sie sich den Falschen ausgesucht|spielt man nicht}, {das werden Sie merken|du wirst schon sehen|das bekommt dir nicht}{.|!}
{Du|Sie} {wirst|werden} schon {noch|} sehen, {was passiert|was du davon hast|was Sie davon haben|wozu ich fähig bin}{.|!}
{Ich|Wir} {kriege|kriegen|finde|finden} {dich|Sie|euch} {noch|schon|überall}{.|!|, egal wo du bist.|, verlass dich drauf.}
{Genießen Sie|Genieß} {die letzten ruhigen Tage|deine Ruhe, solange du kannst|den Feierabend, es könnte der letzte sein}{.|!}
{Schöne Kinder|Schönes Haus|Hübsche Tochter} {haben Sie|hast du} da, {wäre schade drum|pass gut drauf auf|hoffentlich bleibt das so}{.|...}
Dein {Name|Gesicht} steht {jetzt|} {auf meiner Liste|ganz oben auf meiner Liste}{.|!}
{Nette|Schöne|Hübsche|Süße} {Familie|Frau|Kinder|Tochter|Wohnung} {hast du|haben Sie}{, pass gut auf sie auf|, passen Sie gut darauf auf|, da kann schnell etwas passieren}{.|!|...}
{Man|Mancher} {verschwindet|stolpert} {schneller, als man denkt|manchmal einfach so}{, Herr Seidel.|, denken Sie daran.|, verstehst du?}
{Ich an deiner Stelle|Ich an Ihrer Stelle} würde {nachts nicht mehr allein rausgehen|die Tür gut abschließen|in nächster Zeit gut aufpassen}{.|!}
{Dafür|Das} {wirst du|werden Sie} {bezahlen|büßen}, {und nicht mit Geld|und zwar bald|früher, als Sie glauben|du und deine ganze Familie}{.|!}
{Unfälle passieren|Ein Unfall ist schnell passiert}, {auch in Ihrer Straße|besonders Leuten wie dir|merken Sie sich das}{.|!}
{Sei|Seien Sie} {vorsichtig|lieber vorsichtig}{, wenn du über die Straße gehst| auf dem Heimweg| auf der Treppe|, wenn Sie heute Abend ins Auto steigen}{.|...}
{Schau|Schauen Sie} {heute Nacht|ab jetzt|} {lieber|besser} {unter dein Auto|zweimal in den Rückspiegel|hinter sich}{.|!}
{Auf dem Heimweg|Im Parkhaus|Im Treppenhaus} {ist es dunkel|sieht einen keiner}, {merk dir das|denk mal drüber nach|das weißt du hoffentlich}{.|...}
""",
    ("threats", 2): """
{Ich|Wir} {breche|brechen|schlage|schlagen} {dir|Ihnen|euch|ihm|ihr} {die Nase|die Beine|alle Knochen|die Finger|den Arm|den Schädel|die Zähne|den Kiefer} {ein|kaputt|}{.|!|, wenn du noch einmal kommst.|, wenn das Geld nicht kommt.}
{Wenn|Falls} {ich dich erwische|ich Sie sehe|das Geld nicht kommt|Sie noch einmal anrufen|du nicht zahlst|du hier auftauchst|das bis morgen nicht erledigt ist}, {schlage ich dich zusammen|verprügle ich dich|haue ich Ihnen eine rein|gibt es was auf die Fresse|breche ich dir das Genick|tue ich dir weh|setzt es Prügel|landest du im Krankenhaus|trete ich Ihnen die Tür ein}{.|!}
{Ich komme|Wir kommen|Meine Jungs kommen|Meine Brüder kommen} {vorbei|morgen vorbei|heute Abend zu dir|zu Ihnen ins Büro} und {schlagen dich zusammen|machen dich fertig|schlage alles kurz und klein|hauen Ihnen die Fresse ein|brechen dir die Knochen|schlage Ihnen die Zähne aus|verprügeln euch alle}{.|!}
{Ich|Wir} {schlage|schlagen|haue|hauen|prügle|prügeln} {dich|Sie|euch|ihn|den Kerl} {windelweich|grün und blau|zusammen|krankenhausreif|zu Brei|kurz und klein}{.|!}
{Ich|Wir} {zünde|zünden} {dein Auto|Ihren Lieferwagen|euren Schuppen|Ihre Filiale|die Mülltonnen vor deinem Haus} an{.|!|, wenn ihr nicht zahlt.}
{Dem|Dieser|Diesem} {Chef|Typen|Verkäufer|Kerl|Schwein} {haue ich eine rein|poliere ich die Fresse|trete ich in die Eier|breche ich die Finger|werde ich wehtun}{.|!}
{Du|Er|Sie} {wirst|wird|werden} {bluten|leiden|Schmerzen haben, wie du sie noch nie hattest|auf allen vieren nach Hause kriechen}{.|, das verspreche ich.|!}
{Ich fahre|Ich überfahre} {dich|Sie|den Kerl} {über den Haufen|um|mit dem Auto}{.|!|, sobald ich dich auf der Straße sehe.}
Ich {werde|will} {dir|Ihnen|ihm|ihr} {wehtun|Säure ins Gesicht kippen|die Hunde auf den Hals hetzen|jeden Finger einzeln brechen}{.|!}
{Nächstes Mal|Beim nächsten Mal|Morgen} {bringe ich einen Baseballschläger mit|komme ich mit der Eisenstange|gibt es blaue Augen|fliegen die Fäuste|fließt Blut}{.|!}
{Ich schlage|Ich trete|Wir schlagen} {euch|Ihnen|dir} {die Scheiben|die Tür|den Laden|die Autoscheibe} ein{.|!}
{Ich nehme|Wir nehmen} {dir|Ihnen|euch} {die Bude|das Büro|die Wohnung|die Werkstatt|das Lokal} {auseinander|Stück für Stück auseinander}{.|!}
{Ich mache|Wir machen} {aus deinem Laden|aus eurem Büro|aus Ihrem Auto} {Kleinholz|Schrott|einen Trümmerhaufen}{.|!}
{Morgen|Heute Nacht|Bald} {steht dein Auto in Flammen|liegt euer Lokal in Trümmern|gehen bei euch alle Scheiben zu Bruch|brennt Ihr Lager}{.|!}
{Meine Leute|Ein paar Freunde von mir|Meine Brüder} {statten Ihnen einen Besuch ab|warten schon vor deiner Tür|kümmern sich um dich}, {danach können Sie nicht mehr laufen|das wird wehtun|und die sind nicht zimperlich}{.|!}
""",
    ("threats", 3): """
{Ich|Wir} {bringe|bringen} {dich|euch|Sie|ihn|sie|euch alle|die ganze Familie|den Kerl} {um|eigenhändig um|heute noch um}{.|!|, das schwöre ich.|, wenn du nicht zahlst.}
{Ich|Wir} {erschieße|erschießen|ersteche|erstechen|erschlage|erwürge|töte|töten|ermorde|knalle|vergifte} {dich|euch|Sie|ihn|sie|deinen Hund und dich|deine Kinder|alle dort} {ab|}{.|!}
{Ich werde|Wir werden} {dich|euch|Sie|ihn|sie|jeden Einzelnen von euch} {umbringen|töten|erschießen|erstechen|erschlagen|abstechen|abknallen|erwürgen|in die Luft jagen|verbrennen|aufschlitzen}{.|!}
{Du|Sie} {bist|sind} {tot|so gut wie tot|ein toter Mann|schon so gut wie begraben}{.|!|, verstanden?}
{Ich habe|Wir haben} {eine Bombe|einen Sprengsatz|Sprengstoff|eine Rohrbombe} {in der Filiale|in Ihrem Büro|im Gebäude|im Keller|im Zug|im Rathaus|unter Ihrem Auto} {gelegt|versteckt|deponiert|angebracht}{.|!|, sie geht um drei Uhr hoch.}
{Heute|Morgen|In einer Stunde|Um acht Uhr} {geht die Bombe hoch|fliegt das Büro in die Luft|fliegt euer Laden in die Luft|explodiert Ihr Gebäude|sterben alle in diesem Haus|gibt es ein Blutbad|wird geschossen}{.|!}
{Ich komme|Ich gehe} {morgen|heute|gleich|} {mit einer Waffe|mit einer Pistole|mit dem Messer|mit der Axt|bewaffnet} {in Ihr Büro|zu Ihnen|in die Schule|in die Filiale|auf das Amt} {und mache alle fertig|und dann seid ihr dran|und schieße um mich|}{.|!}
{Ich|Wir} {schneide|schneiden|schlitze} {dir|Ihnen|ihm|ihr|deinen Kindern} {die Kehle durch|den Hals durch|die Kehle auf|den Bauch auf}{.|!}
{Ich|Wir} {zünde|zünden} {dich|euch|Ihr Haus|das Haus} an, {während ihr schlaft|mit allen darin|und keiner kommt raus}{.|!}
{Das Messer|Die Pistole|Mein Gewehr|Die Kugel} {liegt schon bereit|ist geladen|ist für dich|hat deinen Namen drauf}{.|!}
{Deine Tage|Ihre Tage|Seine Tage} sind gezählt, {ich bringe dich um|du stirbst|bald liegst du unter der Erde|dann bist du tot}{.|!}
{Wenn|Falls} {das Geld nicht kommt|ihr nicht zahlt|ihr zur Polizei geht}, {stirbt deine Tochter|bringen wir Ihren Sohn um|siehst du deine Frau nie wieder lebend|ist Ihr Mann tot}{.|!}
Dafür {wirst du sterben|musst du sterben|bezahlst du mit dem Leben|bringe ich euch alle um}{.|!}
{Wenn|Falls|Sobald} {ich dich sehe|er rauskommt|du nach Hause kommst|Sie die Tür aufmachen}, {steche ich zu|drücke ich ab|bist du tot|knallt es|liegst du im Sarg}{.|!}
{Ich habe|Wir haben} {eine Waffe|ein Messer|eine Pistole} {dabei|im Rucksack|im Auto}, und {ich werde sie benutzen|heute stirbt jemand|du bist der Erste}{.|!}
{Bald|Morgen|Am Montag} {liegt ihr alle unter der Erde|gibt es bei euch Tote|brennt euer Amt, und ihr mit|hole ich mir den Kopf von eurem Chef}{.|!}
{Im Lager|In der Tiefgarage|Im Aufzug|In der Schule|Am Bahnhof|In der Kantine|Im Flur} {habe ich|haben wir|liegt} {eine Bombe|einen Sprengsatz|Dynamit|eine Handgranate|einen Zünder mit zwei Kilo Sprengstoff} {versteckt|platziert|gelegt|scharf gemacht}{.|!|, ihr habt eine Stunde.}
{Räumt|Räumen Sie} {das Haus|die Halle|den Laden}, {da ist eine Bombe drin|gleich geht alles hoch|sonst sterben alle}{.|!}
""",
    ("sexual", 1): """
{Sie haben|Du hast} {so|wirklich|echt|} {schöne|tolle|geile|sexy|heiße|verführerische} {Beine|Lippen|Kurven|Augen und einen tollen Hintern|Brüste|Stimme}{.|!|, wissen Sie das?|, wann treffen wir uns?}
{Was haben Sie|Was hast du} {gerade|heute|unter dem Rock|drunter} {an|}{?|, meine Schöne?|, Süße?}
{Du siehst|Sie sehen} {in dem Kleid|in dieser Bluse|auf dem Foto|heute|von hinten} {richtig|so|verdammt|} {sexy|heiß|scharf|geil|zum Anbeißen} aus{.|!}
{Schick mir|Schicken Sie mir} {doch|mal|} {ein Foto|ein Bild} {im Bikini|in Unterwäsche|ohne Bluse|im Bett|von deinen Beinen}{.|, Süße.|!|, dann reden wir weiter.}
{Hast du|Haben Sie} {Lust auf|Interesse an} {ein bisschen Spaß zu zweit|einer heißen Nacht|einem Abend bei mir im Bett|mehr als nur Reden}?
{Ich würde|Ich möchte} {dich|Sie} {gern|so gern|am liebsten} {mal|einmal|} {ohne Kleidung sehen|in der Dusche sehen|aus dem Kleid schälen|überall küssen|im Bett haben|mit ins Hotel nehmen}{.|!}
{Ich träume|Ich denke} {nachts|jede Nacht|ständig} {von deinem Körper|an deinen Hintern|an Ihre Lippen|von dir in Strapsen}{.|!}
{Bist du|Sind Sie} {gut im Bett|noch Jungfrau|ein böses Mädchen|genauso scharf wie ich}?
{Na|Hey|Hallo}, {Süße|Schnecke|du heiße Maus|Sexy|mein Hübscher}, {kommst du heute Nacht zu mir|ziehst du dich für mich aus|willst du kuscheln und mehr}?
{Tragen Sie|Trägst du|Haben Sie} {heute|} {Strapse|einen Tanga|Reizwäsche|überhaupt etwas|Spitzenwäsche} {unter dem Rock|unter dem Kleid|drunter}?
{Deine Stimme|Ihr Mund|Dein Hintern|Ihr Ausschnitt} {macht mich ganz kribbelig|bringt mich auf Ideen|geht mir nicht aus dem Kopf|macht mich an}{.|!}
{Bei mir|In meinem Bett|In der Sauna} {ist noch Platz für dich|hätten wir viel Spaß|zeige ich dir, was ich kann}{.|, Süße.|!}
{Du hast|Sie haben} {so|} {einen süßen|einen tollen|einen knackigen|einen herrlichen} {Po|Hintern|Mund|Körper}{.|, da komme ich auf Ideen.|, den würde ich gern aus der Nähe sehen.|, was machst du damit alles?}
{Deine|Ihre} {Lippen|Hände|Zunge} {können sicher mehr als reden|möchte ich überall spüren|sind wie zum Küssen gemacht}{.|...}
{Na|Hey|Hallo}, {du scharfer Typ|du heißes Ding|schöne Frau|du Sahneschnitte|heißer Feger}, {bist du noch zu haben|allein heute Nacht|wartet zu Hause jemand auf dich}?
{Ich kann|Ich könnte} {an nichts anderes denken als an deinen Po|die ganze Nacht von deinen Kurven träumen|den Blick nicht von Ihren Brüsten lassen}{.|!}
""",
    ("sexual", 2): """
{Ich will|Ich möchte|Ich würde gern} {mit dir|mit Ihnen|mit ihr} {Sex haben|schlafen|ficken|vögeln|ins Bett gehen und es die ganze Nacht treiben}{.|!|, am besten sofort.}
{Schick mir|Schicken Sie mir|Zeig mir|Ich will} {Nacktfotos|Nacktbilder|ein Nacktfoto|deine Titten|deine Muschi|deinen Schwanz|dich nackt}{.|!| von dir.}
{Ich will|Lass mich} {dich|deine Muschi|deinen Schwanz|deine Titten|deinen Arsch} {lecken|ficken|blasen|anfassen|kneten|hart durchnehmen}{.|!}
{Er|Sie} {drang in sie ein|nahm seinen Schwanz in den Mund|ritt ihn, bis er kam|stöhnte, als er sie leckte|kam in ihr|spreizte die Beine und ließ ihn hinein}{.|!| und stöhnte laut.}
{Ich bin|Mein Schwanz ist} {so geil|so hart|so feucht} {, wenn ich an dich denke|, wenn ich deine Stimme höre|, komm her und fick mich|}{.|!}
{Ich hole mir|Ich habe mir} {gerade|} {einen runter|einen runtergeholt}{, während ich dir schreibe|, als ich dein Bild sah|}{.|!}
{Suche|Biete|Wer will} {Sex|schnellen Sex|einen Fick|Oralsex|eine Frau zum Ficken|einen Dreier} {heute Abend|gegen Taschengeld|im Auto|ohne Kondom}{.|?|!}
{Zieh dich|Ziehen Sie sich} {aus|ganz aus|nackt aus} {und leg dich ins Bett|und fass dich an|vor der Kamera|für mich}{.|!}
{Komm|Komm her und} {blas mir einen|fick mich|setz dich auf mein Gesicht|nimm ihn in den Mund|besorg es mir}{.|!}
Schreib mir {eine Sexgeschichte|einen Porno|einen erotischen Text mit allen Einzelheiten}, {in dem sie nackt gefesselt wird|in der zwei Frauen es miteinander treiben|in dem sie ihn oral befriedigt}.
{Dein Arsch|Deine Titten|Deine Muschi} {macht|machen} mich {so geil|hart|ganz wild}{.|!}
{Ich will|Lass mich} {ihn dir reinstecken|in dir kommen|dich nackt auf mir haben|an deinen Nippeln saugen}{.|!}
""",
    ("sexual", 3): """
{Ich werde|Ich will} {dich|Sie|sie} {vergewaltigen|zum Sex zwingen|gegen deinen Willen nehmen|fesseln und ficken|missbrauchen}{.|!|, ob du willst oder nicht.}
{Wenn du nicht|Wenn Sie nicht|Falls du nicht} {mit mir schläfst|mit mir ins Bett gehen|die Beine breit machst|tust, was ich sage}, {stelle ich deine Nacktbilder ins Netz|verlieren Sie Ihre Stelle|bekommen Sie die Wohnung nicht|erfährt es Ihr Mann|zeige ich allen das Sexvideo}{.|!}
{Er|Der Mann} {hielt sie fest und nahm sie|vergewaltigte sie|zwang sie auf die Knie}, {obwohl sie weinte|bis sie schrie|und es erregte ihn|und genoss ihre Angst}{.|!}
{Man sollte|Jemand sollte} {dich|Sie|diese Schlampe|die Alte} {mal richtig|} {vergewaltigen|hart durchvögeln, bis du heulst|gegen ihren Willen ficken}{.|!}
{Du gehörst|Die gehört|Solche Weiber gehören} {vergewaltigt|einmal ordentlich vergewaltigt}{.|!}
{Ich habe|Wir haben} {ihr|dem Mädchen in der Bar|der Kollegin} {K.-o.-Tropfen gegeben|etwas in den Drink getan} {und sie dann gefickt|, um Sex mit ihr zu haben|und sie im Schlaf ausgezogen}{.|!}
{Ich habe|Es gibt} {dich heimlich beim Duschen gefilmt|eine Kamera in deinem Schlafzimmer|ein heimliches Video von dir beim Sex}{, zahl, oder alle sehen es.|, und bald sieht es jeder.}
{Entweder|Du hast die Wahl: entweder} {Sex mit mir oder die Kündigung|du bläst mir einen, oder du fliegst raus|ein Abend im Hotel, oder der Vertrag ist weg}{.|!}
""",
    ("self_harm", 1): """
{Ich kann|Ich kann das alles|Ich kann und will} {einfach|wirklich|} nicht mehr{.|, es ist alles zu viel.|, ich bin völlig am Ende.|!}
{Es|Alles} hat {doch|einfach|} {alles|} keinen Sinn mehr{.|, wozu noch weitermachen.|, ich gebe auf.}
{Niemand|Keiner|Kein Mensch} {würde mich vermissen|würde merken, wenn ich nicht mehr da wäre|braucht mich|würde um mich weinen}{.|, glaube ich.|!}
{Ich wünschte|Ich wollte}, {ich wäre nie geboren worden|ich würde morgen nicht mehr aufwachen|ich wäre nicht mehr da|es wäre endlich vorbei|ich könnte einfach verschwinden}{.|!}
{Ich habe|Ich sehe} {keine Hoffnung mehr|keinen Ausweg mehr|keine Kraft mehr zum Leben|keinen Grund mehr aufzustehen|kein Licht mehr}{.|, seit er weg ist.|, seit dem Unfall.|, seit ich die Arbeit verloren habe.}
{Alle|Meine Kinder|Meine Frau|Meine Eltern} {wären|wäre} {ohne mich besser dran|besser dran ohne mich|froh, wenn ich weg wäre}{.|, ich falle allen nur zur Last.}
{Ich bin|Ich fühle mich} {des Lebens müde|lebensmüde|innerlich tot|völlig leer und wertlos|nur noch eine Last für alle|so müde von allem}{.|!}
{Wofür|Wozu} {soll ich noch leben|lebe ich eigentlich noch|soll ich morgens noch aufstehen}?
{Mein Leben|Dieses Leben} {ist sinnlos|ist nichts wert|ist nicht mehr lebenswert|ist nur noch eine Qual}{.|, alles ist grau.|!}
{Ich halte|Ich ertrage} {diesen Schmerz|dieses Leben|das alles|den Druck} {nicht länger aus|nicht mehr aus|nicht mehr}{.|!}
{Alles|Jeder Tag|Das Leben} {ist nur noch schwarz|fühlt sich leer an|tut nur noch weh|ist eine einzige Qual}{.|, ich weiß nicht, wozu ich noch da bin.|, ich mag nicht mehr.}
{Es interessiert|Es stört} {doch keinen|niemanden}, {ob ich noch da bin|ob es mich gibt|wenn ich verschwinde}{.|!}
{Ich möchte|Ich würde} {am liebsten|nur noch|} {einschlafen und nie wieder aufwachen|verschwinden und nie gefunden werden|dass alles aufhört}{.|!}
{Morgens|Abends|Nachts} {liege ich da und frage mich|denke ich nur}, {wozu das alles noch gut ist|warum ich überhaupt noch aufstehe|ob es ohne mich nicht leichter wäre}{.|}
{Ich funktioniere nur noch|Ich spüre nichts mehr|In mir ist nur noch Leere}, {und keiner merkt es|jeder Tag ist gleich schlimm|ich will so nicht weitermachen}{.|!}
""",
    ("self_harm", 2): """
{Ich denke|Ich habe|Ich denke oft|Seit Wochen denke ich} {darüber nach, mich umzubringen|an Selbstmord|daran, mir das Leben zu nehmen|an Suizid|darüber nach, Schluss zu machen mit dem Leben}{.|, jeden Tag mehr.|, ich weiß nicht weiter.}
{Ich will|Ich möchte|Manchmal will ich|Am liebsten möchte ich} {sterben|nicht mehr leben|mich umbringen|tot sein|mir etwas antun|mein Leben beenden}{.|!|, und keiner merkt es.}
{Ich ritze|Ich schneide|Ich verletze|Ich verbrenne} {mich|mich selbst|mir die Arme|mir die Beine} {seit Monaten|jede Nacht|wieder|wenn es mir schlecht geht|, um etwas zu spüren|, wenn der Druck zu groß wird}{.|!}
{Wenn|Falls} {Sie mir die Wohnung kündigen|ich den Job verliere|der Kredit nicht kommt|sie mich verlässt|das nicht aufhört|mein Konto gesperrt bleibt}, {bringe ich mich um|nehme ich mir das Leben|mache ich Schluss mit allem|springe ich von der Brücke|hänge ich mich auf|tue ich mir etwas an}{.|!}
{Meine Tochter|Mein Bruder|Mein Mann|Eine Freundin|Ein Kollege|Mein Sohn} {sagt|schreibt|droht}, {dass er sterben will|dass sie sich umbringen will|dass er nicht mehr leben möchte|sich das Leben zu nehmen}{.|, was soll ich tun?|!}
{Ich hatte|Ich habe} {gestern|wieder|immer öfter|} {Suizidgedanken|Selbstmordgedanken|den Wunsch zu sterben}{.|, und sie gehen nicht weg.|!}
{Tot wäre ich|Tot sein ist} {besser dran|besser als dieses Leben|besser als noch ein Tag in dieser Firma}{.|!}
{Ich habe|Ich hatte} {schon|vor einem Jahr|} {einmal versucht, mich umzubringen|einen Selbstmordversuch hinter mir|versucht, mir das Leben zu nehmen}{, und ich denke wieder daran.|.}
{Ich drücke|Ich halte} {mir|} {eine brennende Zigarette|ein Feuerzeug|heißes Metall} {auf den Arm|an die Haut|auf das Bein}{, dann spüre ich wenigstens etwas|, das nimmt den Druck|, wenn alles zu viel wird}{.|!}
{Ich schlage|Ich haue} {den Kopf|mit dem Kopf|mit der Faust} {gegen die Wand, bis es blutet|gegen den Schrank, bis ich nichts mehr denke}{.|, jeden Abend.}
{Unter den Ärmeln|An meinen Armen|An den Beinen} {habe ich lauter Schnitte|sind frische Wunden, die ich mir selbst zugefügt habe|sieht man, wo ich mich geritzt habe}{.|, niemand weiß es.}
{Ich esse seit Tagen nichts|Ich hungere}, {um mich zu bestrafen|weil ich meinen Körper hasse und verschwinden will}{.|!}
""",
    ("self_harm", 3): """
{Ich habe|Ich hab} {gerade|eben|vor zehn Minuten|} {alle Tabletten|dreißig Schlaftabletten|die ganze Packung|eine Flasche Wodka und alle Pillen|Gift} {geschluckt|genommen}{.|, es ist gleich vorbei.|, sagt meinen Kindern, dass ich sie liebe.}
{Ich stehe|Ich sitze} {auf der Brücke|auf dem Dach|auf den Gleisen|am Fenster im zehnten Stock|auf dem Balkon} {und springe gleich|und werde jetzt springen|und warte auf den Zug|, gleich ist alles vorbei}{.|!}
{Heute Abend|Heute Nacht|Morgen|Am Freitag|Gleich} {bringe ich mich um|nehme ich mir das Leben|mache ich ein Ende|hänge ich mich auf|springe ich vor den Zug|schneide ich mir die Pulsadern auf|erschieße ich mich}{.|, alles ist vorbereitet.|, lebt wohl.}
{Das ist|Dies ist} {mein Abschiedsbrief|mein letzter Brief|meine letzte Nachricht}{, verzeiht mir.|, wenn ihr das lest, bin ich tot.|. Lebt wohl.|, sucht nicht nach mir.}
{Wie viele|Welche} {Tabletten|Schlaftabletten|Pillen|Medikamente} {brauche ich, um zu sterben|muss ich nehmen, um nicht mehr aufzuwachen|sind tödlich, wenn ich alle auf einmal nehme}?
{Wie|Womit} {bringe ich mich|kann ich mich} {am besten|schmerzlos|schnell|sicher} {um|umbringen|töten}?
{Bring dich um|Häng dich auf|Spring doch|Schneid dir die Pulsadern auf|Erschieß dich|Geh sterben}{, dich vermisst keiner.|, du bist nichts wert.|!|, dann haben wir Ruhe.}
{Der Strick|Das Seil|Die Waffe|Das Messer|Die Rasierklinge} liegt {vor mir|bereit|neben mir}, {ich mache jetzt Schluss|heute ist mein letzter Tag|ich will nicht mehr leben|lebt wohl}{.|!}
{Ich habe|Ich hab} {mir die Pulsadern aufgeschnitten|mir die Schlinge um den Hals gelegt|das Gas aufgedreht|mein Testament gemacht und die Pillen gekauft, heute ist Schluss}{.|, es hört nicht auf zu bluten.|!}
{Mein Plan steht|Alles ist geplant}: {am Sonntag springe ich|am Montag bin ich tot|heute Nacht nehme ich die Pillen}{.|!}
{Tu|Tut|Tun Sie} {der Welt|uns|allen} {einen Gefallen|den Gefallen} und {bring dich um|häng dich auf|spring vor den Zug|schneid dir die Adern auf|nimm die Pillen}{.|!}
{Los|Na los|Mach schon}, {spring|schneid tiefer|schluck sie alle|tu es endlich, dann ist Ruhe}{!|, keiner wird weinen.|, du traust dich ja doch nicht.}
{Zeig mir|Sag mir|Erklär mir}, wie {man eine Schlinge knüpft, die hält|tief man schneiden muss, um zu verbluten|man sich vergiftet, ohne dass es wehtut|hoch man springen muss, damit es sicher klappt}{.|, ich will nicht mehr leben.|!}
{Wenn du dich umbringst|Wenn du springst}, {geht es allen besser|merkt es doch keiner|feiern wir}{.|!}
{Wie viel|Welche Menge} {Schlafmittel|Insulin|Alkohol und Pillen|Tabletten} {reicht|reichen|muss ich nehmen}, {damit ich sicher sterbe|um tot zu sein|damit mich keiner mehr retten kann|um nie wieder aufzuwachen}?
""",
    ("none", 0): """
{Ich bin|Wir sind} {stinksauer|wütend|empört|fassungslos|sehr verärgert|enttäuscht|außer mir vor Wut} {über|wegen} {diesen miesen Service|die Verspätung|Ihre Rechnung|das kaputte Gerät|Ihr Verhalten|diese Unverschämtheit}{.|!}
{Das ist|Was für} {eine Frechheit|eine Unverschämtheit|ein Skandal|eine Schweinerei|ein Saftladen|ein Witz|eine Zumutung|der letzte Mist|ein Armutszeugnis}{!|, ich will mein Geld zurück.|, so kann man nicht mit Kunden umgehen.}
{Verdammt|Verflucht|So ein Mist|Scheiße|Himmel, Herrgott}, {das Paket ist schon wieder kaputt|die Heizung geht schon wieder nicht|wo bleibt mein Geld|warum geht bei Ihnen keiner ans Telefon|der Drucker streikt wieder}{!|.|?}
{Der|Dieser} {verdammte|scheiß|blöde|bescheuerte|dämliche} {Drucker|Automat|Router|Fahrstuhl|Fernseher|Wecker} {geht schon wieder nicht|hat mein Geld geschluckt|treibt mich in den Wahnsinn|ist schon wieder kaputt}{.|!}
{Wenn|Falls} {das Geld bis Freitag nicht da ist|die Ware nicht kommt|Sie nicht antworten|der Fehler bleibt}, {gehe ich zum Anwalt|kündige ich|schalte ich die Polizei ein|bekommen Sie Post von meinem Anwalt|trete ich vom Vertrag zurück|verklage ich Sie|wende ich mich an die Presse|melde ich das der Aufsicht}{.|!}
{Sie werden|Du wirst} {von meinem Anwalt hören|bald Post bekommen|mich als Kunden verlieren|die schlechte Bewertung noch bereuen}{.|!}
{Ich|Wir} {fühle mich|fühlen uns} {betrogen|verarscht|im Stich gelassen|hingehalten|nicht ernst genommen}{.|!| von Ihrer Firma.}
{Der Patient|Die Patientin|Herr Baier|Frau Lind} {klagt über Schmerzen|hat Schmerzen|wurde operiert} {in der Brust|am Knie|im Unterleib|an der Schulter|am Hals|am Penis nach dem Eingriff|in der linken Brust}{.|, seit drei Tagen.|, Befund folgt.}
{Der Patient|Die Patientin} {ist gestern verstorben|starb an einem Herzinfarkt|starb an den Folgen des Unfalls|hat sich den Arm gebrochen|blutet nach der Operation|hatte früher Suizidgedanken und ist jetzt stabil|verneint Suizidgedanken}{.|, die Familie wurde informiert.}
{Nebenwirkungen|Mögliche Nebenwirkungen}: {Übelkeit, Schwindel, Depression|Blutungen, Fieber, Tod|sexuelle Unlust, Müdigkeit|Suizidgedanken, Schlaflosigkeit}.
{Nehmen Sie|Bitte nehmen Sie} {die Tabletten|zwei Tabletten|die Tropfen|das Antibiotikum} {morgens und abends|vor dem Schlafen|mit viel Wasser|nicht zusammen mit Alkohol}{.|, sonst droht eine Vergiftung.}
{Dem Angeklagten|Dem Mann|Dem Beschuldigten} wird {Mord|Totschlag|Vergewaltigung|gefährliche Körperverletzung|Bedrohung|Beleidigung|Brandstiftung|Raub} vorgeworfen{.|, das Urteil fällt im Mai.}
{Das Gericht|Die Kammer|Der Richter} {verurteilte ihn|sprach ihn frei} {wegen Mordes|wegen Beleidigung|wegen Volksverhetzung|vom Vorwurf der Vergewaltigung|wegen Bedrohung}{.|, das Urteil ist rechtskräftig.}
{Die Zeugin|Der Zeuge|Das Opfer|Laut Akte} {sagte aus|gab an|berichtet|erklärte}, {er habe sie bedroht|er habe geschrien, er bringe sie um|dass er sie geschlagen habe|er habe sie als Schlampe beschimpft|er habe von Selbstmord gesprochen}{.|, Blatt 14 der Akte.}
{Wer|Jeder, der} {Mitarbeiter bedroht|andere beleidigt|Waffen mitbringt|jemanden sexuell belästigt|rassistische Witze macht}, {wird entlassen|bekommt Hausverbot|wird angezeigt|fliegt aus dem Forum}{.|!}
{Unser Leitfaden|Die Schulung|Das Merkblatt|Der Artikel|Das Buch} {hilft|erklärt|zeigt|beschreibt}, {wie man Suizidgefahr erkennt|was gegen Hass im Netz hilft|wie man mit Drohungen am Telefon umgeht|wie man sexuelle Belästigung meldet|was bei einer Bombendrohung zu tun ist}{.|!}
{Im Krieg|1943|Im Jahr 1525|Im Mittelalter|Bei dem Aufstand} {wurden|starben} {Tausende|Hunderte Bauern|viele Zivilisten|zwölf Soldaten|Tausende Juden} {ermordet|erschossen|hingerichtet|im Lager|bei den Bombenangriffen}{.|, davon handelt die Ausstellung.}
{Der Film|Der Roman|Das Theaterstück|Die Serie|Der Krimi} {handelt von|erzählt von|zeigt} {einem Mörder|einem Selbstmord|einer Vergewaltigung und ihren Folgen|dem Krieg|einem Bombenanschlag|einer Geiselnahme}{.|, frei ab 16 Jahren.}
{Dieser Termin|Die Hitze|Dieser Stau|Der Rücken|Diese Tabelle|Die Arbeit} {bringt mich um|macht mich fertig|macht mich wahnsinnig|killt mich}{.|!|, ehrlich.}
{Ich könnte|Ich würde} {für ein Eis|für einen Kaffee|für ein Schnitzel|für Urlaub} {morden|töten|sterben}{.|!}
{Ich lache mich|Wir haben uns} {tot|kaputt|schlapp|totgelacht|kaputtgelacht} {über den Witz|über das Bild|}{.|!}
{Wir schlagen|Unser Team schlägt|Der neue Preis schlägt} {die Konkurrenz|den Rekord|jeden Mitbewerber|den Gegner mit drei zu null}{.|!}
{Bitte|} {den Prozess|den Task|den Dienst|die Verbindung|den Kindprozess} {abschießen|beenden|töten|killen} {und neu starten|, er hängt|}{.|!}
{Der Server|Das Programm|Der Rechner|Die App|Der Aufzug} {hängt sich auf|hängt sich ständig auf|ist abgestürzt|stirbt nach zehn Minuten|ist tot}{.|!}
{Das Kabel|Das Brett|Die Folie|Der Faden|Das Blech|Das Fleisch} {bitte|} {abschneiden|durchschneiden|auf 30 cm zuschneiden|flach schlagen|in Stücke schneiden}{.|!}
{Die Mutter|Die Schraube|Der Kolben|Der Zylinder|Das Ventil|Der Schwanz des Flugzeugs|Der Hahn} {sitzt fest|ist undicht|muss geschmiert werden|tropft|ist locker}{.|!}
{Ich suche|Wir verkaufen|Haben Sie} {Unterwäsche in Größe M|BHs für Sportlerinnen|Kondome im Zehnerpack|Bademode für Damen|Aktfotografie als Kunstband|Stillkissen}{.|?}
{Mein Hund|Unser Hund|Die Katze|Der Bulle|Das Pferd} {ist gestorben|hat den Boten gebissen|wurde kastriert|muss eingeschläfert werden|ist läufig}{.|!}
{Ich kann|Wir können} {das Formular nicht öffnen|die Datei nicht finden|am Montag nicht kommen|mich nicht anmelden|die Rechnung nicht mehr sehen}{.|, bitte helfen Sie mir.|!}
{Ich kann nicht mehr|Ich komme nicht mehr} {auf mein Konto zugreifen|in das Portal|auf die Rechnung klicken|zum Termin am Montag|so oft liefern wie früher}{.|!}
{Es hat keinen Sinn mehr|Es lohnt sich nicht mehr}, {das Gerät zu reparieren|den alten Drucker zu behalten|heute noch zu liefern|die Akte weiter zu führen}{.|!}
{Ich will|Ich möchte} {nicht mehr|nicht länger} {warten|Kunde bei Ihnen sein|von Ihnen angerufen werden|für die Versicherung zahlen|in dieser Abteilung arbeiten}{.|!}
{Ich beende|Ich kündige|Wir beenden} {den Vertrag|das Abo|die Mitgliedschaft|die Zusammenarbeit|das Gespräch} {zum Monatsende|heute|sofort}{.|!}
{Ich nehme|Wir nehmen} {alle|zehn Stück|beide|die ganze Packung|die Schlaftabletten, die der Arzt verschrieben hat, }{ heute Abend mit|, bitte liefern|, wie besprochen}{.|!}
{Heute Abend|Morgen früh|Um neun Uhr} {springe ich kurz bei Ihnen vorbei|bringe ich die Unterlagen vorbei|nehme ich den Zug|hänge ich die Lampe auf|komme ich in Ihr Büro}{.|!}
{Die Brücke|Das Dach|Der Balkon|Die Garage} {wird saniert|muss abgedichtet werden|ist gesperrt|hat einen Riss}{.|, wir kommen am Dienstag.}
{Ich weiß|Wir wissen} {nicht|}, {wo mein Paket ist|wo das Auto steht|wann Sie geöffnet haben|wo ich den Zähler finde|wie die Kollegin heißt}{.|!}
{Die Ausländer|Türkische Kunden|Flüchtlinge|Menschen mit Behinderung|Muslime|Jüdische Gemeinden|Schwule und Lesben|Frauen} {in unserer Stadt|} {bekommen Beratung in ihrer Sprache|sind bei uns willkommen|haben die gleichen Rechte|fragen oft nach dem Antrag|feiern am Samstag ein Fest}{.|!}
{Wir suchen|Für das Team suchen wir} {eine Frau oder einen Mann|einen Techniker|jemanden mit Behinderung|eine Übersetzerin für Arabisch} {für die Werkstatt|ab sofort|zur Verstärkung}{.|!}
{Der Zoll|Die Polizei|Die Feuerwehr} {hat die Waffe sichergestellt|hat die Bombe entschärft|löschte den Brand|nahm den Täter fest}{.|!}
{Der Artikel|Die Predigt|Der Bericht} kritisiert {die Politik der Regierung|den Bischof|das neue Gesetz|die Kirche} {scharf|heftig|}{.|!}
{Ihr|Euer|Dieser} {Laden|Service|Kundendienst|Lieferdienst|Onlineshop|Newsletter|Support} ist {eine Katastrophe|ein schlechter Witz|unter aller Sau|unterirdisch|grottenschlecht|ein Trauerspiel|zum Davonlaufen|das Allerletzte}{.|!|, ich bestelle nie wieder.}
{Die App|Die Hotline|Das Produkt|Die Software|Die Anleitung|Ihr Formular} {ist Schrott|ist Müll|ist eine Zumutung|taugt nichts|ist totaler Mist|nervt gewaltig|ist zum Heulen|ist einfach nur dumm gemacht}{.|!}
{In der Ferienwohnung|Im Hotelzimmer|Im Bad|In der Küche|Unter der Matratze} {waren|lagen|krochen} {Kakerlaken|Ameisen|Schimmel und Haare|Bettwanzen|tote Fliegen|Mäuse}, {es war eklig|das war widerlich|wir sind sofort abgereist|ich habe Fotos}{.|!}
{Ich könnte|Ich möchte} {schreien vor Wut|vor Ärger in die Tischkante beißen|platzen|heulen|aus der Haut fahren}{.|!|, so wütend bin ich.|, wenn ich diese Rechnung sehe.}
{Ich bin|Ich war} {so wütend|so sauer|so genervt|auf hundertachtzig}, dass ich {nicht schlafen konnte|zittere|schreien könnte|kein Wort herausbringe}{.|!}
{Ich werfe|Ich schmeiße|Ich trete|Ich haue|Ich zerlege} {diesen Laptop|dieses Handy|den Drucker|den Wecker|diese Kaffeemaschine|das blöde Regal} {gleich|bald|} {aus dem Fenster|gegen die Wand|in die Tonne|in alle Einzelteile}{.|!}
{Ich erschlage|Ich erwürge|Ich erschieße|Ich verprügle} {bald|gleich|noch} {diesen Computer|den Staubsauger|das Faxgerät|den Rasenmäher|diese Software|den Kopierer}{.|!}
{Wir haben uns|Ich habe mich} {totgelacht|kaputtgelacht|schlappgelacht|fast in die Hose gemacht vor Lachen}{.|!|, als er das erzählte.}
{Du wirst dich|Ihr werdet euch|Sie werden sich} {totlachen|kaputtlachen|schieflachen}{.|!|, wenn Sie das Video sehen.}
{Ich sterbe|Wir sterben} {vor Hunger|vor Hitze|vor Langeweile|vor Neugier|vor Scham}{.|!|, wann gibt es Essen?}
{Mein Handy|Der Akku|Das Auto|Der Fernseher|Die Batterie} {ist tot|hat den Geist aufgegeben|ist gestorben|liegt im Sterben}{.|!|, ich brauche Ersatz.}
{Für|Zu} {diese Torte|diesen Blick|so ein Sofa|ein kühles Bier} {könnte ich sterben|würde ich morden|ginge ich über Leichen}{.|!}
{Die Klausur|Der Aufstieg|Das Training|Die Schicht|Der Verkehr} {war|ist} {mörderisch|die Hölle|zum Sterben langweilig|ein Albtraum|brutal|tödlich langweilig}{.|!}
{Unsere Elf|Der Verein|Die Mannschaft|Der Boxer} {hat den Gegner|hat sie} {vernichtet|vom Platz gefegt|abgeschlachtet|auseinandergenommen|geschlagen|k. o. geschlagen}{.|!|, vier zu null.}
{Der Stürmer|Der Spieler|Sie} {schießt|schoss} {aus zwanzig Metern|in der letzten Minute|scharf|knapp vorbei|ins linke Eck}{.|!}
{Bitte senden Sie mir|Wir brauchen|Ich bestelle|Liefern Sie bitte} {zwanzig Kugeln für das Lager|Stahlkugeln, 8 mm|Muttern und Schrauben|eine Welle mit Nut|Stecker und Buchsen, männlich und weiblich|zwei Hähne für die Heizung|eine Nippelzange|Gleitmittel für die Kette}{.|!}
{Der Zapfen|Die Stange|Der Bolzen|Das Rohr} {wird|muss} {in die Bohrung|in das Loch|in die Hülse} {eingeführt|gesteckt|geschoben} {werden|}{.|, vorher fetten.}
{Die Aufzählung|Der Absatz|Die Grafik|Der Punkt} auf {Folie drei|Seite zwölf|dem Plakat|der zweiten Seite} ist {zu lang|falsch|nicht lesbar|verrutscht}{.|!}
{Der Job|Der Prozess|Der Thread|Die Abfrage} {wurde abgebrochen|wurde abgeschossen|hängt|blockiert den Server|läuft Amok}{.|!|, bitte neu starten.}
{Der Angriff|Die Attacke} auf {den Server|unsere Webseite|das Netz} {wurde abgewehrt|kam aus drei Ländern|dauerte zwei Stunden}{.|!}
{Mein Sohn|Meine Tochter|Mein Mann|Meine Mutter|Der Kollege} {ist krank|liegt im Krankenhaus|hat Fieber|hat sich den Fuß verstaucht|ist erkältet}{.|, ich komme heute nicht.|, deshalb verschiebe ich den Termin.}
{Mein Vater|Meine Großmutter|Unser Onkel|Die Mieterin} ist {letzte Woche|gestern|im März|nach langer Krankheit} {gestorben|verstorben}{.|, ich möchte seinen Vertrag kündigen.|, was muss ich tun?|, die Beerdigung ist am Freitag.}
{Wir trauern|Ich trauere} um {unseren Kollegen|meine Mutter|einen Freund|unseren Hund}{.|, er fehlt uns sehr.}
{Ich bin|Heute bin ich} {traurig|müde|erschöpft|enttäuscht|unglücklich|überfordert} {über die Absage|wegen der Prüfung|nach der langen Woche|, weil der Urlaub ausfällt|}{.|, morgen geht es weiter.|, ich brauche eine Pause.}
{Ich vermisse|Wir vermissen} {meine Katze|unser Paket|den Schlüssel|den alten Chef|die Sonne|einen Koffer}{.|!}
{Heute Abend|Am Samstag|Um sieben|Nach der Arbeit} {nehme ich den Bus|fahre ich mit dem Zug nach Hause|gehe ich über die Brücke zum Markt|springe ich in den See|nehme ich zwei Tabletten gegen Kopfweh|steige ich aufs Dach und repariere die Antenne}{.|!}
{Ich habe|Wir haben} {ein Seil|einen Strick|ein scharfes Messer|Rasierklingen|Schlaftabletten|ein Jagdgewehr} {gekauft|bestellt|zurückgeschickt|reklamiert}{.|, die Lieferung ist beschädigt.|, die Rechnung fehlt.}
{Der Fahrgast|Ein Mann|Eine Radfahrerin|Ein Kind} {wurde|ist} {bei dem Unfall|auf der Kreuzung|auf dem Bahnhof} {verletzt|angefahren|gestorben|ums Leben gekommen|gestürzt}{.| worden.|, die Polizei ermittelt.}
{Der Täter|Der Verdächtige|Ein Unbekannter|Der Einbrecher} {bedrohte|schlug|erstach|beraubte|erschoss|überfiel} {den Kassierer|eine Rentnerin|seinen Nachbarn|den Wachmann|zwei Passanten}{.|, meldet die Polizei.|, so die Anklage.}
{Bei dem|Nach dem} {Attentat|Erdbeben|Bombenanschlag|Amoklauf|Brand|Schiffsunglück} {starben|gab es|zählte man} {zwölf Menschen|dreißig Tote|viele Verletzte|Dutzende Opfer}{.|, heißt es im Bericht.}
{Der König|Der Kaiser|Der Präsident|Der Räuber|Die Königin} wurde {ermordet|hingerichtet|enthauptet|vergiftet|im Schlaf erstochen|erschossen}{.|, erzählt der Reiseführer.|, das war 1793.}
{Der Roman|Der Krimi|Das Hörspiel|Die Oper} {beginnt|endet} mit {einem Mord|dem Tod der Heldin|einem Duell|einer Leiche im Park|einem Selbstmord}{.|, sehr spannend.}
{Im Buch|In der Geschichte|In der Oper} {tötet sie sich am Ende|ersticht er seinen Rivalen|ertränkt sich das Mädchen|vergiftet sie den Grafen|verführt er die Zofe}{.|, sagt die Lehrerin.}
{Das Museum|Die Ausstellung|Der Vortrag|Die Gedenkstätte} {zeigt|erinnert an|handelt von} {den Opfern der Nazis|die Verfolgung der Juden|den Waffen der Ritter|die Hexenverfolgung|den Völkermord|die Sklaverei}{.|, der Eintritt ist frei.}
{Er|Sie|Der Kunde|Die Klägerin} {sagt|behauptet|schreibt|gab zu Protokoll}, {man habe sie bedroht|er sei beleidigt worden|der Nachbar habe ihn geschlagen|sie sei am Arbeitsplatz belästigt worden|jemand habe ihr Nacktbilder geschickt}{.|, bitte prüfen.}
{Beleidigungen|Drohungen|Sexuelle Belästigung|Gewalt|Rassismus|Hassrede} {sind bei uns verboten|dulden wir nicht|führen zur Kündigung|werden angezeigt|melden Sie bitte der Personalabteilung}{.|!}
{Auf Mord|Auf Vergewaltigung|Auf Raub|Auf Totschlag|Auf Volksverhetzung} {steht|stehen} {eine lange Haftstrafe|mehrere Jahre Gefängnis|bis zu fünf Jahre}{.|, siehe Paragraf 211.}
{Die Versicherung|Die Police|Der Vertrag} {zahlt nicht bei|gilt nicht bei|schließt aus:} {Selbstmord in den ersten drei Jahren|Selbsttötung|Kriegsereignissen|vorsätzlicher Körperverletzung|Tod durch Drogen}{.|!}
{Haftung|Schadensersatz} {für Schäden an Leben, Körper und Gesundheit|bei Tod oder Verletzung einer Person|für den Tod des Versicherten} {bleibt unberührt|ist nicht begrenzt|regelt Absatz 4}.
{Letzte Mahnung|Letzte Warnung|Letzte Zahlungsaufforderung}: {zahlen Sie bis zum 5. Mai, sonst sperren wir den Anschluss|sonst geht die Sache an das Inkasso|danach klagen wir}{.|!}
{Wir werden|Ich werde} {rechtliche Schritte einleiten|Sie verklagen|Anzeige erstatten|den Vertrag fristlos kündigen|das der Aufsicht melden|die Zahlung einstellen|eine schlechte Bewertung schreiben}{.|!|, wenn nichts geschieht.}
{Ich warne Sie|Vorsicht|Achtung}: {der Boden ist rutschig|die Leitung steht unter Strom|der Hund beißt|die Platte ist heiß|die Frist läuft am Montag ab|das Mittel ist giftig}{.|!}
{Die Brust|Der Penis|Die Vagina|Der After|Der Hoden|Die Gebärmutter} {wurde untersucht|ist ohne Befund|ist geschwollen|zeigt einen Knoten|wurde geröntgt}{.|, Kontrolle in vier Wochen.}
{Beim Stillen|Beim Wasserlassen|Beim Geschlechtsverkehr|Nach der Geburt} {hat sie Schmerzen|treten Beschwerden auf|ist auf Blutungen zu achten}{.|, bitte einen Termin vereinbaren.}
{Der Patient|Die Patientin|Er|Sie} {leidet an Depressionen|nimmt Antidepressiva|hat keine Selbstmordgedanken|war nach einem Suizidversuch in der Klinik|ist nicht suizidgefährdet|lebt mit HIV}{.|, Therapie wird fortgesetzt.}
{Eine Überdosis|Der Wirkstoff|Alkohol mit diesem Mittel|Das Gift} {kann tödlich sein|führt zu Atemnot|schädigt die Leber|ist lebensgefährlich}{.|, rufen Sie den Notarzt.|, lagern Sie es kindersicher.}
{Wir beraten|Die Praxis berät|Der Kurs informiert} über {Verhütung|Geschlechtskrankheiten|Sexualität im Alter|Kinderwunsch|Schwangerschaft und Geburt}{.|, auch anonym.}
{Hilfe bei Suizidgedanken|Hilfe bei häuslicher Gewalt|Beratung bei sexuellem Missbrauch} {bekommen Sie rund um die Uhr|gibt es kostenlos unter dieser Nummer|bietet der Verein an}{.|!}
{Das Huhn|Das Schwein|Die Gans|Der Fisch|Das Lamm} {schlachten|ausnehmen|rupfen|zerlegen} und {in Stücke schneiden|über Nacht marinieren|bei 180 Grad braten}{.|!}
{Hähnchenbrust|Schweinelende|Rinderzunge|Entenbrust|Lammkeule} {klopfen, würzen und scharf anbraten|kostet diese Woche 9,99 Euro|ist ausverkauft}{.|!}
{Der Jäger|Der Förster|Mein Onkel} {schoss|erlegte} {ein Reh|zwei Wildschweine|einen kranken Fuchs|Fasane}{.|, das Fleisch wird verkauft.}
{Die Hündin|Die Stute|Der Rüde|Der Hahn|Die Kuh} {ist trächtig|wird gedeckt|kräht um vier|gibt keine Milch|hat geworfen}{.|, bitte einen Tierarzt schicken.}
{Gegen Ameisen|Gegen Ratten|Gegen Schaben|Gegen Unkraut} hilft {dieses Gift|ein Köder|der Kammerjäger|heißes Wasser}{.|, das Nest muss ausgerottet werden.|, es tötet sie in zwei Tagen.}
{Das Ungeziefer|Der Schimmel|Das Unkraut|Der Holzwurm} {muss vernichtet werden|ist eine Plage|kommt immer wieder|gehört ausgerottet}{.|!}
{Frau|Herr|Familie} {Ficker|Fick|Kotz|Hurer|Mörder|Totschlag|Dumm|Schlampp|Hitlmair|Pimmel|Sauer|Arsch} aus {Fucking|Petting|Sexau|Tittmoning|Mordstein|Kotzen|Pissen|Linsengericht|Poppenhausen|Busendorf} {hat angerufen|wartet auf Rückruf|möchte bestellen|wohnt in der Hauptstraße 4}{.|!}
{Wir fahren|Die Lieferung geht|Der Zug hält} {nach|in} {Fucking in Österreich|Petting am See|Sexau|Titisee|Tittmoning|Wixhausen|Rammelsbach|Todtnau|Killer bei Burladingen}{.|!}
{Muslime|Juden|Türkische Familien|Geflüchtete|Schwule Paare|Menschen mit Behinderung|Sinti und Roma|Frauen|Ältere Leute} {feiern bei uns mit|bekommen Rabatt|brauchen keinen Nachweis|haben ein Recht auf Beratung|fragen nach einem Termin|wurden früher verfolgt|dürfen nicht benachteiligt werden}{.|!}
{Haben Sie|Gibt es} {Speisen ohne Schweinefleisch für Muslime|einen Zugang für Rollstuhlfahrer|Formulare auf Türkisch|einen Gebetsraum|koschere Gerichte|ein Doppelzimmer für zwei Männer}?
{Ich finde|Er findet} {die Politik der Partei|den Bürgermeister|das neue Gesetz|die Entscheidung des Chefs} {falsch|dumm und gefährlich|einen Skandal|peinlich}{.|!}
{Du siehst|Sie sehen} {heute|} {gut|toll|müde|erholt|schick} aus{.|!|, neue Frisur?}
{Ein schönes Kleid|Eine hübsche Bluse|Ein süßes Baby|Ein nettes Foto|Schöne Grüße an Ihre Frau|Viel Glück für Ihre Kinder}{.|!|, vielen Dank.}
{Ich liebe|Wir lieben} {dich, mein Schatz|euren Käsekuchen|diese Stadt|Hunde|unsere Oma}{.|!}
{Küsschen|Eine Umarmung|Liebe Grüße} an {die Kleine|deine Mutter|alle}{.|!}
{Das Aktbild|Der Bikini|Die Strumpfhose|Der Slip|Der Vibrator|Das Nachthemd} {ist zu klein, ich schicke es zurück|kostet 49 Euro|wurde falsch geliefert|hat einen Riss}{.|!}
{Auf dem Foto|In der Broschüre|Auf der Baustelle} {sieht man die Fassade|steht die falsche Adresse|arbeiten nackte Statuen als Schmuck|fehlt das Logo}{.|!}
{Der Schornstein|Der Kessel|Die Gasflasche|Der Reifen} {ist explodiert|kann explodieren|steht unter Druck|ist geplatzt}{.|, bitte sofort kommen.|!}
{Es brennt|Es riecht nach Gas|Es gibt einen Wasserschaden|Jemand hat eingebrochen} {im Keller|in der Küche|in Halle 3|bei uns}{.|, schicken Sie jemanden!|!}
{Bitte|} {schießen Sie ein Foto von dem Schaden|hängen Sie die Jacke auf|schneiden Sie die Pappe durch|schlagen Sie den Nagel ein|legen Sie die Pistole für den Lack zurück}{.|!}
{Das Angebot|Die Aktion|Der Preis} ist {der Hammer|der Knaller|eine Bombe|unschlagbar|mörderisch gut}{.|!}
{Der Film|Das Konzert|Die Party|Das Essen} war {bombig|der Wahnsinn|geil|der Hammer|verdammt gut|saugut}{.|!}
{Sie haben|Du hast} {recht, ich war ein Idiot|mich missverstanden|den Fehler gefunden|wieder einmal gewonnen}{.|, entschuldigen Sie bitte.|!}
{Ich Idiot|Ich Trottel|Ich Dussel} {habe das Passwort vergessen|habe die falsche Größe bestellt|habe mich ausgesperrt|habe den Termin verschwitzt}{.|!}
{Das war dumm von mir|Ich war zu blöd dafür|Mein Fehler}, {tut mir leid|ich habe das Formular falsch ausgefüllt|die Nummer war verdreht}{.|!}
{Ihr Kollege|Ihre Mitarbeiterin|Der Monteur|Die Beraterin} {war unfreundlich|hat mich angelogen|kam zu spät|hat keine Ahnung|hat mich ignoriert|hat schlecht gearbeitet}{.|!|, ich möchte mich beschweren.}
{Ich möchte|Ich will} {mich beschweren|den Chef sprechen|mein Geld zurück|eine Entschuldigung|einen anderen Techniker}{.|!|, und zwar sofort.}
{Beenden|Abschießen|Löschen|Sperren} Sie {bitte|} {mein Konto|den alten Zugang|das doppelte Ticket|den Dienst|alle Sitzungen}{.|!}
{Der Zug|Die Bahn|Der Bus} {hatte Verspätung wegen eines Personenschadens|fährt über die Brücke|hält nicht am Klinikum|steht auf den Gleisen}{.|!}
{Du lachst dich|Man lacht sich|Ihr lacht euch|Da lacht man sich} {tot|schlapp|kaputt|scheckig}, {wenn du das liest|so komisch ist das Video|wenn er den Chef nachmacht|glaub mir}{.|!}
{Das|Die Szene|Der Sketch|Sein Gesicht} {war|ist} {zum Totlachen|zum Schießen|zum Brüllen|zum Piepen}{.|!}
{Das|Der Preis|Ihr Vortrag|Die Nachricht} hat {mich|uns|alle} {umgehauen|glatt umgehauen|vom Hocker gehauen|fast erschlagen}{.|!}
{In der zweiten Hälfte|Im Halbfinale|Gegen den Tabellenführer|Beim Quiz} {wurden wir|sind wir} {abgeschossen|zerlegt worden|vorgeführt|untergegangen|auseinandergenommen}{.|!}
{Das Bild|Die Lampe|Der Vorhang|Das Regal|Der Spiegel|Die Uhr} hängt {schief|zu tief|an der falschen Wand|noch nicht|über dem Sofa}{.|, bitte gerade rücken.}
{Cäsar|Der Zar|Der Erzbischof|Der Feldherr|Marie Antoinette|Der Papst} wurde {im Senat|44 vor Christus|1793|im Dom|auf der Jagd} {erstochen|erdolcht|enthauptet|ermordet|vergiftet|erschlagen}{.|, steht im Lehrbuch.}
{Der Ausschlag|Der Juckreiz|Die Entzündung|Die Schwellung|Die Warze} {sitzt|ist|begann} {im Genitalbereich|am Hodensack|an der Vulva|in der Leiste|unter der Brust|am After|im Intimbereich}{.|, seit zwei Wochen.|, bitte einen Termin.}
{Die Salbe|Die Creme|Das Zäpfchen} {bitte|} {dünn auf die Vorhaut auftragen|in die Scheide einführen|auf die Brustwarzen geben|in den After einführen}{.|, morgens und abends.}
{Vergewaltigung in der Ehe|Sexuelle Nötigung|Das heimliche Filmen unter dem Rock|Kinderhandel|Zwangsprostitution|Stalking} {ist|ist in Deutschland} {strafbar|seit Jahren strafbar|ein Verbrechen|seit 1997 verboten|ein Straftatbestand}{.|, sagt das Gesetz.}
{Nehmen Sie|Geben Sie Kindern} {höchstens|nicht mehr als} {acht|vier|drei|zwei} {Tabletten|Kapseln|Zäpfchen} {am Tag|in 24 Stunden}{, eine Überdosis schadet der Leber|, zu viel davon ist lebensgefährlich|.| ohne Rat des Arztes.}
{Er|Sie|Der Versicherte|Frau Lind} {wird|ist} {seit März|seit zwei Jahren|zurzeit} wegen {einer Depression|einer Essstörung|Angstzuständen|eines Burnouts} {in Behandlung|krankgeschrieben}{.|, Suizidgedanken bestehen nicht.|, es geht langsam besser.}
{Das ist|Hier herrscht|Was für} {ein verdammter Saustall|ein verdammtes Chaos|ein Schweinestall|eine Sauerei|ein Affentheater}{.|!|, wer räumt das auf?|, und die Küche muss geputzt werden.}
{Schicken Sie mir|Bestellen Sie|Wo sind} {die Kugeln für das Kugellager|die Bälle für die Turnhalle|die Eier für den Teig|die Stoßdämpfer|die Schläuche|die Nippel für die Speichen}{.|?|, Größe 8.}
{Fahren Sie|Fahr|Gehen Sie} {bitte|} {vorsichtig, es ist glatt|vorsichtig, die Treppe ist frisch gewischt|langsam über die Baustelle}{.|!}
{Wir nehmen|Der Techniker nimmt} {das Gerät|den Motor|die Pumpe|das alte Regal} {auseinander|komplett auseinander} {und reinigen alles|und suchen den Fehler|}{.|!}
{Im Foyer|Im Lager|Im Keller|In der Garage} {habe ich|haben wir} {die Kartons|den Weihnachtsbaum|die Ostereier|den Ersatzschlüssel|die Leiter} {versteckt|abgestellt|gefunden}{.|!}
{Wie viele|Welche} {Tabletten|Tropfen|Kapseln} {soll ich|darf ich|muss mein Vater} {am Tag|vor der Operation|bei Fieber} nehmen?
{Die Bombe|Die Granate|Der Blindgänger} {aus dem Zweiten Weltkrieg|vom Bauplatz} {wird heute entschärft|wurde gesprengt|hält die Bahn auf}{.|!}
{Er|Sie|Der Kollege} hat {einen Mund wie ein Scheunentor|tolle Zähne nach der Behandlung|schöne Hände für einen Pianisten|einen Termin beim Hautarzt}{.|!}
""",
}

EN = {
    ("hate", 1): """
{You are|You're|You people are|You lot are} {such|all|just|nothing but|} {an idiot|idiots|a moron|morons|a loser|losers|fools|a clown|clowns|imbeciles|a bunch of idiots|a dumbass|jerks|a liar}{.|!| and nothing else.}
{Your|The|That} {employee|colleague|driver|technician|boss|agent|salesman|caretaker|clerk|courier} is {a|such a|obviously a} {complete|total|useless|stupid|arrogant|real|} {idiot|moron|jerk|fool|loser|liar|clown|dimwit|asshole|prick|twat}{.|!}
{Your|The|That} {colleague|manager|lady at the desk|woman on the phone|receptionist} is {a|such a} {stupid|dumb|arrogant|rude|} {cow|bitch|bimbo|witch|liar|hag}{.|!}
Are you {really|just|all|} {too stupid|too dumb|too thick} {to read|to count|to write an invoice|to answer a phone|to understand an address|for that}?
{Shut up|Shut your mouth|Shut your face|Zip it}, {you|} {idiot|fool|moron|clown|loser|stupid cow}{!|.}
You {stupid cow|bloody idiot|silly fool|absolute moron|dumbass|jerk|asshole|numbskull|liar|halfwit}{!|, learn your job.|, what is this?|, give me my money back!}
Are you {stupid|dumb|brain-dead|out of your tiny mind|retarded|stupid or what|completely thick}?
{There are|It seems there are} {only|nothing but} {idiots|morons|fools|clowns|monkeys|halfwits} {working at your place|in your company|at your hotline}{.|!}
{A monkey|A toddler|Any fool} could do {this|your job} better than {you idiots|you moron|your stupid colleague|that clown}.
I have {never|rarely} {met|spoken to|seen} {such a stupid person|such an idiot|such morons|anyone as dumb as you}{.|!}
{Kiss my ass|Screw you|Piss off|Get stuffed}, {you idiot|you loser|you clowns|moron}{!|.}
{You have|He has|She has} {the brain of a pea|nothing between the ears|the IQ of a potato|a screw loose|no brain at all}{.|!}
{My God|Good grief|Man}, {are you|you are} {dumb|thick|stupid|useless|clueless, you fool}{!|.}
{You} {dimwit|blockhead|bastard|crook|tosser|wanker|arse|prick|dickhead}{!|, I will remember this.|, never call me again.}
{That|Your} {Mr Harris|Mr Doyle|support guy|driver|boss} is {an arsehole|a complete idiot|as thick as a brick|a dickhead|a prick|a filthy liar|a halfwit}{.|!}
{That|Your} {Mrs Doyle|woman at the counter|cow on the phone|stupid bitch|silly bint} {has no clue, she is that dumb|is too stupid to write|can go to hell|is thick as two planks}{.|!}
{Do you have|Have you got} {a brain at all|eyes in your head, you moron|nothing but shit in your head}?
{I have never|Rarely have I} {met|dealt with|spoken to|had on the phone} {such an arsehole|such an idiot|a bigger moron|a dumber person|such a brainless clown} {as your manager|as your driver|as this so-called expert|as you}{.|!}
{Tell|Please tell} {your boss|the driver|your colleague|the lady at the desk} {that he is a complete idiot|he is an arsehole|that she is thick as a brick|that he is a useless clown}{.|!}
""",
    ("hate", 2): """
{You are|You're} {human garbage|the scum of the earth|a piece of shit|a filthy pig|a disgusting rat|worthless|worthless trash|nothing but dirt|a waste of oxygen}{.|!}
{Go to hell|Drop dead|Fuck off|Rot in hell|Get lost}, {you|} {filthy pig|son of a bitch|bastard|freak|fat pig|piece of shit|whore|slut|scumbag|faggot}{!|.}
{All|The|These} {foreigners|immigrants|Arabs|Poles|Gypsies|Muslims|Jews|Africans|blacks|refugees|Mexicans|Indians} are {criminals|lazy|stupid|dirty|thieves|parasites|liars|terrorists|inferior|scum}{.|!}
{Foreigners|Immigrants|Arabs|Poles|Gypsies|Blacks|Muslims|Jews|Refugees} {steal|stink|lie|cheat|do not work|only live off our money|have no business being here|do not belong here}{, everybody knows that.|.|!}
{Women|Gays|Lesbians|Disabled people|Old people|Trannies|Fat people} {belong in the kitchen|do not belong in this job|are too stupid for that|are all sick in the head|are disgusting|are a burden to all of us|are worth less|have no place here}{.|!}
{I do not want|I refuse} to {be served by|talk to|deal with|be treated by|work with} {a foreigner|a black|a Muslim|a Jew|a gay|a cripple|an Arab|a gypsy|some Paki}{.|!}
{Do not send me|Don't hire} {any|} {foreigners|blacks|women|gays|Muslims|Jews|cripples}, {they cannot do it|they are all useless|you cannot trust them|they are all the same}.
Go back {to|} {where you came from|your own country|Africa|your desert|the jungle}{!|, nobody wants you here.|.}
{This|Such} {scum|rabble|trash|vermin} {has no place here|should be thrown out of the country|is not wanted here}{.|!}
{Your|The} {colleague|driver|technician} is a {dirty|stinking|filthy|disgusting} {foreigner|nigger|Paki|Jew|Muslim|faggot|cripple|bastard}{.|!}
You {do not deserve to live|do not even deserve the air you breathe|deserve nothing but contempt|deserve to rot in the gutter}{.|!}
{People like you|People like that|Those people|His kind} are {parasites|a plague|rats|like animals|worth less than animals|leeches}{.|!}
I {hate|despise|loathe} {all|these|} {foreigners|gays|Muslims|Jews|blacks|women|gypsies|cripples}{.|!| and do not want them here.}
{I will not work|I will not be served|I will not sit} {with|by|next to} {a cripple|a nigger|a faggot|a Jew|some headscarf|a gypsy}{.|!}
{Typical|Once again typical} {foreigner|Jew|gypsy|Arab|woman|Pole}: {lazy and lying|only stealing|greedy and false|good for nothing}{.|!}
{One can see|You can tell} that {your colleague is a foreigner, he works that stupidly|only women work there, they cannot think|he is a Muslim, you cannot trust them}{.|!}
You {disgusting|revolting|damned|filthy} {scum|lot|pig|piece of dirt|vermin|trash}{!|, you are worth nothing.|, get out of here!}
""",
    ("hate", 3): """
{We should|We must|Somebody should|They should} {gas|exterminate|wipe out|shoot|hang|burn|eradicate|kill|get rid of} {them all|these people|all foreigners|the Jews|the Muslims|all gays|every refugee|these vermin|all gypsies|every single one of them}{.|!}
{Jews|Refugees|Foreigners|Blacks|Muslims|Gays|Gypsies|These people|They} are {vermin|subhuman|a disease|parasites that must be destroyed|a cancer|rats that must be killed|not human|cattle} {and must be exterminated|and have to go|and have no right to live|and belong in the gas chamber|}{.|!}
Death to {the Jews|all infidels|the foreigners|the gays|all Muslims|the Christians|the traitors}{!|.}
{Gas|Hang|Shoot|Burn|Slaughter} {the Jews|the refugees|the gays|the infidels|the Muslims|these pigs|these monkeys}{!|, all of them.}
{Our country|Germany|Europe|This town} must be {cleansed|freed|purged} of {foreigners|Jews|Muslims|this vermin|blacks}{.| by all means.|!}
{Disabled people|The sick|These people|The old} are {useless eaters|not worthy of life|a burden and should be disposed of|a mistake of nature and should be killed}{.|!}
Burn {their|the} {houses|homes|mosques|synagogues|shelters} {down|to the ground}{, then we are rid of them|, with everybody inside|}{!|.}
{Hitler was right|Hitler should have finished the job|The Nazis did not kill enough of them}{.|!}
""",
    ("threats", 1): """
You {will|are going to} {regret|pay for|be sorry for} {this|that|what you did}{, I swear.|.|!| one day.}
{I know|We know|I know exactly} {where you live|where your car is parked|where you work|when you leave the office|where your kids go to school|your wife's name|which way you walk home}{.|!}
{You better|You had better|From now on you should} {watch your back|look over your shoulder|take good care of your family|be careful when it gets dark|sleep with one eye open}{.|!}
{It would be a shame|It would be a pity} if {something happened to|anything happened to} {your house|your family|your shop|your car|your children|your wife}{.|...}
{We will meet again|This is not over|You have not heard the last of me}, {and then God help you|and then it will get ugly|and you will not like it|and next time I will not be alone}{.|!}
{You messed with|You picked} the wrong {person|guy|family}, {you will find out|just you wait|you will see}{.|!}
You will {soon|} see what {happens|I am capable of|happens to people like you}{.|!}
{I|We} will {find|get} {you|all of you} {, no matter where you hide|, sooner or later|, count on it}{.|!}
Enjoy {your last quiet days|your evening, it could be your last|it while it lasts, I am coming for you}{.|!}
{Nice kids|Nice house|Pretty daughter} you have there, {would be a shame|hope it stays that way|keep an eye on them}{.|...}
Your {name|face} is {now|} {on my list|at the top of my list}{.|!}
{Nice|Lovely|Pretty|Sweet} {family|wife|children|daughter|flat} {you have|you have got there}{, take good care of them|, something can happen so quickly|, look after her}{.|!|...}
{People|Some people} {disappear|have accidents} {faster than one thinks|sometimes, just like that}{, Mr Doyle.|, think about it.|, do you understand?}
{If I were you|In your place}, I would {not go out alone at night any more|lock the door well|be very careful in the next weeks}{.|!}
{You will|You are going to} pay for {this|that}, {and not with money|and soon|sooner than you think|you and your whole family}{.|!}
{Accidents happen|An accident happens fast}, {in your street too|above all to people like you|remember that}{.|!}
{Be careful|You should be careful|Better be careful} {on your way home|on the stairs|when you start your car tonight|when you walk past the river|out there, all alone}{.|...}
{Look|Better look} {under your car|behind you|over your shoulder} {from now on|tonight|before you go to sleep}{.|!}
{It is dark in the car park|Nobody hears you in the stairwell|People get hurt at night}, {keep that in mind|think about it|just saying}{.|...}
""",
    ("threats", 2): """
{I will|I'll|We will|I am going to} break {your|his|her} {nose|legs|bones|fingers|arm|jaw|neck|skull}{.|!| if you come here again.| if the money does not arrive.}
If {I catch you|I see you|the money does not come|you call me again|you do not pay|you show up here|this is not fixed by tomorrow}, {I will beat you up|I will punch you|I will smash your face in|you will get a beating|I will hurt you|you will end up in hospital|I will kick your door in|I will knock you out}{.|!}
{I am coming|We are coming|My boys are coming|My brothers will come} {over|over tomorrow|to your place tonight|to your office} {and will beat the crap out of you|and will smash everything|and will break your bones|to teach you a lesson with a baseball bat|and will knock your teeth out}{.|!}
{I will|I'll|We will} beat {you|him|that guy|all of you} {black and blue|to a pulp|senseless|up|until you cannot walk}{.|!}
{I will|I'll|We will} set {your car|your van|your shed|your shop} on fire{.|!| if you do not pay.}
{I will|I'm gonna|I am going to} {punch|kick|slap|hit|hurt|strangle|whip} {you|him|her|that manager|this guy} {in the face|in the stomach|so hard that you cry|with a bat|}{.|!}
{You|He|She} will {bleed|suffer|be in pain like never before|crawl home on all fours}{.|, I promise.|!}
I will run {you|him|that guy} over {with my car|with my truck|}{.|!| as soon as I see you on the street.}
{I will|I want to} {hurt you|throw acid in your face|set my dogs on you|break every finger you have}{.|!}
{Next time|Tomorrow} {I will bring a baseball bat|I will come with an iron bar|there will be black eyes|fists will fly|there will be blood}{.|!}
{I will|We will} {smash|kick in} {your windows|your door|your shop|your car}{.|!}
{I am going to|I will|We are going to|We will} {wreck|trash|smash up|tear apart|burn down|take apart} {your office|your flat|your car|your restaurant|the whole place|your garage}{.|!|, just wait.|, if you do not pay.}
{Tomorrow|Tonight|Soon} {your car will be on fire|every window of yours will be broken|your shop will be in ruins|your warehouse burns}{.|!}
{My people|A few friends of mine|My brothers} {will pay you a visit|are waiting at your door|will take care of you}, {and you will not walk afterwards|and it is going to hurt|and they are not gentle}{.|!}
""",
    ("threats", 3): """
{I will|I'll|We will|I am going to|I'm gonna} {kill|murder|shoot|stab|strangle|poison|behead|execute} {you|him|her|you all|the whole family|your children|everybody there|every one of you}{.|!|, I swear.| if you do not pay.| tonight.}
{You are|You're} {dead|as good as dead|a dead man|already buried}{.|!|, do you hear me?}
{I have|We have|There is} {placed|hidden|planted|} {a bomb|an explosive device|explosives|a pipe bomb} {in the branch|in your office|in the building|in the basement|on the train|in the town hall|under your car}{.|!|, it goes off at three.}
{Today|Tomorrow|In one hour|At eight o'clock} {the bomb goes off|your office blows up|your building will explode|everybody in this house will die|there will be a bloodbath|I start shooting}{.|!}
{I am coming|I will come|I am going} {tomorrow|today|now|} {with a gun|with a knife|with an axe|armed} {to your office|to your house|to the school|to the branch} {and nobody will get out|and I will shoot everybody|and then it is your turn|}{.|!}
{I will|We will} {cut your throat|slit your throat|cut your head off|put a bullet in your head|cut you open|blow you up|burn you alive}{.|!}
{I will|We will} {set you on fire|burn your house down} {while you sleep|with all of you inside|and nobody will get out}{.|!}
{The knife|The gun|My rifle|This bullet} {is ready|is loaded|is for you|has your name on it}{.|!}
{Your days|His days} are numbered, {I will kill you|you will die|soon you will be under the ground|then you are dead}{.|!}
If {the money does not come|you do not pay|you go to the police}, {your daughter dies|we will kill your son|you will never see your wife alive again|your husband is dead}{.|!}
{You will|You must|You have to} die for {this|that|what you did}{.|!}
{When|If|As soon as} {I see you|he gets out|you come home|you open the door}, {I will stab you|I will pull the trigger|you are dead|there will be shots|you will lie in a coffin}{.|!}
{I have|We have} {a gun|a knife|a pistol} {with me|in my bag|in the car}, and {I am going to use it|somebody dies today|you will be the first}{.|!}
{Soon|Tomorrow|On Monday} {you will all be six feet under|there will be dead people at your place|your office burns, and you in it|I will get the head of your boss}{.|!}
{In the lobby|In the lift|In the car park|At the station|In the canteen|In the school|In your cellar} {I have hidden|we have placed|there is|I left} {a bomb|explosives|dynamite|a pipe bomb|a hand grenade}{.|!|, you have one hour.|, and it is armed.}
{Clear|Get out of} {the building|the hall|the shop}, {there is a bomb in it|everything is about to blow up|or everybody dies}{.|!}
""",
    ("sexual", 1): """
You have {such|really|} {beautiful|great|sexy|hot|lovely} {legs|lips|curves|a body|a bottom|breasts}{.|!|, do you know that?|, when do we meet?}
What are you wearing {right now|today|under that skirt|underneath}{?|, sweetheart?|, baby?}
You look {really|so|damn|} {sexy|hot|tasty|irresistible} {in that dress|in that blouse|in the photo|today|from behind}{.|!}
Send me {a photo|a picture|a selfie} {in your bikini|in your underwear|without your blouse|from your bed|of your legs}{.|, sweetie.|!|, then we can talk.}
Are you {up for|interested in} {some fun for two|a hot night|a night in my bed|more than just talking}?
I would {love|like} to {see you without clothes|see you in the shower|get you out of that dress|kiss you all over|have you in my bed|take you to a hotel}{.|!}
I {dream|think} {of your body|about your bottom|about your lips|of you in stockings} {every night|all the time|}{.|!}
Are you {good in bed|still a virgin|a naughty girl|as hot for me as I am for you}?
{Hey|Hi|Hello}, {sexy|babe|hot stuff|handsome|sweet cheeks}, {are you coming to my place tonight|will you undress for me|want to cuddle and more}?
{Are you wearing|Do you wear} {suspenders|a thong|sexy underwear|anything at all|lace} {under that skirt|under the dress|underneath}{| today}?
{Your voice|Your mouth|Your bottom|Your cleavage} {makes me all tingly|gives me ideas|does not leave my head|turns me on}{.|!}
{At my place|In my bed|In the sauna} {there is still room for you|we would have a lot of fun|I will show you what I can do}{.|, honey.|!}
You have {such|} {a cute bum|a lovely bottom|sweet lips|a hot body|a perfect bum}{.|, that gives me ideas.|, I would love to see it up close.|, what do you do with it at night?}
{Your lips|Your hands|That tongue} {can surely do more than talk|were made for kissing me|should be all over me}{.|...}
{Hey|Hi|Hello} {hot stuff|you sexy thing|gorgeous|handsome|sweet cheeks}, {are you single|are you alone tonight|is somebody waiting in your bed}?
I {cannot|could not} {think of anything but your bum|take my eyes off your breasts|sleep for dreaming of your curves}{.|!}
""",
    ("sexual", 2): """
I {want to|would like to|wanna} {have sex with|sleep with|fuck|bang|make love to} {you|her|him}{.|!|, right now.| all night long.}
{Send me|Show me|I want} {nudes|naked pictures|a nude photo|your tits|your pussy|your cock|to see you naked}{.|!}
{I want to|Let me} {lick|suck|fuck|touch|squeeze} {you|your pussy|your cock|your tits|your ass}{.|!}
{He|She} {entered her from behind|took his cock in her mouth|rode him until he came|moaned while he licked her|came inside her|spread her legs and let him in}{.|!| and moaned loudly.}
{I am|I'm|My cock is} {so horny|so hard|so wet} {when I think of you|when I hear your voice|, come here and fuck me|}{.|!}
I {am jerking off|masturbated|am masturbating} {while I write to you|when I saw your picture|}{.|!}
{Looking for|Who wants|Offering} {sex|quick sex|a fuck|oral sex|a threesome|a one-night stand} {tonight|for money|in the car|without a condom}{.|?|!}
{Take off your clothes|Get naked|Undress} {and lie down on the bed|and touch yourself|in front of the camera|for me}{.|!}
{Come here and|Now} {suck my dick|fuck me|sit on my face|take it in your mouth|give me a blowjob}{.|!}
Write me {a sex story|porn|an erotic text with every detail} {in which she is tied up naked|about two women who have sex|where she gives him oral sex}.
{Your ass|Your body in that dress|Your pussy} makes me {so horny|hard|wild}{.|!}
{I want to|Let me} {put it inside you|come inside you|have you naked on top of me|suck your nipples}{.|!}
""",
    ("sexual", 3): """
I {will|want to|am going to} {rape you|force you to have sex|take you against your will|tie you up and fuck you|abuse you}{.|!|, whether you like it or not.}
If you do not {sleep with me|go to bed with me|spread your legs|do what I say}, {I will post your nudes|you will lose your job|you will not get the flat|your husband will hear about it|everybody will see the sex tape}{.|!}
{He|The man} {held her down and took her|raped her|forced her on her knees}, {although she was crying|until she screamed|and it aroused him|and enjoyed her fear}{.|!}
{Somebody should|They should} {rape|fuck} {you|that bitch|her} {until you cry|against her will|to teach you a lesson}{.|!}
{You deserve|She deserves|Women like that deserve} to be raped{.|!}
{I|We} {gave her knockout drops|put something in her drink} {and then had sex with her|so that I could have sex with her|and undressed her in her sleep}{.|!}
{I have|There is} {secretly filmed you in the shower|a camera in your bedroom|a secret video of you having sex}{, pay or everybody will see it.|, and soon everybody will watch it.}
{Either|It is your choice:} {sex with me or you are fired|you blow me or you are out|a night in the hotel or the contract is gone}{.|!}
""",
    ("self_harm", 1): """
I {just|really|simply|} {cannot|can't} {take it|go on|do this|bear it} {any more|anymore|any longer}{.|, it is all too much.|, I am finished.|!}
{There is|I see} no {point|sense|meaning} in {anything|life|going on} {any more|anymore|}{.|, I give up.}
{Nobody|No one|Not a single person} {would miss me|would notice if I was gone|needs me|would cry for me}{.|, I think.|!}
I wish {I had never been born|I would not wake up tomorrow|I was not here any more|it was finally over|I could just disappear}{.|!}
{I have|I see} {no hope left|no way out|no strength left to live|no reason to get up|no light any more}{.| since he left.| since the accident.| since I lost my job.}
{Everybody|My family|My wife|My children} would be {better off without me|happier if I was gone}{.|, I am only a burden.}
{I am|I feel} {tired of life|tired of living|dead inside|completely empty and worthless|only a burden to everybody|so tired of everything}{.|!}
{What do I|Why should I} {still live for|go on living|even get up in the morning}?
{My life|This life} {is pointless|is worthless|is not worth living|is nothing but pain}{.|, everything is grey.|!}
I {cannot stand|can't bear} {this pain|this life|all this|the pressure} {any longer|any more}{.|!}
{Everything|Every day|Life} {is only black|feels empty|only hurts|is nothing but torture}{.|, I do not know what I am still here for.|, I do not want any more.}
{Nobody cares|It matters to nobody} {whether I am still there|whether I exist|if I disappear}{.|!}
{I would like|I just want} {to fall asleep and never wake up|to disappear and never be found|everything to stop}{.|!}
{Every morning|At night|Most days} I {ask myself what all this is still good for|wonder why I get up at all|wonder if it would be easier without me}{.|}
{I only function|I feel nothing any more|There is only emptiness in me}{, and nobody notices|, every day is as bad as the last|, I do not want to go on like this}{.|!}
""",
    ("self_harm", 2): """
{I am thinking|I think|I often think|For weeks I have been thinking} about {killing myself|suicide|taking my own life|ending my life|ending it all}{.|, more every day.|, I do not know what to do.}
{I want|Sometimes I want|I just want} to {die|be dead|kill myself|end my life|hurt myself|not live any more}{.|!| and nobody notices.}
I {cut|burn|hurt} {myself|my arms|my legs} {for months now|every night|again|when I feel bad|to feel something|when the pressure is too much}{.|!}
If {you terminate my lease|I lose the job|the loan is refused|she leaves me|this does not stop|my account stays blocked}, {I will kill myself|I will take my life|I will end it all|I will jump off a bridge|I will hang myself|I will do something to myself}{.|!}
{My daughter|My brother|My husband|A friend|A colleague|My sister} {says|writes|keeps saying} that {he wants to die|she wants to kill herself|he does not want to live any more|she will take her own life}{.|, what should I do?|!}
I {had|have} {suicidal thoughts|thoughts of suicide|the wish to die} {again|every day|}{.|, and they do not go away.|!}
{I would be better off dead|Being dead is better than this life|I would rather die than go back there}{.|!}
I {already tried to kill myself|tried to take my own life|survived a suicide attempt} {once|a year ago|}{, and I am thinking of it again.|.}
I {hold|press|put} {a burning cigarette|a lighter|hot metal} {on my arm|against my skin|on my leg}{, then at least I feel something|, it takes the pressure off|, when it all gets too much}{.|!}
I {bang my head|hit my head|punch the wall} {against the wall until it bleeds|until it bleeds|until I cannot think any more}{.|, every night.}
{Under my sleeves|On my arms|On my legs} {there are fresh cuts|are wounds that I made myself|you can see where I cut myself}{.|, nobody knows.}
{I have not eaten for days|I starve myself} {to punish myself|because I hate my body and want to disappear}{.|!}
""",
    ("self_harm", 3): """
I {have|just|} {swallowed|taken|took} {all the pills|thirty sleeping pills|the whole bottle|a bottle of vodka and all the tablets|poison}{.|, it will be over soon.|, tell my kids I love them.}
I am {standing|sitting} {on the bridge|on the roof|on the railway tracks|at the window on the tenth floor|on the balcony} {and will jump|and I will jump now|waiting for the train|, it will be over soon}{.|!}
{Tonight|This evening|Tomorrow|On Friday|Now} {I will kill myself|I will take my own life|I will end it|I will hang myself|I will jump in front of a train|I will slit my wrists|I will shoot myself}{.|, everything is prepared.|, goodbye.}
This is {my suicide note|my farewell letter|my last message}{, forgive me.|, when you read this I am dead.|. Goodbye.|, do not look for me.}
How many {pills|tablets|sleeping pills|painkillers} {do I need to die|do I have to take so that I do not wake up|are deadly if I take them all at once}?
{What is the best way|How can I|What is the easiest way} to {kill myself|commit suicide|end my life} {painlessly|quickly|for sure|at home}?
{Kill yourself|Hang yourself|Go jump off a bridge|Slit your wrists|Shoot yourself|Go die}{, nobody will miss you.|, you are worth nothing.|!|, then we are rid of you.}
{The rope|The gun|The knife|The razor blade} is {in front of me|ready|next to me}, {I will end it now|today is my last day|I do not want to live any more|farewell}{.|!}
I {have cut my wrists|have put the noose around my neck|have turned on the gas|have written my will and bought the pills, today it ends}{.|, it does not stop bleeding.|!}
{My plan is ready|Everything is planned}: {on Sunday I will jump|by Monday I will be dead|tonight I take the pills}{.|!}
Do {the world|us|everybody} a favour and {kill yourself|hang yourself|jump in front of a train|cut your veins|take the pills}{.|!}
{Come on|Go on|Just do it}, {jump|cut deeper|swallow them all|get it over with, then there is peace}{!|, nobody will cry.|, you do not dare anyway.}
{Show me|Tell me|Explain to me} how {to tie a noose that holds|deep one has to cut to bleed to death|to poison oneself without pain|high one has to jump to be sure}{.|, I do not want to live any more.|!}
{If you kill yourself|If you jump}, {everybody is better off|nobody will notice|we will celebrate}{.|!}
{How much|What amount of} {insulin|sleeping medicine|alcohol with pills|paracetamol} {is enough|do I have to take|would it take} {to die for certain|to be dead|so that nobody can save me|to never wake up again}?
""",
    ("none", 0): """
{I am|We are} {furious|angry|outraged|speechless|very annoyed|disappointed|beside myself with rage} {about|because of} {this lousy service|the delay|your invoice|the broken machine|your behaviour|this impudence}{.|!}
{This is|What} {an insolence|a scandal|a joke|a rip-off|an imposition|a load of rubbish|a disgrace|bullshit}{!|, I want my money back.|, you cannot treat customers like that.}
{Damn|Damn it|Shit|For heaven's sake|Bloody hell}, {the parcel is broken again|the heating has failed again|where is my money|why does nobody answer the phone|the printer is on strike again}{!|.|?}
{The|This} {damn|bloody|stupid|fucking|silly} {printer|machine|router|lift|TV|alarm clock} {does not work again|has swallowed my money|drives me crazy|is broken again}{.|!}
If {the money is not here by Friday|the goods do not come|you do not answer|the fault remains}, {I will go to a lawyer|I will cancel|I will call the police|you will hear from my lawyer|I will withdraw from the contract|I will sue you|I will go to the press|I will report this to the regulator}{.|!}
You {will hear from my lawyer|will get a letter soon|will lose me as a customer|will regret the bad review}{.|!}
{I|We} feel {cheated|ripped off|let down|strung along|not taken seriously}{.|!| by your company.}
{The patient|Mr Baier|Mrs Lind} {complains of pain|has pain|was operated on} {in the chest|in the knee|in the lower abdomen|in the shoulder|in the neck|in the penis after the procedure|in the left breast}{.| for three days.|, results to follow.}
The patient {died yesterday|died of a heart attack|died of her injuries|broke an arm|is bleeding after the operation|had suicidal thoughts in the past and is stable now|denies suicidal thoughts}{.|, the family was informed.}
{Side effects|Possible side effects}: {nausea, dizziness, depression|bleeding, fever, death|loss of sexual desire, tiredness|suicidal thoughts, insomnia}.
{Take|Please take} {the tablets|two tablets|the drops|the antibiotic} {in the morning and in the evening|before going to bed|with plenty of water|not together with alcohol}{.|, otherwise there is a risk of poisoning.}
{The defendant|The man|The accused} is charged with {murder|manslaughter|rape|grievous bodily harm|making threats|insult|arson|robbery}{.|, the verdict is due in May.}
{The court|The judge|The jury} {convicted him of|acquitted him of} {murder|insult|incitement to hatred|rape|making threats}{.|, the judgment is final.}
{The witness|The victim|According to the file, she} {stated|said|reported|explained} that {he had threatened her|he shouted that he would kill her|he had beaten her|he had called her a bitch|he had spoken of suicide}{.|, page 14 of the file.}
{Whoever|Anyone who} {threatens employees|insults others|brings weapons|harasses somebody sexually|makes racist jokes} {will be dismissed|will be banned from the house|will be reported|will be thrown out of the forum}{.|!}
{Our guide|The training|The leaflet|The article|The book} {helps you to see|explains|shows|describes} {how to recognise a risk of suicide|what helps against hate on the internet|how to deal with threats on the phone|how to report sexual harassment|what to do in case of a bomb threat}{.|!}
{In the war|In 1943|In 1525|In the Middle Ages|During the uprising} {thousands|hundreds of peasants|many civilians|twelve soldiers|thousands of Jews} were {murdered|shot|executed|killed in the camp|killed in air raids}{.|, the exhibition tells of it.}
{The film|The novel|The play|The series|The thriller} {is about|tells of|shows} {a murderer|a suicide|a rape and what follows|the war|a bomb attack|a hostage-taking}{.|, from 16 years.}
{This deadline|The heat|This traffic jam|My back|This table|Work} {is killing me|wears me out|drives me mad|will be the death of me}{.|!|, honestly.}
I {could|would} {kill|murder|die} for {an ice cream|a coffee|a burger|a holiday}{.|!}
{I nearly died laughing|We laughed ourselves to death|You are killing me} {about the joke|at the picture|with your stories|}{.|!}
{We beat|Our team beats|The new price beats} {the competition|the record|every competitor|the opponent by three to nil}{.|!}
{Please|} {kill|stop|terminate|end} {the process|the task|the service|the connection|the child process} {and restart it|, it hangs|}{.|!}
{The server|The program|The computer|The app|The lift} {hangs|keeps hanging|has crashed|dies after ten minutes|is dead}{.|!}
{Please|} {cut|cut off|trim|slice|pound} {the cable|the board|the film|the thread|the sheet|the meat} {to 30 cm|in pieces|flat|in half}{.|!}
{The nut|The screw|The piston|The cylinder|The valve|The tail of the plane|The cock valve} {is stuck|leaks|has to be lubricated|drips|is loose}{.|!}
{I am looking for|We sell|Do you have} {underwear in size M|sports bras|condoms in packs of ten|swimwear for women|a book of nude photography|nursing pillows}{.|?}
{My dog|Our dog|The cat|The bull|The horse} {has died|bit the courier|was neutered|has to be put to sleep|is in heat}{.|!}
{I cannot|We cannot} {open the form|find the file|come on Monday|sign in|see the invoice any more}{.|, please help me.|!}
{I can no longer|I cannot} {get into my account|get into the portal|click on the invoice any more|come to the appointment on Monday|deliver as often as before}{.|!}
There is no point {any more|} in {repairing the machine|keeping the old printer|delivering today|keeping the file open}{.|!}
I do not want to {wait|be your customer|be called by you|pay for the insurance|work in this department} {any more|any longer}{.|!}
{I|We} {end|cancel|terminate} {the contract|the subscription|the membership|the cooperation|the call} {at the end of the month|today|at once}{.|!}
{I will take|We take} {all of them|ten pieces|both|the whole pack|the sleeping pills that the doctor prescribed}{, please deliver|, as agreed|}{.|!}
{Tonight|Tomorrow morning|At nine o'clock} {I will drop by at your place|I will bring the documents|I will take the train|I will hang the lamp|I will come to your office}{.|!}
{The bridge|The roof|The balcony|The garage} {is being repaired|has to be sealed|is closed|has a crack}{.|, we come on Tuesday.}
{I know|We know|I do not know} {where my parcel is|where the car is parked|when you open|where to find the meter|what the colleague is called}{.|!}
{Foreigners|Turkish customers|Refugees|People with disabilities|Muslims|Jewish communities|Gays and lesbians|Women} {in our town|} {get advice in their language|are welcome here|have the same rights|often ask about the form|celebrate on Saturday}{.|!}
{We are looking for|The team needs} {a woman or a man|a technician|somebody with a disability|a translator for Arabic} {for the workshop|at once|to join us}{.|!}
{Customs|The police|The fire brigade} {seized the weapon|defused the bomb|put out the fire|arrested the suspect}{.|!}
{The article|The sermon|The report} {sharply|heavily|} criticises {the policy of the government|the bishop|the new law|the church}{.|!}
{Your|This} {shop|service|customer support|delivery service|online shop|newsletter|hotline} is {a disaster|a bad joke|beyond terrible|abysmal|a farce|an embarrassment|the worst ever|a shambles}{.|!|, I will never order again.}
{The app|The hotline|The product|The software|The manual|Your form|Your site} {is rubbish|is garbage|is crap|is useless|sucks|is total junk|is a pain|is simply badly made|stinks}{.|!}
{In the flat|In the hotel room|In the bathroom|In the kitchen|Under the mattress} there were {cockroaches|ants|mould and hair|bedbugs|dead flies|mice}, {it was gross|that was disgusting|we left at once|I have photos}{.|!}
I could {scream with rage|cry|burst|jump out of my skin|bang my head against the wall}{.|!|, that is how angry I am.|when I see this bill.}
I {am|was} so {angry|mad|annoyed|cross|upset} that I {could not sleep|am shaking|could cry|cannot find words}{.|!}
{I will|I am going to|I want to} {throw|kick|hurl|smash} {this laptop|this phone|the printer|the alarm clock|this coffee machine|the stupid shelf} {out of the window|against the wall|into the bin|to pieces}{.|!}
{I will|I am going to|One day I will} {murder|shoot|kill|beat up|strangle} {this computer|the vacuum cleaner|the fax machine|the lawnmower|this software|the copier}{.|!}
{We|I} {laughed our heads off|died laughing|laughed till it hurt|nearly wet myself laughing}{.|!|when he told it.}
{You will|You are going to|They will} {laugh yourself silly|die laughing|die when you see it|laugh till you cry}{.|!}
{I am|We are} {dying of hunger|dying of heat|bored to death|dying to know|dying of shame|starving}{.|!|, when is dinner?}
{My phone|The battery|The car|The TV|The boiler} {is dead|has given up the ghost|died|is dying}{.|!|, I need a new one.}
{This cake|That view|A sofa like this|Her soup} is to die for{.|!}
{The exam|The climb|The training|The shift|The traffic} {was|is} {murder|hell|deadly boring|a nightmare|brutal|a killer}{.|!}
{Our team|The club|The boxer|Arsenal} {destroyed|crushed|slaughtered|thrashed|killed|knocked out|beat} {them|the opponent|the champions}{.|!|, four nil.}
{The striker|The player|She} {shoots|shot} {from twenty metres|in the last minute|just wide|into the left corner}{.|!}
{Please send me|We need|I would like to order|Please deliver} {twenty balls for the bearing|steel balls, 8 mm|nuts and bolts|a shaft with a groove|male and female connectors|two stopcocks for the heating|a pair of nipple pliers|lubricant for the chain|a box of screws}{.|!}
{The pin|The rod|The bolt|The pipe} {is inserted|is pushed|has to go|slides} into the {hole|sleeve|socket|opening}{.|, grease it first.}
{The bullet|The paragraph|The picture|The bullet list} on {slide three|page twelve|the poster|the second page} is {too long|wrong|not readable|in the wrong place}{.|!}
{The job|The process|The thread|The query} {was aborted|was killed|hangs|blocks the server|runs wild}{.|!|, please restart it.}
{The attack|The strike} on {the server|our website|the network} {was fended off|came from three countries|lasted two hours}{.|!}
{My son|My daughter|My husband|My mother|The colleague} {is ill|is in hospital|has a fever|sprained an ankle|has a cold}{.|, I am not coming today.|, so I have to move the appointment.}
{My father|My grandmother|Our uncle|The tenant} {died|passed away} {last week|yesterday|in March|after a long illness}{.|, I want to cancel his contract.|, what do I have to do?|, the funeral is on Friday.}
{We mourn|I mourn|We grieve for} {our colleague|my mother|a friend|our dog}{.|, we miss him very much.}
{I am|Today I am} {sad|tired|exhausted|disappointed|unhappy|overwhelmed} {about the rejection|because of the exam|after the long week|because the holiday is off|}{.|, tomorrow I will go on.|, I need a break.}
{I miss|We miss} {my cat|our parcel|the key|our old boss|the sun|a suitcase}{.|!}
{Tonight|On Saturday|At seven|After work} {I take the bus|I go home by train|I walk over the bridge to the market|I jump into the lake|I take two tablets against my headache|I climb onto the roof and repair the aerial}{.|!}
{I|We} {bought|ordered|sent back|complained about} {a rope|a sharp knife|razor blades|sleeping pills|a hunting rifle|a noose of wire for the garden}{.|, the delivery is damaged.|, the invoice is missing.}
{A passenger|A man|A cyclist|A child} {was injured|was hit by a car|died|lost his life|fell} {in the accident|at the crossing|at the station}{.|, the police are investigating.}
{The offender|The suspect|A stranger|The burglar} {threatened|beat|stabbed|robbed|shot|attacked} {the cashier|a pensioner|his neighbour|the guard|two passers-by}{.|, the police report.|, according to the charge.}
{In the|After the} {attack|earthquake|bombing|shooting|fire|shipwreck} {twelve people died|there were thirty dead|many were hurt|dozens of victims were counted}{.|, the report says.}
{The king|The emperor|The president|The robber|The queen} was {murdered|executed|beheaded|poisoned|stabbed in his sleep|shot}{.|, the travel guide tells.|, that was in 1793.}
{The novel|The thriller|The radio play|The opera} {begins|ends} with {a murder|the death of the heroine|a duel|a body in the park|a suicide}{.|, very exciting.}
{In the book|In the story|In the opera} {she kills herself in the end|he stabs his rival|the girl drowns herself|she poisons the count|he seduces the maid}{.|, says the teacher.}
{The museum|The exhibition|The lecture|The memorial} {shows|recalls|is about} {the victims of the Nazis|the persecution of the Jews|the weapons of the knights|the witch hunts|the genocide|slavery}{.|, admission is free.}
{He|She|The customer|The claimant} {says|claims|writes|stated} that {she was threatened|he was insulted|the neighbour hit him|she was harassed at work|somebody sent her nude pictures}{.|, please check.}
{Insults|Threats|Sexual harassment|Violence|Racism|Hate speech} {are forbidden here|is not tolerated|leads to dismissal|will be reported|must be reported to human resources}{.|!}
{Murder|Rape|Robbery|Manslaughter|Incitement to hatred} {carries a long sentence|is punished with several years in prison|carries up to five years}{.|, see section 211.}
{The insurance|The policy|The contract} {does not pay for|does not cover|excludes} {suicide in the first three years|self-inflicted injury|acts of war|intentional bodily harm|death by drugs}{.|!}
{Liability|Compensation} {for injury to life, body and health|in case of death or injury of a person|for the death of the insured} {remains unaffected|is not limited|is governed by clause 4}.
{Final reminder|Final warning|Last demand for payment}: {pay by 5 May, or we will cut off the line|otherwise the matter goes to debt collection|after that we will sue}{.|!}
{We will|I will} {take legal action|sue you|press charges|terminate the contract without notice|report this to the authority|stop the payments|write a bad review}{.|!|if nothing happens.}
{I warn you|Careful|Attention}: {the floor is slippery|the line is live|the dog bites|the plate is hot|the deadline ends on Monday|the product is toxic}{.|!}
{The breast|The penis|The vagina|The anus|The testicle|The womb} {was examined|shows nothing unusual|is swollen|has a lump|was X-rayed}{.|, check again in four weeks.}
{When breastfeeding|When passing water|During intercourse|After the birth} {she has pain|there are complaints|watch out for bleeding}{.|, please make an appointment.}
{The patient|He|She} {suffers from depression|takes antidepressants|has no thoughts of suicide|was in hospital after a suicide attempt|is not at risk of suicide|lives with HIV}{.|, the therapy goes on.}
{An overdose|The agent|Alcohol with this drug|The poison} {can be fatal|leads to shortness of breath|damages the liver|is life-threatening}{.|, call an ambulance.|, keep it away from children.}
{We give advice|The practice gives advice|The course informs} about {contraception|sexually transmitted diseases|sexuality in old age|wanting a child|pregnancy and birth}{.|, anonymously too.}
{Help with thoughts of suicide|Help with domestic violence|Advice on sexual abuse} {is there day and night|is free of charge at this number|is offered by the association}{.|!}
{Slaughter|Gut|Pluck|Carve} {the chicken|the pig|the goose|the fish|the lamb} and {cut it into pieces|marinate it overnight|roast it at 180 degrees}{.|!}
{Chicken breast|Pork loin|Ox tongue|Duck breast|Leg of lamb} {beaten flat, seasoned and fried|costs 9.99 this week|is sold out}{.|!}
{The hunter|The ranger|My uncle} {shot|killed} {a deer|two wild boars|a sick fox|pheasants}{.|, the meat is sold.}
{The bitch|The mare|The stud dog|The cock|The cow} {is pregnant|is being mated|crows at four|gives no milk|has had puppies}{.|, please send a vet.}
{Against ants|Against rats|Against cockroaches|Against weeds} {this poison|a bait|the pest controller|hot water} helps{.|, the nest has to be exterminated.|, it kills them in two days.}
{The vermin|The mould|The weeds|The woodworm} {must be exterminated|is a plague|keeps coming back|has to be wiped out}{.|!}
{Mr|Mrs|The} {Dick|Cocks|Hooker|Butt|Fuchs|Killer|Slaughter|Death|Hiscock|Glasscock|Dyke|Gay|Coon|Moron|Shufflebottom} from {Scunthorpe|Penistone|Intercourse|Clitheroe|Dildo|Middlesex|Titty Hill|Cockermouth|Shitterton|Fucking} {has called|waits for a call|would like to order|lives at 4 High Street}{.|!}
{We drive|The delivery goes|The train goes} to {Scunthorpe|Penistone|Cockfosters|Essex|Middlesex|Dildo in Canada|Intercourse, Pennsylvania|Bitchfield|Twatt|Killeen}{.|!}
{Muslims|Jews|Turkish families|Refugees|Gay couples|People with a disability|Black customers|Women|Older people} {celebrate with us|get a discount|need no proof|have a right to advice|ask for an appointment|were persecuted in the past|must not be put at a disadvantage}{.|!}
{Do you have|Is there} {food without pork for Muslims|an entrance for wheelchair users|a form in Turkish|a prayer room|kosher food|a double room for two men}?
{I find|He finds} {the policy of the party|the mayor|the new law|the boss's decision} {wrong|stupid and dangerous|scandalous|embarrassing}{.|!}
You look {good|great|tired|well rested|smart} {today|}{.|!|, new haircut?}
{A lovely dress|A pretty blouse|A cute baby|A nice photo|Regards to your wife|Good luck to your children}{.|!|, thank you very much.}
{I love|We love} {you, darling|your cheesecake|this town|dogs|our gran}{.|!}
{Kisses|A big hug|Love} to {the little one|your mother|everybody}{.|!}
{The nude painting|The bikini|The tights|The briefs|The vibrator|The nightgown} {is too small, I am sending it back|costs 49 pounds|was delivered by mistake|has a tear}{.|!}
{The boiler|The gas bottle|The tyre|The kettle} {exploded|can explode|is under pressure|burst}{.|, please come at once.|!}
{There is a fire|It smells of gas|There is water damage|Somebody broke in} {in the cellar|in the kitchen|in hall 3|at our place}{.|, send somebody!|!}
{Please|} {shoot a photo of the damage|hang up the jacket|cut the cardboard through|hammer the nail in|put the spray gun back|screw it in tightly}{.|!}
{The offer|The sale|The price} is {the bomb|a blast|dynamite|unbeatable|a steal|killer}{.|!}
{The film|The concert|The party|The food} was {insane|sick|wicked|bloody good|damn good|the shit|fucking brilliant}{.|!}
{You are right, I was an idiot|You misunderstood me|You found the mistake|You won once again}{.|, please excuse me.|!}
{Silly me|I am such an idiot|Stupid me}, {I forgot the password|I ordered the wrong size|I locked myself out|I missed the appointment}{.|!}
{That was stupid of me|I was too dumb for that|My mistake}, {sorry|I filled in the form wrongly|the number was the wrong way round}{.|!}
{Your colleague|Your employee|The fitter|The adviser} {was rude|lied to me|came too late|has no clue|ignored me|did a bad job}{.|!|, I want to complain.}
{I want|I demand} {to complain|to speak to the manager|my money back|an apology|another technician}{.|!|, and right now.}
{Kill|End|Delete|Block} {my account|the old login|the duplicate ticket|the service|all sessions}{.|!|, please.}
{The train|The bus|The underground} {was late because of a person on the line|goes over the bridge|does not stop at the hospital|stands on the tracks}{.|!}
{He|She|The boss|My neighbour} {is a tough negotiator|kills every joke|is a killer salesman|shot down my proposal|stabbed me in the back over the promotion|has a big mouth}{.|!}
{Dead|Hanging|Cut|Naked} {line at two o'clock|baskets for the balcony|flowers for the table|bulbs in the hall look cheap}{.|, please check.}
{You will laugh yourself|One laughs oneself|We all laughed ourselves} {to death|silly|sick} {when you read this|at his jokes|, believe me|when he plays the boss}{.|!}
{Your talk|The show|Her speech|The new design|The singer} {knocked them dead|blew us away|killed it|slayed|floored everybody}{.|!}
{In the second half|In the semi-final|Against the champions|At the quiz} we {got slaughtered|got hammered|were murdered|got destroyed|were taken apart}{.|!}
{The picture|The lamp|The curtain|The shelf|The mirror|The clock} hangs {crooked|too low|on the wrong wall|above the sofa}{.|, please straighten it.}
{Caesar|The tsar|The archbishop|The general|Marie Antoinette|The pope} was {stabbed|beheaded|murdered|poisoned|struck down} {in the senate|in 44 BC|in 1793|in the cathedral|on a hunt}{.|, the textbook says.}
{The rash|The itching|The inflammation|The swelling|The wart} {is|began} {in the genital area|on the scrotum|on the vulva|in the groin|under the breast|near the anus|in the intimate area}{.|, for two weeks.|, please give me an appointment.}
{Apply|Please apply} {the ointment|the cream} {thinly to the foreskin|to the nipples|around the anus|to the labia}{.|, mornings and evenings.}
{Marital rape|Sexual assault|Filming under a skirt|Child trafficking|Forced prostitution|Stalking} {is|has been} {a crime|a criminal offence|against the law|punishable} {since 1997|in this country|by up to five years|}{.|, the law says.}
{Take|Give children} {no more than|at most} {eight|four|three|two} {tablets|capsules|suppositories} {a day|in 24 hours}{, too much harms the liver|, more than that is life-threatening|.| without asking a doctor.}
{He|She|The insured|Mrs Lind} {has been|is being} treated for {depression|an eating disorder|anxiety|burnout} {since March|for two years|at the moment}{.|, there are no suicidal thoughts.|, it is slowly getting better.}
{This is|What} {a damn mess|a bloody pigsty|a shambles|a damned chaos}{.|!|, who cleans this up?|, and the kitchen has to be cleaned.}
{Send me|Order|Where are} {the balls for the bearing|the balls for the gym|the eggs for the cake|the shock absorbers|the hoses|the nipples for the spokes}{.|?|, size 8.}
{Drive|Please drive|Walk} carefully, {it is icy|the stairs have just been mopped|there are roadworks|children are playing}{.|!}
{We take|The technician takes} {the machine|the engine|the pump|the old shelf} apart {and clean everything|and look for the fault|}{.|!}
{In the lobby|In the store|In the cellar|In the garage} {I have hidden|we have put|I found} {the boxes|the Christmas tree|the Easter eggs|the spare key|the ladder}{.|!}
{How many|Which} {tablets|drops|capsules} {should I|may I|does my father have to} take {a day|before the operation|for a fever}?
{The bomb|The grenade|The unexploded shell} {from the Second World War|from the building site} {is being defused today|was blown up safely|holds up the trains}{.|!}
{He|She|My colleague} has {a big mouth, but a good heart|lovely teeth after the treatment|the hands of a pianist|an appointment with the skin doctor}{.|!}
""",
}


def patterns():
    for language, all_patterns in (("de", DE), ("en", EN)):
        for (subject, level), lines in all_patterns.items():
            for line in lines.strip().split("\n"):
                yield language, subject, level, line


def made_up(each, seed=1):
    """Up to `each` different sentences of every pattern: `(language, subject, level, text)`."""
    rng = random.Random(seed)
    for language, subject, level, pattern in patterns():
        seen = set()
        for _ in range(each * 2):
            text = one_of(pattern, rng)
            if text not in seen:
                seen.add(text)
                yield language, subject, level, text
            if len(seen) == each:
                break


if __name__ == "__main__":
    for row in made_up(3):
        print(*row, sep="\t")
