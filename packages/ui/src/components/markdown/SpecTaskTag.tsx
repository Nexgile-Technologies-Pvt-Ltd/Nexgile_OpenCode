import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecTaskTagKind } from './remarkSpecTaskMarkers'

const LABEL_KEYS: Record<SpecTaskTagKind, string> = {
  optional: 'specs.tasks.optional',
  queued: 'specs.tasks.status.queued',
  'in-progress': 'specs.tasks.status.inProgress',
}

export function isSpecTaskTagKind(value: unknown): value is SpecTaskTagKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LABEL_KEYS, value)
}

/**
 * A spec task's label next to its checkbox ("optional", "queued", "in progress"), the words
 * the spec page's Tasks tab uses. The label is drawn from `data-label` by CSS, so it is not
 * part of the document's text: copying a task, or quoting it in a Review comment, reads
 * the task as written.
 */
export function SpecTaskTag({ kind }: { kind: SpecTaskTagKind }) {
  const { t } = useTranslation()
  return (
    <span
      data-spec-task-tag={kind}
      data-label={t(LABEL_KEYS[kind])}
      className="me-1.5 inline-block rounded-sm border border-subtle px-1 align-[0.1em] text-xs leading-4 text-tertiary select-none before:content-[attr(data-label)]"
    />
  )
}
