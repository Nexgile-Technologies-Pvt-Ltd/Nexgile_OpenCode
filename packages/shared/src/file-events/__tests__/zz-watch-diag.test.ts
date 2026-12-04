import { it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync, watch } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// Temporary diagnostic for the CI branch only (DSK-12): what fs.watch reports on this system
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
async function record(label: string, path: string, recursive: boolean, before: number, act: () => void, ms = 1200) {
  const t0 = performance.now()
  const seen: string[] = []
  const w = watch(path, { recursive }, (event, name) => { seen.push(`${Math.round(performance.now() - t0)}ms ${event} ${name === null ? '<null>' : String(name)}`) })
  if (before) await wait(before)
  act()
  await wait(ms)
  w.close()
  console.log(`WATCHDIAG ${process.platform} Bun ${Bun.version} [${label}] ${JSON.stringify(seen)}`)
}

it('diagnostic: fs.watch events', async () => {
  for (const before of [0, 300]) {
    // A: non-recursive watch on a parent, nested folder made in one go
    let root = mkdtempSync(join(tmpdir(), 'wd-a-'))
    mkdirSync(join(root, '.nexgile'))
    await record(`A nested mkdir under non-recursive, settle ${before}`, join(root, '.nexgile'), false, before, () => {
      writeFileSync(join(root, '.nexgile', 'other.txt'), 'x')
      mkdirSync(join(root, '.nexgile', 'skills', 'first'), { recursive: true })
      writeFileSync(join(root, '.nexgile', 'skills', 'first', 'SKILL.md'), 'x')
    })
    rmSync(root, { recursive: true, force: true })
    // B: folders made just before a non-recursive watch, then an unrelated file
    root = mkdtempSync(join(tmpdir(), 'wd-b-'))
    mkdirSync(join(root, '.nexgile', 'agents'), { recursive: true })
    await record(`B pre-watch mkdir then README, settle ${before}`, root, false, before, () => {
      writeFileSync(join(root, 'README.md'), 'x')
    })
    rmSync(root, { recursive: true, force: true })
    // C: recursive watch, new file then save then delete
    root = mkdtempSync(join(tmpdir(), 'wd-c-'))
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'existing.ts'), 'a')
    await record(`C recursive create/save/delete, settle ${before}`, root, true, before, () => {
      writeFileSync(join(root, 'src', 'new.ts'), 'x')
      setTimeout(() => writeFileSync(join(root, 'src', 'existing.ts'), 'b'), 400)
      setTimeout(() => unlinkSync(join(root, 'src', 'existing.ts')), 800)
    }, 1600)
    rmSync(root, { recursive: true, force: true })
  }
}, 30000)
