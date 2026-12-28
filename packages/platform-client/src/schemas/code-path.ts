/** Where code stands in a repository: used by the sources of a requirement and by a comment that names lines of code. */
import { z } from 'zod'

export const CODE_PATH_MAX_CHARS = 1024
/** `owner/name` of a repository. */
export const CODE_REPOSITORY_MAX_CHARS = 512

/** A file of a repository: relative, with `/`, without `.` or `..`; a `./` or `/` in front is left out. */
export const CodePath = z
  .string()
  .trim()
  .max(CODE_PATH_MAX_CHARS)
  .transform((value) => value.replace(/^(?:\.?\/)+/, ''))
  .refine((value) => value.length > 0 && !/[\p{Cc}\\]/u.test(value) && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..'), 'must be the path of a file in the repository, such as src/billing/refund.ts')
