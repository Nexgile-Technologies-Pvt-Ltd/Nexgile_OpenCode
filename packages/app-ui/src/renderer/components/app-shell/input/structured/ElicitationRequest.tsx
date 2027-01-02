/**
 * An MCP server's request for input (MCP-07), in the composer slot: the
 * Coding Agent's elicitation dialog as one form. The server's name and
 * message, then one input per field its schema names, in its order: a text
 * box for a string or a number (checked as typed against the schema's limits
 * and format, hidden for a secret), Yes / No for a boolean, a list for a
 * choice, checkboxes for several choices. Accept sends the values, Decline
 * tells the server no, Cancel (or Esc) dismisses the request.
 *
 * A URL-mode request asks whether to open the link: Open link opens it in the
 * browser and accepts.
 */

import { KEY_FIELD } from '@nexgile/ui/key-field'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Eye, EyeOff, MessageSquareText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useOneAnswer, type AnswerSent } from '@/lib/request-answer'
import { cn } from '@/lib/utils'
import {
  elicitationContentOf,
  elicitationFieldsOf,
  formFieldProblem,
  initialFormValues,
  isSecretField,
  type ElicitationField,
  type ElicitationFieldProblem,
  type ElicitationFormValue,
} from '@nexgile/shared/mcp/elicitation'
import type { McpElicitationAnswer, McpElicitationRequest } from '@nexgile/shared/protocol'
import { writtenOut } from '@nexgile/shared/utils/written-out'
import { DECISION_ACTION, DecisionActions, DecisionBody, DecisionCard, DecisionDetails, DecisionHeader, DecisionSpacer } from './DecisionCard'

interface ElicitationRequestProps {
  request: McpElicitationRequest
  /** Answers false when the answer was not sent: the form then takes one again */
  onResponse: (answer: McpElicitationAnswer) => AnswerSent
  /** When true, the composer slot (InputContainer) draws the card material and ring */
  unstyled?: boolean
}

const FIELD_LABEL = 'block text-label-sm text-secondary'
const isWebLink = (url: string | undefined): boolean => !!url && /^https?:\/\//i.test(url)

export function ElicitationRequest({ request, onResponse, unstyled = false }: ElicitationRequestProps) {
  const { t } = useTranslation()
  const fields = React.useMemo(() => elicitationFieldsOf(request.requestedSchema), [request.requestedSchema])
  const [values, setValues] = React.useState<Record<string, ElicitationFormValue>>(() => initialFormValues(fields))
  const [touched, setTouched] = React.useState<Record<string, boolean>>({})
  const [tried, setTried] = React.useState(false)
  const { answered, respond } = useOneAnswer(onResponse)

  const problemText = (problem: ElicitationFieldProblem) => t(`mcp.elicitation.invalid.${problem.key}`, problem.values ?? {})
  const result = elicitationContentOf(fields, values)
  const isUrl = request.mode === 'url'

  const accept = () => {
    if (isUrl) {
      if (!request.url || !isWebLink(request.url)) return
      void window.electronAPI.openUrl(request.url)
      respond({ action: 'accept' })
      return
    }
    setTried(true)
    if ('content' in result) respond({ action: 'accept', content: result.content })
  }
  const decline = () => respond({ action: 'decline' })
  const cancel = () => respond({ action: 'cancel' })

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      cancel()
    }
  }

  const set = (name: string, value: ElicitationFormValue) => {
    setValues(prev => ({ ...prev, [name]: value }))
    setTouched(prev => ({ ...prev, [name]: true }))
  }

  return (
    <DecisionCard tone="info" standalone={!unstyled} data-elicitation-request={request.server} onKeyDown={onKeyDown}>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => { event.preventDefault(); accept() }}
        noValidate
      >
        <DecisionBody>
          <DecisionHeader
            tone="info"
            icon={isUrl ? <ExternalLink /> : <MessageSquareText />}
            title={isUrl
              ? t('mcp.elicitation.linkTitle', { serverName: request.serverName })
              : t('mcp.elicitation.title', { serverName: request.serverName })}
          />
          <DecisionDetails>
            <p className="whitespace-pre-wrap text-label text-secondary" data-elicitation-message>{request.message}</p>
            {isUrl ? (
              <>
                <p className="mt-2 break-all font-mono text-mono-ui text-secondary" data-elicitation-url>{writtenOut(request.url ?? '')}</p>
                {!isWebLink(request.url) && (
                  <p className="mt-2 text-label-sm text-destructive">{t('mcp.elicitation.notWebLink')}</p>
                )}
              </>
            ) : fields.length > 0 && (
              <div className="mt-3 space-y-3">
                {fields.map((field, index) => {
                  const problem = formFieldProblem(field, values[field.name])
                  const showProblem = !!problem && (tried || (touched[field.name] && problem.key !== 'required'))
                  return (
                    <FieldInput
                      key={field.name}
                      field={field}
                      value={values[field.name]}
                      onChange={value => set(field.name, value)}
                      autoFocus={index === 0}
                      problem={showProblem && problem ? problemText(problem) : undefined}
                    />
                  )
                })}
              </div>
            )}
          </DecisionDetails>
        </DecisionBody>

        <DecisionActions>
          <Button
            type="submit"
            size="lg"
            variant="primary"
            className={DECISION_ACTION}
            disabled={answered || (isUrl && !isWebLink(request.url))}
            data-elicitation-accept
          >
            {isUrl ? t('mcp.elicitation.openLink') : t('mcp.elicitation.accept')}
          </Button>
          <Button type="button" size="lg" variant="secondary" className={DECISION_ACTION} onClick={decline} disabled={answered} data-elicitation-decline>
            {t('mcp.elicitation.decline')}
          </Button>
          <DecisionSpacer />
          <Button type="button" size="lg" variant="ghost" className={DECISION_ACTION} onClick={cancel} disabled={answered} data-elicitation-cancel>
            {t('mcp.elicitation.cancel')}
          </Button>
        </DecisionActions>
      </form>
    </DecisionCard>
  )
}

function FieldInput({
  field,
  value,
  onChange,
  autoFocus,
  problem,
}: {
  field: ElicitationField
  value: ElicitationFormValue
  onChange: (value: ElicitationFormValue) => void
  autoFocus: boolean
  problem?: string
}) {
  const { t } = useTranslation()
  const [reveal, setReveal] = React.useState(false)
  // Unique per copy: the composer slot also renders a hidden copy of the card to measure it
  const id = `elicitation-${React.useId()}`
  const hintId = `${id}-hint`
  const label = (
    <span className="flex items-baseline gap-1.5">
      <span className="font-medium text-foreground">{field.title}</span>
      <span className="text-tertiary">{field.required ? t('mcp.elicitation.required') : t('mcp.elicitation.optional')}</span>
    </span>
  )
  const hint = (
    <>
      {field.description && <p className="text-label-sm text-tertiary">{field.description}</p>}
      {problem && <p id={hintId} role="alert" className="text-label-sm text-destructive" data-elicitation-problem={field.name}>{problem}</p>}
    </>
  )

  if (field.kind === 'text' || field.kind === 'number') {
    const secret = field.kind === 'text' && isSecretField(field)
    return (
      <div className="space-y-1.5" data-elicitation-field={field.name}>
        <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
        <div className="relative">
          <Input
            id={id}
            name={field.name}
            type={secret && !reveal ? 'password' : 'text'}
            inputMode={field.kind === 'number' ? 'decimal' : undefined}
            {...KEY_FIELD}
            value={typeof value === 'string' ? value : ''}
            onChange={event => onChange(event.target.value)}
            autoFocus={autoFocus}
            aria-invalid={!!problem}
            aria-describedby={problem ? hintId : undefined}
            className={cn(secret && 'pr-9')}
          />
          {secret && (
            <button
              type="button"
              onClick={() => setReveal(!reveal)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-tertiary hover:text-foreground"
              aria-label={reveal ? t('chat.credentials.hideValue') : t('chat.credentials.showValue')}
              tabIndex={-1}
            >
              {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          )}
        </div>
        {hint}
      </div>
    )
  }

  if (field.kind === 'choices') {
    const picked = Array.isArray(value) ? value : []
    return (
      <fieldset className="space-y-1.5" data-elicitation-field={field.name}>
        <legend className={FIELD_LABEL}>{label}</legend>
        <p className="text-label-sm text-tertiary">{t('mcp.elicitation.pickMany')}</p>
        <div className="flex flex-col gap-1">
          {field.options.map(option => (
            <label key={option.value} className="flex items-center gap-2 text-label">
              <input
                type="checkbox"
                checked={picked.includes(option.value)}
                onChange={event => onChange(event.target.checked ? [...picked, option.value] : picked.filter(v => v !== option.value))}
              />
              {option.label}
            </label>
          ))}
        </div>
        {hint}
      </fieldset>
    )
  }

  // A boolean (Yes / No) or a single choice, as a group of options; an optional one can be skipped
  const options: Array<{ value: string | boolean | undefined; label: string }> = field.kind === 'boolean'
    ? [{ value: true, label: t('mcp.elicitation.yes') }, { value: false, label: t('mcp.elicitation.no') }]
    : field.options.map(option => ({ value: option.value, label: option.label }))
  if (!field.required) options.push({ value: field.kind === 'boolean' ? undefined : '', label: t('mcp.elicitation.skip') })
  const current = field.kind === 'boolean' ? value : (typeof value === 'string' ? value : '')

  if (field.kind === 'choice' && field.options.length > 6) {
    return (
      <div className="space-y-1.5" data-elicitation-field={field.name}>
        <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
        <select
          id={id}
          value={typeof current === 'string' ? current : ''}
          onChange={event => onChange(event.target.value)}
          className="h-9 w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label"
          autoFocus={autoFocus}
        >
          {field.required && <option value="" disabled>{t('mcp.elicitation.choose')}</option>}
          {options.map(option => <option key={String(option.value)} value={String(option.value ?? '')}>{option.label}</option>)}
        </select>
        {hint}
      </div>
    )
  }

  return (
    <fieldset className="space-y-1.5" data-elicitation-field={field.name}>
      <legend className={FIELD_LABEL}>{label}</legend>
      <div role="radiogroup" aria-label={field.title} className="flex flex-wrap gap-1.5">
        {options.map((option, index) => {
          const selected = option.value === current
          return (
            <button
              key={`${String(option.value)}-${index}`}
              type="button"
              role="radio"
              aria-checked={selected}
              autoFocus={autoFocus && index === 0}
              onClick={() => onChange(option.value)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-label',
                selected ? 'border-accent bg-accent-tint text-accent' : 'border-border/60 hover:bg-fill-hover',
              )}
            >
              {option.label}
            </button>
          )
        })}
      </div>
      {hint}
    </fieldset>
  )
}
