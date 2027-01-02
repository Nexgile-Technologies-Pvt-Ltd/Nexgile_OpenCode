/**
 * What the business system made of such a field the last times, and will make of this one too (docs/agents/kept-otherwise.md): whoever says yes to a text sees here what of it will be
 * missing there, because nobody sees that in the text itself.
 */
import type { Fields } from '@nexgile/agent-spec/values'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { howKept } from '../how-kept.ts'
import { rowOfField } from '../otherwise.ts'
import type { Approval } from '../words.ts'
import { Quote } from './Values.tsx'

/** More of what is missing nobody reads to see what is missing. */
const MOST_LETTERS = 400

interface KeptOtherwiseProps {
  kept: Approval['keepsOtherwise']
  isOpen: boolean
  fields: Fields
  times: Times
}

const beginOf = (text: string): string => {
  const letters = [...text]
  return letters.length > MOST_LETTERS ? `${letters.slice(0, MOST_LETTERS).join('')}…` : text
}

export function KeptOtherwise({ kept, isOpen, fields, times }: KeptOtherwiseProps) {
  const texts = useTexts()
  const { t } = texts
  return (
    <Notice title={t('inbox.far.kept')}>
      <p>{t('inbox.far.kept.before', { at: times.moment(kept.map(({ lastAt }) => lastAt).toSorted().at(-1)!) })}</p>
      <ul className="list-disc ps-5">
        {kept.map(({ field, how, by, lost }) => (
          <li key={`${field}/${how}`} className="break-words">
            <bdi className="font-medium">{visible(rowOfField(field, null, fields).name)}</bdi>: {howKept(texts, { how, by })}
            {lost !== null && lost.trim() !== '' && (
              <div className="mt-1">
                <p>{t('inbox.far.kept.lost')}</p>
                <Quote text={beginOf(lost)} />
              </div>
            )}
          </li>
        ))}
      </ul>
      {isOpen && <p>{t(kept.some(({ how }) => how !== 'cut') ? 'inbox.far.kept.look' : 'inbox.far.kept.shorter')}</p>}
    </Notice>
  )
}
