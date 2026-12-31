/** Every kind of setting that needs a system outside, or something that a person connected, is made, read, changed and deleted by a token (CLI-10), against PostgreSQL. */
import { afterAll } from 'bun:test'
import { eachKind } from './each-kind.ts'
import { closeOutside, OUTSIDE, outsideDeps } from './outside.ts'
import { openSettingsWorld } from './settings-world.ts'

openSettingsWorld({ deps: outsideDeps })
eachKind(OUTSIDE)
afterAll(closeOutside)
