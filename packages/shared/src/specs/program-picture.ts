/**
 * DBR-10: the name of the picture that belongs to a call of `record_screen` or `record_try`. The runner takes the picture and
 * the platform keeps the screen and the try: both make the name from the call's own input, so neither has to tell the other.
 * A screen that is described again, or a value that is tried again, has the name it had, and its newest picture stays.
 */
import { createHash } from 'node:crypto';

const key = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().toLowerCase() : '');

/** 32 hexadecimal characters; null for any other tool, and for a call without a name. */
export function programPictureName(tool: string, input: unknown): string | null {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  let parts: string[];
  if (tool === 'record_screen') parts = ['screen', key(v.name)];
  else if (tool === 'record_try') parts = ['try', key(v.screen), key(v.field), typeof v.value === 'string' ? v.value : ''];
  else return null;
  if (!parts[1]) return null;
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}
