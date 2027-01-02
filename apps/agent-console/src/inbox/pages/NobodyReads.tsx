import { nameOf, wayToList } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

interface Props {
  all: Approval['nobodyReads']
  fields: Approval['inputFields']
}

/**
 * The answer goes to `noreply@shop.test`, and nobody ever reads it: whoever decides reads who waits for it (docs/agents/nobody-reads-it.md). Or what is written for
 * a customer goes to the colleague who has passed their letter on (docs/agents/passed-on.md).
 */
export function NobodyReads({ all, fields }: Props) {
  const isOfColleague = ({ why }: Props['all'][number]): boolean => why === 'colleague'
  return [all.filter((one) => !isOfColleague(one)), all.filter(isOfColleague)].map((some, at) => some.length > 0 && <ToTheWrongOne key={at} all={some} fields={fields} isColleague={at === 1} />)
}
function ToTheWrongOne({ all, fields, isColleague }: Props & { isColleague: boolean }) {
  const { t, language } = useTexts()
  const quoted = (text: string): string => t('runs.quoted', { text: visible(text) })
  return (
    <Notice title={t(isColleague ? 'inbox.far.toColleague' : 'inbox.far.nobody')}>
      <ul className={all.length > 1 ? 'mb-1 list-disc ps-5' : ''}>
        {all.map(({ path, address, why, written, near, isHidden }, at) => (
          <li key={at} className="break-words">
            {path === null ? t(isColleague ? 'inbox.far.toColleague.answer' : 'inbox.far.nobody.answer', { address: quoted(address) }) : t(`inbox.far.nobody.${why}`, { field: visible(nameOf(wayToList(path), fields)), address: quoted(address) })}{' '}
            {written !== null && <>{t('inbox.far.nobody.written', { written: quoted(written) })}{' '}</>}
            {near.length > 0
              ? t(near.length === 1 ? 'inbox.far.nobody.near' : 'inbox.far.nobody.several', { near: new Intl.ListFormat(language, { type: 'disjunction' }).format(near.map(visible)) })
              : t(isHidden ? 'inbox.far.nobody.hidden' : 'inbox.far.nobody.unknown')}{' '}
            {path === null && t('inbox.far.nobody.there')}
          </li>
        ))}
      </ul>
      <p>{t(isColleague ? 'inbox.far.toColleague.yes' : 'inbox.far.nobody.yes')}</p>
    </Notice>
  )
}
