/** The place in a frame for what waits in the other areas of the person (`OtherAreas.tsx`). Its code comes only for somebody with several. */
import { withLateTexts } from '../i18n/index.ts'
import { Quietly } from './Quietly.tsx'

const load = async () => (await withLateTexts(import('./OtherAreas.tsx'), 'elsewhere')).OtherAreas

export const Elsewhere = ({ area, areas }: { area: string; areas: readonly unknown[] }) => <Quietly load={load} isOn={areas.length > 1} area={area} />
