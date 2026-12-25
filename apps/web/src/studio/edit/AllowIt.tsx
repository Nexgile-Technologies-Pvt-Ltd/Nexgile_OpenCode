/** What no policy allows, the gateway refuses (STU-5). Here a person allows it with one press, and the policy is written for them. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldAlert } from 'lucide-react'
import { rightOf, type Who } from '@nexgile/agent-spec/edit'
import { lookAt, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, toolOf } from '@nexgile/agent-spec/schema'
import { PANEL_BUTTON } from './panel'
import { titleOfThing } from './things'
import type { Editing } from './use-editing'

/** The checks that say the same as this part of the page, which can also repair it. */
export const ABOUT_RIGHTS: ReadonlySet<string> = new Set(['WRITE_WITHOUT_RULE', 'READ_WITHOUT_RULE'])

/** The actions and reads that an agent may call, itself and with its helpers. One that only reads never calls an action. */
export function toolsOfAgent(files: PackageFiles, id: string): string[] {
  const agent = lookAt(files, filePath('agents', id))?.value as { mode?: unknown; tools?: unknown; team?: { tools?: unknown } | null } | null | undefined
  const refs = [agent?.tools, agent?.team?.tools].flatMap((list) => (Array.isArray(list) ? list : [])).filter((ref): ref is string => typeof ref === 'string')
  return [...new Set(refs.map(toolOf).filter(({ kind }) => kind === 'read' || (kind === 'action' && agent?.mode === 'act')).map((tool) => tool.id))]
}

const isThere = (files: PackageFiles, id: string) => files.has(filePath('actions', id)) || files.has(filePath('reads', id))
const titleOf = (files: PackageFiles, id: string) => titleOfThing(files, { part: files.has(filePath('actions', id)) ? 'actions' : 'reads', id })

export function AllowIt({ editing, who: { part, id }, tools }: { editing: Editing; who: Who; tools: readonly string[] }) {
  const { t } = useTranslation()
  const { files, run, isLocked } = editing
  const names = tools.join('\n')
  const open = useMemo(
    () => (names === '' ? [] : names.split('\n')).filter((tool) => isThere(files, tool)).map((tool) => ({ tool, right: rightOf(files, { part, id }, tool) })).filter(({ right }) => right === 'nobody' || right === 'forbidden'),
    [files, part, id, names],
  )
  if (open.length === 0) return null
  return (
    <ul role="list" aria-label={t('studio.edit.allow.title')} className="flex min-w-0 flex-col gap-3 rounded-md border border-destructive p-3" data-allow={open.length}>
      {open.map(({ tool, right }) => {
        const title = titleOf(files, tool)
        return (
          <li key={tool} className="flex min-w-0 flex-col items-start gap-2" data-not-allowed={tool}>
            <p dir="auto" className="flex min-w-0 items-start gap-1.5"><ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" /><span className="min-w-0 wrap-anywhere">{t(`studio.edit.allow.${right}`, { title })}</span></p>
            {right === 'nobody' && (
              <>
                <button type="button" disabled={isLocked} onClick={() => run({ do: 'allow', who: { part, id }, id: tool }, t('studio.edit.did.allowed', { title }))} aria-label={t('studio.edit.allow.doOf', { title })} className={PANEL_BUTTON} data-allow-it={tool}>{t('studio.edit.allow.do')}</button>
                <p className="text-label-sm text-secondary">{t('studio.edit.allow.about')}</p>
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}
