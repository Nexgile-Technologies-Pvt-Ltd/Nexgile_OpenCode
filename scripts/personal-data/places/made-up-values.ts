/**
 * What the slots of the made-up sentences are filled with: towns, countries and regions from the lists (large ones more often), names of organisations that nobody
 * has, and jobs as people write them on a card.
 */
export type Language = 'de' | 'en' | 'fr' | 'es'
type By = Record<Language, string[]>
export interface Sources {
  town: By
  country: By
  region: By
  job: By
  /** Names of occupations as offices and employers write them. */
  job_of_a_card: By
  organisation: string[]
  /** Clubs, inns, schools, shops and firms that few people know, with what stands behind the name of a firm. */
  small_one: By
  /** Firms of one word that many people know, from countries where the language is spoken. */
  firm: By
  /** Nouns, as German writes them with a capital, and all other words. None of them is a town, a job or anything else of the lists. */
  nouns: By
  small: By
  /** Words of every day that are a town or a region as well, and those that are a firm as well. */
  places_twice: By
  firms_twice: By
  first: string[]
  family: string[]
}
export type Random = () => number

const list = (words: string): string[] => words.split(',').map((word) => word.trim()).filter(Boolean)

/** Towns that are a word, a name or a thing as well. The model has to see them in both senses. */
const TOWNS_TWICE: By = {
  de: list('Essen, Hof, Zug, Halle, Singen, Hamm, Baden, Regen, Weiden, Buchen, Bergen, Leer, Norden, Lage, Stade, Speyer, Worms, Ulm, Kiel, Wesel, Au, Buch, Burg, Berg, Wald, Linden, Haar, Lauf, Plan, Senden, Aalen, Siegen, Kleve, Paris, Florenz, Sydney, Lens, Nizza, Rom, Wien, Bern, Basel, Frankfurt, Hamburg, Berlin, Kassel, Fulda, Bremen, Münster, Düren, Moers, Celle, Emden, Achim, Husum, Marl, Hagen, Herford, Soest'),
  en: list('Reading, Nice, Bath, Mobile, Orange, Cork, Sandwich, Hull, Wells, Rugby, Deal, Battle, Poole, Ware, March, Hove, Barking, Lancaster, Lincoln, Austin, Jackson, Houston, Charlotte, Florence, Sydney, Victoria, Phoenix, Buffalo, Boulder, Paris, London, Washington, Hamilton, Chester, Derby, Boston, Preston, Dover, Kent, Bury, Bolton, Crewe, Diss, Eye, Rye, Hastings, Surprise, Independence, Normal, Flint, Aurora, Madison, Savannah, Tours, Split, Essen, Bergen'),
  fr: list('Tours, Nancy, Lens, Angers, Sète, Nice, Brest, Laval, Dole, Paris, Florence, Lille, Bourges, Vienne, Troyes, Laon'),
  es: list('Toledo, León, Granada, Mérida, Cuenca, Vitoria, Córdoba, Santiago, Florencia, Paris, Valencia, Rosario, La Paz, Palma, Salamanca, Lugo'),
}
/** Words of a sentence that are a town as well, without the ones that are a name first. */
const WORDS_TWICE: Partial<By> = {
  de: list('Regen, Porto, Halle, Hof, Essen, Zug, Leer, Worms, Weiden, Buchen, Linden, Lage, Lauf, Plan, Haar, Wesen, Baden, Bergen, Norden, Lohne, Senden, Singen, Hagen, Stade, Berg, Wald, Burg, Rom, Lens, Kiel, Hamm, Messe, Mode, Sand, Moos, Bad, Rain, Werder, Zell, Wiesen, Tor, Halle, Mitte, Schnee, Stein'),
  en: list('reading, nice, bath, mobile, orange, cork, sandwich, hull, wells, rugby, deal, battle, ware, march, barking, buffalo, boulder, hove, rye, sale, bury, beer, wash, diss, eye, lizard, turkey, china, polish, chile, swiss, french, dutch, danish, spring, normal, mercury, enterprise, corn, lagos, split, tours, bend, surprise'),
}
/** Regions that have an article in German, as they stand behind `in`, `aus` and `von`. */
const WITH_DEM = list(`Harz, Allgäu, Rheinland, Ruhrgebiet, Schwarzwald, Emsland, Münsterland, Sauerland, Siegerland, Erzgebirge, Vogtland, Breisgau, Kraichgau, Odenwald, Taunus, Hunsrück, Westerwald, Spessart, Salzkammergut, Pinzgau, Waldviertel, Weinviertel, Engadin, Emmental, Elsass,
  Burgenland, Saarland, Baskenland, Wallis, Tessin, Aargau, Thurgau, Rhein-Main-Gebiet, Wendland, Markgräflerland, Chiemgau, Weserbergland, Havelland, Fläming, Spreewald, Rheingau, Zillertal, Montafon, Piemont, Burgund, Wienerwald, Kaukasus, Kosovo, Appenzellerland, Berner Oberland, Teutoburger Wald, Landkreis Harburg, Kreis Steinfurt, Kanton Zug`)
const WITH_DER = list(`Eifel, Lausitz, Normandie, Bretagne, Provence, Toskana, Lombardei, Uckermark, Altmark, Rhön, Hallertau, Oberpfalz, Pfalz, Steiermark, Kurpfalz, Prignitz, Wetterau, Champagne, Picardie, Schweiz, Türkei, Ukraine, Slowakei, Mongolei, Lüneburger Heide, Schwäbischen Alb, Fränkischen Schweiz, Sächsischen Schweiz, Oberlausitz, Niederlausitz,
  Südpfalz, Westpfalz, Region Hannover, Extremadura, Algarve, Camargue, Auvergne, Vendée, Dordogne, Krim, Walachei, Moldau, Emilia-Romagna`)
/** Islands stand behind `auf`, rivers and coasts behind `an`. */
const WITH_AUF = list(`Rügen, Usedom, Sylt, Föhr, Amrum, Fehmarn, Norderney, Borkum, Juist, Langeoog, Helgoland, Hiddensee, Mallorca, Ibiza, Teneriffa, Kreta, Rhodos, Korfu, Korsika, Sardinien, Sizilien, Madeira, Bali, Skye`)
const WITH_AM = list('Niederrhein, Oberrhein, Hochrhein, Mittelrhein, Kaiserstuhl, Teutoburger Wald')
const WITH_AN_DER = list('Mosel, Saar, Bergstraße, Weinstraße, Ostseeküste, Nordseeküste, Algarve, Mecklenburgischen Seenplatte')
/** Those that are `das`: `Das Weserbergland`. The others with `dem` are `der`. */
const IS_DAS = /(?:land|viertel|gebiet|tal|gebirge|allgäu|wallis|tessin|piemont|burgund|engadin|elsass|kammergut|montafon|friesland)$/i
/** English regions with an article. */
const WITH_THE = list(`Cotswolds, Midlands, Highlands, Wirral, Lake District, Peak District, New Forest, Forest of Dean, Fens, Broads, Norfolk Broads, Borders, Yorkshire Dales, Hebrides, Chilterns, Pennines, Weald, South Downs, Mendips, Trossachs,
  Black Forest, Algarve, Ruhr, Rhineland, Palatinate, Tyrol, Dolomites, Midwest, Bay Area, Texas Panhandle, Catskills, Adirondacks, Ozarks, Hamptons, Rockies, Deep South, Pacific Northwest, Balkans, Caucasus, Punjab, Western Cape,
  Eastern Cape, Basque Country, Camargue, Dordogne, Harz, Allgäu, Eifel, Scottish Highlands, East Midlands, West Midlands, Home Counties, Northern Territory, Outback, Isle of Wight, Isle of Man, West Country, Loire Valley`)
/** English regions without one, that no office made. */
const WITHOUT_THE = list(`Exmoor, Dartmoor, Bodmin Moor, Snowdonia, Anglesey, Skye, Shetland, Orkney, Speyside, Connemara, Cape Cod, Appalachia, Napa Valley, Cape Breton, Long Island, Silicon Valley, New England, East Anglia, Sicily, Sardinia,
  Corsica, Crete, Flanders, Burgundy, Provence, Alsace, Transylvania, Lapland, Jutland, Silesia, Bohemia, Moravia, Kashmir, Patagonia, Dalmatia, Istria, Bali, Zanzibar, Swabia, Franconia, Pomerania, Tuscany, Umbria, Normandy, Brittany`)
const NO_REGION = new Set(['Kosovo', 'Schweiz', 'Türkei', 'Ukraine', 'Slowakei', 'Mongolei'])
/** Family names that are a town, a country or a region as well. */
export const NAMES_LIKE_TOWNS: By = {
  de: list('Hamburger, Berliner, Essen, Bremer, Kassel, Wiener, Frankfurter, Schweizer, Österreicher, Holland, Paris, Ulm, Berlin, Hess, Hessen, Sachs, Sachse, Böhm, Franken, Schwabe, Bayer, Baden, Oldenburg, Oppenheimer, Bamberger, Nürnberger, Leipziger, Preuss, Pohl, Ungar, Unger, Steinfurt, Limburg, Hof, Hagen, Speyer, Deutsch, Mainz, Landau, Fulda, Friedberg, Warschauer, Prager'),
  en: list('London, Paris, Washington, Lincoln, Jackson, Houston, Austin, Hamilton, Holland, England, Ireland, French, Wales, Kent, York, Chester, Lancaster, Preston, Bolton, Hastings, Wells, Derby, Israel, Jordan, Chad, Berlin, Milan, Kingston, Dallas, Cheshire, Devon, Bristol, Boston, Burton, Sutton, Carlisle, Scotland, Brittany, Francis, Germany, Roman, Florence'),
  fr: list('Lyon, Paris, Allemand, Langlois, Lenormand, Picard, Poitevin, Bourguignon, Tours, France, Hollande, Berlin'),
  es: list('Toledo, León, Córdoba, Santiago, Valencia, Navarro, Aragón, Sevilla, Franco, Catalán, Soria, Zamora'),
}
/** Family names that are a job as well. */
export const NAMES_LIKE_JOBS: By = {
  de: list('Koch, Müller, Schmidt, Schneider, Fischer, Weber, Becker, Bäcker, Schäfer, Richter, Maurer, Zimmermann, Schreiner, Schuster, Metzger, Gärtner, Jäger, Förster, Pfarrer, Lehrer, Kaufmann, Krämer, Schreiber, Schlosser, Wagner, Töpfer, Böttcher, Seiler, Sattler, Ziegler, Drechsler, Müllner, Kellner, Köhler, Vogt, Fleischer, Bauer, Hofmann, Winzer, Glaser'),
  en: list('Baker, Butcher, Carpenter, Cook, Taylor, Smith, Butler, Mason, Miller, Potter, Shepherd, Gardener, Gardner, Farmer, Fisher, Hunter, Judge, Clark, Clerk, Archer, Cooper, Porter, Painter, Weaver, Brewer, Barber, Tailor, Turner, Slater, Bishop, Page, Parker, Chandler, Sawyer, Thatcher, Marshall, Driver, Singer, Plumber, Piper'),
  fr: list('Boulanger, Boucher, Charpentier, Berger, Meunier, Fournier, Lefebvre, Marchand, Cordonnier, Tisserand, Chevalier, Pasteur, Cuisinier, Masson'),
  es: list('Herrero, Zapatero, Pastor, Molinero, Carpintero, Guerrero, Sastre, Barbero, Escribano, Caballero, Panadero'),
}
/** First names that are a town, a country or a region as well: `Sofia hat ihren Schirm verloren`. */
const FIRST_LIKE_PLACES = list('Sofia, Sydney, Paris, Florence, Victoria, Charlotte, Austin, Madison, Adelaide, Alexandria, Carolina, Valencia, Kimberley, Georgia, Chad, Jordan, Israel, India, Dakota, Savannah, Brooklyn, Chelsea, Lourdes, Siena, Vienna, Verona, Milan, Roman, Kent, Devon, Tyrone, Clare, Kerry, Iona, Skye, Lorraine, Britta, Regina, Orlando, Santiago, Phoenix, Houston, Jackson, Lincoln, Asia, Kenia, Persia, Virginia, Alberta, Montana')
const JOBS: By = {
  de: list(`Bäcker, Bäckerin, Röster, Rösterin, Kalkulator, Pflegemutter, Tagesvater, Flugschüler, Buchhalter, Buchhalterin, Krankenpfleger, Krankenschwester, Pflegefachkraft, Altenpflegerin, Altenpfleger, Lehrer, Lehrerin, Grundschullehrerin, Erzieher, Erzieherin, Arzt, Ärztin, Zahnarzt, Zahnärztin, Tierärztin, Rechtsanwalt, Rechtsanwältin, Notarin, Richter, Richterin, Polizist, Polizistin, Feuerwehrmann, Koch, Köchin, Kellner, Kellnerin, Tischler, Tischlerin, Schreiner, Schreinerin, Elektriker, Elektrikerin, Elektroniker, Maurer, Maler, Malerin, Dachdecker, Klempner, Installateur, Schlosser, Schweißer, Mechaniker, Mechatronikerin, Kfz-Mechatroniker, Ingenieur, Ingenieurin, Bauingenieurin, Architekt, Architektin, Informatiker, Informatikerin, Softwareentwickler, Softwareentwicklerin, Programmierer, Systemadministrator, Projektleiter, Projektleiterin, Verkäufer, Verkäuferin, Kassiererin, Friseur, Friseurin, Kosmetikerin, Apotheker, Apothekerin, Physiotherapeut, Physiotherapeutin, Psychologin, Psychotherapeut, Sozialarbeiter, Sozialarbeiterin, Journalist, Journalistin, Redakteurin, Übersetzer, Übersetzerin, Dolmetscherin, Fotograf, Fotografin, Musiker, Musikerin, Schauspieler, Schauspielerin, Künstlerin, Lkw-Fahrer, Busfahrer, Busfahrerin, Taxifahrer, Pilot, Pilotin, Flugbegleiterin, Lokführer, Lokführerin, Landwirt, Landwirtin, Gärtner, Gärtnerin, Förster, Winzer, Steuerberater, Steuerberaterin, Wirtschaftsprüfer, Bankkaufmann, Bankkauffrau, Industriekaufmann, Industriekauffrau, Bürokauffrau, Kaufmann, Versicherungsmakler, Makler, Immobilienmaklerin, Hausmeister, Reinigungskraft, Lagerist, Lageristin, Logistiker, Disponent, Disponentin, Sachbearbeiter, Sachbearbeiterin, Sekretär, Sekretärin, Assistentin der Geschäftsführung, Geschäftsführer, Geschäftsführerin, Vorstand, Prokurist, Abteilungsleiter, Abteilungsleiterin, Teamleiter, Teamleiterin, Schulleiterin, Hebamme, Optiker, Uhrmacher, Metzger, Fleischer, Konditorin, Hotelfachfrau, Rezeptionistin, Pfarrer, Pfarrerin, Professor, Professorin, Doktorandin, Laborantin, Chemiker, Chemikerin, Biologin, Physiker, Mathematikerin, Bibliothekarin, Historiker, Grafikerin, Mediengestalter, Webdesignerin, Tänzerin, Trainer, Fitnesstrainerin, Bademeister, Schneiderin, Goldschmied, Steinmetz, Zimmermann, Fliesenleger, Glaserin, Anlagenmechaniker, Kranführer, Müllwerker, Postbote, Briefträgerin, Zugbegleiter, Beamter, Beamtin, Staatsanwältin, Soldat, Soldatin, Zollbeamter, Freelancer, Unternehmensberater, Unternehmensberaterin, Data Scientist, Scrum Master, Key Account Manager, Product Owner, HR-Managerin, Office Managerin, Vertriebsmitarbeiter, Außendienstmitarbeiter, Marketingmanagerin, Controller, Controllerin, Einkäufer, Einkäuferin, Qualitätsmanagerin, Betriebsrat, Auszubildender, Azubi, Werkstudentin, Tagesmutter, Haushälterin, Bestatter, Kinderärztin, Hausarzt, Chefarzt, Oberärztin, Chirurg, Chirurgin, Neurologin, Rettungssanitäter, Notfallsanitäterin, Zahntechniker, Hörakustikerin, Restaurantleiter, Filialleiter, Filialleiterin`),
  en: list(`baker, medic, roaster, estimator, foster mother, trainee pilot, accountant, nurse, teacher, primary school teacher, maths teacher, doctor, surgeon, dentist, vet, lawyer, solicitor, barrister, judge, police officer, firefighter, chef, cook, waiter, waitress, bartender, barista, carpenter, joiner, electrician, bricklayer, painter, roofer, plumber, welder, mechanic, engineer, civil engineer, mechanical engineer, architect, software engineer, software developer, web developer, data analyst, data scientist, system administrator, project manager, product manager, sales assistant, shop assistant, cashier, hairdresser, beautician, pharmacist, physiotherapist, psychologist, therapist, counsellor, social worker, journalist, editor, translator, interpreter, photographer, musician, actor, actress, artist, truck driver, lorry driver, bus driver, taxi driver, pilot, flight attendant, train driver, farmer, gardener, forester, winemaker, tax adviser, tax consultant, auditor, bank clerk, banker, insurance broker, estate agent, real estate agent, caretaker, cleaner, warehouse worker, dispatcher, office clerk, secretary, receptionist, executive assistant, managing director, chief executive, CEO, CFO, CTO, board member, team leader, head teacher, principal, midwife, optician, watchmaker, butcher, pastry chef, hotel manager, priest, vicar, professor, lecturer, research assistant, lab technician, chemist, biologist, physicist, mathematician, librarian, historian, graphic designer, illustrator, dancer, personal trainer, football coach, lifeguard, tailor, goldsmith, stonemason, tiler, glazier, crane operator, refuse collector, postman, postwoman, civil servant, prosecutor, soldier, customs officer, freelancer, management consultant, business analyst, account manager, HR manager, office manager, sales representative, marketing manager, marketing director, controller, buyer, head of buying, quality manager, apprentice, trainee, intern, childminder, housekeeper, undertaker, paediatrician, GP, cardiologist, neurologist, paramedic, dental technician, restaurant manager, store manager, branch manager, bookkeeper, copywriter, videographer, security guard, plasterer, scaffolder, landscape architect, urban planner, geologist, astronomer, zookeeper, fisherman, miner, blacksmith, florist, call centre agent, care worker, carer, teaching assistant, registered nurse, attorney, paralegal, realtor, mail carrier, police detective, news anchor`),
  fr: list(`boulanger, boulangère, comptable, infirmier, infirmière, professeur, institutrice, médecin, chirurgien, dentiste, vétérinaire, avocat, avocate, notaire, juge, policier, pompier, cuisinier, cuisinière, serveur, serveuse, menuisier, électricien, maçon, peintre, plombier, soudeur, mécanicien, ingénieur, ingénieure, architecte, informaticien, développeuse, chef de projet, vendeur, vendeuse, caissière, coiffeur, coiffeuse, pharmacien, pharmacienne, kinésithérapeute, psychologue, assistante sociale, journaliste, traductrice, photographe, musicien, acteur, actrice, chauffeur routier, conductrice de bus, pilote, hôtesse de l'air, agriculteur, jardinier, vigneron, banquier, agent immobilier, concierge, secrétaire, directeur commercial, directrice générale, gérant, sage-femme, opticien, boucher, bibliothécaire, graphiste, retraité, facteur, factrice, fonctionnaire, consultant, responsable des achats, responsable marketing`),
  es: list(`panadero, panadera, contable, enfermero, enfermera, profesor, profesora, maestra, médico, médica, cirujano, dentista, veterinaria, abogado, abogada, notario, juez, policía, bombero, cocinero, cocinera, camarero, camarera, carpintero, electricista, albañil, pintor, fontanero, soldador, mecánico, ingeniero, ingeniera, arquitecto, arquitecta, informático, programadora, jefe de proyecto, vendedor, vendedora, cajera, peluquero, peluquera, farmacéutico, farmacéutica, fisioterapeuta, psicóloga, trabajadora social, periodista, traductora, fotógrafo, músico, actor, actriz, camionero, conductora de autobús, piloto, azafata, agricultor, jardinero, banquero, agente inmobiliario, conserje, secretaria, director comercial, directora general, gerente, comadrona, óptico, carnicero, bibliotecaria, diseñador gráfico, cartero, funcionario, consultora, jefa de compras, responsable de marketing`),
}
/** A thing or a role more often than a job, where nothing but `the` stands before it. */
const NO_JOB_ALONE = new Set(
  list(`cleaner, washer, dryer, runner, speaker, drawer, cooker, scraper, ruler, counter, hanger, stripper, sprinkler, printer, scanner, reader, tracker, carrier, server, router, mixer, grinder, sweeper, opener, sander, cutter, trimmer, steamer, cooler, heater, blender, peeler, sender, receiver, recorder, player, viewer, browser, editor,
    driver, monitor, charger, marker, pointer, binder, folder, holder, roller, planer, second, model, medium, hammer, poster, timer, register, computer, lighter, boiler, crane, star, guide, coach, trap, extra, double, script, agent, assistant, seller, buyer, boss, manager, supplier, user, owner, supervisor, adviser, fellow, chief, head, minor, plant, bank, board,
    leiter, reiniger, drucker, strahler, rechner, trockner, kocher, läufer, schreiber, öffner, halter, träger, zeiger, melder, ständer, regler, spender, verteiler, wächter, sender, empfänger, lader, kühler, bohrer, hefter, füller, kleber, mixer, toaster, roller, wecker, schrauber, leser, treiber, kopierer, verkäufer, käufer, assistent, mitarbeiter, fahrer, chef, kollege, absender, vermieter, sachbearbeiter, nutzer, besitzer, betreuer, lieferant, springer, nase, arbeit, artikel`),
)
const PARTS = {
  de: list('Einkauf, Vertrieb, Personal, Marketing, Logistik, Finanzen, Produktion, Entwicklung, Forschung, Kundendienst, IT, Recht, Controlling, Buchhaltung, Lager, Qualitätssicherung, Technik, Export, Kommunikation, Innendienst'),
  en: list('buying, sales, marketing, finance, logistics, human resources, operations, research, engineering, customer service, IT, legal, communications, procurement, design, production, product, security, compliance, quality, exports, maintenance'),
}

const SYLLABLES = [list('Nor, Al, Bre, Vel, Tri, Sol, Ka, Mer, Lu, Hex, Del, Or, Zen, Qui, Fen, Gra, Bel, Cor, Pix, Ven, Tar, Ny, Sky, Blu, Am, Ost, West, Nord, Ro, Ha, Wi, Lo'), list('vo, ta, li, mo, ra, xi, do, ne, ri, pa, ko, ge, lu, ma, si, fe'), list('n, x, ria, tec, tis, nik, lab, soft, net, ra, on, us, ia, lith, port, wind, mark, field, plan, gate, werk, dyn, com, bau')]
const LEGAL = {
  de: list('GmbH, AG, KG, GmbH & Co. KG, OHG, SE, e. V., eG, UG, e.K., GbR, mbH, gGmbH'), en: list('Ltd, Limited, Inc., LLC, PLC, plc, Corp., Corporation, LLP, Group, Holdings, Pty Ltd, & Co., Co.'),
  fr: list('SA, SARL, SAS, et Fils, SNC, Groupe'), es: list('S.A., S.L., S.L.U., Hermanos, Grupo'),
}
const TRADES = {
  de: list(`Bäckerei, Konditorei, Autohaus, Autoservice, Kfz-Werkstatt, Tischlerei, Schreinerei, Zimmerei, Praxis, Zahnarztpraxis, Tierarztpraxis, Kanzlei, Anwaltskanzlei, Notariat, Apotheke, Hotel, Pension, Restaurant, Café, Gasthaus, Druckerei, Spedition, Gärtnerei, Baumschule, Metzgerei, Fleischerei, Elektro, Elektrotechnik, Malerbetrieb, Steuerkanzlei, Verlag, Fahrschule, Reisebüro, Brauerei,
    Gasthof, Möbelhaus, Möbel, Buchhandlung, Optik, Sanitär, Bau, Hochbau, Tiefbau, Holzbau, Metallbau, Bauunternehmen, Klinik, Pflegedienst, Seniorenheim, Kindergarten, Grundschule, Gymnasium, Musikschule, Tanzschule, Sportverein, Stiftung, Agentur, Ingenieurbüro, Architekturbüro, Hausverwaltung, Immobilien, Versicherungen, Transporte, Logistik, Haustechnik, Heizungsbau, Dachdeckerei, Glaserei, Polsterei,
    Schuhhaus, Modehaus, Juwelier, Fotostudio, Weinhandel, Getränke, Landhandel, Baustoffe, Werkzeuge, Maschinen, Landtechnik, Fahrräder, Zweirad, Reifen, Küchen, Gartenbau, Molkerei, Mühle, Käserei, Fischerei, Kaffeerösterei, Papeterie, Spielwaren, Tierheim, Kino, Theater, Galerie, Museum, Sägewerk, Kieswerk, Stahlwerk, Zementwerk, Chemie, Kunststoffe, Textil, Weberei, Labor, Institut, Akademie, Reederei, Werft, Gebäudereinigung, Schlüsseldienst`),
  en: list(`Bakery, Motors, Logistics, Foods, Partners, Solutions, Systems, Consulting, Design, Books, Brewery, Insurance, Bank, Energy, Media, Studios, Pharma, Electronics, Textiles, Furniture, Lighting, Tools, Travel, Construction, Shipping, Publishing, Robotics, Analytics, Farms, Clinic, Hospital, School, College, University, Museum, Library, Theatre, Council, Trust, Foundation, Institute, Society, Club, Hotel, Hotels, Inn, Café,
    Restaurant, Pizza, Coffee, Tea, Dairy, Butchers, Florists, Garage, Cars, Taxis, Cabs, Coaches, Airways, Airlines, Railways, Freight, Haulage, Couriers, Marine, Boats, Ferries, Steel, Metals, Mining, Timber, Glass, Ceramics, Plastics, Chemicals, Paints, Paper, Packaging, Printers, Press, Radio, Television, Films, Records, Music, Games, Toys, Sports, Fitness, Outdoor, Cycles, Shoes, Fashion, Jewellers, Optics, Opticians, Dental, Pharmacy,
    Health, Care, Veterinary, Labs, Software, Technologies, Networks, Telecom, Mobile, Data, Security, Law, Legal, Solicitors, Accountants, Capital, Finance, Investments, Properties, Estates, Homes, Builders, Roofing, Plumbing, Electrical, Heating, Solar, Water, Power, Gas, Oil, Engineering, Industries, Manufacturing, Supplies, Stores, Market, Trading, Imports, Garden Centre, Nurseries, Landscaping, Catering, Events`),
}
/** What German firms write behind their name: `Weserbau Reisen`. */
const TRADES_BEHIND = list(`Maschinenbau, Reisen, Bau, Logistik, Elektrotechnik, Immobilien, Transporte, Haustechnik, Verlag, Versicherungen, Energie, Medien, Software, Systeme, Technik, Gruppe, Werke, Möbel, Touristik, Consulting, Solutions, Service, Pharma, Chemie, Lebensmittel, Getränke, Textil, Kliniken, Stiftung,
  Bank, Druck, Media, Design, Holding, Metallbau, Anlagenbau, Bestattungen, Catering, Gebäudetechnik, Sicherheit, Sanitär, Spedition, Radio, Optik, Fenster, Motoren, Papier, Kunststofftechnik, Events, Agrar, Feinkost, Moden, Bäckereien, Hausverwaltung, Automobile, Fahrzeugbau, Umwelttechnik, Hotels, Fitness`)
/** What stands before the name of the owner or of the house: `Uhren Berger`, `Hotel Sonnenhof`. */
const TRADES_BEFORE = list(`Hotel, Gasthof, Landgasthof, Weingut, Uhren, Fahrrad, Zweirad, Auto, Traktoren, Blumen, Zoohandlung, Buchhandlung, Schuh, Foto, Möbel, Sport, Reisen, Café, Eiscafé, Pizzeria, Ristorante, Hof, Reiterhof, Bäckerei, Metzgerei, Apotheke, Praxis, Elektro, Optiker, Juwelier, Getränke, Feinkost, Holz, Farben, Musikhaus, Spielwaren, Reifen, Garten, Baustoffe, Büro, Druckerei, Fahrschule, Klinik, Kita, Tierheim`)
const HOUSES = ['blick', 'hof', 'eck', 'grund', 'tal', 'berg', 'krone', 'stern', 'garten', 'wiese', 'bach', 'mühle', 'stübchen', 'brunnen']
const THINGS = list('lamps, lights, tools, bikes, foods, shoes, books, tiles, clocks, toys, boats, gardens, coffee, paper, glass, bags, windows, kitchens')
/** The end of a German word for a firm: `Lampenwerke`, `Holzhandel`. */
const ENDS_OF_FIRMS = list('werk, werke, handel, haus, hof, bau, fabrik, dienst, verein, laden, markt, technik, versand, verleih, studio, zentrum, betriebe, welt, shop, service, manufaktur, hütte, kontor')
/** The end of a German word for a job, for a man and a woman. */
const ENDS_OF_JOBS: ReadonlyArray<readonly [string, string]> = [
  ['leiter', 'leiterin'], ['berater', 'beraterin'], ['techniker', 'technikerin'], ['mechaniker', 'mechanikerin'], ['arbeiter', 'arbeiterin'], ['meister', 'meisterin'], ['lehrer', 'lehrerin'], ['fahrer', 'fahrerin'], ['führer', 'führerin'],
  ['pfleger', 'pflegerin'], ['helfer', 'helferin'], ['händler', 'händlerin'], ['verkäufer', 'verkäuferin'], ['beamter', 'beamtin'], ['ingenieur', 'ingenieurin'], ['redakteur', 'redakteurin'], ['entwickler', 'entwicklerin'], ['assistent', 'assistentin'],
  ['referent', 'referentin'], ['sprecher', 'sprecherin'], ['trainer', 'trainerin'], ['kaufmann', 'kauffrau'], ['fachmann', 'fachfrau'], ['manager', 'managerin'], ['analyst', 'analystin'], ['planer', 'planerin'], ['prüfer', 'prüferin'], ['therapeut', 'therapeutin'],
  ['arzt', 'ärztin'], ['anwalt', 'anwältin'], ['wirt', 'wirtin'], ['macher', 'macherin'], ['bauer', 'bauerin'], ['zeichner', 'zeichnerin'], ['forscher', 'forscherin'], ['wissenschaftler', 'wissenschaftlerin'], ['angestellter', 'angestellte'], ['vertreter', 'vertreterin'], ['direktor', 'direktorin'], ['aufseher', 'aufseherin'],
]
const JOBS_BEHIND_A_WORD = list('technician, officer, manager, operator, engineer, assistant, consultant, designer, instructor, inspector, supervisor, clerk, therapist, teacher, adviser, advisor, analyst, coordinator, specialist, worker, driver, lecturer, planner, buyer, trainer, salesman, saleswoman, dealer, maker, fitter, director, architect, researcher, scientist, developer, editor, reporter, producer, attendant, guard, agent, broker, secretary, administrator, strategist, controller, doctor, nurse, keeper, ranger, drummer, guitarist, player, singer, restorer, reader, leader, master, rider, walker, sitter, carer, porter, runner, cutter, grower, breeder, pilot, sailor, diver, artist, writer, critic, historian, chemist, biologist, counsellor, auditor, cleaner, builder, surgeon, cook, baker, farmer, dancer, musician, translator, photographer')
const OF_TOWN = {
  de: ['Stadtwerke {T}', 'Sparkasse {T}', 'Universität {T}', 'Klinikum {T}', 'Volksbank {T}', 'FC {T}', 'SV {T}', 'TSV {T}', 'Technische Universität {T}', 'Hochschule {T}', 'Amtsgericht {T}', 'Finanzamt {T}', 'Stadt {T} GmbH', 'Messe {T}', 'Flughafen {T} GmbH', 'Handwerkskammer {T}', 'Universitätsklinikum {T}', '{T} Marketing GmbH', 'Verkehrsbetriebe {T}', 'Museum {T}', 'Gymnasium {T}', 'Stadt {T}', 'Gemeinde {T}', 'Landkreis {T}', 'Theater {T}', 'Turnverein {T}', 'AOK {T}', 'Diakonie {T}', 'Caritas {T}', 'Feuerwehr {T}'],
  en: ['University of {T}', '{T} City Council', '{T} Council', '{T} Radio', '{T} Farm Shop', '{T} Primary School', '{T} Garden Centre', '{T} Surgery', '{T} Housing Trust', '{T} United', '{T} Borough Council', 'Bank of {T}', '{T} General Hospital', '{T} University', '{T} FC', '{T} Building Society', '{T} College', '{T} Water', '{T} Police Department', 'Port of {T}', '{T} School District', '{T} Museum', '{T} Tools Ltd', '{T} Football Club', '{T} Library', '{T} Theatre', '{T} County Council', '{T} Medical Center', 'Royal {T} Hospital', '{T} Airport', '{T} High School', '{T} Rugby Club', '{T} Chamber of Commerce'],
  fr: ['Université de {T}', 'Mairie de {T}', 'Olympique {T}', 'CHU de {T}', 'Banque de {T}'], es: ['Universidad de {T}', 'Ayuntamiento de {T}', 'Real {T}', 'Hospital de {T}', 'Banco de {T}'],
}

/** What English names of organisations are put together of: `Willowmere Residential Home`, `Coast Road Baptist Church`, `Titan Demolition`. */
const EN_BEGINS = list('Willow, Ash, Thorn, Mill, Cedar, Hazel, Green, Black, Red, Silver, White, Long, Oak, Birch, Fern, Heather, Rose, Stone, Bright, Clear, Fair, Holly, King, Lake, Marsh, Moor, North, Over, Pine, River, Sand, Sea, Sun, Swan, West, Wind, Winter, Wood, Amber, Brook, Copper, Falcon, Fox, Glen, Haver, Kel, Lang, Mead, Nether, Raven, Sher, Tol, Under, Wren')
const EN_ENDS = list('mere, field, wood, finch, gate, bury, ton, ford, brook, bank, dale, water, ridge, stone, bridge, well, worth, land, ham, combe, leigh, side, view, stock, crest, port, by, wick, den, croft, hurst, moor')
const EN_FIRST = list('Green, Red, Blue, Golden, Silver, Bright, Happy, First, Second, Royal, Grand, United, National, Central, Northern, Southern, Eastern, Western, North, South, East, West, New, Old, Little, Great, Clear, Safe, Quick, Smart, Global, Open, Urban, Rural, Coastal, Muddy, Rolling, Quiet, High, Low, Upper, Lower, Three, Seven, Twin, Holy, Free, Pure, Daily, Modern, Alpine, Celtic, Baltic, Nordic, Pacific, Atlantic, Orient, Polar, Desert, Titan, Zenith, Apex, Summit, Prime, Atlas, Orion, Phoenix, Beacon, Anchor, Harbour, River, Valley, Coast, Hill, Lake, Forest, Cross, Bridge, Garden, Park')
const EN_MIDDLE = list(`Animal, Residential, Baptist, Methodist, Catholic, Community, Youth, Housing, Parcel, Dental, Building, Garden, Language, Travel, Health, Marine, Medical, Music, Legal, Language, Pet, Bus, Taxi, Coach, Timber, Glass, Window, Roof, Boiler, Bicycle, Motor, Freight, Courier, Student, Children's, Women's, Veterans, Refugee, Wildlife, Farm, Vegetable, Fish, Cheese, Wine, Tea, Coffee, Bread, Paper,
  Print, Book, Film, Theatre, Dance, Sailing, Rowing, Climbing, Tennis, Football, Chess, Walking, Heritage, Weather, Water, Energy, Solar, Waste, Recycling, Cleaning, Catering, Wedding, Funeral, Insurance, Pension, Credit, Savings, Mortgage, Data, Web, Cloud, Phone, Broadband, Radio, Security, Fire, Rescue, Air, Ferry, Rail`)
const EN_LAST = list(`Auctions, Lofts, Plan, Church, Chapel, Home, Homes, Forge, Bulbs, Direct, Benefits, Hospital, Hospice, Larder, Demolition, Wings, Treks, Trust, Society, Players, Council, Association, Academy, Club, Choir, Orchestra, Theatre, Gallery, Nursery, Nurseries, Surgery, Practice, Centre, Center, Foundation, Network, Union, Institute, Agency, Bureau, Office, Authority, Board, Commission,
  Committee, Fund, Alliance, Cooperative, Collective, Partnership, Project, Mission, League, Federation, Group, Company, Works, Workshop, Yard, Stores, Shop, Market, Kitchen, Bar, Inn, Arms, Hotel, Lodge, Resort, House, Hall, Court, Estate, Farm, Vineyard, Orchard, Stables, Kennels, Zoo, Aquarium, Fencing, Joinery, Paving, Scaffolding, Rentals, Hire, Removals, Storage, Cabs, Lines, Cruises, Tours, Holidays, Rail,
  Airlines, Cargo, Couriers, Post, Press, Books, Games, Toys, Pictures, Productions, Records, Broadcasting, Telecom, Broadband, Networks, Systems, Software, Labs, Research, Instruments, Optics, Drones, Batteries, Turbines, Cables, Pipes, Valves, Seals, Coatings, Fabrics, Knitwear, Shoes, Hats, Jewellers, Watches, Lamps, Candles, Soap, Cosmetics, Pharmacy, Dental, Physio, Vets, Rescue, Watch, Aid, Relief, Services, Support, Advice,
  Recruitment, Training, Tuition, Schools, College, Library, Museum, Archive, Baths, Pool, Gym, Fitness, Yoga, Rovers, Rangers, Wanderers, Athletic, United`)
/** What the first word of a German name of an organisation ends with, and what it begins with: `Theatergruppe Rampenlicht`, `Auktionshaus Wendler`. */
const DE_HEADS = list(`gruppe, stätte, amt, netz, netzwerk, projekt, club, verein, verband, bund, kreis, initiative, stiftung, gesellschaft, genossenschaft, gemeinschaft, gemeinde, union, bank, kasse, schule, akademie, institut, klinik, praxis, zentrum, haus, heim, hof, küche, station, stelle, zentrale, büro, werkstatt, kanzlei, agentur, börse, markt, handel, handlung, versand, verlag, museum, theater,
  orchester, chor, galerie, archiv, bibliothek, bücherei, schutz, bedarf, dienst, service, beratung, vermittlung, vermietung, verleih, verwaltung, reinigung, transporte, spedition, technik, montage, betrieb, bau, werk, werke, fabrik, manufaktur, mühle, brauerei, gärtnerei, molkerei, rösterei, druckerei, schreinerei, schlosserei, metzgerei, bäckerei, apotheke, drogerie, optik, akustik, energie, medien, kliniken, reisen, touristik, versicherung, vorsorge, pflege, hilfe`)
const DE_STEMS = list(`Theater, Auktions, Kinder, Jugend, Senioren, Tier, Boots, Fahrrad, Auto, Dach, Fenster, Glas, Holz, Metall, Papier, Druck, Musik, Tanz, Sport, Tennis, Schach, Segel, Ruder, Wander, Garten, Blumen, Pflanzen, Obst, Gemüse, Käse, Wein, Kaffee, Tee, Fisch, Brot, Kuchen, Eis, Feinkost, Bio, Reise, Konzert, Film, Foto, Bild, Buch, Sprach, Fahr, Flug, Bus, Taxi, Bahn, Schiffs, Paket, Post, Kurier, Umzugs, Lager,
  Bau, Wohnungs, Haus, Grund, Miet, Kredit, Spar, Renten, Steuer, Rechts, Notar, Prüf, Mess, Wetter, Wasser, Strom, Gas, Energie, Solar, Wind, Abfall, Reinigungs, Wäsche, Textil, Mode, Schuh, Leder, Schmuck, Uhren, Möbel, Küchen, Bad, Licht, Lampen, Farben, Boden, Teppich, Werkzeug, Maschinen, Landmaschinen, Anlagen, Objekt, Wach, Brand, Rettungs, Kranken, Pflege, Zahn, Augen, Hör, Therapie, Gesundheits, Familien, Frauen, Flüchtlings,
  Nachbarschafts, Stadtteil, Heimat, Kultur, Kunst, Handwerks, Handels, Netz, Daten, Computer, Telefon, Software, Hafen, Berg, Wald, See, Küsten`)
/** Heads that stand alone before the name: `Theater Laterne`, `Netzwerk Ankommen`, `Klinik am See`. */
const DE_ALONE = list(`Theater, Netzwerk, Verein, Klinik, Kliniken, Museum, Institut, Akademie, Stiftung, Verband, Bund, Initiative, Projekt, Chor, Orchester, Energie, Umzüge, Transporte, Reisen, Abbruch, Glas, Fenster, Türen, Dächer, Heizung, Elektro, Garten, Pflanzen, Wein, Kaffee, Käse, Brot, Fisch, Obst, Wolle, Stoffe, Spielzeug, Bücher, Musikhaus, Autohaus, Kaufhaus, Gasthaus, Kino, Bad, Hallenbad, Zoo, Tierpark, Zirkus, Radio, Verlag,
  Druck, Foto, Optik, Tankstelle, Werft, Reederei, Fähren, Hütte, Zeche, Grube, Gut, Hof, Domäne, Kloster, Kirche, Gemeinde, Schule, Internat, Fahrschule, Tanzschule, Hort, Kita, Pflege, Hospiz, Labor, Kanzlei, Notariat, Agentur, Bühne, Galerie, Archiv, Bank, Kasse, Fonds, Partei, Gewerkschaft, Kammer, Innung, Genossenschaft, Siedlung, Werkstatt, Atelier, Studio, Haus, Pension, Hotel, Gasthof, Restaurant, Kantine, Mensa, Bar, Club`)
const DE_RESTS = list('Nord, Süd, Ost, West, Mitte, Direkt, Plus, Aktiv, Regional, International, Global, 24, Zwei, Eins, am See, am Park, am Markt, am Tor, am Ring, an der Brücke, im Hof, im Tal, zum Anker, zum Hirsch, zur Linde, zur Sonne, für alle, ohne Grenzen, von nebenan, der Region, der Stadt, auf Rädern, mit Herz, unter einem Dach')
/** `The Muddy Boot`, `Zum Goldenen Anker`: the names of inns, bands and shops. */
const OF_AN_INN = {
  de: list('Golden, Alt, Grün, Blau, Rot, Schwarz, Weiß, Lustig, Wild, Klein, Still, Krumm, Letzt, Drei, Heilig, Bunt, Silbern, Fröhlich, Groß, Faul'),
  en: list('Golden, Old, Green, Blue, Red, Black, White, Jolly, Wild, Little, Quiet, Crooked, Last, Three, Holy, Silver, Happy, Muddy, Rusty, Laughing, Broken, Lazy, Wooden, Lost, Hungry, Royal, Flying, Velvet'),
}
/** What a firm writes behind its name, and people leave away. */
const BEHIND_A_NAME = /,? (?:(?:gemeinnützige |g)?(?:GmbH|Gesellschaft mbH|mbH|AG|SE|KG|OHG|UG|eG|GbR|Sàrl|SA|e\. ?[VKG]\.?)(?: \(haftungsbeschränkt\))?(?: & Co\.? ?KG(?:aA)?)?|(?:LIMITED|Limited|LTD\.?|Ltd\.?|PLC|plc|LLC|L\.L\.C\.|LLP|INC\.?|Inc\.?|CIC|DAC|Corporation|Corp\.?|Company)|S\.?[AL]\.?(?:U\.?)?|SARL|SAS)$/
/** The letters behind the names of firms of other countries. */
const LEGAL_ELSEWHERE = list('S.p.A., SpA, Srl, S.r.l., B.V., BV, NV, N.V., A/S, ApS, AB, Oy, AS, ASA, sp. z o.o., S.A., Lda, Ltda., s.r.o., a.s., Kft., Zrt, d.o.o., OÜ, SIA, UAB, EOOD, SRL, Pvt Ltd, Sdn Bhd, Co. Ltd., K.K., LLP, LP, GmbH')

export class Values {
  constructor(private readonly random: Random, private readonly sources: Sources) {}

  pick<T>(all: readonly T[]): T {
    return all[Math.floor(this.random() * all.length)]!
  }
  random01(): number {
    return this.random()
  }
  is(chance: number): boolean {
    return this.random() < chance
  }
  int(from: number, to: number): number {
    return from + Math.floor(this.random() * (to - from + 1))
  }

  /** One of the first ones more often: the lists begin with what many people know. */
  private early(all: readonly string[], few: number, many: number): string {
    const turn = this.random()
    return this.pick(turn < 0.4 ? all.slice(0, few) : turn < 0.75 ? all.slice(0, many) : all)
  }

  town(language: Language): string {
    if (this.is(0.14)) return this.pick(TOWNS_TWICE[language])
    const of = this.is(0.12) ? this.pick(['de', 'en', 'fr', 'es'] as const) : language
    return this.early(this.sources.town[of], 250, 3_000)
  }
  country(language: Language): string {
    return this.early(this.sources.country[language], 60, 150)
  }
  region(language: Language): string {
    return this.early(this.sources.region[language], 60, 250)
  }
  /** `im Harz`, `aus der Eifel`: the words before the region, the region, and whether it is a country. */
  withArticle(language: Language): { before: string; name: string; isCountry: boolean } {
    if (language !== 'de') {
      const isBare = this.is(0.4)
      const before = this.pick(['in', 'from', 'to', 'near', 'across', 'around', 'in', 'from', 'for', 'over', 'outside', 'all over'])
      return { before: isBare ? before : `${before} the`, name: this.pick(isBare ? WITHOUT_THE : WITH_THE), isCountry: false }
    }
    if (this.is(0.25)) {
      const [names, words] = this.pick([[WITH_AUF, ['auf', 'von', 'nach', 'auf', 'vor', 'über']], [WITH_AM, ['am', 'vom', 'am']], [WITH_AN_DER, ['an der', 'von der', 'an die', 'entlang der']]] as const)
      return { before: this.pick(words), name: this.pick(names), isCountry: false }
    }
    const isDem = this.is(0.5)
    const name = this.pick(isDem ? WITH_DEM : WITH_DER)
    const before = this.pick(isDem ? ['im', 'aus dem', 'vom', 'innerhalb von dem', 'nahe dem', 'zum', 'im', 'durch das ganze'] : ['in der', 'aus der', 'von der', 'innerhalb der', 'nahe der', 'in der', 'innerhalb von der', 'durch die', 'in die'])
    return { before, name: before === 'durch die' || before === 'in die' ? name.replace(/en(?= (?:Alb|Schweiz)$)/, 'e') : name, isCountry: NO_REGION.has(name) }
  }
  /** `Das Weserbergland`, `the Cotswolds`: the article before a region that does something. */
  articleOf(language: Language): { before: string; name: string; isCountry: boolean } {
    if (language !== 'de') return { before: 'the', name: this.pick(WITH_THE), isCountry: false }
    const isDem = this.is(0.6)
    const name = this.pick(isDem ? WITH_DEM : WITH_DER)
    return { before: !isDem ? 'die' : IS_DAS.test(name) ? 'das' : 'der', name: isDem ? name : name.replace(/en(?= (?:Alb|Schweiz)$)/, 'e'), isCountry: NO_REGION.has(name) }
  }
  first(): string {
    if (this.is(0.03)) return this.pick(FIRST_LIKE_PLACES)
    return this.early(this.sources.first, 1_500, 4_000)
  }
  /** `Florenz-Marie`, `Sydney`, `Lena`. */
  child(): string {
    const name = () => (this.is(0.5) ? this.pick(FIRST_LIKE_PLACES) : this.first())
    return this.is(0.3) ? `${name()}-${name()}` : name()
  }
  family(language: Language): string {
    const turn = this.random()
    if (turn < 0.05) return this.pick(NAMES_LIKE_TOWNS[language])
    if (turn < 0.12) return this.pick(NAMES_LIKE_JOBS[language])
    return this.early(this.sources.family, 1_500, 5_000)
  }
  person(language: Language): string {
    const turn = this.random()
    const name = `${this.first()} ${this.family(language)}`
    return turn < 0.05 ? `Dr. ${name}` : turn < 0.08 ? `${this.first()}-${name}` : turn < 0.11 ? `${name}-${this.family(language)}` : name
  }

  private brand(): string {
    const [begin, middle, end] = SYLLABLES as [string[], string[], string[]]
    const word = this.is(0.45) ? this.pick(begin) + this.pick(end) : this.pick(begin) + this.pick(middle) + this.pick(end)
    return this.is(0.08) ? word.toUpperCase() : word
  }
  private letters(): string {
    return Array.from({ length: this.int(2, 4) }, () => this.pick([...'ABCDEFGHIKLMNPRSTVW'])).join('')
  }
  private capital(word: string): string {
    return word[0]!.toUpperCase() + word.slice(1)
  }
  /** `Willowmere`, `Tolland`. */
  private placeLike(): string {
    return this.pick(EN_BEGINS) + this.pick(EN_ENDS)
  }
  /** Of words that no list holds together: what is left is that they begin with capitals, and what stands around them. */
  private freeName(language: Language): string {
    if (this.is(0.1)) return `${this.pick([() => this.family(language), () => this.brand(), () => this.capital(this.word(language))])()} ${this.pick([() => this.capital(this.word(language)), () => this.brand()])()} ${this.pick(LEGAL_ELSEWHERE)}`
    if (language === 'de') {
      // `Leuchten Faro`, `Bootsgutachten Lohmann`: every word can be the first one
      const head = this.is(0.25) ? (this.is(0.4) ? `${this.pick(DE_STEMS)}${this.word('de').toLowerCase()}` : this.word('de')) : this.is(0.6) ? `${this.is(0.7) ? this.pick(DE_STEMS) : this.word('de').replace(/e$/, 'en')}${this.pick(DE_HEADS)}` : this.pick(DE_ALONE)
      const rest = this.pick([() => this.family('de'), () => this.family('de'), () => this.word('de'), () => this.word('de'), () => this.word('de'), () => this.brand(), () => this.town('de'), () => this.pick(DE_RESTS), () => `${this.pick(DE_STEMS)}${this.word('de').toLowerCase()}`, () => `${this.word('de')}-${this.word('de')}`, () => this.person('de'),
        () => `${this.pick(['der', 'der', 'des', 'für', 'ohne', 'mit', 'zum', 'am', 'im', 'aus'])} ${this.word('de')}`, () => `${this.pick(['van', 'de', 'zu', 'von', 'Dr.', 'Gebr.', 'Ing.'])} ${this.family('de')}`, () => `${this.family('de')} ${this.pick(['& Co.', 'und Söhne', 'Nachf.', 'und Partner'])}`])()
      if (this.is(0.1)) return `${head}${this.is(0.5) ? '' : ` ${rest}`} ${this.pick(LEGAL.de)}`
      return this.is(0.06) ? `${this.pick(['Freie', 'Erste', 'Deutsche', 'Neue', 'Alte', 'Vereinigte', 'Grüne'])} ${head} ${rest}` : `${head} ${rest}`
    }
    const noun = () => this.capital(this.word('en'))
    const first = this.pick([() => this.placeLike(), () => this.placeLike(), () => this.pick(EN_FIRST), () => `${this.pick(EN_FIRST)} ${this.pick([noun, () => this.pick(EN_ENDS.map((end) => this.capital(end)))])()}`, noun, () => this.family('en'), () => this.brand(), () => this.town('en'), () => `${noun()} ${this.pick(['Road', 'Street', 'Valley', 'Hill', 'Cross', 'Bay', 'Point', 'Green'])}`])()
    const last = this.is(0.75) ? this.pick(EN_LAST) : noun()
    const middle = this.is(0.35) ? `${this.pick(EN_MIDDLE)} ` : ''
    const whole = `${first} ${middle}${last}`
    return this.is(0.06) ? `The ${whole}` : this.is(0.05) ? `${noun()} for ${this.pick(['All', 'Life', 'Everyone', 'Children', 'Tomorrow'])}` : this.is(0.05) ? `${this.capital(this.pick(EN_LAST))} of ${noun()}` : whole
  }
  /** The names of others, with what few people write left away: `Sippel-Grund-Konzept GmbH`. */
  private smallOne(language: Language): string {
    const name = this.pick(this.sources.small_one[language])
    const bare = name.replace(BEHIND_A_NAME, '')
    const words = bare.split(' ')
    // `Heimatverein Wöhrden`, `Wigan Brass Band`: one of its words is that of another place, or of another owner
    if ((language === 'de' || language === 'en') && words.length > 1 && words.length < 5 && this.is(0.45)) {
      const other = this.pick([() => this.town(language), () => this.town(language), () => this.family(language), () => this.family(language), () => this.capital(this.word(language)), () => this.brand(), () => this.region(language).replace(/^the /, ''), () => (language === 'en' ? this.placeLike() : `${this.pick(DE_STEMS)}${this.word('de').toLowerCase()}`)])()
      const at = language === 'de' ? words.length - 1 : 0
      if (/^\p{Lu}\p{Ll}/u.test(words[at]!)) return words.with(at, other).join(' ')
    }
    return bare.length > 3 && this.is(0.65) ? bare : name
  }
  private ofAnInn(language: 'de' | 'en'): string {
    const noun = () => this.capital(this.word(language))
    if (language === 'en') {
      const adjective = this.pick(OF_AN_INN.en)
      return this.pick([() => `The ${adjective} ${noun()}`, () => `The ${adjective} ${noun()}`, () => `The ${noun()} ${this.pick(['Room', 'Lounge', 'House', 'Shed', 'Corner', 'Company', 'Inn', 'Tavern', 'Arms', 'Boat', 'Box', 'Tree'])}`, () => `The ${noun()} and ${noun()}`, () => `The ${noun()}`, () => `${noun()} & ${noun()}`, () => `${this.family('en')}'s`, () => `${this.first()}'s ${noun()}`, () => `${adjective} ${noun()}`])()
    }
    const adjective = this.pick(OF_AN_INN.de)
    return this.pick([() => `Zum ${adjective}en ${noun()}`, () => `Zur ${adjective}en ${noun()}`, () => `Zum ${noun()}`, () => `Zur ${noun()}`, () => `Die ${adjective}en ${noun()}`, () => `Das ${adjective}e ${noun()}`, () => `Der ${adjective}e ${noun()}`, () => `Die ${this.pick(DE_STEMS)}${this.word('de').toLowerCase()}`, () => `Das ${this.pick(DE_STEMS)}${this.word('de').toLowerCase()}`, () => `${noun()} & ${noun()}`, () => `Bei ${this.first()}`, () => `${this.first()}s ${noun()}`])()
  }
  /** `The Last Train`: a film or a book, and no organisation. */
  title(language: Language): string {
    const noun = () => this.capital(this.word(language))
    if (language === 'de') return this.pick([() => `${this.pick(['Der', 'Die', 'Das', 'Ein', 'Kein'])} ${noun()}`, () => `${noun()} und ${noun()}`, () => `${this.pick(['Die letzte', 'Das alte', 'Der blaue', 'Mein erster'])} ${noun()}`, () => `${noun()} im ${noun()}`, noun])()
    return this.pick([() => `The ${this.pick(OF_AN_INN.en)} ${noun()}`, () => `The ${noun()}`, () => `${noun()} ${noun()}`, () => `${noun()} of the ${noun()}`, () => `My ${noun()} and I`, () => `${noun()} and ${noun()}`])()
  }

  organisation(language: Language): string {
    const name = this.nameOfOne(language)
    // `bei der Freien Gemeinde Küstenweg`
    return language === 'de' && this.is(0.5) ? name.replace(/^(\p{Lu}\p{Ll}{2,}(?:e|er|es))(?= \p{Lu}\p{Ll}+)/u, (word) => (/(?:sche|ische|igte|eie|rste|eue|lte|üne|eine|oße|ere|nale|iale)(?:r|s)?$/.test(word) ? `${word.replace(/e[rs]?$/, '')}en` : word)) : name
  }
  private nameOfOne(language: Language): string {
    if (this.is(language === 'de' || language === 'en' ? 0.3 : 0.4)) return this.smallOne(language)
    if ((language === 'de' || language === 'en') && this.is(0.09)) return this.ofAnInn(language)
    if (this.is(language === 'de' ? 0.55 : language === 'en' ? 0.4 : 0)) return this.freeName(language)
    const legal = this.pick(LEGAL[language])
    const maybe = (chance: number) => (this.is(chance) ? ` ${legal}` : '')
    const turn = this.random()
    // firms of one word are harder to see than those that say what they do
    if (turn < 0.3) return this.is(0.4) ? this.early(this.sources.firm[language], 300, 1_000) : this.early(this.sources.organisation, 1_500, 6_000)
    if (turn < 0.4) return this.pick(OF_TOWN[language]).replace('{T}', this.town(language))
    if (turn < 0.46) return `${this.family(language)} ${legal}`
    if (turn < 0.5) return `${this.family(language)} & ${this.is(0.3) ? { de: 'Söhne', en: 'Sons', fr: 'Fils', es: 'Hijos' }[language] : this.family(language)}${maybe(0.4)}`
    if (turn < 0.56) return `${this.brand()} ${legal}`
    if (turn < 0.63) return this.brand()
    if (turn < 0.65) return `${this.letters()}${maybe(0.5)}`
    const base = this.pick([() => this.brand(), () => this.family(language), () => this.family(language), () => this.town(language), () => this.capital(this.word(language)), () => `${this.capital(this.word(language))}${language === 'de' ? '' : ` ${this.capital(this.word(language))}`}`])()
    if (language === 'de' && turn < 0.72) return `${base} ${this.pick(TRADES_BEHIND)}${maybe(0.12)}`
    if (language === 'de' && turn < 0.79) return `${this.pick(TRADES_BEFORE)} ${this.is(0.6) ? this.family('de') : `${this.word('de').replace(/e$/, 'en')}${this.pick(HOUSES)}`}${maybe(0.08)}`
    if (language === 'de' && turn < 0.95) {
      const trade = turn < 0.89 ? this.pick(TRADES.de) : `${this.word('de').replace(/(?:en|e)$/, 'en')}${this.pick(ENDS_OF_FIRMS)}`
      const rest = this.is(0.12) ? this.pick([`Dr. ${this.family('de')}`, `am ${this.word('de')}`, `zum ${this.word('de')}`, `${this.family('de')} und Partner`, `Gebr. ${this.family('de')}`]) : base
      return `${trade.length > 20 ? this.pick(TRADES.de) : trade} ${rest}${maybe(0.18)}`
    }
    if (turn < 0.82) return `${base} ${this.pick(TRADES.en)}${maybe(0.15)}`
    if (turn < 0.9) return `${base} ${this.pick(TRADES.en)} ${this.pick(TRADES.en)}`
    if (turn < 0.95) return `${base} ${this.capital(this.word('en'))}`
    if (turn < 0.98) return `${base} ${this.pick(THINGS)}`
    return `${this.country(language).replace(/^(?:the|die|der|les|los) /, '')} ${this.pick(TRADES.en)}`
  }

  /** Somebody of whom a sentence says no more than the name of the job. */
  somebody(language: Language): string {
    for (;;) {
      const job = this.job(language)
      if (!NO_JOB_ALONE.has(job.toLowerCase())) return job
    }
  }
  /** `dem Lotsen`, `des Kurators`, `zwei Bäcker`; in English more than one of them. */
  bentJob(language: Language): string {
    const job = this.somebody(language)
    if (language === 'en') return /[^aeiou]y$/.test(job) ? `${job.slice(0, -1)}ies` : /man$/.test(job) ? `${job.slice(0, -2)}en` : `${job}${/(?:s|x|ch|sh)$/.test(job) ? 'es' : 's'}`
    if (language !== 'de' || !/^\S+$/.test(job)) return job
    if (job.endsWith('in')) return this.is(0.5) ? job : `${job}nen`
    if (job.endsWith('e')) return `${job}n`
    if (/(?:ist|ent|ant|oge|at|et|graf|nom|soph)$/.test(job)) return `${job}en`
    return this.pick([job, job, `${job}s`, /(?:er|el)$/.test(job) ? `${job}n` : job])
  }
  /** Another one in the place of this one: `der Bäcker` stays a man. */
  jobLike(job: string, language: Language): string {
    if (language !== 'de') return this.job(language)
    const isWoman = (word: string) => /(?:in|innen|frau|schwester|mädchen)$/.test(word)
    for (let left = 8; left > 0; left--) {
      const other = this.job('de')
      if (isWoman(other) === isWoman(job)) return other
    }
    return job
  }
  job(language: Language): string {
    const turn = this.random()
    let job: string
    if (turn < 0.38) job = this.pick(JOBS[language])
    else if (turn < 0.56) {
      // the short ones are those that people say
      do job = this.pick(this.sources.job_of_a_card[language])
      while (/ \S+ /.test(job) && this.is(0.8))
    }
    else if (turn < 0.65) {
      if (language === 'de') job = `${this.word('de').replace(/e$/, this.is(0.5) ? 'en' : 'e')}${this.pick(this.pick(ENDS_OF_JOBS))}`
      else if (language === 'en') job = `${this.is(0.75) ? this.word('en') : `${this.word('en')} ${this.word('en')}`} ${this.pick(JOBS_BEHIND_A_WORD)}`
      else job = this.pick(JOBS[language])
      if (job.length > 34) job = this.pick(JOBS[language])
    }
    else if (turn < 0.77 && language === 'de') {
      const part = this.pick(PARTS.de)
      job = this.pick([`Leiter ${part}`, `Leiterin ${part}`, `${this.pick(['Leiter', 'Leiterin', 'Chef', 'Chefin'])} ${this.pick(['des Einkaufs', 'des Vertriebs', 'des Lagers', 'der Technik', 'der Produktion', 'der Entwicklung', 'der Forschung', 'der Küche', 'der Werkstatt', 'der Poststelle', 'der Filiale', 'der Station', 'des Labors', 'des Innendienstes', 'der Buchhaltung', 'der Verwaltung', 'des Archivs'])}`, `Leiterin der Abteilung ${part}`, `Leiter des Bereichs ${part}`, `Referentin ${part}`, `Sachbearbeiter ${part}`, `Sachbearbeiterin im ${part}`, `Teamleiter ${part}`, `Teamleiterin ${part}`, `${part}sleiter`, `Head of ${this.pick(PARTS.en)}`, `Mitarbeiterin ${part}`, `Manager ${part}`, `Vorstand ${part}`, `Direktorin ${part}`])
    } else if (turn < 0.77 && language === 'en') {
      const part = this.pick(PARTS.en)
      job = this.pick([`head of ${part}`, `${part} manager`, `${part} director`, `director of ${part}`, `vice president of ${part}`, `VP of ${part}`, `${part} assistant`, `chief ${part} officer`, `${part} consultant`, `${part} specialist`, `${part} coordinator`, `${part} lead`, `senior ${part} manager`, `junior ${part} analyst`])
    } else if (turn < 0.84 && (language === 'en' || language === 'de')) job = `${this.pick(language === 'en' ? ['senior', 'junior', 'chief', 'assistant', 'retired', 'deputy', 'lead', 'freelance', 'former', 'self-employed'] : ['leitender', 'stellvertretende', 'selbstständige', 'Senior', 'Junior', 'freier', 'angehende', 'staatlich geprüfte', 'kaufmännischer', 'kaufmännische', 'Kfm.', 'Techn.', 'Staatl. gepr.', 'gelernter', 'gelernte'])} ${this.is(0.8) ? this.pick(JOBS[language]) : this.pick(['Angestellter', 'Angestellte', 'Assistent', 'Assistentin', 'Leiter', 'Leiterin'])}`
    else job = this.pick(this.sources.job[language])
    // `Head of Buying` on a card, `head of buying` in a sentence
    if (language !== 'de' && this.is(0.3)) job = job.replace(/(?<![\p{L}'’])\p{Ll}(?=\p{L}{2})/gu, (letter, at: number) => (/^(?:of|and|de|des|du|la|en|for|the|in)\b/.test(job.slice(at)) ? letter : letter.toUpperCase()))
    return job
  }

  word(language: Language): string {
    return this.early(this.sources.nouns[language], 1_500, 4_000)
  }
  /** `Regen`, `reading`: here they are no town and no firm. */
  wordInTwoSenses(language: Language): string {
    if (WORDS_TWICE[language] && this.is(0.2)) return this.pick(WORDS_TWICE[language]!)
    return this.early(this.sources[this.is(0.7) ? 'places_twice' : 'firms_twice'][language], 150, 500)
  }
  /** A town in the name of a thing, where it is none: `das Regal Hamburg`, `the model Oslo`. */
  townOfAThing(language: Language): string {
    return this.pick(this.sources.town[language].slice(0, 400))
  }
  smallWord(language: Language): string {
    return this.early(this.sources.small[language], 800, 3_000)
  }
  street(language: Language): string {
    const [n, name] = [this.int(1, 180), this.is(0.35) ? this.town(language) : this.family(language)]
    if (language === 'en') return `${n} ${name} ${this.pick(['Street', 'Road', 'Avenue', 'Lane', 'Drive', 'St', 'Rd', 'Close', 'Way', 'Court'])}`
    if (language === 'fr') return `${n} ${this.pick(['rue', 'avenue', 'boulevard', 'place'])} de ${name}`
    if (language === 'es') return `${this.pick(['Calle', 'Avenida', 'Plaza', 'Paseo'])} ${name} ${n}`
    return this.is(0.4) ? `${name}er Straße ${n}` : `${name}${this.pick(['straße', 'str.', 'weg', 'allee', 'platz', 'gasse', 'ring'])} ${n}`
  }
  postalCode(language: Language): string {
    if (language !== 'en') return String(this.int(10_000, 99_999))
    return this.is(0.5) ? String(this.int(10_000, 99_999)) : `${this.pick(['RG', 'BA', 'LS', 'M', 'EH', 'CF', 'NE', 'SW', 'E', 'YO'])}${this.int(1, 28)} ${this.int(1, 9)}${this.pick(['AB', 'QT', 'XY', 'LN', 'HD'])}`
  }
  date(language: Language): string {
    const [d, m, y] = [this.int(1, 28), this.int(0, 11), this.int(1985, 2027)]
    const names = MONTHS[language]
    const month = names[m]!
    return this.pick([language === 'en' ? `${d} ${month} ${y}` : `${d}. ${month} ${y}`, `${month} ${y}`, `${String(d).padStart(2, '0')}.${String(m + 1).padStart(2, '0')}.${y}`, String(y), language === 'en' ? `${month} ${d}` : `${d}. ${month}`, `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`])
  }
}
const MONTHS: By = {
  de: list('Januar, Februar, März, April, Mai, Juni, Juli, August, September, Oktober, November, Dezember'), en: list('January, February, March, April, May, June, July, August, September, October, November, December'),
  fr: list('janvier, février, mars, avril, mai, juin, juillet, août, septembre, octobre, novembre, décembre'), es: list('enero, febrero, marzo, abril, mayo, junio, julio, agosto, septiembre, octubre, noviembre, diciembre'),
}
