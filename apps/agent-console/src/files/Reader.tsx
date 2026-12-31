/** Who reads the pages that are pictures, and where they go for it, in one or two sentences. */
import type { ReactNode } from 'react'
import { useTexts } from '../state/console.tsx'
import { visible } from '../ui/outside.ts'
import type { ReadingView } from './FoundPart.tsx'

/** `isRead`: it has read this page. Otherwise it would. */
export function Reader({ by, isRead = false }: { by: NonNullable<ReadingView['reader']>; isRead?: boolean }): ReactNode {
  const { t } = useTexts()
  if (by.kind === 'here') return t(isRead ? 'pieces.by.here' : 'pieces.by.here.next')
  const where = by.goesTo === null ? t('pieces.by.nowhere') : t('pieces.by.goesTo', { host: visible(by.goesTo) })
  const who = by.kind === 'service' ? t(isRead ? 'pieces.by.service' : 'pieces.by.service.next', { title: visible(by.title ?? by.name) }) : t(isRead ? 'pieces.by.model' : 'pieces.by.model.next', { name: visible(by.name), model: visible(by.model ?? '') })
  return `${who} ${where}`
}
