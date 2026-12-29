/**
 * What stands in for the model that makes pictures while a package is tested, and where a recording is played: a drawing of four parcels that says nothing. No vendor is
 * asked, and it costs nothing. The same words give the same drawing, so a test ends the same each time.
 */
import { createHash } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'
import { markPicture } from './mark.ts'
import type { AsksForPictures, PictureModel, PictureModels, PicturesMade } from './models.ts'
import { DOTS, type PicturesAsked } from './vendors.ts'

const NAMED = { connection: 'made-up', model: 'made-up-pictures' }

export class MadeUpPictures implements PictureModels {
  async of(_asks: AsksForPictures): Promise<PictureModel> {
    return { ...NAMED, usdOfOne: '0', mostAtOnce: 4 }
  }

  async make(_asks: AsksForPictures, { words, size, number }: PicturesAsked, signal: AbortSignal): Promise<PicturesMade> {
    signal.throwIfAborted()
    const { width, height } = DOTS[size]
    const pictures = Array.from({ length: number }, (_, index) => markPicture(madeUpDrawing(width, height, `${words}\n${index}`), NAMED.model)!)
    return { kind: 'made', pictures, model: { ...NAMED, version: null }, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0' }
  }
}

/** Red, green and blue: the ground, the line, the shadow, and six of parcels. */
const COLOURS = [[250, 248, 244], [70, 78, 92], [226, 222, 214], [196, 148, 96], [168, 120, 72], [92, 140, 176], [112, 156, 112], [208, 120, 96], [216, 180, 88]] as const
const PARCELS = 6

/** A PNG with four parcels on a line, whose sizes and colours come from the words. It holds none of them. */
export function madeUpDrawing(width: number, height: number, words: string): Uint8Array {
  const chance = createHash('sha256').update(words).digest()
  // one byte for each dot, which names its colour: it packs to a few KB
  const row = width + 1
  const dots = Buffer.alloc(row * height)
  const box = (left: number, top: number, right: number, bottom: number, colour: number) => {
    for (let y = Math.max(0, Math.round(top)); y < Math.min(height, Math.round(bottom)); y++) dots.fill(colour, y * row + 1 + Math.max(0, Math.round(left)), y * row + 1 + Math.min(width, Math.round(right)))
  }
  const [ground, step] = [height * 0.72, width / 4]
  box(0, ground, width, ground + height * 0.02, 1)
  box(0, ground + height * 0.02, width, height, 2)
  for (let i = 0; i < 4; i++) {
    const [wide, high, colour] = [step * (0.45 + chance[i]! / 700), height * (0.16 + chance[i + 4]! / 900), 3 + (chance[i + 8]! % PARCELS)]
    const left = step * i + (step - wide) / 2
    box(left, ground - high, left + wide, ground, colour)
    // its tape
    box(left + wide * 0.42, ground - high, left + wide * 0.58, ground, 0)
    box(left, ground - high, left + wide, ground - high * 0.95, 1)
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 3, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('PLTE', Buffer.from(COLOURS.flat())), chunk('IDAT', deflateSync(dots)), chunk('IEND', Buffer.alloc(0))])
}

function chunk(name: string, data: Buffer): Buffer {
  const named = Buffer.concat([Buffer.from(name, 'latin1'), data])
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  check.writeUInt32BE(crc32(named))
  return Buffer.concat([length, named, check])
}
