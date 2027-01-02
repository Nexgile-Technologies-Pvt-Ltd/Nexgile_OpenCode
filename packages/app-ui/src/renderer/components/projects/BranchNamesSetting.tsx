import { useTranslation } from 'react-i18next'
import { branchNamesExample, branchNamesProblem } from '@nexgile/shared/threads/branch-names'
import { threadBranchNamespace } from '@nexgile/shared/threads/worktrees'
import { TextSetting } from './TextSetting'

const BRANCH_NAMES_PROBLEM = { unknown_part: 'unknownPart', same: 'same', not_a_name: 'notAName' } as const

/** #2305: **Names of branches**: what new threads call their branches, where a Git host has a rule for them. */
export function BranchNamesSetting({ projectId, value, readOnly, onSave }: {
  projectId: string
  value: string | null
  readOnly: boolean
  onSave: (next: string | null) => Promise<boolean>
}) {
  const { t } = useTranslation()
  const example = (text: string): string => {
    const pattern = text.trim()
    if (!pattern || branchNamesProblem(pattern)) return ''
    const { withTicket, without } = branchNamesExample(pattern)
    return withTicket === without
      ? t('projectSettings.folders.branchNames.example', { name: without })
      : t('projectSettings.folders.branchNames.exampleWithTicket', { withTicket, without })
  }
  return (
    <fieldset disabled={readOnly} className="min-w-0">
      <TextSetting
        label={t('projectSettings.folders.branchNames.label')}
        hint={t('projectSettings.folders.branchNames.hint')}
        saved={value ?? ''}
        placeholder={`${threadBranchNamespace(projectId)}{title}`}
        counter={example}
        problem={(text) => {
          const found = text.trim() ? branchNamesProblem(text.trim()) : undefined
          return found && t(`projectSettings.folders.branchNames.problem.${BRANCH_NAMES_PROBLEM[found]}`)
        }}
        onSave={(text) => onSave(text.trim() || null)}
        testId="project-settings-branch-names"
      />
    </fieldset>
  )
}
