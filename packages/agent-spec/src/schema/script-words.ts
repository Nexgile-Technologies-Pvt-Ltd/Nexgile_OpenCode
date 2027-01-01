/** The programs that a package brings along: of a step (SBX-2), and of a judge that is a program (EVA-5). */

/** The languages of the programs that a package can bring. Each is a part of the package: `scripts/<id>.py` and `scripts/<id>.js`. */
export const SCRIPT_LANGUAGES = ['python', 'javascript'] as const
export type ScriptLanguage = (typeof SCRIPT_LANGUAGES)[number]
/** Whether a part of a package, or what a step says, is one of them. */
export const isScriptLanguage = (name: unknown): name is ScriptLanguage => (SCRIPT_LANGUAGES as readonly unknown[]).includes(name)
export interface ScriptLimits { seconds?: number; memory_mb?: number }
/** What a program may have when its step or its judge says nothing. */
export const USUAL_SCRIPT_LIMITS = { seconds: 10, memory_mb: 256 } as const satisfies Required<ScriptLimits>
