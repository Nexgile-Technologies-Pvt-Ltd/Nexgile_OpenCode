/** What made-up data took the place of in a test out of a real case: by kind and number, never a value (docs/agents/case-tests.md). */
import type { Texts } from '../i18n/index.ts'

/** `2 names and 1 postal address` */
export const replacedText = (replaced: ReadonlyArray<{ kind: string; count: number }>, words: Pick<Texts, 't'> & { list(all: string[]): string }): string =>
  words.list(replaced.map(({ kind, count }) => words.t(kind === 'own' ? 'runs.content.kind.ownWord' : (`runs.content.kind.${kind}` as 'runs.content.kind.name'), { count })))
