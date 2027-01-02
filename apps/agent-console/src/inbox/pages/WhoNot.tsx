/** Who is kept out of a decision, because it is about them (docs/agents/approvals.md#when-it-is-about-somebody-of-your-own), and whether it may be about whoever reads this. */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** A journey can be of a whole team, and nobody reads a hundred addresses here. */
const MOST = 5

export function WhoNot({ view: { neverBy, isAboutYou, state, you } }: { view: Pick<Approval, 'neverBy'> & { state: string; isAboutYou?: boolean; you: Pick<Approval['you'], 'may'> } }) {
  const { t, language } = useTexts()
  const shown = neverBy.slice(0, neverBy.length > MOST + 1 ? MOST : MOST + 1).map(visible)
  const more = neverBy.length - shown.length
  return (
    <>
      {neverBy.length > 0 && (
        <p className="text-label break-words">{t('inbox.never', { count: neverBy.length, who: new Intl.ListFormat(language).format([...shown, ...(more > 0 ? [t('inbox.never.more', { count: more })] : [])]) })}</p>
      )}
      {isAboutYou && state === 'open' && you.may && <Notice title={t('inbox.never.you')}>{t('inbox.never.you.more')}</Notice>}
    </>
  )
}
