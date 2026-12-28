/**
 * One of the servers that the relays of the organisation name in their files: a Git server on the Git page (`pages/RelayGitDialog.tsx`), a
 * Jira on the Connections page (`pages/RelayedSystemFields.tsx`). Each with where it is, and what is wrong with it now.
 */
import { useEffect, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { FieldProblem } from '../pages/secret-rules'

export interface RelayServerOption {
  value: string
  name: string
  /** The address, and through which relay. */
  about: string
  problem?: ReactNode
}

/** `id`: of the first one, where the summary of what is missing leads to. */
export function RelayServerChoice({ id, legend, servers, value, problem, busy, onPick }: { id: string; legend: string; servers: readonly RelayServerOption[]; value: string; problem?: FieldProblem | undefined; busy: boolean; onPick(server: Pick<RelayServerOption, 'value' | 'name'>): void }) {
  const { t } = useTranslation()
  // Nothing to choose between: the one server is chosen already
  const only = servers.length === 1 ? servers[0]! : null
  const [presetValue, presetName] = only && !value ? [only.value, only.name] : []
  useEffect(() => {
    if (presetValue !== undefined && presetName !== undefined) onPick({ value: presetValue, name: presetName })
  }, [presetValue, presetName, onPick])
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy} aria-describedby={problem ? `${id}-error` : undefined}>
      <legend className="mb-1.5 text-label-sm font-medium">{legend}</legend>
      {servers.map((server, at) => (
        <div key={server.value} className="flex items-start gap-2 text-label-sm" data-relay-server={server.name}>
          <input
            type="radio"
            id={at === 0 ? id : `${id}-${at}`}
            name={id}
            value={server.value}
            checked={value === server.value}
            aria-describedby={`${id}-${at}-about`}
            onChange={() => onPick(server)}
            className="mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]"
          />
          <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
            <label htmlFor={at === 0 ? id : `${id}-${at}`} className="cursor-pointer font-medium">{server.name}</label>
            <span id={`${id}-${at}-about`} className="flex flex-col gap-0.5 text-secondary">
              <span>{server.about}</span>
              {server.problem}
            </span>
          </span>
        </div>
      ))}
      {problem && <p id={`${id}-error`} className="text-label-sm text-destructive [overflow-wrap:anywhere]">{t(problem.key, problem.values)}</p>}
    </fieldset>
  )
}
