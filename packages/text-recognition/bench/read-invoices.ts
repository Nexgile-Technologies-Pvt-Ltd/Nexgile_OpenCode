/**
 * How well 40 made-up invoices are read (#2023). `python3 src/__tests__/fixtures/make-pictures.py <folder>` writes them, and this script prints what
 * was read and how long it took:
 *
 *   bun packages/text-recognition/bench/read-invoices.ts <folder> [part of a file name …]
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fieldsOf, type Invoice, textOf, wrongWords } from '../src/__tests__/invoices.ts'
import { greyOf, openPageReader } from '../src/index.ts'

const [folder, ...only] = process.argv.slice(2)
if (!folder) throw new Error('usage: bun read-invoices.ts <folder> [part of a file name …]')
const invoices = (JSON.parse(readFileSync(join(folder, 'invoices.json'), 'utf8')) as Invoice[]).filter(({ file }) => only.length === 0 || only.some((part) => file.includes(part)))
const reader = await openPageReader(['eng', 'deu'], null)
const [times, fields, sureAndWrong]: [number[], { right: number; sure: number; wrongButSure: number }, string[]] = [[], { right: 0, sure: 0, wrongButSure: 0 }, []]
let [whole, rows, rowsRight, ibans] = [0, 0, 0, 0]
for (const invoice of invoices) {
  const start = performance.now()
  const page = reader.read(await greyOf(readFileSync(join(folder, invoice.file))))
  times.push(performance.now() - start)
  const read = fieldsOf(page, invoice)
  if (read.every(({ isRight }) => isRight)) whole++
  for (const { name, wanted, read: said, isRight, isSure } of read) {
    if (isRight) fields.right++
    if (isRight && isSure) fields.sure++
    if (!isRight && isSure) fields.wrongButSure++
    if (!isRight) console.log(`${invoice.file}: ${name} is "${wanted}", read "${said}"${isSure ? ', and sure' : ''}`)
  }
  const text = textOf(page)
  rows += invoice.rows.length
  rowsRight += invoice.rows.filter((row) => text.split('\n').includes(row.join(' | '))).length
  if (text.includes(invoice.iban)) ibans++
  sureAndWrong.push(...wrongWords(page, invoice).filter(({ isSure }) => isSure).map(({ text: word }) => `${invoice.file} "${word}"`))
}
times.sort((a, b) => a - b)
console.log(`${whole} of ${invoices.length} invoices whole; fields right ${fields.right} of ${invoices.length * 3}, right and sure ${fields.sure}, wrong but sure ${fields.wrongButSure}`)
console.log(`rows of the tables ${rowsRight} of ${rows}, account numbers ${ibans} of ${invoices.length}; milliseconds a page: median ${Math.round(times[times.length >> 1]!)}, longest ${Math.round(times.at(-1)!)}; memory ${Math.round(process.memoryUsage.rss() / 1e6)} MB`)
console.log(`words that are wrong but sure: ${sureAndWrong.join(', ') || 'none'}`)
