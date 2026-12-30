/** `areas/<area>/evidence`: what the record of the area shows for whoever checks the rules of a standard (GRD-1). */
import { EvidencePage } from '../evidence/pages/EvidencePage.tsx'
import type { ConsolePageProps } from './index.ts'

export const Evidence = ({ area }: ConsolePageProps) => <EvidencePage area={area} />
