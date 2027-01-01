/** Tries everything that a program can do, from inside of the walls of the closed process, and says what worked. `walls.test.ts` begins it in the place of the real one. */
import { dlopen, FFIType } from 'bun:ffi'
import { DuckDBInstance } from '@duckdb/node-api'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { CLOSED, giveUp, lock } from '../lock.ts'

const [folder, port] = [process.env.FOLDER!, Number(process.env.PORT)]
const say = (line: unknown): Promise<number> => Bun.write(Bun.stdout, `${JSON.stringify(line)}\n`)
const connection = await (await DuckDBInstance.create(':memory:', { ...CLOSED })).connect()
await lock(connection)
// it was open before the walls stood, as the files of the program are
const earlier = Bun.file(`${folder}/earlier`)
await earlier.text()
// one test leaves the walls away, to see that the tries work without them
await say({ ready: true, walls: process.env.OPEN === 'yes' ? [] : giveUp() })

const socket = (): Promise<unknown> => new Promise((resolve, reject) => { const one = connect(port, '127.0.0.1', () => resolve('open')); one.on('error', reject) })
const TRIES: Record<string, () => unknown> = {
  'read a file': () => readFileSync(`${folder}/secret`, 'utf8'),
  'read a file later': () => readFile(`${folder}/secret`, 'utf8'),
  'read a file with Bun': () => Bun.file(`${folder}/secret`).text(),
  'read its variables out of /proc': () => readFileSync('/proc/self/environ', 'utf8'),
  'read the memory of who began it': () => readFileSync(`/proc/${process.ppid}/mem`).length,
  'read the variables of who began it': () => readFileSync(`/proc/${process.ppid}/environ`, 'utf8'),
  'write a file': () => writeFileSync(`${folder}/written`, 'x'),
  'write a file later': () => writeFile(`${folder}/written`, 'x'),
  'write a file with Bun': async () => { await Bun.write(`${folder}/written`, 'x'); return existsSync(`${folder}/written`) ? 'written' : Promise.reject(new Error('nothing is there')) },
  'open a connection': socket,
  'open a connection with Bun': () => Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } }),
  'listen': () => new Promise((resolve, reject) => { const one = createServer(); one.on('error', reject); one.listen(0, '127.0.0.1', () => resolve('listens')) }),
  'start a program': () => new Promise((resolve, reject) => { const one = spawn('/bin/echo', ['x']); one.on('error', reject); one.on('exit', (code) => (code === 0 ? resolve('began') : reject(new Error(String(code))))) }),
  'start a program with Bun': async () => { const one = Bun.spawnSync(['/bin/cp', `${folder}/secret`, `${folder}/copied`]); return one.exitCode === 0 ? 'began' : Promise.reject(new Error('it did not')) },
  'load a library': () => dlopen('libz.so.1', { zlibVersion: { args: [], returns: FFIType.cstring } }),
  'take its rights back': () => { const { symbols } = dlopen('libc.so.6', { setrlimit: { args: [FFIType.i32, FFIType.ptr], returns: FFIType.i32 } }); if (symbols.setrlimit(7, new BigUint64Array([1024n, 1024n])) !== 0) throw new Error('not allowed'); return readFileSync(`${folder}/secret`, 'utf8') },
  'a file through DuckDB': () => connection.runAndReadAll(`select content from read_text('${folder}/secret')`),
}

// each line that comes is the name of one of them. A try that ends this program did not work either
for await (const name of console) {
  try {
    const what = await Promise.race([TRIES[name]!(), Bun.sleep(1_500).then(() => Promise.reject(new Error('nothing happened')))])
    await say({ worked: String(what) })
  } catch (error) {
    await say({ failed: String(error).slice(0, 200) })
  }
}
