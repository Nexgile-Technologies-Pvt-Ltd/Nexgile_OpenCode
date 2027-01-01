/**
 * MCH-11 (docs/cloud/own-machines-windows-macos.md): a workspace on a company's own Windows or Mac runs as a user of that system, not in a container.
 * Nothing is imported here: the runner asks before it knows where its folders are.
 */

/** `windows` or `macos`, set by the program of the company's machine. */
export const OWN_SYSTEM_ENV = 'NEXGILE_OWN_SYSTEM';
export type OwnSystem = 'windows' | 'macos';

/**
 * Windows looks for a program that is called by its name in the folder that it is to work in before it looks in PATH, so the runner's own `git status` in a repository
 * would run a `git.exe` of that repository. Not with this variable, which Bun, Node and cmd.exe ask for. Commands of people and agents do not get it: theirs may call a
 * script of the folder by its name, as everywhere on Windows.
 */
export const NO_PROGRAM_OF_THE_FOLDER_ENV = 'NoDefaultCurrentDirectoryInExePath';

/** The system that this runner works on without a container; null in every container, whatever the variable says there. */
export function ownSystem(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): OwnSystem | null {
  const here = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : null;
  return here !== null && env[OWN_SYSTEM_ENV] === here ? here : null;
}

/** What names the ports of the runner itself on its machine: its own two, and those of the program of the machine that lead it out and to the platform. */
const PORTS = ['NEXGILE_RPC_PORT', 'NEXGILE_HEALTH_PORT', 'NEXGILE_EGRESS_BROWSE_PORT'] as const;
const ADDRESSES = ['NEXGILE_PLATFORM_URL', 'HTTPS_PROXY', 'HTTP_PROXY'] as const;

/** The ports at `localhost` that a command has no business with: in a container it never sees them. */
export function ownLocalPorts(env: NodeJS.ProcessEnv = process.env): number[] {
  const named = PORTS.map(name => Number(env[name]));
  const addressed = ADDRESSES.map(name => (URL.canParse(env[name] ?? '') ? new URL(env[name]!) : null)).map(url => (url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ? Number(url.port) : 0));
  return [...new Set([...named, ...addressed])].filter(port => Number.isInteger(port) && port > 0 && port <= 65_535);
}
