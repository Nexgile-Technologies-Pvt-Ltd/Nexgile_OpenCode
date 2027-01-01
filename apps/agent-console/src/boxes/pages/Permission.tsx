/** Whether code may run in the area. It is off until an administrator allows it, and each change has a reason that stands in the record of the area. */
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import type { Box } from '../standing.ts'

export function Permission({ area, box, known, timeZone }: { area: AreaOfMe; box: Box; known: Shown<Box>; timeZone: string }) {
  const { t, language } = useTexts()
  const { switch: found } = box
  const isOn = found?.isOn ?? false
  return (
    <section aria-labelledby="box-may" className="min-w-0 rounded-lg border bg-paper p-4">
      <div className="flex min-w-0 items-start gap-3">
        <span aria-hidden className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5 ${isOn ? 'justify-end border-transparent bg-accent-solid' : 'border-subtle bg-fill-selected'}`}>
          <span className={`size-3.5 rounded-full ${isOn ? 'bg-on-accent' : 'bg-[color:var(--border-control)]'}`} />
        </span>
        <div className="min-w-0">
          <h2 id="box-may" className="font-semibold">
            {t('box.may')}
          </h2>
          <p className="text-label font-medium">{t(isOn ? 'box.may.on' : 'box.may.off')}</p>
        </div>
      </div>
      {found && (
        <p className="mt-2 text-label break-words text-secondary">
          {t(isOn ? 'box.may.on.by' : 'box.may.off.by', { who: visible(found.by.name ?? found.by.id), at: momentIn(language, Date.parse(found.at), timeZone) })} {t('box.may.why', { reason: visible(found.reason) })}
        </p>
      )}
      <p className="mt-2 text-label text-secondary">{t('box.may.more')}</p>
      {maySee({ needs: 'box.set' }, area.roles) && <div className="mt-3"><Turn key={String(isOn)} area={area.id} isOn={isOn} known={known} /></div>}
    </section>
  )
}

/** One for each direction: whoever writes a reason to allow it must not forbid it because somebody else was faster. */
function Turn({ area, isOn, known }: { area: string; isOn: boolean; known: Shown<Box> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const way = isOn ? 'forbid' : 'allow'
  return (
    <ReasonDialog
      label={t(`box.${way}`)}
      look={isOn ? 'usual' : 'main'}
      confirmLook="main"
      title={t(`box.${way}.title`)}
      confirm={t(`box.${way}.now`)}
      reasonLabel={t('box.reason')}
      send={(reason) => client('box.set', { params: { area }, body: { isOn: !isOn, reason } })}
      failed={({ error, isHeard }) => (error ? <ErrorWords error={error} /> : <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'box.unsure')}</Notice>)}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => (known.data?.switch?.isOn ?? false) !== isOn}
      said={() => t(isOn ? 'box.may.off' : 'box.may.on')}
      onDone={() => void known.refresh()}
      goesAway
    >
      <p className="text-label">{t(`box.${way}.more`)}</p>
    </ReasonDialog>
  )
}
