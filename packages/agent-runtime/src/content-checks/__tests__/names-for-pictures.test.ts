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
  test('has a capital at each word, in the same places, when the text has none but at the beginning of its sentences', () => {
    expect(respelled('A box. on it sits anna.')).toBe('A Box. On It Sits Anna.')
    expect(respelled('EIN SCHILD FÜR OLGA')).toBe('Ein Schild Für Olga')
    expect(respelled('A label with OLGA BERG and ISO')).toBe('A label with Olga Berg and Iso')
  })

  test('is not there where people have written capitals, and where a letter becomes two', () => {
    expect([respelled('A box for Anna'), respelled('4711'), respelled(''), respelled('\u0149a b')]).toEqual([null, null, null, null])
  })
})
