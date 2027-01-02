import type { Tone } from './run-words'

export const TONES: Readonly<Record<Tone, string>> = { busy: 'bg-accent-tint text-accent', warn: 'bg-info-tint text-info', good: 'bg-success-tint text-success', quiet: 'bg-fill-selected text-secondary', bad: 'bg-destructive-tint text-destructive' }
