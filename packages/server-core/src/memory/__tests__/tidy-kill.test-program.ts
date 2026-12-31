/** Looks through a memory, answers and takes back as fast as it can, until it is killed (`tidy-kill.test.ts`). The first argument is its workspace. */
import { loadWorkspaceProjects } from '@nexgile/shared/projects'
import { workstreamPlace } from '@nexgile/shared/memory/tidy'
import { MemoryTidy } from '../tidy'

const root = process.argv[2]!
const place = workstreamPlace(root, loadWorkspaceProjects(root)[0]!)
const tidy = new MemoryTidy({ changed: () => {} })
const any = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!
const BY = { id: 'mia', name: 'Mia Member' }

tidy.view(place)
console.log('begun')
for (;;) {
  tidy.look(place, BY)
  await tidy.idle()
  for (let i = 0; i < 6; i++) {
    const { findings, changes } = tidy.view(place)
    const done = changes.filter(({ undone }) => !undone)
    if (findings.length > 0 && (done.length === 0 || Math.random() < 0.55)) {
      const { id, kind, notes } = any(findings)
      tidy.answer(place, id, kind === 'contradiction' ? 'keep_newer' : 'join', kind === 'contradiction' ? undefined : `Joined: ${notes.at(-1)!.text}`, BY)
    } else if (done.length > 0) tidy.undo(place, any(done).id, BY)
    await Bun.sleep(0)
  }
}
