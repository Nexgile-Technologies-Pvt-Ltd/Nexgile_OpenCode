/** What several parts of the page "Use it from a program" need. */
import type { CodeFacts } from '@nexgile/agent-spec/program-code'
import { type AreaOfMe, maySee } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Chosen } from '../chosen.ts'
import type { Facts } from '../place.ts'

export const CARD = 'min-w-0 space-y-3 rounded-lg border bg-paper p-4'

export interface ReadyProps {
  area: AreaOfMe
  me: { id: string; name: string }
  found: Facts
  facts: CodeFacts
  chosen: Chosen
  go(more: Partial<Chosen>): void
  refresh(): Promise<void>
  at: number | null
}

/** Whom somebody asks who may not do it themselves. */
export function AskThem({ names }: { names: readonly string[] }) {
  const { t, language } = useTexts()
  return names.length === 0 ? null : <> {t('readyCode.ask', { names: new Intl.ListFormat(language, { type: 'disjunction' }).format(names.map(visible)) })}</>
}
export const toPage = (area: AreaOfMe, page: string, needs: Parameters<typeof maySee>[0]['needs']): string | null => (maySee({ needs }, area.roles) ? areaPath(area.id, page) : null)
