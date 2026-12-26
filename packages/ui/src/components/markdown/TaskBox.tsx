import * as React from 'react'
import { useTranslation } from 'react-i18next'

/** The box of a task-list line, read only. Its name says whether the task is done: the task's text is beside it, not in it. */
export function TaskBox({ checked, className }: { checked?: boolean; className?: string }) {
  const { t } = useTranslation()
  return <input type="checkbox" checked={checked === true} readOnly aria-label={t(checked ? 'common.done' : 'common.notDone')} className={className} />
}
