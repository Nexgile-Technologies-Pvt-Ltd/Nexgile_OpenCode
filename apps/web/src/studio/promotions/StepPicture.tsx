/** A small picture of the step that both branches changed, with the steps beside it: where in the workflow the question is. It is a page of its own, because most questions have no step. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { around, arrange, partOfPicture, pictureOf, pixel, startZoom, type Picture, type PictureLane } from '@nexgile/agent-picture'
import { contextOf } from '../canvas/facts'
import { PictureView } from '../canvas/PictureView'

/** The step before it and the one after it, in the same lane. */
function neighbours(picture: Picture, key: string): ReadonlySet<string> {
  const lanes: PictureLane[] = [picture.main, ...(picture.failure ? [picture.failure] : []), ...picture.steps.flatMap(({ lanes, failure }) => [...lanes, ...(failure ? [failure] : [])])]
  const lane = lanes.find(({ steps }) => steps.some((step) => step.key === key))
  const at = lane?.steps.findIndex((step) => step.key === key) ?? -1
  return new Set([key, ...(lane && at !== -1 ? [lane.steps[at - 1]?.key, lane.steps[at + 1]?.key] : [])].filter((one) => one !== undefined))
}

export default function StepPicture({ files, model, workflow, step }: { files: PackageFiles; model: PackageModel; workflow: string; step: string }) {
  const { t } = useTranslation()
  const whole = useMemo(() => pictureOf(`workflows/${workflow}.yaml`, model.workflows[workflow]), [model, workflow])
  const key = whole.steps.find(({ id }) => id === step)?.key
  const picture = useMemo(() => {
    if (key === undefined) return null
    const shown = neighbours(whole, key)
    return { ...partOfPicture(whole, (one) => shown.has(one.key)), id: `${whole.id} ${key}` }
  }, [whole, key])
  const arrangement = useMemo(() => picture && arrange(picture), [picture])
  const context = useMemo(() => picture && contextOf(t, model, picture, files), [t, model, picture, files])
  const words = useMemo(() => new Map(key === undefined ? [] : [[key, t('studio.promotions.through.here')]]), [key, t])
  const [active, setActive] = useState(key ?? null)
  const [zoom, setZoom] = useState<number | null>(null)
  const [room, setRoom] = useState<HTMLDivElement | null>(null)
  if (!picture || !arrangement || !context || key === undefined) return null
  // the lane of a step that is inside another one needs more room than the dialog has at once
  const isInside = around(picture, key).length > 0
  return (
    <div ref={setRoom} className={`flex min-w-0 flex-col overflow-hidden rounded-lg border border-border ${isInside ? 'h-80' : 'h-64'}`} data-step-picture={step}>
      {room && (
        <PictureView
          picture={picture} context={context} words={words} came={NOTHING} arrangement={arrangement} zoom={zoom ?? startZoom(arrangement.width, room.clientWidth / pixel())} onZoom={setZoom}
          active={active} open={key} found={NONE} onActive={setActive} onOpen={setActive} notes={null} onPlace={null}
        />
      )}
    </div>
  )
}
const NOTHING: ReadonlyMap<string, never> = new Map<string, never>()
const NONE: ReadonlySet<string> = new Set()
