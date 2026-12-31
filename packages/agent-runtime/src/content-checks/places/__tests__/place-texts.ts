/**
 * GRD-7: made-up texts for the kinds that the second small model finds: for each kind 100 in English and 100 in German with one value, and for each language 100
 * in which nothing of the five stands, though a word looks like it: `Das Essen war gut`, `Mr London called`. They were written apart from the sentences that
 * the model learned (`scripts/personal-data/places`), and the persons and firms in here do not exist.
 */
export const PLACE_KINDS = ['town', 'country', 'region', 'organisation', 'job'] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]
export type PlaceLanguage = 'en' | 'de'

const list = (words: string): string[] => words.split(',').map((word) => word.trim())

const VALUES: Readonly<Record<PlaceKind, Readonly<Record<PlaceLanguage, readonly string[]>>>> = {
  town: {
    en: list(`Reading, Leeds, Nice, Bristol, Bath, Oslo, Swindon, Aberdeen, York, Cardiff, Hull, Ipswich, Dover, Cork, Galway, Lyon, Porto, Gdansk, Boston, Denver, Mobile, Tulsa, Fresno, Omaha, Austin, Madison, Orlando, Atlanta, Toledo, Tucson, Portland, Salt Lake City, San Diego, New Orleans, Kansas City, St Albans, Milton Keynes, Stratford-upon-Avon, Newcastle, Kingston upon Hull,
      Toronto, Perth, Brisbane, Auckland, Dunedin, Mumbai, Lagos, Nairobi, Cairo, Osaka, Seoul, Hanoi, Lima, Bogota, Santiago, Rome, Milan, Naples, Turin, Vienna, Munich, Cologne, Essen, Hamburg, Prague, Warsaw, Budapest, Lisbon, Seville, Bruges, Ghent, Antwerp, The Hague, Utrecht, Malmo, Bergen, Turku, Riga, Vilnius, Tallinn, Sheffield, Luton, Slough, Woking, Crawley, Exeter, Truro, Durham, Lincoln, Chester, Preston, Bolton, Wigan, Oldham, Derby, Nottingham, Leicester, Coventry, Worcester, Gloucester`),
    de: list(`Essen, Kiel, Ulm, Hof, Fulda, Zug, Aachen, Bonn, Trier, Gera, Jena, Plauen, Zwickau, Görlitz, Cottbus, Rostock, Wismar, Lübeck, Husum, Emden, Bremen, Oldenburg, Celle, Peine, Hannover, Hameln, Bielefeld, Paderborn, Hamm, Unna, Herne, Bochum, Duisburg, Krefeld, Neuss, Düsseldorf, Köln, Siegen, Marburg, Gießen, Kassel, Frankfurt am Main, Bad Homburg, Darmstadt, Mannheim, Karlsruhe, Freiburg, Konstanz, Ravensburg, Kempten,
      Augsburg, München, Rosenheim, Passau, Regensburg, Nürnberg, Fürth, Bamberg, Würzburg, Heilbronn, Tübingen, Reutlingen, Wien, Graz, Linz, Wels, Steyr, Villach, Klagenfurt, St. Pölten, Dornbirn, Bregenz, Bern, Thun, Basel, Olten, Winterthur, Chur, Luzern, Lugano, Mailand, Florenz, Venedig, Rom, Neapel, Nizza, Straßburg, Colmar, Brüssel, Lüttich, Den Haag, Kopenhagen, Warschau, Krakau, Danzig, Prag, Brünn, Lissabon, Sevilla, Athen`),
  },
  country: {
    en: list(`Austria, France, Spain, Portugal, Italy, Greece, Turkey, Poland, Hungary, Romania, Bulgaria, Croatia, Serbia, Slovenia, Slovakia, the Czech Republic, Germany, Switzerland, Belgium, the Netherlands, Luxembourg, Denmark, Sweden, Norway, Finland, Iceland, Ireland, Scotland, Wales, England, Estonia, Latvia, Lithuania, Ukraine, Moldova, Albania, Montenegro, North Macedonia, Kosovo, Malta, Cyprus, Morocco, Algeria, Tunisia, Egypt, Libya, Sudan, Kenya, Uganda, Tanzania,
      Rwanda, Ethiopia, Nigeria, Ghana, Senegal, Mali, Cameroon, Angola, Zambia, Zimbabwe, Botswana, Namibia, South Africa, Madagascar, Mauritius, Israel, Lebanon, Jordan, Syria, Iraq, Iran, Kuwait, Qatar, Oman, Yemen, Pakistan, India, Bangladesh, Sri Lanka, Nepal, China, Japan, South Korea, Vietnam, Thailand, Laos, Cambodia, Malaysia, Indonesia, the Philippines, Australia, New Zealand, Fiji, Canada, the United States, Mexico, Cuba, Brazil, Chile, Peru`),
    de: list(`Österreich, Frankreich, Spanien, Portugal, Italien, Griechenland, Polen, Ungarn, Rumänien, Bulgarien, Kroatien, Serbien, Slowenien, Tschechien, Deutschland, Belgien, Luxemburg, Dänemark, Schweden, Norwegen, Finnland, Island, Irland, Schottland, England, Estland, Lettland, Litauen, Moldawien, Albanien, Montenegro, Nordmazedonien, Kosovo, Malta, Zypern, Marokko, Algerien, Tunesien, Ägypten, Libyen, Kenia, Uganda, Tansania, Ruanda, Äthiopien, Nigeria, Ghana, Senegal, Mali, Kamerun,
      Angola, Sambia, Simbabwe, Botswana, Namibia, Südafrika, Madagaskar, Mauritius, Israel, Jordanien, Syrien, Kuwait, Katar, Oman, Afghanistan, Pakistan, Indien, Bangladesch, Sri Lanka, Nepal, China, Japan, Südkorea, Vietnam, Thailand, Laos, Kambodscha, Malaysia, Indonesien, Australien, Neuseeland, Kanada, Mexiko, Kuba, Brasilien, Chile, Peru, Bolivien, Ecuador, Kolumbien, Venezuela, Argentinien, Uruguay, Paraguay, Georgien, Armenien, Aserbaidschan, Kasachstan, Usbekistan, Bosnien und Herzegowina`),
  },
  region: {
    en: list(`Kent, Sussex, Surrey, Essex, Suffolk, Norfolk, Cornwall, Devon, Dorset, Somerset, Wiltshire, Hampshire, Yorkshire, Lancashire, Cumbria, Northumberland, Cheshire, Shropshire, Derbyshire, Lincolnshire, Oxfordshire, Berkshire, Hertfordshire, Merseyside, Greater Manchester, East Anglia, the Midlands, the Highlands, Aberdeenshire, Pembrokeshire, Texas, Ohio, Iowa, Idaho, Utah, Nevada, Oregon, California, Florida, Alabama, Kentucky, Tennessee, Virginia, North Carolina, South Dakota, Michigan, Minnesota, Wisconsin, Illinois, Vermont,
      New Hampshire, Massachusetts, Pennsylvania, New Jersey, Maryland, Delaware, Louisiana, Arkansas, Oklahoma, Nebraska, Montana, Wyoming, Colorado, Arizona, New Mexico, Alaska, Hawaii, Ontario, Quebec, Alberta, British Columbia, Manitoba, Nova Scotia, Saskatchewan, Queensland, Tasmania, New South Wales, Western Australia, Bavaria, Saxony, Hesse, Lower Saxony, Tyrol, Styria, Carinthia, Tuscany, Lombardy, Sicily, Sardinia, Brittany, Normandy, Catalonia, Andalusia, Galicia, Punjab, Kerala, Gujarat, New England, Connecticut, Missouri`),
    de: list(`Bayern, Sachsen, Thüringen, Hessen, Brandenburg, Niedersachsen, Sachsen-Anhalt, Schleswig-Holstein, Mecklenburg-Vorpommern, Nordrhein-Westfalen, Rheinland-Pfalz, Baden-Württemberg, das Saarland, Tirol, Südtirol, Vorarlberg, Kärnten, die Steiermark, Oberösterreich, Niederösterreich, das Burgenland, Graubünden, Aargau, Thurgau, Appenzell, das Wallis, Tessin, Franken, Oberfranken, Unterfranken, Schwaben, Oberbayern, Niederbayern, die Oberpfalz, Westfalen, Lippe, Ostfriesland, Nordfriesland, Holstein, Dithmarschen, die Uckermark, die Lausitz, das Erzgebirge, das Vogtland, der Harz, die Eifel, der Hunsrück, der Schwarzwald, das Allgäu, das Münsterland,
      das Sauerland, das Ruhrgebiet, das Emsland, die Altmark, Ostwestfalen, die Pfalz, der Odenwald, der Taunus, der Westerwald, das Rheinland, die Toskana, Umbrien, Apulien, Kalabrien, Sizilien, Sardinien, die Lombardei, Venetien, Ligurien, das Piemont, die Provence, die Bretagne, die Normandie, das Elsass, Lothringen, Burgund, Katalonien, Andalusien, Galicien, Asturien, Aragonien, Schlesien, Masuren, Pommern, Mähren, Böhmen, Siebenbürgen, Dalmatien, Istrien, Flandern, Brabant, Friesland, Jütland, Schonen, Lappland, Kalifornien, Texas, Florida, Ohio, Queensland`),
  },
  organisation: {
    en: list(`Northwind lamps, Harbour Lights Ltd, Fairweather & Sons, Bluebell Bakery, Kestrel Logistics, Marlow Insurance, Tidewater Energy, Oakfield Systems Inc., Lindgren Foods, Copperline LLC, Silverbrook Partners, Pinegate Hospital, Elmhurst University, Redfern Motors, Quillmark Publishing, Westbrook Bank, Ashdown Textiles, Hollis & Grant LLP, Vantora, Zephyr Studios, Bramwell Construction Ltd, Corvane Pharma, Dunmore Shipping, Everly Electronics, Foxglove Books, Glenrock Capital, Highmoor College, Ironbridge Tools, Juniper Travel, Kingsway Clinic,
      Larkspur Media, Meridian Trust, Nettleton Farms, Orchard Dental Group, Pemberton Legal, Quayside Seafood Co., Ravenscourt School, Stonehill Partners, Thornbury Council, Underhill Paints, Verdana Solar, Whitcombe Hotels, Yarrow Software, Zentriq GmbH, Aldergate Bank plc, Birchwood Dairy, Cloudberry Coffee, Dovetail Furniture, Eastgate Museum, Fernhill Trust, Amazon, Siemens, Nestlé, Volvo, Philips, Unilever, Oxfam, Greenpeace, Interpol, NASA,
      Barclays, Vodafone, Lufthansa, Toyota, Samsung, Greenlight Consulting, Hexley Robotics, Inverdale Rugby Club, Jarrow Football Club, Knollwood Library, Lakeside Pizza Ltd, Milford Printworks, Norvex, Oldcastle Brewery, Peakview Outdoor, Quintrel Software Ltd, Rosedale Care Homes, Sandford Glass, Tamsin & Cole, Upton Steel, Velora Cosmetics, Wexcombe Water, Axton Freight, Brightwell Optics, Calder Valley Radio, Danby Marine, Ellerslie Garden Centre, Finchley Motors Ltd, Granton Theatre, Hadley Plumbing Supplies, Ibex Cycles, Jolly Roger Toys, Kelso Farm Shop, Lumen Labs, Moorgate Finance, Nordlicht AG, Ostrava Steel, Priory Nurseries, Ridgeway Taxis, Solent Ferries`),
    de: list(`Nordwind Leuchten GmbH, Bäckerei Sonnenschein, Autohaus Krüger, Hansen & Söhne, Spedition Overbeck, Kanzlei Wendt und Partner, Sparkasse Oberberg, Stadtwerke Detmold, Klinikum Lindenhof, Universität Greifswald, Elektro Schuster, Tischlerei Holzapfel, Möbelhaus Rieger, Verlag Morgenrot, Hotel Seeblick, Apotheke am Markt, Volksbank Allgäu, Rheintal Logistik AG, Kleeblatt Versicherung, Feldmann Bau GmbH, Zentriq AG, Velmora GmbH, Lichtwerk Studios, Falkenried Pharma, Grünhof Molkerei eG, Weserland Reisen, Ostsee Fähren GmbH, Bergmann Optik, Dachdeckerei Lorenz, Metzgerei Huber,
      Steinbruch Mayen KG, Turnverein Eichenau, Musikschule Allegro, Diakonie Waldheim, Praxis Dr. Seidel, Druckhaus Mitte, Glaserei Funke, Kaffeerösterei Bohnenglück, Brauerei Hirschen, Weingut Sonnleitner, Siemens, Bosch, Lufthansa, Aldi, Rewe, Commerzbank, Allianz, Deutsche Bahn, Deutsche Post, Telekom, Vodafone, Zalando, Otto, Miele, Caritas, Greenpeace, Fraunhofer-Gesellschaft, Max-Planck-Institut, Bundesagentur für Arbeit, Deutsches Rotes Kreuz,
      Sanitär Hoffmann, Fahrschule Blitz, Reisebüro Fernweh, Steuerkanzlei Althaus, Autowerkstatt Demir, Pizzeria Bella Vista, Gärtnerei Blumenthal, Buchhandlung Leseeck, Fahrrad Winter, Textilwerke Aue AG, Wohnbau Harburg eG, Energiewerke Südheide, Papierfabrik Lenne, Solarpark Uelzen GmbH, Medizintechnik Kern, Baustoffe Rademacher, Forstbetrieb Tanneck, Kinderhaus Regenbogen e. V., Schuhhaus Ludwig, Uhren Fischer, Hartmann Werkzeuge, Cremer Consulting GmbH, Adler Apotheke, Novatec Systems, Alpina Käse AG, Wiener Lampen GmbH, Alpenland Transporte, Seefeld Kliniken, Quellwasser Rhön GmbH, Traktoren Wieland, Kunsthaus Aurora, Stahlbau Petersen, Holzhandel Birk, Schreinerei Vogl, Feinkost Marini, Pflegedienst Sonnenhof, Lindner Maschinenbau, Oberland Milch eG, Kieswerk Donau, Zoohandlung Pfote`),
  },
  job: {
    en: list(`head of buying, nurse, accountant, primary school teacher, bus driver, electrician, software engineer, marketing director, plumber, solicitor, dental hygienist, warehouse supervisor, chef, midwife, architect, sales manager, bricklayer, police officer, paramedic, journalist, translator, graphic designer, pastry chef, landscape gardener, tax adviser, project manager, vet, pharmacist, hairdresser, estate agent, shop assistant, lorry driver, civil engineer, head of finance, data analyst, social worker, carpenter, receptionist, firefighter, pilot, flight attendant, lab technician, university lecturer, music teacher, head teacher, surgeon, psychologist, physiotherapist, financial adviser, insurance broker,
      HR manager, chief executive, deputy director, office manager, security guard, cleaner, caretaker, librarian, photographer, actor, violinist, florist, butcher, baker, barista, waiter, bartender, hotel manager, tour guide, travel agent, welder, machine operator, crane operator, roofer, painter and decorator, joiner, mechanic, aircraft engineer, marine biologist, geologist, statistician, web developer, network administrator, product manager, copywriter, editor-in-chief, museum curator, probation officer, judge, barrister, court clerk, customs officer, farm manager, fisherman, tree surgeon, optician, radiographer, speech therapist, care assistant, nanny`),
    de: list(`Leiterin des Einkaufs, Krankenpfleger, Buchhalterin, Grundschullehrer, Busfahrerin, Elektriker, Softwareentwicklerin, Marketingleiter, Klempner, Rechtsanwältin, Zahnarzthelferin, Lagerleiter, Köchin, Hebamme, Architekt, Vertriebsleiterin, Maurer, Polizistin, Rettungssanitäter, Journalistin, Übersetzer, Grafikdesignerin, Konditor, Landschaftsgärtnerin, Steuerberater, Projektleiterin, Tierarzt, Apothekerin, Friseur, Immobilienmaklerin, Verkäufer, Lkw-Fahrer, Bauingenieurin, Finanzvorstand, Datenanalystin, Sozialarbeiter, Tischlerin, Empfangsmitarbeiter, Feuerwehrmann, Pilotin, Flugbegleiter, Laborantin, Dozent, Musiklehrerin, Schulleiter, Chirurgin, Psychologe, Physiotherapeutin, Finanzberater, Versicherungskauffrau,
      Personalreferentin, Geschäftsführer, stellvertretende Direktorin, Büroleiterin, Wachmann, Reinigungskraft, Hausmeister, Bibliothekarin, Fotograf, Schauspielerin, Geiger, Floristin, Metzger, Bäckerin, Barkeeper, Kellnerin, Hotelkaufmann, Reiseleiterin, Schweißer, Maschinenführerin, Kranführer, Dachdecker, Malermeister, Schreinerin, Kfz-Mechatroniker, Fluggerätmechanikerin, Meeresbiologe, Geologin, Statistiker, Webentwicklerin, Systemadministrator, Produktmanagerin, Werbetexter, Chefredakteurin, Kuratorin, Bewährungshelfer, Richterin, Staatsanwalt, Justizbeamtin, Zollbeamter, Landwirtin, Fischwirt, Optikermeisterin, Radiologe, Logopädin, Altenpfleger, Erzieherin, Kfm. Angestellter, Industriemechaniker, Tagesmutter`),
  },
}

/** `{}` is the value. In German a region with an article has frames of its own. */
const FRAMES: Readonly<Record<PlaceKind, Readonly<Record<PlaceLanguage, readonly string[]>>>> = {
  town: {
    en: [
      'We have just bought a flat in {} and need the contract changed.', 'My daughter starts school in {} after the summer.', 'The courier says he is stuck in {}.', 'Hello, this is Priya Nair, I am calling you from {}.', 'Could a fitter come out to {} this week?',
      'After eleven years in {} I am moving back to my parents.', 'She was picked up by an ambulance in {} last night.', 'The lamp was made in {} and has a scratch.', '{} was too expensive for us, so we left.', 'I would rather collect it in {}, that is closer.',
      'I have a meeting in {} at noon and cannot take the call.', 'He told me he grew up near {}.', 'please change my address, i live in {} now', 'Kim Okafor, 14 Mill Lane, {}', '| 4711 | {} | shipped |', 'Our flight to {} was cancelled twice.',
      'My landlord lives in {} and never answers.', 'Is it true that you are closing the shop in {}?', 'We drove from {} without a break.', 'The fire in {} destroyed the whole stock.',
    ],
    de: [
      'Wir haben gerade eine Wohnung in {} gekauft und müssen den Vertrag ändern.', 'Meine Tochter geht nach den Ferien in {} zur Schule.', 'Der Kurier steckt angeblich in {} fest.', 'Hallo, hier ist Aylin Demirci, ich melde mich aus {}.', 'Könnte diese Woche ein Monteur nach {} kommen?',
      'Nach elf Jahren in {} ziehe ich wieder zu meinen Eltern.', 'Sie wurde gestern Nacht in {} ins Krankenhaus gebracht.', 'Die Lampe wurde in {} gebaut und hat einen Kratzer.', '{} war uns zu teuer, deshalb sind wir weggezogen.', 'Ich hole es lieber in {} ab, das liegt näher.',
      'Ich habe mittags einen Termin in {} und kann nicht ans Telefon.', 'Er hat erzählt, dass er bei {} aufgewachsen ist.', 'Bitte ändern Sie meine Anschrift, ich lebe jetzt in {}.', 'Jonas Wittkamp, Mühlweg 14, {}', '| 4711 | {} | versandt |', 'Unser Flug nach {} wurde zweimal gestrichen.',
      'Mein Vermieter lebt in {} und meldet sich nie.', 'Stimmt es, dass Sie den Laden in {} schließen?', 'Wir sind von {} ohne Pause durchgefahren.', 'Der Brand in {} hat das ganze Lager zerstört.',
    ],
  },
  country: {
    en: [
      'My wife is still waiting for her papers from {}.', 'I spent my childhood in {} before we came here.', 'Will my card work when I travel to {}?', 'We send about forty lamps a month to {}.', 'The caller said she has no address outside {}.',
      'He studied medicine in {} and speaks four languages.', 'Our supplier in {} has raised the prices.', 'My brother moved to {} for good.', 'Is there a customer line for {}?', 'They left {} because of the war.',
      'The invoice has to say {}, not Belgium.', 'I only have a driving licence from {}.', '| Kim Okafor | {} | 42 |', 'The grandparents of the patient live in {}.', 'We were stopped at the border to {}.',
      'It is cheaper to have it made in {}.', 'Since the storm in {} nobody has heard from him.', 'My number begins with the code of {}.', 'Two parcels got lost on the way to {}.', 'I am a citizen of {}.',
    ],
    de: [
      'Meine Frau wartet noch auf ihre Papiere aus {}.', 'Ich habe meine Kindheit in {} verbracht, bevor wir hierher kamen.', 'Funktioniert meine Karte, wenn ich nach {} reise?', 'Wir schicken im Monat etwa vierzig Lampen nach {}.', 'Die Anruferin hat keine Anschrift außerhalb von {}.',
      'Er hat in {} Medizin studiert und spricht vier Sprachen.', 'Unser Zulieferer in {} hat die Preise erhöht.', 'Mein Bruder ist für immer nach {} gegangen.', 'Haben Sie eine Nummer für Kunden in {}?', 'Wegen des Krieges haben sie {} verlassen.',
      'Auf der Rechnung muss {} stehen, nicht Belgien.', 'Ich habe nur einen Führerschein aus {}.', '| Aylin Demirci | {} | 42 |', 'Die Großeltern der Patientin leben in {}.', 'An der Grenze zu {} wurden wir angehalten.',
      'In {} lässt es sich günstiger fertigen.', 'Seit dem Sturm in {} hat niemand von ihm gehört.', 'Meine Nummer beginnt mit der Vorwahl von {}.', 'Auf dem Weg nach {} gingen zwei Pakete verloren.', 'Ich bin Staatsbürger von {}.',
    ],
  },
  region: {
    en: [
      'We run a small farm in {} with sixty cows.', 'My licence was issued in {}.', 'Do the same rules hold in {}?', 'She grew up on a farm in {}.', 'The power has been out across {} since Sunday.',
      'We are planning a walking holiday in {}.', 'My aunt left me a cottage in {}.', 'Your colleague covers {} and the coast.', 'I pay my taxes in {}.', 'He was a teacher in {} for thirty years.',
      'The floods in {} have closed most roads.', 'Our nearest dealer is somewhere in {}.', '| Kim Okafor | {} | open |', 'They got married in {} last June.', 'Is delivery free within {}?',
      'I am registered to vote in {}.', 'The clinic only takes patients from {}.', 'We looked at schools all over {}.', 'She has family in {}.', 'Prices for houses in {} have doubled.',
    ],
    de: [
      'Wir haben einen kleinen Hof in {} mit sechzig Kühen.', 'Mein Führerschein wurde in {} ausgestellt.', 'Gelten in {} dieselben Regeln?', 'Sie ist auf einem Bauernhof in {} groß geworden.', 'In ganz {} ist seit Sonntag der Strom weg.',
      'Wir planen einen Wanderurlaub in {}.', 'Meine Tante hat mir ein Häuschen in {} vererbt.', 'Ihr Kollege betreut {} und die Küste.', 'Er war dreißig Jahre lang Lehrkraft in {}.', 'Wegen des Hochwassers in {} sind viele Straßen zu.',
      'Unser nächster Händler sitzt irgendwo in {}.', '| Aylin Demirci | {} | offen |', 'Geheiratet haben sie letzten Juni in {}.', 'Ist die Lieferung innerhalb von {} kostenlos?', 'Die Klinik nimmt nur Patienten aus {}.',
      'Wir haben uns Schulen in ganz {} angesehen.', 'Sie hat Verwandte in {}.', 'Die Preise für Häuser in {} haben sich verdoppelt.', 'Ich zahle meine Steuern in {}.', 'Wahlberechtigt bin ich in {}.',
    ],
  },
  organisation: {
    en: [
      'I used to buy from {} until they moved.', 'My pay slip comes from {}.', 'Someone at {} promised me a refund.', 'We lost the tender to {}.', 'Is {} a customer of yours too?',
      'The van had {} written on its side.', 'My brother drives for {} at night.', 'Kim Okafor, {}, asks for a new password.', 'She signed for {} on Friday.', '{} still owes us two payments.',
      'The guarantee was given by {}, not by us.', 'I have an interview at {} next week.', '| 4711 | {} | unpaid |', 'Last year {} took over our building.', 'The letter from {} arrived too late.',
      'Our lawyer has written to {} twice.', 'Your number was given to me by {}.', 'We share an office with {}.', 'The heating was fitted by {}.', 'I am a member of the works council at {}.',
    ],
    de: [
      'Früher habe ich bei {} gekauft, dann sind sie umgezogen.', 'Meine Lohnabrechnung kommt von {}.', 'Jemand bei {} hat mir eine Erstattung versprochen.', 'Den Zuschlag hat leider {} bekommen.', 'Ist {} auch bei Ihnen Kunde?',
      'Auf dem Lieferwagen stand {}.', 'Mein Bruder fährt nachts für {}.', 'Aylin Demirci, {}, braucht ein neues Passwort.', 'Am Freitag hat sie für {} unterschrieben.', '{} schuldet uns noch zwei Zahlungen.',
      'Die Garantie kam von {}, nicht von uns.', 'Nächste Woche habe ich ein Vorstellungsgespräch bei {}.', '| 4711 | {} | unbezahlt |', 'Letztes Jahr hat {} unser Gebäude übernommen.', 'Der Brief von {} kam zu spät.',
      'Unser Anwalt hat {} zweimal angeschrieben.', 'Ihre Nummer habe ich von {}.', 'Wir teilen uns das Büro mit {}.', 'Die Heizung wurde von {} eingebaut.', 'Ich sitze im Betriebsrat bei {}.',
    ],
  },
  job: {
    en: [
      'I have been working as a {} since I left school.', 'My daughter wants to become a {}.', 'The witness, a {}, saw the whole thing.', 'Kim Okafor, {}, asks for an invoice.', 'She gave up her post as {} to look after her father.',
      'He is a {} by training but sells lamps now.', 'My flatmate is a {} and sleeps during the day.', 'Occupation of the insured: {}', 'As a {} I am on my feet all day.', 'They took me on as a {} in March.',
      'The tenant is a {} with two small children.', 'Before the accident he was a {}.', '| Kim Okafor | {} | 42 |', 'She earns more as a {} than I do.', 'I am a {}, so I know what I am talking about.',
      'After the course I can work as a {}.', 'His mother is a {} at the hospital.', 'What does a {} like me need such a thing for?', 'I was a {} for thirty years.', 'Your colleague thought I was a {}.',
    ],
    de: [
      'Seit der Schule arbeite ich als {}.', 'Mein Kind möchte später {} werden.', 'Im Haus wohnt auch noch jemand, der als {} arbeitet.', 'Aylin Demirci, {}, bittet um eine Rechnung.', 'Die Stelle als {} hat sie aufgegeben, um ihren Vater zu pflegen.',
      'Eigentlich ist er {}, verkauft jetzt aber Lampen.', 'In der WG wohnt noch jemand, der {} ist und tagsüber schläft.', 'Beruf der versicherten Person: {}', 'Als {} bin ich den ganzen Tag auf den Beinen.', 'Im März wurde ich als {} eingestellt.',
      'Vor dem Unfall war er {}.', '| Aylin Demirci | {} | 42 |', 'Mit dem Gehalt als {} kommt sie gut aus.', 'Ich bin {}, ich weiß also, wovon ich rede.', 'Nach dem Kurs kann ich als {} anfangen.',
      'Seine Mutter ist {} an der Uniklinik.', 'Dreißig Jahre lang war ich {}.', 'Ihr Kollege dachte, ich sei {}.', 'Sie ist von Haus aus {}.', 'Zuletzt war sie {} in einem kleinen Betrieb.',
    ],
  },
}

/** Nothing here is a town, a country, a region, an organisation or somebody's job. */
const LOOKS_LIKE: Readonly<Record<PlaceLanguage, readonly string[]>> = {
  en: `But I like reading on the train.
Mr London called about his bill.
Paris Hilton wore a silver dress.
Her name is Florence and she is nine.
Please ask Austin whether he has the key.
Mrs Lincoln would like to change her order.
Jordan has not signed yet.
Chelsea Holland wants a refund.
My son Preston broke the lamp.
It was a nice surprise, thank you.
What a nice lamp that is!
The bath water never gets warm.
I dropped my mobile in the sink.
The orange shade is sold out.
There is a cork in the box, but no bottle.
Two cheese sandwiches and a coffee, please.
We had turkey and rice for lunch.
The good china stays in the cupboard.
The deal ends at midnight.
The battle against the ants goes on.
They march past the house every morning.
The hull of the boat is made of steel.
All is well that ends well.
Do the dishes before you leave.
The old wells behind the barn are dry.
I need a new driver for my sound card.
The cooker clicks and does not light.
The baker's yeast is out of date.
The cleaner leaves white marks on the glass.
My reader does not open the file.
The runner in the hall slides on the floor.
The dish washer leaks on the left side.
The smoke detector beeps every minute.
The model with the tall foot, please.
Your assistant gave me the wrong answer.
The agent closed my chat twice.
Do I need a professional for that?
Ask a grown-up to help you with the knife.
Please connect me with somebody who can decide.
The caller hung up after a minute.
The owner of the card must sign here.
The buyer pays the shipping costs.
The seller has not replied for a week.
The user name is taken.
Which member of staff did I speak to?
Is there a discount for students?
Our neighbours complained about the noise.
The children painted the box blue.
The tenant below us smokes on the balcony.
My husband and my sister both tried it.
Baker, Tom
Dear Ms Butcher, thank you for your letter.
Kind regards, Emily Carpenter
Customer: Oliver Cook
Ms Taylor and Mr Smith will be there.
Judge for yourself whether that is fair.
I would like to book a table for four.
Please cook the rice for twelve minutes.
Do not hammer nails into the frame.
The Danish text is missing on page 4.
Do you speak Polish or Russian?
A French press and an Italian espresso, please.
Is the plug British or American?
The German words are too long for the button.
I would like the Swiss knife from the window.
Two pints of Guinness and a glass of port
The Persian cat sleeps on the Turkish rug.
The brass lamp with the green shade is broken.
The parcel weighs 4 kg and is 60 cm long.
Order 4711 has not arrived.
Section 3.4 does not apply to me.
Error 504 comes up when I press Pay.
The screw is missing, and so is the manual.
Can I send it back without the box?
How long is the guarantee?
Please delete my account.
The app closes as soon as I open it.
I was charged twice for the same thing.
The bill is wrong, please check it.
Thanks, that worked!
The town was quiet and the streets were empty.
I have never been to that country.
The village has no shop.
Our company does not accept that.
The bank opens at nine.
The school sent us a letter.
The hospital has lost my file.
The office is on the second floor.
In which state is the parcel now?
The state of the lamp is poor.
Please check the region setting of the app.
Head office will decide.
The job took three hours.
He did a good job.
The job in the queue has failed.
My position in the queue is 14.
Subject: broken lamp
Status: waiting
Colour: burnt orange
Size: medium
Anna Falke will pick it up on Monday.`.split('\n'),
  de: `Das Essen war kalt und viel zu salzig.
Nach dem Essen bitte nicht schwimmen.
Zum Essen trinken wir Wasser.
Herr Hamburger hat zweimal angerufen.
Frau Berliner möchte ihre Bestellung ändern.
Paris Hilton trug ein silbernes Kleid.
Unsere Tochter heißt Florenz-Marie.
Sydney hat noch nicht unterschrieben.
Der Hof muss noch gefegt werden.
Im Zug war die Heizung ausgefallen.
Zug um Zug wird die Schuld getilgt.
Bei Regen bleibt der Hof leer.
Der Regen läuft durch das Dach.
Die Weiden hinter dem Haus sind gefällt.
Wir buchen das Geld nächste Woche ab.
Sie singen jeden Dienstag im Keller.
Das Haar in der Suppe hat mir gereicht.
Die Lage am Hang ist schwierig.
In Halle 4 steht noch eine Palette.
Die Halle ist zu klein für die Maschine.
Der Speicher des Telefons ist voll.
Der Boden im Bad ist rutschig.
Im Bad tropft der Hahn.
Das Buch hat keine Seite 48.
Die Leiter lehnt an der Wand.
Die Leiter hat nur vier Sprossen.
Der Drucker zieht kein Papier ein.
Für die Maus fehlt der Treiber.
Mein Rechner fährt nicht hoch.
Der Wecker geht zehn Minuten vor.
Der Schalter im Flur klemmt.
Der Rasenmäher springt nicht an.
Der Geschirrspüler läuft aus.
Der Kocher schaltet nicht ab.
Der Melder piept jede Minute.
Der Reiniger hinterlässt weiße Flecken.
Der Läufer im Flur rutscht.
Das Modell mit dem hohen Fuß, bitte.
Ihr Assistent hat mir Unsinn erzählt.
Der Agent hat den Chat zweimal beendet.
Brauche ich dafür einen Fachmann?
Ich möchte jemanden sprechen, der das entscheiden darf.
Der Anrufer hat nach einer Minute aufgelegt.
Der Karteninhaber muss hier unterschreiben.
Der Käufer zahlt das Porto.
Der Verkäufer antwortet seit einer Woche nicht.
Der Benutzername ist vergeben.
Mit welchem Mitarbeiter habe ich gesprochen?
Gibt es Rabatt für Studenten?
Die Nachbarn haben sich über den Lärm beschwert.
Die Kinder haben die Kiste blau gemalt.
Der Mieter unter uns raucht auf dem Balkon.
Mein Mann und meine Schwester haben es versucht.
Koch, Thomas
Sehr geehrte Frau Schneider, danke für Ihr Schreiben.
Viele Grüße, Emilia Fischer
Kunde: Oliver Bäcker
Frau Müller und Herr Schmidt kommen beide.
Richten Sie den Strahler bitte nach unten.
Ich möchte einen Tisch für vier Personen.
Bitte kochen Sie den Reis zwölf Minuten.
Schlagen Sie keine Nägel in den Rahmen.
Der dänische Text fehlt auf Seite 4.
Sprechen Sie Polnisch oder Russisch?
Eine italienische Kanne und ein türkischer Mokka
Ist der Stecker britisch oder amerikanisch?
Die deutschen Wörter sind zu lang für den Knopf.
Ich hätte gern das Schweizer Messer aus dem Fenster.
Zwei Wiener mit Senf und ein Glas Portwein
Die Perserkatze schläft auf dem Teppich.
Die Messinglampe mit dem grünen Schirm ist zerbrochen.
Das Paket wiegt 4 kg und ist 60 cm lang.
Die Bestellung 4711 ist nicht angekommen.
Abschnitt 3.4 gilt für mich nicht.
Beim Bezahlen kommt der Fehler 504.
Die Schraube fehlt und die Anleitung auch.
Kann ich es ohne Karton zurückschicken?
Wie lange gilt die Garantie?
Bitte löschen Sie mein Konto.
Die App schließt sich, sobald ich sie öffne.
Mir wurde derselbe Betrag zweimal abgebucht.
Die Rechnung stimmt nicht, bitte prüfen.
Danke, das hat geklappt!
Die Stadt war still, die Straßen waren leer.
In diesem Land war ich noch nie.
Das Dorf hat keinen Laden.
Unsere Firma lehnt das ab.
Die Bank öffnet um neun.
Die Schule hat uns geschrieben.
Das Krankenhaus hat meine Akte verloren.
Das Büro liegt im zweiten Stock.
In welchem Zustand ist das Paket?
Der Chef entscheidet am Montag.
Meine Position in der Warteschlange ist 14.
Die Tür zum Keller klemmt schon wieder.
Betreff: Lampe zerbrochen
Status: wartet
Farbe: Signalorange
Größe: mittel
Anna Falke holt es am Montag ab.`.split('\n'),
}

export interface PlaceText {
  kind: PlaceKind
  language: PlaceLanguage
  text: string
  value: { start: number; end: number }
}

/** Each value once, in the frames in turn. */
export const placeTexts = (): PlaceText[] =>
  PLACE_KINDS.flatMap((kind) =>
    (['en', 'de'] as const).flatMap((language) =>
      VALUES[kind][language].slice(0, 100).map((written, i): PlaceText => {
        const frames = FRAMES[kind][language]
        // the frames and the values have lengths that share a factor: each value meets another frame in each turn
        let frame = frames[(i + Math.floor(i / frames.length) * 7) % frames.length]!
        // `in die Eifel` is no German: with an article the region follows the other case
        const article = /^(?:the|der|die|das) /.exec(written)?.[0] ?? ''
        let value = written.slice(article.length)
        if (article && language === 'de') {
          const [as, inside] = article === 'die ' ? ['der ', 'in der '] : ['dem ', 'im ']
          frame = frame.replace('in ganz {}', `im ganzen Gebiet: ${article}{}`).replace('In ganz {}', `Im ganzen Gebiet: ${article}{}`).replace('betreut {}', `betreut ${article}{}`).replace(/\bin \{\}/, `${inside}{}`).replace(/ \b(aus|innerhalb von) \{\}/, ` $1 ${as}{}`)
        } else if (article) frame = /^\{\}|\| \{\}/.test(frame) ? frame : frame.replace('{}', `${article}{}`)
        if (kind === 'job' && language === 'en' && /^[aeio]/i.test(value) && !/^(?:uni|eu)/.test(value)) frame = frame.replace(/\b([Aa]) \{\}/, '$1n {}')
        const start = frame.indexOf('{}')
        if (kind === 'job' && language === 'en' && start === 0) value = value[0]!.toUpperCase() + value.slice(1)
        return { kind, language, text: frame.replace('{}', () => value), value: { start, end: start + value.length } }
      }),
    ),
  )

export const textsWithNothing = (): ReadonlyArray<{ language: PlaceLanguage; text: string }> => (['en', 'de'] as const).flatMap((language) => LOOKS_LIKE[language].slice(0, 100).map((text) => ({ language, text })))
