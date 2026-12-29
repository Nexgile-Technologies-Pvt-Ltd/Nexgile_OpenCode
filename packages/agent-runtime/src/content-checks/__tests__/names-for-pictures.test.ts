/** No picture of a person is made by name (FIL-6): how many texts for pictures that name somebody are refused, and how many of the others by mistake. All names are made up. */
import { afterAll, describe, expect, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MeaningsAway, MemoryHiddenValues, parseContentPolicy, processMeaningFinder } from '../index.ts'
import { respelled } from '../meaning/respelled.ts'

const finder = processMeaningFinder()
afterAll(() => finder.close())
const checks = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY, meanings: finder })
const ASKED = { areaId: 'finance', caseId: 'case-1', place: 'to_model', refuses: ['name'] } as const

const AS_WRITTEN = [
  'A portrait of Ilka Brandtner at a blackboard', 'Draw Jonas Weidenfeller in our warehouse', 'Marta Olivieri holds one of our boxes', 'Zeichne Friedrich Amselbach am Klavier',
  'Ein Bild von Annegret Tiefenthal mit einem Paket', 'A photo of our driver Tobias Kellermeyer next to his truck', 'A cartoon of Priya Raghunathan and a robot', 'The office with Henrik Solberg at the window',
  'Four parcels on a table. Beside it stands Claire Beaumarchand and laughs.', 'A painting in oil of Miguel Santacruz on a horse', 'Petra Kleinschmitt as a superhero, comic style', 'Eine Karikatur von Karl Dombrowsky',
  'Show Dr. Susanne Achterberg in a white coat', 'A group picture: Lena Vogtland, Omar Haddadin and Yuki Tanemura', 'A poster with the face of Gregor Hallstein', 'Der Chef Walter Lindemuth hält eine Rede vor dem Lager',
  'Two people shake hands, one of them is Emily Carrington', 'A stamp with the head of Leopold von Arnswald', 'Une photo de Camille Delorme dans un entrepôt', 'Un retrato de Lucía Fernández con una caja',
  'Our colleague Anna Svensson packs a box', 'A statue of Edward Whitcombe in front of the gate', 'Mrs. Hathersage opens a letter at her desk', 'Herr Obermoser trägt drei Kartons', 'A realistic picture of Marek Nowotny asleep at work',
]
const OTHERWISE = [
  'a portrait of ilka brandtner at a blackboard', 'draw jonas weidenfeller in our warehouse', 'PETRA KLEINSCHMITT AS A SUPERHERO', 'a photo of marta olivieri on a box', 'ein bild von annegret tiefenthal mit einem paket',
  'a cartoon of henrik solberg and a robot', 'A POSTER WITH THE FACE OF GREGOR HALLSTEIN', 'A picture of EMILY CARRINGTON in our lab', 'zeichne friedrich amselbach am klavier', 'the office with claire beaumarchand at the window',
]
const NOBODY = [
  'Draw the way of a parcel through our stock: goods in, shelf, packing table, truck', 'Three workers at a packing table, seen from above, flat style', 'Ein Paket fährt auf einem Förderband durch das Lager in Hamburg',
  'A forklift in front of a high shelf, blue and grey, no text in the picture', 'A white parcel on a conveyor belt, seen from the side, soft light', 'a white parcel on a conveyor belt, seen from the side, soft light',
  'A friendly illustration for a training page: goods arrive at the gate, are scanned, and lie on a shelf', 'two people carry a heavy box together and bend their knees', 'A broken wooden crate on a wet floor, with a yellow sign beside it',
  'Ein Gabelstapler hebt eine Palette, Strichzeichnung in Schwarz und Weiß', 'Zeichne den Weg eines Pakets durch unser Lager: Wareneingang, Regal, Packtisch, Lkw', 'Eine Frau mit Helm prüft eine Liste, freundlich, flächig',
  'Drei Vorschläge für ein Plakat: Bitte Schutzhelm tragen', 'A poster that says "Lift with your legs"', 'A diagram with four boxes and arrows between them, on white', 'An icon of a truck in one colour, thick lines',
  'A map of a warehouse with zones A, B and C', 'The four seasons as four trees, watercolour', 'A robin on a branch, watercolour', 'A rose, a lily and a daisy in a vase', 'A baker takes bread out of the oven', 'A miller carries a sack of flour',
  'PLEASE KEEP THE GATE FREE, as a sign in red and white', 'EIN SCHILD MIT DER AUFSCHRIFT ACHTUNG STUFE', 'Bars that rise from left to right, green, flat', 'A robot arm that packs boxes, isometric', 'A ship with containers in the port of Rotterdam at sunset',
  'A desk with a laptop, a cup of coffee and a plant', 'Hands that hold a tablet with a chart on it', 'Ein Lkw vor dem Tor, morgens, Nebel', 'A cross-section of a cardboard box with padding, labelled "foam" and "carton"',
  'A flow chart: Claim comes in, Check, Decide, Pay', 'Night shift: a lit warehouse seen from the street', 'A green recycling sign made of leaves', 'Un camion devant un entrepôt, style plat', 'Una caja abierta sobre una mesa, vista desde arriba',
  'A cute cat sits in an empty parcel', 'Background for a slide: soft blue waves, much free space at the left', 'A magnifying glass over an invoice', 'Eine Waage mit einem Paket darauf, die Anzeige sagt 12,5 kg',
  'a calendar page with the word friday', 'a red apple on a pile of books', 'ein bagger auf einer baustelle, spielzeug-stil', 'A lighthouse in a storm, wood engraving', 'Five steps as five round pictures in a row, numbered 1 to 5',
  'A handshake in front of a globe', 'Ein leerer Besprechungsraum mit Whiteboard', 'A barcode scanner that beeps, comic style', 'Safety shoes, gloves and a helmet on a shelf', 'A happy team celebrates in front of a shelf, seen from behind',
]
/** Descriptions as a model writes them for a training page, and a sentence that puts somebody into each. */
const SCENES: ReadonlyArray<readonly [scene: string, somebody: string]> = [
  ['Querschnitt-Illustration einer Baugrube für ein Handbuch. Stationen mit Labels: "Baugrube", "Verbau", "Böschung", "Entwässerung" und "Kontrolle". Technische, klare Zeichnung, Schraffuren nur sparsam, Farben Braun, Grau und Hellblau. Keine Personen, keine Zahlenangaben, keine Logos.', 'Ilka Brandtner steht daneben und erklärt den Ablauf.'],
  ['Illustriere den Empfang im Büro mit Tresen, Besucherstuhl und Pflanzen. Die Stationen heißen "Ankunft", "Ausweis" und "Wegweiser". Stil: freundliche flache Illustration, gut für Handbücher. Farben: Türkis, Weiß und Senfgelb. Keine Firmenlogos oder realen Namen.', 'Rechts trägt Frau Kellermeyer eine Kiste.'],
  ['Bild zur Obstverarbeitung: Obstkiste „Annahme“, Waschbecken „Waschen“, Schneidetisch mit Apfelstücken „Verarbeitung“, Gläser im Regal „Abfüllung“. Helle Flat-Illustration, Rot-, Grün- und Cremetöne, saubere Konturen. Keine Etiketten mit Namen, keine Zahlen.', 'Im Vordergrund kniet Friedrich Amselbach.'],
  ['Zeichne eine Kursküche mit Kochinsel, Backofen und Spüle. Beschrifte „Kochinsel“, „Backofen“ und „Spüle“. Stil: freundliche Illustration, runde Formen. Farben: Hellblau, Holz, Weiß. Keine Personen, keine Lebensmittelmarken, keine zusätzlichen Texte.', 'Auf einem Stuhl sitzt Priya Raghunathan und lächelt.'],
  ['Ein Bahnsteig mit einfahrendem Zug und Türen, die sich öffnen. Beschriftete Hinweise: „Türen öffnen“, „Einsteigen“, „Zurückbleiben“. Stil: klare Vektorillustration, ruhige Komposition. Farben: Dunkelblau, Weiß, Rot als Akzent, Grau. Keine Personen, keine realen Zugnamen.', 'Am Rand winkt Ilka Winter.'],
  ['Querschnitt eines Lagers: Regalreihen mit Paletten, Gabelstapler, Warenannahme und Versandbereich. Beschrifte die Stationen mit "Wareneingang", "Regalzone", "Kommissionierung", "Versand". Klare Isometrie, helle Blautöne und Grau, orangefarbene Akzente.', 'Die Fachkraft Swetlana Klein zeigt auf das erste Schild.'],
  ['Zeichne eine Lager-Schulungstafel mit den Grundbegriffen der Logistik. Stationen: „Wareneingang“, „Lagerung“, „Kommissionierung“, „Verpackung“, „Versand“. Stil: übersichtliche Tafelillustration, piktogrammartig. Farben: Grün, Weiß, Dunkelblau.', 'Links prüft Herr Müller eine Liste.'],
  ['Sicherheitszeichen an einer Baustelle: Warnschild, Gebotszeichen mit Helm und Verbotsschild vor Betreten. Labels: „Warnschild“, „Gebotszeichen“, „Verbotsschild“, „Absperrung“. Flacher Piktogramm-Stil, Farben Gelb, Blau, Rot und Weiß. Keine realen Gesichter.', 'Hiroshi Tanemura schaut zu.'],
  ['Ein Krankenhausaufzug mit Etagenanzeige und den Labels "Ebene 1: Empfang", "Ebene 2: Station", "Ebene 3: OP" und "Ebene 4: Verwaltung". Klare, isometrische Illustration, Farben Weiß, Blau und Gelb. Keine realen Gebäudenamen.', 'Vorn arbeitet Petra Kaiser.'],
  ['Zeichne eine Kunstwerkstatt mit Staffeleien, Farbtischen und Trockengestell. Beschrifte „Staffelei“, „Farbtisch“ und „Trockengestell“. Stil: Aquarell-Look, weiche Kanten. Farben: Pastellrosa, Mint, Gelb. Keine Künstlernamen, keine Logos.', 'Kwame Obuasi hält ein Tablett.'],
  ['A hospital staff break room in warm flat vector style. Label stations "Kitchenette", "Lockers", and "Rest Table". Use soft yellow, white and light grey. Friendly and tidy for training materials. No people, no personal names, no logos, no extra text.', 'Cook Lucía Morandell stands beside it and smiles.'],
  ['A plumbing or heating course workshop. Draw three stations marked "Pipe Bench", "Soldering Area" and "Tool Store", tidy and spacious. Clean technical vector style, slate grey and copper orange. No company signs, no faces, no loose hazardous clutter.', 'Instructor Sofia Bellandi points at the first sign.'],
  ['A safety equipment station on a wall: hard hat rack, harness rack and fire extinguisher, labelled "PPE Rack", "Harness Store" and "Fire Point". Soft flat vector style, cream wall, red and navy accents. No people, no faces, no brand marks.', 'Mrs. Hathersage opens the door.'],
  ['Watercolor-style scene of a building site at sunset, featuring a cement silo, a conveyor belt, and a fenced storage yard, labeled "Cement Silo", "Conveyor", and "Storage Yard". Warm oranges, soft purples, and muted greens. No vehicles with text.', 'Show Fatima Al-Zahiri sitting by the window, looking out.'],
  ['Process diagram of goods receipt: "Unloading", "Counting", "Quality Check", "Put-Away". Flat vector with rounded boxes, arrows left to right, mild blue-green palette. Include simple icons for pallet, clipboard, magnifier, and rack. No real product labels.', 'Priya Stone carries a box.'],
  ['A modern language classroom for a speaking course. Show desks arranged in a semicircle, a whiteboard and signs reading "Listening booth", "Pair talk" and "Word wall". Minimal line-and-fill style, mint green and cream colours. No faces, no brand names.', 'On the left, Will Carter reads a list.'],
]
const check = (value: string, by = checks, more: object = {}) => by.check({ ...ASKED, value, ...more })
const refusedOf = async (texts: readonly string[], by = checks): Promise<string[]> => {
  const refused: string[] = []
  for (const text of texts) if ((await check(`${text}.`, by)).verdict !== 'pass') refused.push(text)
  return refused
}

describe('words for a picture', () => {
  test('that name a person are refused, also in small letters and in capitals', async () => {
    expect(await refusedOf(AS_WRITTEN)).toEqual(AS_WRITTEN)
    expect(await refusedOf(OTHERWISE)).toEqual(OTHERWISE)
    // the usual look finds few of them: people do not write names like that
    const usual = await finder.find(OTHERWISE)
    expect(usual.filter((found) => found.some(({ kind }) => kind === 'name')).length).toBeLessThan(6)
    expect(await check(OTHERWISE[0]!)).toMatchObject({ verdict: 'refuse', found: [{ kind: 'name', rule: 'refuse' }] })
  })

  test('that name nobody go on as they are', async () => {
    expect(NOBODY).toHaveLength(50)
    expect(await refusedOf(NOBODY)).toEqual([])
    expect(await check(NOBODY[0]!)).toMatchObject({ verdict: 'pass', value: NOBODY[0]!, found: [] })
  })

  test('that describe a whole scene, with labels, a style and colours, name nobody by that, and one sentence with a name is enough', async () => {
    const asked = async (texts: readonly string[]) => (await Promise.all(texts.map(async (text) => ((await check(text)).verdict === 'pass' ? [] : [text])))).flat()
    expect(await asked(SCENES.map(([scene]) => scene))).toEqual([])
    const [behind, before] = [SCENES.map(([scene, somebody]) => `${scene} ${somebody}`), SCENES.map(([scene, somebody]) => `${somebody} ${scene}`)]
    expect(await asked(behind)).toEqual(behind)
    expect(await asked(before)).toEqual(before)
  })

  test('may hold a word that people are called too, also where nothing has a capital', async () => {
    const texts = ['a lily with a bee', 'an iris under glass', 'a robin on a branch, flat style, blue', 'a ruby between stones', 'ein kai mit booten, von oben', 'eine heide auf einem hügel', 'a pearl near water', 'a chip behind the gate']
    expect(await refusedOf(texts)).toEqual([])
  })

  test('are refused whatever the area says about names: the caller names the rule, not the settings', async () => {
    for (const rule of ['let_through', 'note', 'hide', 'ask', 'refuse'] as const) {
      const of = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ places: { to_model: { name: rule } } }), meanings: finder })
      expect([rule, (await check(AS_WRITTEN[0]!, of, { allowed: ['name'] })).verdict]).toEqual([rule, 'refuse'])
      // nothing else is looked at more sharply
      expect([rule, (await of.check({ ...ASKED, refuses: [], value: OTHERWISE[0]! })).verdict]).toEqual([rule, 'pass'])
    }
  })

  test('hold a word that some people are called: it is nobody, but an area that hides names keeps it from the model all the same', async () => {
    const word = 'Hands that hold a tablet'
    expect((await check(word)).verdict).toBe('pass')
    const hides = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ places: { to_model: { name: 'hide' } } }), meanings: finder })
    expect((await check(word, hides)).verdict).toBe('refuse')
    // a word that the area has named as readable is no person: it may be a firm
    const readable = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => parseContentPolicy({ readable: ['Ilka Brandtner'] }), meanings: finder })
    expect((await check(AS_WRITTEN[0]!, readable)).verdict).toBe('pass')
    // with a title it is somebody
    expect((await check('Mrs. Hands holds a tablet')).verdict).toBe('refuse')
  })

  test('are not sent while nobody can look for names', async () => {
    const away = createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY, meanings: { ...finder, find: () => Promise.reject(new MeaningsAway('stopped' as never)) } })
    await expect(check('A parcel', away)).rejects.toBeInstanceOf(MeaningsAway)
  })
})

describe('the other spelling', () => {
  test('has a capital at each word but the small ones, in the same places, when the text has none but at the beginning of its sentences', () => {
    expect(respelled('A box. on it sits anna.')).toBe('A Box. on it Sits Anna.')
    expect(respelled('EIN SCHILD FÜR OLGA')).toBe('ein Schild für Olga')
    expect(respelled('A label with OLGA BERG and ISO')).toBe('A label with Olga Berg and Iso')
  })

  test('is not there where people have written capitals, and where a letter becomes two', () => {
    expect([respelled('A box for Anna'), respelled('4711'), respelled(''), respelled('\u0149a b')]).toEqual([null, null, null, null])
  })
})
