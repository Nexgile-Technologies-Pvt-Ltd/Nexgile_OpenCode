/**
 * zod's object parser compiles a fast path with `new Function` unless told not to, and even its
 * probe for that (`allowsEval`) is a policy violation under the app's `script-src`, which allows no
 * eval (WEB-10). `main.tsx` imports this first, before any module that makes a schema
 * (`@nexgile/platform-client`), so every zod schema of the page parses without compiling code.
 */
import { config } from 'zod'

config({ jitless: true })
