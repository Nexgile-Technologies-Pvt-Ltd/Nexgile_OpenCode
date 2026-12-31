/** How the interface names a class of information, and what it says of one that somebody states of what they give (GRD-3). */
import { INFORMATION_CLASSES, type InformationClass, nameOfClass } from '@nexgile/agent-spec/classes'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'

export const Class = z.enum(INFORMATION_CLASSES)
export const NamedClass = z.object({ id: Class, name: z.string() })
export const namedClass = (one: InformationClass) => ({ id: one, name: nameOfClass(one) })

/** The class that somebody says of what they give, such as a file or the input of a case. Refused where the area has no such class: it would hold nothing back, and whoever said it would think that it does. */
export function classStated({ classes, classChanges }: Pick<Runtime, 'classes' | 'classChanges'>, area: string, said: InformationClass | undefined): InformationClass | undefined {
  if (said === undefined || classChanges.choices(area).includes(said)) return said
  const message = classes.isOn(area) ? 'is no class of the rules of this area' : 'cannot be said: this area has no rules for classes of information'
  throw new HttpError('bad_request', `"class" ${message}.`, { fields: [{ field: 'class', message }] })
}
