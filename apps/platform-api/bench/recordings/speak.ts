/**
 * Makes a recording of two or more made-up people who talk about a made-up shop, and writes beside it who said what and when (SWI-3, #2273):
 * `measure.ts` compares it with what our speech models hear. The voices are free ones that somebody downloads, see README.md.
 *
 *   bun apps/platform-api/bench/recordings/speak.ts --voices <folder> --out <file.wav> [--minutes 30] [--seed 1] [--voice 10 --voice 30] [--text <lines.json>]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { Said } from './compare.ts'

const { values } = parseArgs({
  options: {
    voices: { type: 'string' },
    out: { type: 'string' },
    minutes: { type: 'string', default: '30' },
    seed: { type: 'string', default: '1' },
    voice: { type: 'string', multiple: true, default: ['10', '30'] },
    text: { type: 'string' },
    threads: { type: 'string', default: '1' },
  },
})
if (!values.voices || !values.out) throw new Error('usage: speak.ts --voices <folder> --out <file.wav> [--minutes 30]')
/** Of silence between two turns (s), and how many words these voices say in a minute. */
const BETWEEN = 0.45
const WORDS_A_MINUTE = 240

/** Turns of a talk that takes about so long. The same seed gives the same talk. */
function talk(minutes: number, seed: number, people: number): Array<Pick<Said, 'who' | 'text'>> {
  let state = seed
  const random = () => (state = (state * 1_103_515_245 + 12_345) & 0x7fff_ffff) / 0x8000_0000
  const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)]!
  const persons = ['the customer', 'the manager', 'the warehouse', 'the driver', 'our supplier', 'the accountant', 'the service desk', 'the new colleague', 'the shop in the station', 'the second shift']
  const things = ['the parcel', 'the invoice', 'the refund', 'the order', 'the voucher', 'the delivery note', 'the discount', 'the reminder', 'the contract', 'the price list', 'the credit note', 'the return label']
  const times = ['before noon', 'on the same day', 'within two weeks', 'at the end of the month', 'after the third reminder', 'every Monday morning', 'as soon as the payment arrives', 'before the holidays', 'in the first week of January', 'after closing time']
  const amounts = ['fifty', 'one hundred', 'two hundred', 'five hundred', 'one thousand', 'twenty', 'thirty', 'ninety']
  const [who, what, when] = [() => pick(persons), () => pick(things), () => pick(times)]
  const asks = [
    () => `What happens when ${who()} sends back ${what()} ${when()}?`,
    () => `Who checks ${what()} when ${who()} is on holiday?`,
    () => `Can ${who()} change ${what()} without asking anybody else?`,
    () => `How do we know that ${who()} has really received ${what()}?`,
    () => `Is there a limit for ${what()}, or does ${who()} decide alone?`,
    () => `And what do we write down when ${what()} is lost on the way?`,
    () => `Do we still need ${what()} on paper, or is the electronic one enough?`,
  ]
  const answers = [
    () => `Up to ${pick(amounts)} euros ${who()} decides, and above that amount two people have to agree.`,
    () => `In that case ${who()} calls first, and ${what()} is sent again ${when()}.`,
    () => `We tried that last year, and ${who()} was not happy, because ${what()} came too late.`,
    () => `The rule is simple. Without a signature ${what()} stays open, and nobody may close it.`,
    () => `That depends on the country. For customers outside of Europe ${what()} is checked ${when()}.`,
    () => `I would rather ask ${who()}, since they have worked with ${what()} for many years.`,
    () => `No, that was only an exception for one large customer, and it ended ${when()}.`,
    () => `Yes, and we keep a copy of ${what()} for ten years, because the law wants it.`,
  ]
  const more = [
    () => 'That is good to know, thank you.',
    () => 'I will write that down as a decision for today.',
    () => 'Then let us talk about the next point on the list.',
    () => `Please remind me about ${what()} ${when()}.`,
    () => 'Everybody around the table agrees with that, as far as I can see.',
    () => `Could you send me an example of ${what()} after the meeting?`,
    () => `We should also tell ${who()}, because they will ask about it anyway.`,
  ]
  const turns: Array<Pick<Said, 'who' | 'text'>> = []
  let words = 0
  const say = (...sentences: string[]) => {
    const text = sentences.join(' ')
    turns.push({ who: turns.length % people, text })
    words += text.split(' ').length
  }
  say('Good morning, and welcome to our meeting about returns and refunds.')
  while (words < minutes * WORDS_A_MINUTE) {
    say(pick(asks)(), ...(random() < 0.3 ? [pick(more)()] : []))
    say(pick(answers)(), ...(random() < 0.5 ? [pick(answers)()] : []))
    if (random() < 0.4) say(pick(more)())
  }
  return turns
}

const sherpa = await import('sherpa-onnx-node')
const file = (name: string) => join(values.voices!, name)
const lexicon = existsSync(file('lexicon.txt')) ? file('lexicon.txt') : ''
const voices = new sherpa.OfflineTts({ model: { vits: { model: file('model.onnx'), lexicon, tokens: file('tokens.txt') }, numThreads: Number(values.threads), provider: 'cpu' }, maxNumSentences: 1 })
const turns = values.text ? ((await Bun.file(values.text).json()) as Array<Pick<Said, 'who' | 'text'>>) : talk(Number(values.minutes), Number(values.seed), values.voice.length)
if (lexicon) {
  const known = new Set(readFileSync(lexicon, 'utf8').split('\n').map((line) => line.split(' ')[0]))
  const unknown = turns.flatMap((t) => t.text.toLowerCase().match(/[a-z']+/g) ?? []).filter((word) => !known.has(word))
  if (unknown.length > 0) throw new Error(`the voices leave out words that they do not know: ${[...new Set(unknown)].join(', ')}`)
}

const rate = voices.sampleRate
const said: Said[] = []
const pieces: Float32Array[] = []
let at = 0
for (const { who, text } of turns) {
  const { samples } = voices.generate({ text, sid: Number(values.voice[who]), speed: 1, enableExternalBuffer: false })
  said.push({ who, text, start: at / rate, end: (at + samples.length) / rate })
  pieces.push(samples)
  at += samples.length + Math.round(rate * BETWEEN)
}

const HEADER = 44
const wave = Buffer.alloc(HEADER + at * 2)
wave.write('RIFF', 0)
wave.writeUInt32LE(wave.length - 8, 4)
wave.write('WAVEfmt ', 8)
wave.writeUInt32LE(16, 16)
wave.writeUInt16LE(1, 20)
wave.writeUInt16LE(1, 22)
wave.writeUInt32LE(rate, 24)
wave.writeUInt32LE(rate * 2, 28)
wave.writeUInt16LE(2, 32)
wave.writeUInt16LE(16, 34)
wave.write('data', 36)
wave.writeUInt32LE(at * 2, 40)
for (const [i, samples] of pieces.entries()) {
  const from = HEADER + Math.round(said[i]!.start * rate) * 2
  for (let s = 0; s < samples.length; s++) wave.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[s]! * 0.8)) * 32_767), from + s * 2)
}
await Bun.write(values.out, wave)
await Bun.write(`${values.out}.said.json`, JSON.stringify(said))
console.log(`${values.out}: ${(at / rate / 60).toFixed(1)} minutes, ${said.length} turns, ${said.reduce((sum, s) => sum + s.text.split(' ').length, 0)} words`)
