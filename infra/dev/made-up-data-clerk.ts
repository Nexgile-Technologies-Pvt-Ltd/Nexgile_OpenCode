/**
 * A made-up agent that repairs a delivery of files on a workbench: the "data-clerk" of the example packages/agent-spec/fixtures/v1/data-delivery, and the
 * "counter" that counts the files once more (docs/agents/workbench.md). The clerk unpacks the archive, looks at a few files, writes a script, runs it, looks
 * whether something is left, and hands out a table and the script. The tests of the Runtime and the scripted model of `bun run agents:dev` play them.
 */
import { crc32 } from 'node:zlib'

type Value = string | number | boolean | null | Value[] | { [name: string]: Value }
type Input = { [name: string]: Value }
/** What a model hears: what it was told, and what its tools have answered since then. */
interface Talk { told: string; answers: string[] }
type Says = string | { tool: string; input: Input }

const run = (command: string): Says => ({ tool: 'run', input: { command } })

/** Repairs all files of a folder, and writes what it did into a table. */
export const REPAIR = `import csv, io, pathlib, sys

folder, table = pathlib.Path(sys.argv[1]), sys.argv[2]
repaired, count = [], 0
for path in sorted(folder.rglob("*.csv")):
    count += 1
    raw = path.read_bytes()
    wrong = []
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("cp1252")
        wrong.append("it was not in UTF-8")
    separator = ";" if ";" in text.split("\\n", 1)[0] else ","
    if separator == ";":
        wrong.append("a semicolon stood between the columns")
    lines = list(csv.reader(io.StringIO(text), delimiter=separator))
    if any("," in line[2] for line in lines[1:]):
        wrong.append("the prices had a comma")
        lines[1:] = [[*line[:2], line[2].replace(",", ".")] for line in lines[1:]]
    if wrong:
        with path.open("w", encoding="utf-8", newline="") as file:
            csv.writer(file, lineterminator="\\n").writerows(lines)
        repaired.append([path.name, " and ".join(wrong), "written anew"])
with open(table, "w", encoding="utf-8", newline="") as file:
    csv.writer(file, lineterminator="\\n").writerows([["file", "what was wrong", "what was done"], *repaired])
print(f"{len(repaired)} of {count} files repaired")
`

export const isCounter = ({ told }: Pick<Talk, 'told'>): boolean => told.includes('Count the files in the archive')

export function counter({ answers }: Pick<Talk, 'answers'>): Says {
  if (answers.length === 0) return run('python3 -m zipfile -l given/*.zip | tail -n +2 | wc -l')
  return JSON.stringify({ files: Number(/^\s*(\d+)\s*$/m.exec(answers.at(-1)!)?.[1] ?? 0) })
}

export function clerk({ answers }: Pick<Talk, 'answers'>): Says {
  switch (answers.length) {
    case 0: return run('ls given && mkdir -p delivery && python3 -m zipfile -e given/*.zip delivery && find delivery -type f | wc -l')
    case 1: return run('for file in $(find delivery -type f | sort | head -n 2); do echo "$file"; head -n 3 "$file"; done')
    case 2: return { tool: 'write_file', input: { path: 'repair.py', content: REPAIR } }
    case 3: return run('python3 repair.py delivery table.csv && cat table.csv')
    case 4: return run('python3 repair.py delivery nothing-left.csv')
    case 5: return { tool: 'hand_out', input: { paths: ['table.csv', 'repair.py'] } }
  }
  const all = answers.join('\n')
  const [, repaired = 0, files = 0] = /(\d+) of (\d+) files repaired/.exec(all) ?? []
  const numberOf = (name: string): string | undefined => new RegExp(`"${name.replace('.', '\\.')}" is a file of the case now, with the number (file-[\\w-]+)`).exec(all)?.[1]
  return JSON.stringify({ files: Number(files), repaired: Number(repaired), table: numberOf('table.csv') ?? '', script: numberOf('repair.py') ?? '', note: 'Every file was looked at again afterwards.' })
}

/** One of the two, by what it was told. */
export const dataTeam = (heard: Talk): Says => (isCounter(heard) ? counter(heard) : clerk(heard))

// --- The delivery ------------------------------------------------------------------------------------------------------------------------------

const PLACES = ['Köln', 'Łódź', 'São Paulo', 'Malmö', 'Zürich']
/** Three of the files do not fit: one is written as Windows writes, one has other separators, and in one the prices have a comma. */
export const WRONG = { 17: 'windows', 118: 'semicolon', 264: 'comma' } as Readonly<Record<number, 'windows' | 'semicolon' | 'comma'>>

export function filesOfDelivery(count = 300, wrong: Readonly<Record<number, 'windows' | 'semicolon' | 'comma'>> = WRONG): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (let nth = 1; nth <= count; nth++) {
    const is = wrong[nth]
    const place = is === 'windows' ? 'Köln' : PLACES[nth % PLACES.length]!
    const between = is === 'semicolon' ? ';' : ','
    const price = (line: number): string => `${nth}${is === 'comma' ? ',' : '.'}${String(line * 7).padStart(2, '0')}`
    const lines = [['article', 'place', 'price'], ...[1, 2, 3].map((line) => [`A-${nth}-${line}`, place, is === 'comma' ? `"${price(line)}"` : price(line)])]
    files.set(`prices-${String(nth).padStart(3, '0')}.csv`, Buffer.from(`${lines.map((line) => line.join(between)).join('\n')}\n`, is === 'windows' ? 'latin1' : 'utf8'))
  }
  return files
}

/** An archive that holds these files as they are. */
export function zipOf(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const [pieces, list]: [Buffer[], Buffer[]] = [[], []]
  let at = 0
  for (const [name, bytes] of files) {
    const title = Buffer.from(name)
    const about = Buffer.alloc(26)
    // version 2.0, a name in UTF-8, stored, the first day that an archive knows
    for (const [place, value] of [[0, 20], [2, 0x800], [8, 0x21]] as const) about.writeUInt16LE(value, place)
    about.writeUInt32LE(crc32(bytes), 10)
    about.writeUInt32LE(bytes.length, 14)
    about.writeUInt32LE(bytes.length, 18)
    about.writeUInt16LE(title.length, 22)
    pieces.push(Buffer.from('PK\x03\x04'), about, title, Buffer.from(bytes))
    const where = Buffer.alloc(14)
    where.writeUInt32LE(at, 10)
    list.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), about, where, title)
    at += 4 + about.length + title.length + bytes.length
  }
  const [body, index] = [Buffer.concat(pieces), Buffer.concat(list)]
  const end = Buffer.alloc(18)
  end.writeUInt16LE(files.size, 4)
  end.writeUInt16LE(files.size, 6)
  end.writeUInt32LE(index.length, 8)
  end.writeUInt32LE(body.length, 12)
  return Buffer.concat([body, index, Buffer.from('PK\x05\x06'), end])
}

// bun infra/dev/made-up-data-clerk.ts <file.zip>: a delivery to try it with (docs/agents/local-stack.md, "An agent with a shell of its own")
if (import.meta.main) {
  const file = process.argv[2]
  if (!file) throw new Error('Say where the archive goes: bun infra/dev/made-up-data-clerk.ts <file.zip>')
  await Bun.write(file, zipOf(filesOfDelivery()))
  console.log(`${file} has ${filesOfDelivery().size} files, and ${Object.keys(WRONG).length} of them do not fit.`)
}
