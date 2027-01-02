/** On this branch only: starts the world of the examples, and prints where the Runtime stood still. */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { startWorld } from '../../scripts/agent-clients/world.ts'

const look = async (): Promise<void> => {
  if (process.platform !== 'win32') return
  const { stdout } = Bun.spawnSync(['powershell', '-NoProfile', '-Command', 'Get-Process bun,postgres | Select-Object Id,ProcessName,CPU,WorkingSet64 | Format-Table -AutoSize; netstat -ano -p tcp | Select-String 127.0.0.1 | Select-Object -First 60'])
  console.log(new Date().toISOString(), stdout.toString().replace(/\n\s*\n/g, '\n').slice(0, 6000))
}
const looks = setInterval(() => void look(), 45_000)
try {
  const world = await startWorld(console.log)
  console.log('THE RUNTIME ANSWERS')
  await world.end()
} catch (err) {
  console.log(String(err))
} finally {
  clearInterval(looks)
}
const folder = 'infra/.data/probe'
for (const file of existsSync(folder) ? readdirSync(folder) : []) {
  const lines = readFileSync(`${folder}/${file}`, 'utf8').trim().split('\n')
  const real = lines.filter((line) => !line.includes(' beat, '))
  console.log(`\n=== ${file}: ${lines.length} lines\n${lines[0]}\n-- the last places\n${real.slice(-70).join('\n')}\n-- the last beats\n${lines.filter((line) => line.includes(' beat, ')).slice(-3).join('\n')}`)
}
process.exit(0)
