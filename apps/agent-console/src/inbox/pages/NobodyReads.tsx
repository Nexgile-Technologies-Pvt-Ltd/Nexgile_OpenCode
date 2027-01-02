import { nameOf, wayToList } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

/** The answer goes to `noreply@shop.test`, and nobody ever reads it: whoever decides reads who waits for it (docs/agents/nobody-reads-it.md). */
export function NobodyReads({ all, fields }: { all: Approval['nobodyReads']; fields: Approval['inputFields'] }) {
  const { t, language } = useTexts()
  const quoted = (text: string): string => t('runs.quoted', { text: visible(text) })
  return (
    <Notice title={t('inbox.far.nobody')}>
      <ul className={all.length > 1 ? 'mb-1 list-disc ps-5' : ''}>
        {all.map(({ path, address, why, written, near, isHidden }, at) => (
          <li key={at} className="break-words">
            {path === null ? t('inbox.far.nobody.answer', { address: quoted(address) }) : t(`inbox.far.nobody.${why}`, { field: visible(nameOf(wayToList(path), fields)), address: quoted(address) })}{' '}
            {written !== null && <>{t('inbox.far.nobody.written', { written: quoted(written) })}{' '}</>}
            {near.length > 0
              ? t(near.length === 1 ? 'inbox.far.nobody.near' : 'inbox.far.nobody.several', { near: new Intl.ListFormat(language, { type: 'disjunction' }).format(near.map(visible)) })
              : t(isHidden ? 'inbox.far.nobody.hidden' : 'inbox.far.nobody.unknown')}{' '}
            {path === null && t('inbox.far.nobody.there')}
          </li>
        ))}
      </ul>
      <p>{t('inbox.far.nobody.yes')}</p>
    </Notice>
  )
}
