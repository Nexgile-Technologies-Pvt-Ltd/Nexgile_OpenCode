/** Which workflow a new schedule or a new address starts. One that cannot be started so stands there too, with the reason below the field. */
import type { ReactNode } from 'react'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'

interface Workflow {
  package: string
  packageTitle: string
  workflow: string
  title: string
  description: string | null
  whyNot: 'needs_file' | 'needs_person' | 'only_by_events' | null
}
interface WhichWorkflowProps {
  workflows: readonly Workflow[]
  /** `package/workflow`, or empty. */
  chosen: string
  error: ReactNode
  /** `title`: of the workflow. `before`: of the one that was chosen until now. */
  onChoose(workflow: string, title: string, before: string | undefined): void
}

export function WhichWorkflow({ workflows, chosen, error, onChoose }: WhichWorkflowProps) {
  const { t } = useTexts()
  const byPackage = Map.groupBy(workflows, (one) => one.package)
  const find = (id: string): Workflow | undefined => workflows.find((one) => `${one.package}/${one.workflow}` === id)
  const description = find(chosen)?.description
  const why = new Set(workflows.flatMap(({ whyNot }) => (whyNot ? [whyNot] : [])))
  return (
    <div>
      <Field field="workflow" label={t('schedules.form.workflow')} hint={description ? visible(description) : undefined} error={error}>
        {(shared) => (
          <select {...shared} value={chosen} onChange={({ target }) => onChoose(target.value, find(target.value)?.title ?? '', find(chosen)?.title)}>
            <option value="">{t('schedules.form.workflow.choose')}</option>
            {[...byPackage].map(([id, ones]) => (
              <optgroup key={id} label={visible(ones[0]!.packageTitle)}>
                {ones.map(({ workflow, title, whyNot }) => (
                  <option key={workflow} value={`${id}/${workflow}`} disabled={whyNot !== null}>
                    {visible(title)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </Field>
      {why.size > 0 && <p className="mt-1 text-label text-secondary">{[...why].map((one) => t(`schedules.form.whyNot.${one}`)).join(' ')}</p>}
    </div>
  )
}
