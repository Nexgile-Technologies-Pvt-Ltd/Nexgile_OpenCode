/** On this branch only: the first time that each place is reached, and a beat each half second. */
import { mkdirSync, openSync, writeSync } from 'node:fs'
import places from './probe-places.json'

mkdirSync('infra/.data/probe', { recursive: true })
const fd = openSync(`infra/.data/probe/${process.pid}.log`, 'w')
const began = performance.now()
const say = (text: string): void => void writeSync(fd, `${Math.round(performance.now() - began)} ${text}\n`)
say(`begins: ${process.argv.slice(1).join(' ')}`)
const seen = new Uint8Array(places.length)
let last = -1
;(globalThis as any).__t = (n: number): void => {
  last = n
  if (seen[n] === 1) return
  seen[n] = 1
  say(places[n]!)
}
setInterval(() => say(`beat, last ${places[last] ?? 'none'}`), 500).unref()
process.on('exit', (code) => say(`exit ${code}`))
