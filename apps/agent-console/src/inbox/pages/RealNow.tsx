/** In an area for tests: that somebody outside of the company would get it for real, and the button with which it goes to whoever decides in their place (docs/agents/only-a-test.md). */
import { type RealNow as Real, realNow } from '@nexgile/agent-spec/content'
import type { Texts } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { toMeIn } from '../real-people.ts'
import type { Approval } from '../words.ts'

export function RealNow({ view }: { view: Pick<Approval, 'checks' | 'input'> }) {
  const { t } = useTexts()
  const real = realNow(view.checks, view.input)
  return real && <Notice title={t('inbox.far.real')}><p className="break-words">{t('inbox.far.real.to', { who: whoInWords(t, real) })}</p></Notice>
}

function whoInWords(t: Texts['t'], { written, hasMore, inPackage, answers, everybody }: Real): string {
  return [
    ...written.map(visible), ...(hasMore ? [t('inbox.far.real.more')] : []), ...(inPackage ? [t('inbox.far.real.inPackage')] : []),
    ...(answers ? [t('inbox.far.real.answers')] : []), ...(everybody ? [t('inbox.far.real.everybody')] : []),
  ].join('; ') || t('inbox.far.real.somebody')
}

export interface ToMeProps {
  view: Parameters<typeof toMeIn>[0]
  /** The address of whoever decides. */
  mine: string | null
  isOff: boolean
  /** The id of what is said about the action. */
  about: string
  onSend(reason: string, wanted: Record<string, unknown>): void
}
export function ToMe({ view, mine, isOff, about, onSend }: ToMeProps) {
  const { t } = useTexts()
  const wanted = toMeIn(view, mine)
  return wanted && (
    <Button disabled={isOff} aria-describedby={about} onClick={() => onSend(t('inbox.far.toMe.reason', { address: mine! }), wanted)} className="max-w-full text-left break-words">{t('inbox.far.toMe', { address: visible(mine!) })}</Button>
  )
}
