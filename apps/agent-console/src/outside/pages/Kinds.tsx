/** Which values of a case an email may say. An email lies in mailboxes that nobody here sees, so it says none until somebody decides it. */
import { useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { done, type Kind, KINDS, type RulesPart } from '../rules.ts'
import { Refused } from './Refused.tsx'

export function Kinds({ area, rules: { kinds: now }, known, mayChange }: RulesPart) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [chosen, setChosen] = useState<readonly Kind[]>([])
  const [seen, setSeen] = useState<string | null>(null)
  const allowed = now?.kinds ?? []
  return (
    <section aria-labelledby="outside-kinds" className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id="outside-kinds" className="mb-1 text-label-lg font-semibold">
        {t('outside.kinds')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('outside.kinds.more')}</p>
      <dl className="divide-y divide-subtle">
        {KINDS.map((kind) => (
          <div key={kind} className="flex items-baseline justify-between gap-4 py-2">
            <dt className="min-w-0 break-words first-letter:uppercase">{t(`outside.kind.${kind}`)}</dt>
            <dd className={`shrink-0 text-label ${allowed.includes(kind) ? 'font-semibold' : 'text-secondary'}`}>{t(allowed.includes(kind) ? 'outside.kinds.yes' : 'outside.kinds.no')}</dd>
          </div>
        ))}
      </dl>
      {now && (
        <p className="mt-2 text-label break-words text-secondary">
          {t('outside.kinds.by', { who: visible(now.setBy), at: momentIn(language, Date.parse(now.setAt)) })} {t('box.may.why', { reason: visible(now.reason) })}
        </p>
      )}
      {mayChange && (
        <div className="mt-3">
          <ReasonDialog
            label={t('outside.kinds.change')}
            confirmLook="main"
            title={t('outside.kinds.title')}
            confirm={t('outside.change.now')}
            reasonLabel={t('box.reason')}
            isForm
            onOpen={() => {
              setChosen(allowed)
              setSeen(now?.setAt ?? null)
            }}
            send={(reason) => done(client('outside_rules.allow_kinds', { params: { area }, body: { kinds: [...chosen], seen, reason } }))}
            failed={(failure) => <Refused failure={failure} />}
            refresh={() => void known.refresh()}
            at={known.at}
            hasArrived={() => KINDS.every((kind) => (known.data?.kinds?.kinds ?? []).includes(kind) === chosen.includes(kind))}
            said={() => t('outside.kinds.done')}
            onDone={() => void known.refresh()}
          >
            <fieldset className="text-label">
              <legend className="mb-1 font-medium">{t('outside.kinds.choose')}</legend>
              {KINDS.map((kind) => (
                <label key={kind} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                  <input type="checkbox" checked={chosen.includes(kind)} onChange={({ target }) => setChosen(target.checked ? [...chosen, kind] : chosen.filter((other) => other !== kind))} />
                  <span className="min-w-0 break-words first-letter:uppercase">{t(`outside.kind.${kind}`)}</span>
                </label>
              ))}
            </fieldset>
          </ReasonDialog>
        </div>
      )}
    </section>
  )
}
