/** What made-up data took the place of in a test out of a real case: by kind and number, never a value (docs/agents/case-tests.md). */
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

/** `2 names and 1 postal address`. `by`: the name of the area's own rule, where people here may read it. */
export const replacedText = (replaced: ReadonlyArray<{ kind: string; count: number; by?: string | null }>, words: Pick<Texts, 't'> & { list(all: string[]): string }): string =>
  words.list(replaced.map(({ kind, count, by }) => (kind === 'own' && by != null ? words.t('runs.content.kind.own', { count, name: visible(by) }) : words.t(kind === 'own' ? 'runs.content.kind.ownWord' : (`runs.content.kind.${kind}` as 'runs.content.kind.name'), { count }))))
