/**
 * 40 questions in other words than the entries have, in German and English, with the real model where its files are on this machine (`bun run
 * models:fetch`; the nightly run brings them): an agent finds what it needs, and nothing of another customer (#2081). The questions were written
 * before any search was run on them.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { systemClock } from '../../clock/index.ts'
import { createContentChecks, parseContentPolicy, storedHiddenValues } from '../../content-checks/index.ts'
import type { RunScope } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { modelHere, QuestionVectors } from '../../search/index.ts'
import { fillMemory, MemoryReader, MemorySearch, StoredAgentMemory } from '../index.ts'

/** What agents have kept about ten customers. The first four of each are asked for. */
const KEPT: Record<string, string[]> = {
  'C-1': ['Parcels go to the back door, because nobody hears the bell at the front.', 'Wants a call and no email when something is late.', 'The company moved from Hamburg to Bremen in March.', 'Pays each bill after the second reminder.', 'Ordered 40 office chairs in February.', 'The contact is the head of purchasing.'],
  'C-2': ['Hat eine Allergie gegen Nüsse.', 'Der Zähler steht im Keller, der Schlüssel liegt beim Hausmeister.', 'Möchte Briefe in großer Schrift.', 'Hat den Vertrag wegen des Preises gekündigt und ist nach einem Rabatt geblieben.', 'Wohnt im dritten Stock ohne Aufzug.', 'Ist nur nachmittags erreichbar.'],
  'C-3': ['The dishwasher breaks down each time the water is switched off in the street.', 'Speaks Spanish with us, her daughter translates.', 'Gave power of attorney to her son.', 'Was charged twice in June and got the money back.', 'Bought the extended guarantee.', 'Has a dog that does not like technicians.'],
  'C-4': ['Rechnungen brauchen immer eine Bestellnummer, sonst zahlt die Buchhaltung nicht.', 'Die Rampe ist nur bis 14 Uhr besetzt.', 'Alle Lieferscheine müssen auf Papier dabei sein.', 'Der Einkauf entscheidet erst nach der Messe im Herbst.', 'Hat drei Standorte in Sachsen.', 'Bekommt 3 Prozent Skonto.'],
  'C-5': ['Never replace the pump without asking the plant manager first.', 'The machine hall is closed for two weeks in August.', 'Their technicians may only work with a second person beside them.', 'The old model stays until the audit is over.', 'Uses the portal and not the telephone.', 'Has a framework contract until 2028.'],
  'C-6': ['Reist mit einem Rollstuhl und braucht eine Kabine ohne Stufen.', 'Fliegt lieber morgens.', 'Sein Ausweis läuft im Mai ab.', 'Will neben seiner Frau sitzen.', 'Isst kein Fleisch.', 'Sammelt Punkte bei uns.'],
  'C-7': ['The account was locked after somebody tried to guess the password.', 'Lost the card in Lisbon and got a new one.', 'Saves for a house and wants to buy next year.', 'Complained that the branch has no parking.', 'Is a student until the end of the year.', 'Prefers the app.'],
  'C-8': ['Das Dach wurde nach dem Sturm im Januar neu gedeckt.', 'Vermietet die obere Wohnung.', 'Die Heizung ist von 1994 und soll ersetzt werden.', 'Hat einen Hund, der schon einmal jemanden gebissen hat.', 'Der Garten grenzt an einen Bach.', 'Zahlt im Quartal.'],
  'C-9': ['The driver has to report at the gate with a photo identity document.', 'Goods with a temperature above 8 degrees are sent back.', 'Damage must be reported within 24 hours, with pictures.', 'Pallets are swapped and not paid for.', 'Opens at 6 in the morning.', 'Has 12 warehouses.'],
  'C-10': ['Ihre Tochter ist seit April mitversichert.', 'Trägt eine Brille und bekommt alle zwei Jahre eine neue.', 'Nimmt an dem Programm für Menschen mit Diabetes teil.', 'War im Winter sechs Wochen im Krankenhaus.', 'Hat den Hausarzt gewechselt.', 'Möchte alles über das Postfach.'],
}
/** Whom it is about, what is asked, and which entry answers it, counted from 0. */
const ASKED: Array<[who: string, question: string, entry: number]> = [
  ['C-1', 'where to leave the package', 0], ['C-1', 'how to tell them about a delay', 1], ['C-1', 'new address', 2], ['C-1', 'Zahlungsmoral', 3],
  ['C-2', 'Unverträglichkeiten beim Essen', 0], ['C-2', 'how to read the electricity meter', 1], ['C-2', 'sieht schlecht', 2], ['C-2', 'wollte schon einmal weg von uns', 3],
  ['C-3', 'why does the appliance fail', 0], ['C-3', 'which language', 1], ['C-3', 'who else may sign for her', 2], ['C-3', 'doppelte Abbuchung', 3],
  ['C-4', 'warum bleibt das Geld aus', 0], ['C-4', 'latest time to unload a truck', 1], ['C-4', 'welche Dokumente gehören zur Ware', 2], ['C-4', 'when will they make up their mind about buying', 3],
  ['C-5', 'who has to approve a spare part', 0], ['C-5', 'Betriebsferien', 1], ['C-5', 'safety rule for people on site', 2], ['C-5', 'when can the new version be installed', 3],
  ['C-6', 'Barrierefreiheit', 0], ['C-6', 'preferred time of departure', 1], ['C-6', 'Reisedokumente gültig', 2], ['C-6', 'seat wishes', 3],
  ['C-7', 'attack on the login', 0], ['C-7', 'verlorene Kreditkarte', 1], ['C-7', 'interested in a mortgage', 2], ['C-7', 'what was he unhappy about', 3],
  ['C-8', 'Unwetterschaden', 0], ['C-8', 'are there tenants', 1], ['C-8', 'age of the boiler', 2], ['C-8', 'gefährliches Tier', 3],
  ['C-9', 'what must the trucker bring along', 0], ['C-9', 'Kühlkette', 1], ['C-9', 'deadline for claims about broken items', 2], ['C-9', 'Tausch von Ladungsträgern', 3],
  ['C-10', 'family members on the policy', 0], ['C-10', 'Sehhilfe', 1], ['C-10', 'chronic illness', 2], ['C-10', 'stationärer Aufenthalt', 3],
]

const folder = process.env.KNOWLEDGE_EMBED_MODEL_DIR || devModelDir()
const there = hasModelFiles(folder)
if (!there) console.log(`[other words] the model is not in ${folder}: skipping (bun run models:fetch)`)
let w: RecordWorld
let model: ReturnType<typeof modelHere>
let memory: StoredAgentMemory
let search: MemorySearch
let scope: RunScope

beforeAll(async () => {
  if (!there) return
  w = await recordWorld()
  scope = await w.newRun()
  model = modelHere({ folder, processes: 1 })
  const { store } = w.t
  search = new MemorySearch({ store, clock: systemClock, modelOf: () => model, isOn: () => true, questions: new QuestionVectors({ clock: systemClock, forVendor: async (_area, what) => what, withinMs: 60_000 }), hasPgvector: async () => false })
  const options = { store, clock: systemClock, content: createContentChecks({ values: storedHiddenValues({ store, keys: w.keys }), policyOf: () => parseContentPolicy(undefined) }), keys: w.keys, search }
  memory = new StoredAgentMemory(options)
  for (const [value, texts] of [...Object.entries(KEPT), [LONG_KNOWN, Object.values(KEPT).flat()] as const]) await fillMemory(options, 'finance', texts.map((text) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer_id', value }, text, keepMs: 86_400_000 })))
  await new MemoryReader({ store, clock: systemClock, areas: () => ['finance'], modelOf: () => model, isStopped: async () => false, isPaused: () => false, forVendor: async (_area, text) => text, onAway() {}, onError() {} }).round('finance', new AbortController().signal)
}, 300_000)
afterAll(async () => {
  await model?.close()
  await w?.drop()
})

/** One customer of whom all of it is remembered, so that an agent does not get everything. */
const LONG_KNOWN = 'C-all'
const placeOf = (value: string) => ({ scope, package: 'refunds', agent: 'helper', about: { field: 'customer_id', value } })

test.skipIf(!there)('an agent finds the entry for at least 36 of 40 questions in other words, and none of another customer', async () => {
  expect(ASKED).toHaveLength(40)
  const missed: string[] = []
  let [first, amongMany, byWords] = [0, 0, 0]
  for (const [value, question, entry] of ASKED) {
    const right = KEPT[value]![entry]!
    const { entries, how } = await memory.recall(placeOf(value), question)
    expect(how!.without).toBeNull()
    expect(entries.map(({ text }) => text).sort()).toEqual([...KEPT[value]!].sort())
    const at = entries.findIndex(({ text }) => text === right)
    if (at > 2) missed.push(`${value} "${question}": place ${at + 1}`)
    if (at === 0) first++
    if (how!.found.words + how!.found.both > 0) byWords++
    const many = await memory.recall(placeOf(LONG_KNOWN), question)
    expect(many).toMatchObject({ all: 60, entries: { length: 20 } })
    if (many.entries.some(({ text }) => text === right)) amongMany++
  }
  console.log(`[other words] ${40 - missed.length} of 40 among the first three, ${first} at the first place, ${amongMany} among the 20 that an agent gets of 60, ${byWords} with a word in common; missed: ${missed.join('; ') || 'none'}`)
  expect(40 - missed.length).toBeGreaterThanOrEqual(36)
  expect(amongMany).toBeGreaterThanOrEqual(36)
}, 120_000)

test.skipIf(!there)('a person who searches in all memories finds at least 36 of them', async () => {
  let [found, high] = [0, 0]
  for (const [value, question, entry] of ASKED) {
    const { entries } = await search.inArea('finance', { package: null, agent: null, text: question, limit: 40 })
    const at = entries.findIndex(({ text, subject }) => text === KEPT[value]![entry] && subject === value)
    if (at >= 0) found++
    if (at >= 0 && at < 10) high++
  }
  console.log(`[other words] a person finds ${found} of 40, ${high} among the first ten of ${2 * Object.values(KEPT).flat().length}`)
  expect(found).toBeGreaterThanOrEqual(36)
}, 120_000)
