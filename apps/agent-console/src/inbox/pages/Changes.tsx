/** What is different from the request before, which somebody refused or which the run took back: the old value beside the new one. */
import { type Fields, insideOf, type Money, moneyIn, nameOf, NO_FIELDS, wayOf } from '@nexgile/agent-spec/values'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { toolName } from '../tool-name.ts'
import type { Approval } from '../words.ts'
import { Section } from './parts.tsx'
import { OutsideBox, Values } from './Values.tsx'

type Change = Approval['changes'][number]

export function Changes({ view, times }: { view: Approval; times: Times }) {
  const { t } = useTexts()
  if (view.earlier.length === 0) return null
  return (
    <Section title={t('inbox.changes')}>
      {view.changes.length === 0 ? (
        <p className="text-label">{t('inbox.changes.none')}</p>
      ) : (
        <OutsideBox source={t('inbox.changes.source')} note={t('inbox.fromOutside')}>
          <ul className="divide-y divide-subtle">
            {view.changes.map((change, index) => (
              <li key={index} className="py-2 first:pt-0 last:pb-0">
                <p className="break-words text-secondary">
                  <bdi>{nameOfChange(change)}</bdi>
                </p>
                <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                  <Side title={t('inbox.changes.before')} of={change} is="before" fields={insideOf(wayOf(change.path), fieldsOf(change))} times={times} />
                  <Side title={t('inbox.changes.now')} of={change} is="now" fields={insideOf(wayOf(change.path), fieldsOf(change))} times={times} />
                </dl>
              </li>
            ))}
          </ul>
          {view.hasMoreChanges && <p className="mt-2 font-medium">{t('inbox.changes.more')}</p>}
        </OutsideBox>
      )}
    </Section>
  )

  function fieldsOf({ in: part, source }: Change): Fields {
    if (part === 'input') return view.inputFields
    if (part === 'shows') return { ...NO_FIELDS, titles: { parts: t('inbox.changes.comes.parts'), 'parts.text': t('inbox.changes.comes.text'), 'parts.title': t('inbox.changes.comes.title'), 'parts.to': t('inbox.changes.comes.to'), others: t('inbox.changes.comes.to'), people: t('inbox.changes.comes.count'), records: t('inbox.changes.comes.count'), leftOut: t('inbox.changes.comes.leftOut'), facts: t('inbox.changes.comes.facts') } }
    return (part === 'data' && view.seen.find((one) => one.source.id === source)?.fields) || NO_FIELDS
  }
  function nameOfChange(change: Change): string {
    const { in: part, source, path } = change
    if (part === 'amount') return t('inbox.changes.amount')
    const place = visible(nameOf(wayOf(path), fieldsOf(change)))
    return part === 'data' ? `${toolName(view.names, 'read', source ?? '')}: ${place}` : place
  }
}

function Side({ title, of, is, fields, times }: { title: string; of: Change; is: 'before' | 'now'; fields: Fields; times: Times }) {
  const { t, language } = useTexts()
  const value = of[is]
  return (
    <div className="min-w-0">
      <dt className="text-secondary">{title}</dt>
      <dd className={is === 'now' ? 'font-medium' : ''}>
        {!Object.hasOwn(of, is) || value === undefined ? t('inbox.changes.notThere') : of.in === 'amount' && value !== null ? moneyIn(language, value as Money) : <Values value={value} fields={fields} times={times} />}
      </dd>
    </div>
  )
}
