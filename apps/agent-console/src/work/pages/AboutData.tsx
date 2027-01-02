/** Who runs these pages, and what happens with what somebody writes there: in the words of the area, or what its settings mean. */
import { roleName } from '../../ui/role-name.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Look } from '../work-pages.ts'

const DAY_MS = 86_400_000
export const daysOf = (ms: number): number => Math.max(1, Math.round(ms / DAY_MS))

export function AboutData({ area, look, keepMs }: { area: Pick<AreaOfMe, 'name'>; look: Look; /** How long the conversations are kept. Null: that depends, or nobody knows it. */ keepMs: number | null }) {
  const texts = useTexts()
  const { t, language } = texts
  if (!look) return look === undefined ? <div data-answer-waits="" /> : null
  const own = look.about?.[language] ?? look.about?.any
  if (own) return <p className="max-w-prose text-label break-words whitespace-pre-line text-secondary">{visible(own)}</p>
  const readers = new Intl.ListFormat(language, { type: 'disjunction' }).format(look.textsFor.map((role) => roleName(texts, role)))
  return (
    <p className="max-w-prose text-label break-words text-secondary">
      {[
        t('work.about.who', { name: visible(look.name ?? area.name) }),
        t('work.about.models'),
        keepMs === null ? t('work.about.keep.each') : t('work.about.keep', { count: daysOf(keepMs) }),
        look.alsoAt !== null && t('work.about.alsoAt', { service: visible(look.alsoAt) }),
        look.textsFor.length === 0 ? t('work.about.alone') : t('work.about.readers', { roles: readers }),
      ].filter(Boolean).join(' ')}
    </p>
  )
}
