/**
 * Measures how well a model finds the rules of the ten made-up procedures (ONT-4, docs/agents/drafts-from-documents.md#measured). It lies
 * here, because only this app opens the models of a customer's settings.
 *
 *     bun run apps/agent-runtime/scripts/measure-documents.ts --models models.yaml --area finance            what it would cost
 *     bun run apps/agent-runtime/scripts/measure-documents.ts --models models.yaml --area finance --yes      the run, about 20 questions
 *     … --only refunds,suppliers   some of the procedures        --out <folder>   where the report and the drafts are written
 *
 * The exit code is 0 when all targets are met, 1 when one is missed or the run broke off, and 2 for a wrong call.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { estimateMeasured, measureDocuments, metAll, PROCEDURES, sayMeasured } from '@nexgile/agent-ontology/bench'
import type { DocumentProgress } from '@nexgile/agent-ontology/from-documents'
import { DraftModelFailed } from '@nexgile/agent-runtime/sql-reader'
import { WrongCall, writeWhole } from '../src/draft-map-file.ts'
import { BOTH_NEEDED, openModel, sayCost } from '../src/draft-map-model.ts'

const USAGE = 'Usage: measure-documents.ts --models <file> --area <id> [--only <procedure>,...] [--out <folder>] [--yes]'

async function measure(args: string[]): Promise<number> {
  let values
  try {
    values = parseArgs({ args, options: { models: { type: 'string' }, area: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' }, yes: { type: 'boolean' } } }).values
  } catch {
    throw new WrongCall(USAGE)
  }
  const { models, area, only, out = 'measured-documents' } = values
  if (models === undefined && area === undefined) throw new WrongCall(USAGE)
  if (models === undefined || area === undefined) throw new WrongCall(BOTH_NEEDED)
  const names = only?.split(',').map((one) => one.trim())
  const unknown = names?.find((name) => !PROCEDURES.some((one) => one.name === name))
  if (unknown !== undefined) throw new WrongCall(`There is no procedure "${unknown}". These are: ${PROCEDURES.map(({ name }) => name).join(', ')}.`)
  const procedures = PROCEDURES.filter(({ name }) => names === undefined || names.includes(name))

  const { model, name, price } = await openModel(models, area, process.env)
  console.log(sayCost(name, estimateMeasured(procedures, price)))
  if (!values.yes) { console.log('Nothing was sent. Add --yes to start.'); return 0 }

  mkdirSync(out, { recursive: true })
  const kept = (procedure: string) => join(out, `${procedure}.answers.json`)
  const day = new Date().toISOString()
  const measured = await measureDocuments({
    procedures,
    model,
    price,
    readAt: day,
    progressOf: (procedure) => (existsSync(kept(procedure)) ? (JSON.parse(readFileSync(kept(procedure), 'utf8')) as DocumentProgress) : undefined),
    save: (procedure, progress) => writeWhole(kept(procedure), JSON.stringify(progress)),
    report: ({ name: done, count: { rules, drafts }, seconds }) => console.log(`${done}: ${rules.found} of ${rules.right} rules, ${drafts.wrong.length} wrong, ${seconds} seconds`),
  })
  const report = sayMeasured(measured, day.slice(0, 10))
  writeWhole(join(out, 'report.md'), `${report}\n`)
  writeWhole(join(out, 'drafts.json'), `${JSON.stringify(measured.procedures.map(({ name: one, count, drafts }) => ({ name: one, count, finds: drafts.finds })), null, 2)}\n`)
  console.log(`\n${report}\n\nWritten: ${join(out, 'report.md')} and drafts.json. The answers of the model are kept there too, so the same call costs nothing the second time. Name another folder for a new run.`)
  return metAll(measured) ? 0 : 1
}

try {
  process.exitCode = await measure(process.argv.slice(2))
} catch (error) {
  if (!(error instanceof WrongCall) && !(error instanceof DraftModelFailed)) throw error
  console.error(error instanceof WrongCall ? error.message : `${error.message} (${error.code}). What was answered is kept: the same call goes on from there.`)
  process.exitCode = error instanceof WrongCall ? 2 : 1
}
