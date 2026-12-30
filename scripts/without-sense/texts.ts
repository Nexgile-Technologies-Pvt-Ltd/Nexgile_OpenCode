/** Reads the open texts that `get.sh` has loaded, and says which of them are kept back for the test. */
import { hashOf } from '../../packages/agent-runtime/src/content-checks/meaning/known-words.ts'

export interface Real {
  text: string
  /** The language as two or three letters; `place`: a name of a place. */
  of: string
}

/** One in twenty is never learned from: the test takes its real sentences out of these. */
export const isKeptBack = (text: string): boolean => hashOf(text.toLowerCase()) % 20 === 0

/** Languages of which the model learns nothing. They show how it takes one that it has never seen. */
export const NEVER_SEEN = ['af', 'jv', 'sq', 'tl', 'az', 'ms'] as const

const run = (...command: string[]): string => {
  const { stdout, exitCode, stderr } = Bun.spawnSync(command, { maxBuffer: 1 << 30 })
  if (exitCode !== 0) throw new Error(`${command.join(' ')}: ${stderr.toString()}`)
  return stdout.toString()
}

/** At most `most` of them, spread over the whole list. */
function some<T>(all: readonly T[], most: number): T[] {
  if (all.length <= most) return [...all]
  const step = all.length / most
  return Array.from({ length: most }, (_, i) => all[Math.floor(i * step)]!)
}

const TATOEBA = ['ara', 'bul', 'cat', 'ces', 'cmn', 'cym', 'dan', 'deu', 'ell', 'eng', 'est', 'fin', 'fra', 'gle', 'heb', 'hin', 'hrv', 'hun', 'ind', 'isl', 'ita', 'jpn', 'kor', 'lit', 'nld', 'nob', 'pes', 'pol', 'por', 'ron', 'rus', 'slk', 'slv', 'spa', 'srp', 'swe', 'tha', 'tur', 'ukr', 'vie']

/** Where each sign is a word of its own, two signs beside each other say more than the signs, and there are many more of such pairs: it learns so many times as many sentences. */
const MORE: Readonly<Record<string, number>> = { cmn: 8, jpn: 5, kor: 3, tha: 3 }

export async function readTexts(folder: string, most: number): Promise<Real[]> {
  // it takes half a minute to unpack them all
  const unpacked = Bun.file(`${folder}/unpacked-${most}-more.json`)
  if (await unpacked.exists()) return (await unpacked.json()) as Real[]
  const out: Real[] = []
  for (const of of TATOEBA) {
    const lines = run('bzcat', `${folder}/${of}.tsv.bz2`).split('\n')
    for (const line of some(lines, most * (MORE[of] ?? 1))) {
      const text = line.split('\t')[2]
      if (text) out.push({ text, of })
    }
  }
  const massive = run('tar', 'xzOf', `${folder}/massive.tar.gz`, '--wildcards', '1.1/data/*.jsonl')
  // the last line of each file has no end
  const lines = massive.replaceAll('}{"id"', '}\n{"id"').split('\n').filter(Boolean)
  for (const line of some(lines, most * 12)) {
    const { locale, utt } = JSON.parse(line) as { locale: string; utt: string }
    out.push({ text: utt, of: locale.slice(0, 2) })
  }
  const clinc = (await Bun.file(`${folder}/clinc.json`).json()) as Record<string, Array<[string, string]>>
  for (const list of Object.values(clinc)) for (const [text] of list) out.push({ text, of: 'eng' })
  for (const line of (await Bun.file(`${folder}/banking.csv`).text()).split('\n').slice(1)) {
    const text = line.replace(/,[a-zA-Z_?]+\r?$/, '').replaceAll(/^"|"$/g, '')
    if (text) out.push({ text, of: 'eng' })
  }
  await Bun.write(unpacked, JSON.stringify(out))
  return out
}

const isWritten = (name: string): boolean => name.length > 1 && !/^[a-z]/.test(name) && !/^[A-Z]{2,5}$/.test(name)

/** Names of places in the whole world, and in Great Britain. */
export function readPlaces(folder: string, most: number): Real[] {
  const names = (file: string, of: string[]) => run('unzip', '-p', `${folder}/${file}`, ...of).split('\n').map((line) => line.split('\t'))
  const world = names('cities.zip', ['cities15000.txt']).flatMap(([, name, , others]) => (name ? [name, ...(others ?? '').split(',').slice(0, 12)] : []))
  const inBritain = names('GB.zip', ['GB.txt'])
  const britain = inBritain.flatMap(([, name]) => name ?? [])
  // those of Wales once more: they have the longest rows of letters that others call consonants
  const wales = inBritain.flatMap(([, name, , , , , , , , , part]) => (name && part === 'WLS' ? [name] : []))
  // no codes of airports, and no names that were written letter by letter out of another writing system without its vowels
  return [...some(world.filter(isWritten), most), ...some(britain.filter(isWritten), most), ...wales, ...wales, ...wales].map((text) => ({ text, of: 'place' }))
}

/** `short-words.txt`: a list of words, with comments. */
export async function readShortWords(): Promise<Real[]> {
  const text = await Bun.file(new URL('./short-words.txt', import.meta.url)).text()
  return text.split('\n').filter((line) => !line.startsWith('#')).flatMap((line) => line.split(' ').filter(Boolean)).map((word) => ({ text: word, of: 'short' }))
}
