/**
 * MCH-11 (docs/cloud/own-machines-windows-macos.md): a workspace on a company's own Windows or Mac runs as a user of that system, not in a container.
 * Nothing is imported here: the runner asks before it knows where its folders are.
 */

/** `windows` or `macos`, set by the program of the company's machine. */
export const OWN_SYSTEM_ENV = 'NEXGILE_OWN_SYSTEM';
export type OwnSystem = 'windows' | 'macos';

/** The system that this runner works on without a container; null in every container, whatever the variable says there. */
export function ownSystem(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): OwnSystem | null {
  const here = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : null;
  return here !== null && env[OWN_SYSTEM_ENV] === here ? here : null;
}
