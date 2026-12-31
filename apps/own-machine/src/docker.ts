/**
 * MCH-9 (#2334): how this program calls `docker`. Everybody on a Linux machine may read the arguments of a program that runs, so the values of our own variables,
 * such as the company's proxy with its password, are given to `docker` in its environment and not among them.
 */
import { createDockerExec, type DockerExec } from '../../platform-api/src/modules/runners/providers/docker.ts'

const OURS = /^(NEXGILE_[A-Z0-9_]+)=([\s\S]*)$/

/** `-e NAME=value` as `-e NAME`, and the values beside it. */
export function withoutValues(args: readonly string[]): { args: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {}
  return {
    args: args.map((arg, i) => {
      const [, name, value] = (args[i - 1] === '-e' && OURS.exec(arg)) || []
      // docker takes the last of two with one name
      if (name === undefined || value === undefined) return arg
      env[name] = value
      return name
    }),
    env,
  }
}

export const machineDocker: DockerExec = (given, opts) => {
  const { args, env } = withoutValues(given)
  return createDockerExec('docker', env)(args, opts)
}
