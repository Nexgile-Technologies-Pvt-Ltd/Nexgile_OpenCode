/** What a permission prompt says beside its command: a file edit's lines and the arguments of a connector's call. */
import { useTranslation } from 'react-i18next'
import type { PermissionArgument, PermissionFileChange } from '@nexgile/core/types'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { cn } from '@/lib/utils'
import { DecisionPreview } from './DecisionCard'

const CHANGE_LINE = {
  added: { sign: '+', className: 'bg-success/10 text-foreground' },
  removed: { sign: '−', className: 'bg-destructive/10 text-foreground' },
  same: { sign: ' ', className: '' },
  gap: { sign: '⋯', className: 'text-tertiary' },
} as const

/** What a file edit would change, so that nobody says Yes to an edit they have not seen. */
export function FileChangePreview({ change }: { change: PermissionFileChange }) {
  const { t } = useTranslation()
  return (
    <>
      {change.replaces !== undefined && (
        <p className="mt-2 text-label text-info" data-permission-replaces>{t('chat.permissionReplacesFile', { count: change.replaces })}</p>
      )}
      {change.lines.length > 0 && (
        <DecisionPreview
          className="max-h-52 break-words px-0"
          region={t('chat.permissionChange', { added: change.added, removed: change.removed })}
        >
          {change.lines.map((line, index) => (
            <div key={index} className={cn('flex px-2.5', CHANGE_LINE[line.kind].className)} data-change-line={line.kind}>
              <span className="w-4 shrink-0 select-none">{CHANGE_LINE[line.kind].sign}</span>
              <span className="min-w-0 flex-1">{writtenOut(line.text)}</span>
            </div>
          ))}
          {change.more !== undefined && (
            <p className="px-2.5 pt-1 font-sans text-label-sm text-secondary">{t('chat.permissionMoreLines', { count: change.more })}</p>
          )}
        </DecisionPreview>
      )}
    </>
  )
}

/** The arguments a connector's or an API's tool is called with: its name alone does not say what the person approves. */
export function PermissionArguments({ list }: { list: readonly PermissionArgument[] }) {
  const { t } = useTranslation()
  if (list.length === 0) return null
  return (
    <DecisionPreview className="max-h-48">
      <dl data-testid="permission-arguments" className="flex flex-col gap-1.5">
        {list.map(({ name, value, more }, index) => (
          <div key={index}>
            <dt className="font-medium text-foreground">{writtenOut(name)}</dt>
            <dd>
              {value === '' ? <span className="italic">{t('chat.permissionArgumentEmpty')}</span> : writtenOut(value)}
              {more !== undefined && (
                <span className="block italic">{t('chat.permissionArgumentMore', { count: more })}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </DecisionPreview>
  )
}
