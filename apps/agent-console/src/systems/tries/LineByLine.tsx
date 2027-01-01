/** Two texts beside each other: what is gone and what is new, each with its sign and its colour, and how much that is. */
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import type { Beside, Line } from './lines.ts'

const LOOKS: Record<Line['kind'], { as: 'del' | 'ins' | 'p'; sign: string; look: string }> = {
  gone: { as: 'del', sign: '−', look: 'bg-destructive-tint' },
  new: { as: 'ins', sign: '+', look: 'bg-success-tint' },
  same: { as: 'p', sign: '', look: '' },
  left_out: { as: 'p', sign: '', look: 'text-secondary' },
}

export function LineByLine({ lines, added, gone }: Pick<Beside, 'lines' | 'added' | 'gone'>) {
  const { t } = useTexts()
  return (
    <div className="space-y-2" data-line-by-line="">
      {lines.length > 0 && (
        <div role="group" aria-label={t('connections.try.lines')} tabIndex={0} className="max-h-96 overflow-y-auto rounded-md border bg-paper py-1">
          {lines.map(({ kind, text }, at) => {
            const { as: Tag, sign, look } = LOOKS[kind]
            return (
              <Tag key={at} className={`grid grid-cols-[1.25rem_minmax(0,1fr)] px-2 py-0.5 no-underline ${look}`}>
                <span className="select-none">{sign}</span>
                <span className="whitespace-pre-wrap wrap-anywhere">{visible(text)}</span>
              </Tag>
            )
          })}
        </div>
      )}
      <p>{added === 0 && gone === 0 ? t('connections.try.lines.none') : t('connections.try.lines.sum', { count: added, gone })}</p>
    </div>
  )
}
