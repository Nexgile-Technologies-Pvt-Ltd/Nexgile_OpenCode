/** In words: what a run has done in other systems and what of it stands there (`runs.left`), for its page and for the window that ends runs. */
import type { Answer } from '../api/client.ts'
import type { Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'

export type Left = Answer<'runs.left'>
export type ActionLeft = Left['actions'][number]
export type StepLeft = NonNullable<Left['notDone']>[number]

/** One sentence for each number that is not nothing. */
export function inNumbers({ t }: Texts, { stand, unknown, atWork, takenBack }: Left['numbers']): string[] {
  if (stand + unknown + atWork + takenBack === 0) return [t('runs.behind.none')]
  if (stand + unknown + atWork === 0) return [t('runs.behind.allBack')]
  return [
    ...(stand > 0 ? [t('runs.behind.stand', { count: stand })] : []),
    ...(atWork > 0 ? [t('runs.behind.atWork', { count: atWork })] : []),
    ...(unknown > 0 ? [t('runs.behind.unknown', { count: unknown })] : []),
    ...(takenBack > 0 ? [t('runs.behind.takenBack', { count: takenBack })] : []),
  ]
}

/** `Book a refund · INV-4711`. */
export const nameOfAction = ({ title, action, about = [] }: ActionLeft): string => [title ?? action, ...(about.length > 0 ? [about.join(', ')] : [])].map(visible).join(' · ')

/** It stands there, and the package has an action that takes it back. */
export const canBeTakenBack = ({ state, contradiction, takenBack, undo }: ActionLeft): boolean => undo != null && takenBack === null && (state === 'done' || contradiction === 'happened_after_all')

/** How it stands: what was taken back and by whom, what nobody knows, and what is final. */
export function standOf({ t }: Texts, one: ActionLeft, moment: (at: string) => string): string | null {
  const { state, contradiction, takenBack: back, undo } = one
  if (back) {
    const at = moment(back.at)
    if (back.by === 'run') {
      const action = visible(back.title ?? back.action)
      return back.state === 'done' ? t('runs.behind.byRun', { action, at }) : back.state === 'unknown' ? t('runs.behind.byRun.unknown', { action }) : t('runs.behind.byRun.goesOn', { action })
    }
    const who = back.person === null ? t('shell.somebody') : visible(back.person.name ?? back.person.id)
    return back.state === 'done' ? t('undo.undone', { who, at }) : back.state === 'unknown' ? t('undo.unknown', { who }) : t('undo.goesOn', { who })
  }
  if (contradiction) return t(`runs.actions.against.${contradiction}`)
  if (state !== 'done') return t(`runs.actions.state.${state}`)
  return undo === undefined ? null : undo === null ? t('runs.behind.final') : t('runs.behind.canBe')
}

/** `never begun`, or `2 of 5 left undone, only if its condition had held`. */
export function missingOf({ t }: Texts, { state, items, isPossible }: StepLeft): string {
  const how = items && items.left < items.of ? t('runs.behind.step.items', { count: items.left, of: items.of }) : t(`runs.behind.step.${state}`)
  return isPossible ? t('runs.behind.step.possible', { how }) : how
}
