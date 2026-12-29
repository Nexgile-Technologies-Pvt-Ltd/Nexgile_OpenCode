/**
 * Lets models of vendors draft questions about real texts, and says how much a drafted answer helps the search (KBS-5): 24 guides of this repository in English, and
 * six rules of a made-up company in German. The model for the meaning is the one on this machine (`bun run models:fetch`). It costs money: about 60 calls with
 * up to a thousand tokens each.
 *
 *     TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/knowledge-bases/__tests__/real-models.ts models.yaml [questions]
 *
 * What stands in the file: ../../models/__tests__/asked-models.ts. It prints each question with the words that it was drafted from. Read them: whether a question is
 * one that people ask, only a person can say.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { devModelDir, hasModelFiles } from '@nexgile/text-vectors/model'
import { askedModels } from '../../models/__tests__/asked-models.ts'
import { modelHere } from '../../search/index.ts'
import { Drafts } from '../drafts.ts'
import { ADA, AREA, basesWorld, EDDIE, RULES } from './world.ts'

const [file, wanted = '20'] = process.argv.slice(2)
const folder = devModelDir()
if (!file || !hasModelFiles(folder)) {
  console.error('bun packages/agent-runtime/src/knowledge-bases/__tests__/real-models.ts <file with connections and models> [questions], after "bun run models:fetch"')
  process.exit(2)
}

const GERMAN: Record<string, string> = {
  reisen: '# Reisen\n\nWer für die Firma reist, bucht die Bahn in der zweiten Klasse. Ab vier Stunden Fahrt darf es die erste Klasse sein. Ein Flug braucht vorher die Zusage der Leitung, auch wenn er billiger ist als die Bahn.\n\nFür eine Übernachtung zahlt die Firma bis zu 120 Euro, in Zürich und Genf bis zu 190 Euro. Belege kommen innerhalb von 30 Tagen nach der Rückkehr in die Buchhaltung. Danach wird nichts mehr erstattet.',
  geraete: '# Geräte\n\nEin Laptop wird nach vier Jahren ersetzt. Geht er vorher kaputt, bringt man ihn in Raum 2.14 und bekommt am selben Tag ein Leihgerät. Ein verlorenes Telefon meldet man sofort, auch nachts, damit es gesperrt werden kann.\n\nWer die Firma verlässt, gibt alle Geräte am letzten Arbeitstag zurück. Ein altes Gerät kann man für 50 Euro kaufen, nachdem die Technik es gelöscht hat.',
  urlaub: '# Urlaub\n\nJeder hat 30 Tage im Jahr. Tage, die übrig bleiben, verfallen am 31. März des nächsten Jahres. Mehr als drei Wochen am Stück gehen nur, wenn das Team schriftlich zugestimmt hat.\n\nWer im Urlaub krank wird und das mit einem Attest belegt, bekommt die Tage gutgeschrieben. Zwischen Weihnachten und Neujahr ist das Büro geschlossen, dafür werden zwei Tage abgezogen.',
  lager: '# Lager\n\nWare wird bis 14 Uhr angenommen. Danach bleibt der Lastwagen bis zum nächsten Morgen auf Platz 7 stehen. Paletten mit beschädigter Folie nimmt die Schichtleitung nur mit einem Foto und einer Unterschrift des Fahrers an.\n\nGefahrgut steht allein in Halle C. Dort darf niemand allein arbeiten, und das Tor bleibt offen, solange jemand in der Halle ist.',
  rabatte: '# Rabatte\n\nDer Verkauf gibt bis zu 8 Prozent Nachlass, ohne jemanden zu fragen. Bis 15 Prozent entscheidet die Teamleitung, darüber die Geschäftsführung. Für Kunden, die zwei Rechnungen nicht bezahlt haben, gibt es keinen Nachlass.\n\nEin Nachlass gilt für einen Auftrag und nicht für die nächsten. Wer ihn verspricht, schreibt ihn am selben Tag in den Auftrag.',
  besuch: '# Besuch\n\nBesucher melden sich am Empfang an und bekommen eine Karte, die nur an diesem Tag gilt. Sie werden abgeholt und gehen nicht allein durch das Haus. Fotos sind in der Fertigung verboten.\n\nHandwerker brauchen zusätzlich eine Einweisung, die zwölf Monate gilt. Ohne sie wartet man, bis jemand vom Arbeitsschutz Zeit hat.',
}
const guides = join(import.meta.dir, '../../../../../docs/agents')
/** The same ones each time, from all over the alphabet. */
const names = readdirSync(guides).filter((name) => name.endsWith('.md')).sort()
const chosen = Array.from({ length: 24 }, (_, at) => names[Math.floor((at * names.length) / 24)]!)
const documents = { ...GERMAN, ...Object.fromEntries(chosen.map((name) => [name.replace('.md', ''), readFileSync(join(guides, name), 'utf8').slice(0, 12_000)])) }

const signal = new AbortController().signal
for (const { name, client, used } of askedModels(file)) {
  const model = modelHere({ folder, processes: 2 })
  const w = await basesWorld({ models: { of: () => ({ model, uses: {} }), again: () => null, by: () => null } as unknown as NonNullable<Parameters<typeof basesWorld>[0]>['models'] & object })
  try {
    const base = 'guides'
    await w.bases.make(AREA, ADA, { id: base, ...RULES })
    await w.bases.change(AREA, EDDIE, base, { put: Object.entries(documents).map(([key, text]) => ({ key, text })) })
    await w.read()
    await w.indexer.round(AREA, signal)
    await w.read()
    const drafts = new Drafts({ store: w.t.store, clock: w.clock, models: client, roleOf: () => 'main', labelsOf: async () => [], allowed: async (_area, text) => text, onWithout: (_area, _base, why, details) => console.error(`no draft: ${why} ${details}`) })
    const measurer = w.measurer({ drafts, search: w.search })
    await w.questions.draft(AREA, EDDIE, base, Number(wanted))
    await measurer.draftAll(AREA, signal)
    const { questions, drafting } = await w.questions.list(AREA, EDDIE, base, { state: 'draft', limit: 100 })
    if (questions.length === 0) throw new Error(`Nothing was drafted: ${JSON.stringify(drafting)} ${JSON.stringify(await w.bases.get(AREA, EDDIE, base))}`)
    console.log(`\n## ${name}\n\n${questions.length} questions were drafted:\n`)
    for (const { question, marks } of questions) console.log(`- ${question}\n  ${marks[0]?.place}: ${(marks[0]?.passage ?? '').replace(/\s+/g, ' ').slice(0, 400)}`)
    for (const { id } of questions) await w.questions.set(AREA, EDDIE, base, id, { isGood: true })
    await w.measurements.compare(AREA, EDDIE, base, { draft: true })
    await w.measurements.start(AREA, EDDIE, base)
    await measurer.measureAll(AREA, signal)
    const { newest } = await w.measurements.now(AREA, EDDIE, base)
    console.log(`\n${JSON.stringify(newest)}`)
    console.log(`\n${used.calls} calls, ${used.input} tokens in and ${used.output} out, ${used.costUsd.toFixed(4)} US dollars.`)
  } finally {
    await w.drop()
    await model.close()
  }
}
process.exit(0)
