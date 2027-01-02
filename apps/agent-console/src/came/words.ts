/** What came for a case after its run had begun, such as a second letter about the same invoice (#2215, docs/agents/came-again.md): as whoever decides reads it, and on the page of the run. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import type { Times } from '../runs/times.ts'
import { visible } from '../ui/outside.ts'

export type CameAgain = NonNullable<Answer<'approvals.get'>['cameAgain']>
export type CameLater = NonNullable<Answer<'runs.came_again'>['cameAgain']>
export type Came = CameAgain['last']

/** "3 Jan 2027, 10:02, entered by Olga" */
export function whence({ t }: Pick<Texts, 't'>, { at, by }: Pick<Came, 'at' | 'by'>, times: Pick<Times, 'moment'>): string {
  const named = { at: times.moment(at), who: by.name === null ? t('shell.somebody') : visible(by.name) }
  return by.kind === 'person' ? t('came.by.person', named) : by.kind === 'api' ? t('came.by.api', named) : t('came.by.event', named)
}
