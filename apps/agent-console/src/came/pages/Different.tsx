/** What a thing that came says otherwise than the run has: each field with both, one beside the other. */
import { type Fields, insideOf, nameOf, wayOf } from '@nexgile/agent-spec/values'
import { OutsideBox, Values } from '../../inbox/pages/Values.tsx'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Came } from '../words.ts'

type Difference = NonNullable<Came['differs']>[number]

export function Different({ came: { differs, hasMore }, fields, times }: { came: Pick<Came, 'differs' | 'hasMore'>; fields: Fields; times: Times }) {
  const { t } = useTexts()
  if (differs === null) return <p>{t('came.hidden')}</p>
  if (differs.length === 0) return <p>{t('came.same')}</p>
  return (
    <OutsideBox source={t('came.differs')} note={t('inbox.fromOutside')}>
      <ul className="divide-y divide-subtle">
        {differs.map((one) => (
          <li key={one.path.join('/')} className="py-2 first:pt-0 last:pb-0">
            <p className="font-medium break-words">
              <bdi>{visible(nameOf(wayOf(one.path), fields))}</bdi>
            </p>
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              <Side title={t('came.says')} of={one} is="now" fields={fields} times={times} />
              <Side title={t('came.has')} of={one} is="before" fields={fields} times={times} />
            </dl>
          </li>
        ))}
      </ul>
      {hasMore && <p className="mt-2 font-medium">{t('came.more')}</p>}
    </OutsideBox>
  )
}

function Side({ title, of, is, fields, times }: { title: string; of: Difference; is: 'before' | 'now'; fields: Fields; times: Times }) {
  const { t } = useTexts()
  return (
    <div className="min-w-0">
      <dt className="text-secondary">{title}</dt>
      <dd>{Object.hasOwn(of, is) ? <Values value={of[is]} fields={insideOf(wayOf(of.path), fields)} times={times} /> : t('came.nothing')}</dd>
    </div>
  )
}
