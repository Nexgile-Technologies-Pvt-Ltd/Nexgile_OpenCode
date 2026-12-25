/** The result of the comparison as a page (ONT-8): each run of each way, the order, what is wrong and missing, and whether a guess decides. */
import type { RightMap } from './company.ts'
import { inOrder, measureWay, minutesOf, minutesOfPart, MINUTES, orderHolds, PARTS, type DraftedMap, type Measure, type Part, type Way } from './count-map.ts'

/** What a run of a way leaves behind, so that it can be counted again by anybody. */
export interface WayFile extends Way {
  /** When the first run began. */
  day: string
  /** What was run: programs, models, the system. */
  versions: Record<string, string>
}

const TITLES: Record<Part, string> = { objects: 'Objects', links: 'Links', rules: 'Rules', operations: 'Reads and actions' }
/** So many are named, of each part. */
const NAMED = 12

const one = (value: number): string => (Math.round(value * 10) / 10).toLocaleString('en-US')
const NOTHING: DraftedMap = { objects: [], links: [], rules: [], operations: [] }

export function sayWays(right: RightMap, files: readonly WayFile[]): string {
  const measured = inOrder(files.map((file) => measureWay(right, file)))
  const alone = minutesOf(measureWay(right, { name: '', runs: [{ seconds: 0, money: null, map: NOTHING }] }).runs[0]!.count)
  const fileOf = ({ name }: Measure) => files.find((file) => file.name === name)!
  const { holds, decidedBy } = orderHolds(right, files)
  return [
    `The right map has ${PARTS.map((part) => `${right[part].length} ${TITLES[part].toLowerCase()}`).join(', ')}. Written by hand from nothing it takes ${one(alone)} minutes by the same guess.`,
    '',
    '| Way | Run | Minutes of a person | Time | Money | ' + PARTS.map((part) => `${TITLES[part]}: found, incomplete, missing, wrong (minutes)`).join(' | ') + ' |',
    `| --- | --- | --- | --- | --- | ${PARTS.map(() => '---').join(' | ')} |`,
    ...measured.flatMap(({ name, runs }) => runs.map((run, index) => `| ${index === 0 ? name : ''} | ${index + 1}${run.why === null ? '' : ', not finished'} | ${one(run.minutes)} | ${one(run.seconds)} s | ${run.money ? `${run.money.amount} ${run.money.currency}` : 'none'} | ${PARTS.map((part) => { const { found, incomplete, missing, wrong } = run.count[part]; return `${found}, ${incomplete.length}, ${missing.length}, ${wrong.length} (${one(minutesOfPart(run.count, part))})` }).join(' | ')} |`)),
    '',
    ...(measured.length > 1
      ? [`**In order:** ${measured.map(({ name, minutes, unfinished, runs }) => `${name} (${one(minutes)} minutes${unfinished > 0 ? `, ${unfinished} of ${runs.length} runs did not finish` : ''})`).join(', ')}. ${holds ? 'No single guess decides that: with any one of the minutes halved or doubled, the order is the same.' : `These guesses decide it, each alone: ${decidedBy.join('; ')}.`}`, '']
      : []),
    ...measured.flatMap((way) => {
      const { day, versions } = fileOf(way)
      const middle = way.runs.find(({ minutes }) => minutes === way.minutes) ?? way.runs[0]!
      return [
        `### ${way.name}`,
        '',
        `${day.slice(0, 10)}. ${Object.entries(versions).map(([what, which]) => `${what}: ${which}`).join('. ')}.`,
        ...way.runs.flatMap(({ why }, index) => (why === null ? [] : [`Run ${index + 1} did not finish: ${why}`])),
        ...middle.says,
        '',
        ...PARTS.flatMap((part) => (['wrong', 'missing', 'incomplete'] as const).flatMap((what) => {
          const all = middle.count[part][what]
          return all.length === 0 ? [] : [`- **${TITLES[part]}, ${what} (${all.length}):** ${all.slice(0, NAMED).join('; ')}${all.length > NAMED ? `; and ${all.length - NAMED} more` : ''}`]
        })),
        ...[PARTS.filter((part) => middle.count[part].also > 0).map((part) => `${TITLES[part].toLowerCase()}: ${middle.count[part].also}`).join(', ')].flatMap((said) => (said === '' ? [] : [`- **Right, and not needed:** ${said}`])),
        '',
      ]
    }),
    `The minutes for one entry (read, repair, remove, write), guessed before the first run: ${PARTS.map((part) => { const { read, repair, remove, write } = MINUTES[part]; return `${TITLES[part].toLowerCase()} ${read}, ${repair}, ${remove}, ${write}` }).join('; ')}.`,
  ].join('\n')
}
