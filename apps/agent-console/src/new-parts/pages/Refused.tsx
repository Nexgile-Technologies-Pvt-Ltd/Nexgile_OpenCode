/** Why a part was not turned, or that nobody knows it yet. */
import type { ReactNode } from 'react'
import type { ApiError } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Failure } from '../../ui/ReasonDialog.tsx'
import { titleOf } from '../title.ts'

/** `reason` of the answer (docs/agents/area-settings.md). */
const WORDS: Readonly<Record<string, TextKey>> = {
  behind: 'newParts.refused.behind',
  unchanged: 'newParts.refused.behind',
  waits_already: 'newParts.refused.waits',
  in_use: 'newParts.refused.missing',
  not_usable: 'newParts.refused.missing',
  locked: 'newParts.refused.fixed',
  only_in_file: 'newParts.refused.fixed',
  looser: 'newParts.refused.fixed',
  own: 'newParts.refused.own',
  not_there: 'newParts.refused.gone',
  unknown: 'newParts.refused.gone',
  other_value: 'newParts.refused.gone',
  to_confirm: 'newParts.turnOff.more',
}
/** Of these, only the Runtime knows what exactly is missing. */
const SAYS_MORE = new Set(['in_use', 'not_usable'])

export function Refused({ failure: { error, isHeard } }: { failure: Pick<Failure, 'error' | 'isHeard'> }): ReactNode {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'newParts.unsure')}</Notice>
  const words = WORDS[error.reason ?? '']
  if (!words) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(words)}>
      {SAYS_MORE.has(error.reason!) && <WhatIsMissing error={error} />}
    </Notice>
  )
}

function WhatIsMissing({ error }: { error: ApiError }) {
  const texts = useTexts()
  return (
    <ul className="mt-1 list-disc space-y-1 ps-5">
      {error.fields.map(({ field, message }, index) => (
        <li key={index} className="wrap-anywhere">
          {field.startsWith('parts.') && `${titleOf(texts, field.slice('parts.'.length))}: `}
          {/* the Runtime says it, and it speaks English */}
          <span lang="en">{visible(message)}</span>
        </li>
      ))}
    </ul>
  )
}
