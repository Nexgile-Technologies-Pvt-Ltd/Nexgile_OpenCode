/** Several memories below each other: whom each is about, whose it is, and how much stands in it. */
import type { Answer } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { momentIn } from '../../ui/time.ts'
import { aboutText } from '../words.ts'

export function MemoryLines({ area, memories, timeZone }: { area: string; memories: Answer<'memory.list'>['memories']; timeZone: string }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <ul className="divide-y divide-subtle rounded-lg border bg-paper">
      {memories.map((memory) => (
        <li key={memory.id} className="px-4 py-3">
          <Link to={areaPath(area, 'memory', memory.id)} className="font-medium break-words underline-offset-2 hover:underline">
            <bdi>{aboutText(texts, memory.about)}</bdi>
          </Link>
          <p className="text-label break-words text-secondary">
            {t('memory.of', { agent: memory.agent, package: memory.package })} · {t('memory.count', { count: memory.entries })} · {t('memory.changed', { at: momentIn(language, Date.parse(memory.changedAt), timeZone) })}
          </p>
        </li>
      ))}
    </ul>
  )
}
