/** The post room stamps "received" on an invoice as the hand comes down: a frame with lines in it, a little askew. The page lies as its text lies. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { greyOf, openPageReader, type Grey } from '../index.ts'
import { angleOf, evenLight } from '../straighten.ts'
import { fieldsOf, type Invoice, textOf } from './invoices.ts'

const FIXTURES = join(import.meta.dir, 'fixtures')
const invoice = (JSON.parse(readFileSync(join(FIXTURES, 'invoices.json'), 'utf8')) as Invoice[]).find(({ file }) => file === 'scan-06.webp')!
const LINE = 8

/** The same picture with the frame of a stamp on it, from its middle, and two lines in the frame. */
function stamped({ data, width, height }: Grey, degrees: number, [x0, y0]: [number, number], [w, h] = [840, 400]): Grey {
  const out = new Uint8Array(data)
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)]
  const isInk = (x: number, y: number): boolean => Math.abs(x) < w / 2 && Math.abs(y) < h / 2 && (Math.abs(x) > w / 2 - LINE || [-h / 2 + LINE / 2, -h / 6, h / 6, h / 2 - LINE / 2].some((line) => Math.abs(y - line) < LINE / 2))
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (isInk((x - x0) * cos + (y - y0) * sin, (y - y0) * cos - (x - x0) * sin)) out[y * width + x] = Math.min(data[y * width + x]!, 90)
    }
  }
  return { data: out, width, height }
}

test('the angle of a page is that of its text, wherever a stamp stands on it and however it lies', async () => {
  const page = await greyOf(readFileSync(join(FIXTURES, invoice.file)))
  const places: [number, number][] = [[1100, 330], [1100, 1300], [827, 1700], [500, 1900]]
  const wrong: string[] = []
  for (const place of places) {
    for (const degrees of [-14, -6, -3, 3, 9]) {
      const angle = angleOf(evenLight(stamped(page, degrees, place)))
      if (Math.abs(angle - invoice.angle) > 0.3) wrong.push(`the stamp at ${place.join(', ')}, askew by ${degrees}: ${angle.toFixed(1)}`)
    }
  }
  expect(wrong).toEqual([])
}, 30_000)

test('an invoice with a stamp on it is read like the one without', async () => {
  const reader = await openPageReader(['eng', 'deu'], null)
  const page = reader.read(stamped(await greyOf(readFileSync(join(FIXTURES, invoice.file))), -7, [1100, 330]))
  expect(Math.abs(((page.angle - invoice.angle + 540) % 360) - 180)).toBeLessThan(0.3)
  expect(fieldsOf(page, invoice).filter(({ isRight }) => !isRight)).toEqual([])
  expect(invoice.rows.filter((row) => !textOf(page).includes(row.join(' | ')))).toEqual([])
}, 60_000)
