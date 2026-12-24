/** The codes a shell gives a program ended by SIGHUP, SIGINT (Ctrl+C) and SIGTERM: 128 and the signal's number. */
const STOPPED_CODES: ReadonlySet<number> = new Set([129, 130, 143]);

/** What the terminal keeps for a program somebody asked to stop, whatever ended it. */
export const STOPPED_EXIT_CODE = 143;

/**
 * The exit code of a program in a terminal. One a signal ended (stopped, or killed because the memory ran out) has none
 * of its own: the terminal says 0, which read as a success.
 */
export function programExitCode(end: { exitCode: number; signal?: number }): number {
  return end.signal ? 128 + end.signal : end.exitCode;
}

/** Whether the program was stopped by a person or an agent, rather than ending or failing on its own. */
export function wasStopped(exitCode: number | null): boolean {
  return exitCode !== null && STOPPED_CODES.has(exitCode);
}

/** "stopped" or "exited (code 1)", as an agent reads it */
export function exitText(exitCode: number | null): string {
  return wasStopped(exitCode) ? 'stopped' : `exited (code ${exitCode ?? 'unknown'})`;
}
