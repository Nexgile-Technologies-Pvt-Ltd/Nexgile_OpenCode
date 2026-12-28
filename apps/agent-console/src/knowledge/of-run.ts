import { areaPath } from '../state/address.ts'

/** The page on which somebody asks once more what a run has asked a knowledge base (KBS-5). The question is not in the address: that would keep it in the log of every proxy on the way. By itself, because the page of a run needs nothing else of a base. */
export const searchOfRunPath = (area: string, base: string, run: string, read: string): string => `${areaPath(area, 'knowledge-bases', base, 'test')}?${new URLSearchParams({ run, read })}`
