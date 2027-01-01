/** Saves what a person has changed about a role: with a reason, and never over the change of another person that they have not seen. */
import { useRef } from 'react'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { useKnown } from '../../settings/pages/known.tsx'
import { Refused } from '../../settings/pages/Refused.tsx'
import { Button } from '../../ui/Button.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { asksForTests, draftOf, keyOf, type ModelsOfArea, type Role, valueOf, wereTestedWith } from '../draft.ts'
import { levelsAskForTests } from '../levels.ts'
import type { Line } from '../standing.ts'
import type { Edit } from '../kept.ts'
import type { Saved } from './RoleCard.tsx'

interface SaveProps {
  area: string
  /** Of the person who is signed in. */
  me: string
  role: Role
  setting: NonNullable<Role['setting']>
  edit: Edit
  lines: readonly Line[]
  known: Shown<ModelsOfArea>
  /** Throws the changes away, and shows what holds. */
  takeNew(): void
  onSaved(): void
}

export function SaveRole({ area, me, role, setting, edit, lines, known, takeNew, onSaved }: SaveProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const { change } = setting
  const number = change?.number ?? null
  const isBehind = number !== edit.base
  const done = useRef<Saved | null>(null)
  const sent = useRef<number | null>(null)
  /** Behind the dialog nobody reads that somebody was faster: then the Runtime refuses, the dialog says it, and the next press saves over it. */
  const saw = useSaw(number)
  /** Such as that the model calls no tools, and agents need them. */
  const doubts = useKnown()
  const other = isBehind && change && (
    <Notice title={t('models.behind', { who: visible(change.by.name ?? change.by.id), at: momentIn(language, Date.parse(change.at), known.data?.timeZone) })}>
      <p className="wrap-anywhere">{t('changes.reason.is', { reason: visible(change.reason) })}</p>
      <p>{t('models.behind.next')}</p>
    </Notice>
  )
  const before = draftOf(setting.value)
  const isOther = JSON.stringify(before.models.map(keyOf)) !== JSON.stringify(edit.draft.models.map(keyOf))
  const waits = lines.filter(({ staysOut }, index) => index > 0 && staysOut !== null)
  const [first] = lines
  const priceProblem = first?.staysOut === 'no_price' ? 'models.save.noPrice' : first?.isPriceOpen ? 'models.save.priceOpen' : null
  return (
    <div className="space-y-3 rounded-lg border border-info/40 bg-info-tint p-3">
      <p className="text-label font-medium">{t('models.unsaved')}</p>
      {other}
      <div className="flex flex-wrap gap-3">
        <ReasonDialog
          label={t('models.save')}
          look="main"
          title={t('models.save.title', { role: visible(role.role) })}
          confirm={t('models.save.now')}
          reasonLabel={t('changes.reason')}
          onOpen={() => {
            saw.open()
            done.current = null
            doubts.begin()
          }}
          send={async (reason) => {
            sent.current = saw.saw
            done.current = null
            done.current = await saw.send((replaces) => client('settings.set', { params: { area, name: `models.${role.role}` }, body: { value: valueOf(edit.draft), replaces, reason, ...doubts.knows() } }))
          }}
          failed={(failure) => (
            <div className="space-y-3">
              {doubts.asks(failure) ?? <Refused failure={failure} />}
              {other}
            </div>
          )}
          refresh={() => void known.refresh()}
          at={known.at}
          hasArrived={({ reason }) => {
            const isThere = change !== null && change.number > (sent.current ?? 0) && change.by.id === me && change.reason === reason
            const isWaiting = setting.waits?.by.id === me && setting.waits.reason === reason
            if (isThere || isWaiting) done.current ??= { state: isWaiting ? 'waits' : 'changed', number: null, proposal: null }
            return isThere || isWaiting
          }}
          said={() => t(done.current?.state === 'waits' ? 'changes.said.waits' : 'models.saved')}
          onDone={() => void known.refresh().then(onSaved)}
          goesAway
        >
          {isOther && (
            <div className="text-label">
              <p className="font-medium">{t('models.save.order')}</p>
              <ol className="list-decimal ps-5">
                {edit.draft.models.map((one) => (
                  <li key={keyOf(one)} className="wrap-anywhere">
                    {visible(one.model)} · {visible(one.connection)}
                  </li>
                ))}
              </ol>
            </div>
          )}
          {first && priceProblem && (
            <Notice>
              <p className="wrap-anywhere">{t(priceProblem, { model: visible(first.one.model) })}</p>
            </Notice>
          )}
          <ul className="list-disc space-y-1 ps-5 text-label">
            <li>{t('models.save.when')}</li>
            {waits.length > 0 && <li className="wrap-anywhere">{t('models.save.untested', { models: new Intl.ListFormat(language).format(waits.map(({ one }) => `${visible(one.model)} (${visible(one.connection)})`)), count: waits.length })}</li>}
            {levelsAskForTests(edit.draft, setting.value) && <li className="wrap-anywhere">{t('models.levels.save.tests', { model: visible(edit.draft.models[0]!.model) })}</li>}
            {asksForTests(edit.draft, setting.value) && role.agents > 0 && <li>{wereTestedWith(edit.draft, role) ? t('models.save.tests.were') : t('models.save.tests', { count: role.agents })}</li>}
          </ul>
        </ReasonDialog>
        <Button onClick={takeNew}>{t(isBehind ? 'models.takeNew' : 'models.undo')}</Button>
      </div>
    </div>
  )
}
