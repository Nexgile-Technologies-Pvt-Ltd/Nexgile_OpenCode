import * as React from 'react'
import { Pencil } from 'lucide-react'
import { cn } from '../../lib/utils'
import { TiptapHoverActionsHost, TiptapHoverActions, TiptapHoverActionButton } from './TiptapHoverActions'
import { useTranslation } from 'react-i18next'

interface RichBlockShellProps {
  children: React.ReactNode
  onEdit?: () => void
  editTitle?: string
  className?: string
}

export function RichBlockShell({ children, onEdit, editTitle, className }: RichBlockShellProps) {
  const { t } = useTranslation()
  return (
    <TiptapHoverActionsHost className={cn('group', className)}>
      {onEdit && (
        <TiptapHoverActions>
          <TiptapHoverActionButton
            onMouseDown={(event) => {
              // Keep focus/selection in ProseMirror so BubbleMenu anchor is stable on first open.
              event.preventDefault()
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              onEdit()
            }}
            className="rich-block-edit-button"
            title={editTitle ?? t('markdownBlocks.editBlock')}
            aria-label={editTitle ?? t('markdownBlocks.editBlock')}
          >
            <Pencil className="w-3.5 h-3.5" />
          </TiptapHoverActionButton>
        </TiptapHoverActions>
      )}
      {children}
    </TiptapHoverActionsHost>
  )
}
