/** How the package of a run calls a tool. */
import { nameIn } from '../runs/types.ts'
import { visible } from '../ui/outside.ts'
import type { PackageNames } from './words.ts'

export const toolName = ({ tools }: PackageNames, kind: string, id: string): string => visible(nameIn(tools, `${kind}:${id}`) ?? id)
