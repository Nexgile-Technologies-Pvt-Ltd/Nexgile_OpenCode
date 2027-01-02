/**
 * "The receipt is attached", and no receipt came. Whoever decides reads the sentence, and that nobody here has seen what it speaks of: what an agent writes about
 * it would be made up.
 */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export function NotHere({ sentences, more, isTheirs, why }: NonNullable<Approval['notAttached']>) {
  const { t } = useTexts()
  return (
    <Notice title={t('inbox.far.notHere')}>
      {sentences.map((one) => <blockquote key={one} className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(one)}</bdi></blockquote>)}
      {more > 0 && <p>{t('inbox.far.promised.more', { count: more })}</p>}
      {isTheirs && <p>{t('inbox.far.promised.theirs')}</p>}
      <p>{t(`inbox.far.notHere.${why}`)}</p>
    </Notice>
  )
}
