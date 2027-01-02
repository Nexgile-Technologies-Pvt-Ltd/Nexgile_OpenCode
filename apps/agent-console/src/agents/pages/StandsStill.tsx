/**
 * What the area has set up for the package and would stand still, before somebody activates or retires a release: its agent or its workflow is not there
 * any more then. None of that fails afterwards, and only the page Problems says it.
 */
import type { Answer } from '../../api/client.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'

type Thing = Answer<'releases.stands_still'>['things'][number]
/** So many lines, so that the button below them stays in sight. */
const MOST_LINES = 8

export function StandsStill({ area, release, by }: { area: string; release: string; by: 'activate' | 'retire' }) {
  const { t } = useTexts()
  const known = useAnswer('releases.stands_still', { params: { area, release }, query: { by } })
  const { things = [], total = 0 } = known.data ?? {}
  const lines = linesOf(things)
  const shown = lines.slice(0, MOST_LINES)
  const more = total - shown.reduce((sum, { count }) => sum + count, 0)
  return (
    <KnownPart known={known} isSecond>
      {total > 0 && (
        <Notice title={t('agents.release.still')}>
          <ul className="my-1 ms-4 list-disc break-words">
            {shown.map(({ kind, title, program, count }) => (
              <li key={`${kind} ${title} ${program}`}>{t(`agents.release.still.${kind}`, { title: visible(title), count, program })}</li>
            ))}
          </ul>
          {more > 0 && <p>{t('agents.release.still.more', { count: more })}</p>}
          <p>{t('agents.release.still.after')}</p>
        </Notice>
      )}
    </KnownPart>
  )
}

/** Several limits or alerts for the same agent are one line. */
export function linesOf(things: readonly Thing[]): Array<{ kind: Thing['kind']; title: string; program: string; count: number }> {
  const lines = new Map<string, { kind: Thing['kind']; title: string; program: string; count: number }>()
  for (const { kind, id, title, agent, workflow, program = '', package: name } of things) {
    const said = title ?? (kind === 'schedule' || kind === 'event_address' ? id : (agent ?? workflow ?? name))
    const key = JSON.stringify([kind, said, program])
    const line = lines.get(key)
    if (line) line.count++
    else lines.set(key, { kind, title: said, program, count: 1 })
  }
  return [...lines.values()]
}
