/**
 * "I am writing for my mother." Whoever decides reads the sentence, that nothing that was read says that they may, and what of the customer's records this would
 * tell them (docs/agents/for-somebody-else.md).
 */
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export function WritesFor({ sentences, more, isTheirs, proof, does, gives, whose }: NonNullable<Approval['speaksFor']>) {
  const { t } = useTexts()
  const customer = whose === null ? t('inbox.far.writesFor.customer') : visible(whose)
  return (
    <Notice title={t('inbox.far.writesFor')}>
      {sentences.map((one) => <blockquote key={one} className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(one)}</bdi></blockquote>)}
      {more > 0 && <p>{t('inbox.far.promised.more', { count: more })}</p>}
      {isTheirs && <p>{t('inbox.far.promised.theirs')}</p>}
      <p>{t(`inbox.far.writesFor.${proof ?? 'nothing'}`)}</p>
      {does !== null && <p className="break-words">{t(`inbox.far.writesFor.${does}`, { customer })}</p>}
      {gives.length > 0 && <ul className="my-1 list-disc ps-5">{gives.map((one) => <li key={one} className="break-words"><bdi>{visible(one)}</bdi></li>)}</ul>}
      {does !== null && <p>{t('inbox.far.writesFor.yes')}</p>}
    </Notice>
  )
}
