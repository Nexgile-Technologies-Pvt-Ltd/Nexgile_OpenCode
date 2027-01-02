/**
 * #2470: a number of the company map that measures a goal. Only numbers that whoever fills in the form may ask for are in the list: the platform looks for them as somebody types, because a
 * company can have thousands. docs/cloud/workstream-goals.md.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Command as CommandPrimitive } from 'cmdk'
import { Check, ChevronDown, Loader2 } from 'lucide-react'
import type { GoalNumber, GoalNumbers } from '@nexgile/shared/threads/goals'
import { Problem } from '@/components/automations/TaskLimitsPart'
import { SettingsMenuSelect } from '@/components/settings/SettingsMenuSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import { chosenNumber, NUMBER_DAYS, type MeasureDraft } from './goal-form'
import { useNumberDays } from './goal-words'

/** So long after the last letter it is looked for. */
const TYPED_MS = 250

export type FindNumbers = (words: string) => Promise<GoalNumbers>

interface Props {
  draft: MeasureDraft
  /** Before the name of a field: `guards.0.` */
  at: string
  said: { id: string; words: string } | null
  find: FindNumbers
  onChange: (patch: Partial<MeasureDraft>) => void
}

export function GoalNumberFields({ draft, at, said, find, onChange }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const daysWords = useNumberDays()
  const [known, setKnown] = useState<GoalNumber | null>(null)
  // One that was chosen before: whether it can be asked for some days is for the map to say
  const look = useRef({ find, number: draft.number, title: draft.numberTitle })
  useEffect(() => {
    const { number, title, find: look_ } = look.current
    if (!number) return
    let isLive = true
    look_(title).then(({ numbers }) => { if (isLive) setKnown(before => before ?? numbers.find(one => one.id === number) ?? null) }, () => {})
    return () => { isLive = false }
  }, [])
  const choose = (number: GoalNumber) => {
    setKnown(number)
    onChange(chosenNumber(draft, number, known))
  }
  const noDays = known?.id === draft.number && known.noDays !== null

  return (
    <>
      <div className="flex min-w-0 flex-col gap-1.5">
        <span id={`${id}-label`} className="text-label font-medium text-foreground">{t('projectGoal.form.numberLabel')}</span>
        <NumberPicker draft={draft} at={at} labelId={`${id}-label`} said={said} find={find} onChoose={choose} />
        <p className="text-label-sm text-secondary">{t('projectGoal.form.numberRights')}</p>
        {said && <Problem id={said.id}>{said.words}</Problem>}
      </div>
      {draft.number && (
        <div>
          <div className="mb-1.5 text-label font-medium text-foreground">{t('projectGoal.form.numberDays')}</div>
          {noDays
            ? <p className="text-label-sm text-secondary wrap-anywhere" data-testid={`goal-form-${at}number-no-days`}>{t('projectGoal.form.numberNoDays')}</p>
            : <SettingsMenuSelect
                aria-label={t('projectGoal.form.numberDays')}
                value={String(draft.days ?? 'all')}
                options={[...[...new Set([...NUMBER_DAYS, ...(draft.days === null ? [] : [draft.days])])].sort((a, b) => a - b).map(days => ({ value: String(days), label: daysWords(days) })), { value: 'all', label: daysWords(null) }]}
                onValueChange={days => onChange({ days: days === 'all' ? null : Number(days) })}
              />}
        </div>
      )}
    </>
  )
}

function NumberPicker({ draft, at, labelId, said, find, onChoose }: Pick<Props, 'draft' | 'at' | 'said' | 'find'> & { labelId: string; onChoose: (number: GoalNumber) => void }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [found, setFound] = useState<GoalNumbers | { problem: string } | null>(null)
  const [isLooking, setIsLooking] = useState(false)
  const finds = useRef(find)
  finds.current = find
  useEffect(() => {
    if (!isOpen) return
    let isLive = true
    setIsLooking(true)
    const timer = setTimeout(() => {
      finds.current(typed.trim()).catch((error: unknown) => ({ problem: ipcErrorMessage(error) })).then(answer => {
        if (!isLive) return
        setFound(answer)
        setIsLooking(false)
      })
    }, typed ? TYPED_MS : 0)
    return () => { isLive = false; clearTimeout(timer) }
  }, [isOpen, typed])
  const numbers = found && 'numbers' in found ? found.numbers : []

  return (
    <Popover open={isOpen} onOpenChange={open => { setIsOpen(open); if (open) { setTyped(''); setFound(null) } }}>
      <PopoverTrigger
        type="button" aria-labelledby={`${labelId} ${labelId}-chosen`} {...(said ? { 'aria-invalid': true, 'aria-describedby': said.id } : {})} data-testid={`goal-form-${at}number`}
        className="field-surface flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-3 text-left text-label"
      >
        <span id={`${labelId}-chosen`} className={cn('min-w-0 truncate', draft.number ? 'text-foreground' : 'text-tertiary')}>{draft.number ? draft.numberTitle : t('projectGoal.form.chooseNumber')}</span>
        <ChevronDown className="size-3 shrink-0 text-tertiary" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" aria-labelledby={labelId} className="z-floating-menu w-(--radix-popover-trigger-width) overflow-hidden p-0 text-foreground">
        <CommandPrimitive shouldFilter={false} label={t('projectGoal.form.findNumber')} className="flex max-h-(--radix-popover-content-available-height) flex-col">
          <div className="flex shrink-0 items-center gap-2 border-b border-subtle px-3 py-2">
            <CommandPrimitive.Input value={typed} onValueChange={setTyped} maxLength={200} placeholder={t('projectGoal.form.findNumber')} className="w-full bg-transparent text-label outline-none placeholder:text-tertiary" data-testid="goal-number-find" />
            {isLooking && <Loader2 className="size-3.5 shrink-0 animate-spin text-tertiary" aria-hidden="true" />}
          </div>
          <CommandPrimitive.List className="max-h-60 overflow-y-auto overscroll-contain p-1">
            {numbers.map(number => (
              <CommandPrimitive.Item
                key={number.id} value={number.id} onSelect={() => { onChoose(number); setIsOpen(false) }} data-goal-number={number.id}
                className="flex min-h-row-menu cursor-pointer select-none items-center justify-between gap-3 rounded-md px-3 py-1 text-label outline-none data-[selected=true]:bg-fill-hover"
              >
                <span className="min-w-0 wrap-anywhere">{number.title}{number.unit && <span className="text-tertiary"> {number.unit}</span>}</span>
                <Check className={cn('size-3 shrink-0', draft.number === number.id ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
              </CommandPrimitive.Item>
            ))}
          </CommandPrimitive.List>
          <div role="status" className="px-3 text-label-sm text-secondary empty:hidden [&>*]:py-2">
            {found && 'problem' in found ? <Problem>{found.problem}</Problem>
              : !isLooking && found && numbers.length === 0 ? <p data-testid="goal-number-none">{t(typed.trim() ? 'projectGoal.form.numberNotFound' : 'projectGoal.form.noNumbers')}</p>
              : found && 'isMore' in found && found.isMore ? <p>{t('projectGoal.form.moreNumbers')}</p> : null}
          </div>
        </CommandPrimitive>
      </PopoverContent>
    </Popover>
  )
}
