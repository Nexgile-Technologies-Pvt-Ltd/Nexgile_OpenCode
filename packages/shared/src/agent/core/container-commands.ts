/**
 * Which words of a Docker, Podman or kubectl line name files of this machine, and which name files in the container.
 *
 * `docker run -v "$PWD/site:/site" -w /site shop:test` asked as "Writes outside the connected folders (/site)", so a
 * thread in the cloud waited on a person who had nothing to decide (a day with the machines, #2402). A folder that the
 * container gets from this machine still counts, also where it stood unseen before: `--volume=/etc:/x`, `-v ..:/x` and
 * `--mount type=bind,source=/etc,target=/x` asked nobody.
 */

import { commandBaseName, optionLength } from './shell-commands.ts';

/** A word of the line that names a file or folder of this machine. `all`: with everything below it. */
interface HostFile {
  word: string;
  access: 'read' | 'write';
  all?: true;
}

export interface ContainerLine {
  hostFiles: HostFile[];
  /** Which arguments are settled by that: what names files in the container, and what `hostFiles` says better. */
  settled: ReadonlySet<number>;
}

/** Options of `run`, `create` and `exec`, also of `docker compose`, that take the next word as their value. */
const VALUE_OPTIONS = new Set(('--add-host --annotation --attach --blkio-weight --blkio-weight-device --cap-add --cap-drop --cgroup-parent --cgroupns --cidfile '
  + '--cpu-count --cpu-percent --cpu-period --cpu-quota --cpu-rt-period --cpu-rt-runtime --cpu-shares --cpus --cpuset-cpus --cpuset-mems --detach-keys --device '
  + '--device-cgroup-rule --device-read-bps --device-read-iops --device-write-bps --device-write-iops --dns --dns-option --dns-search --domainname --entrypoint --env '
  + '--env-file --expose --gpus --group-add --health-cmd --health-interval --health-retries --health-start-interval --health-start-period --health-timeout --hostname '
  + '--index --io-maxbandwidth --io-maxiops --ip --ip6 --ipc --isolation --kernel-memory --label --label-file --link --link-local-ip --log-driver --log-opt --mac-address '
  + '--memory --memory-reservation --memory-swap --memory-swappiness --mount --name --net --net-alias --network --network-alias --oom-score-adj --pid --pids-limit '
  + '--platform --publish --pull --restart --runtime --security-opt --shm-size --stop-signal --stop-timeout --storage-opt --sysctl --tmpfs --ulimit --user --userns --uts '
  + '--volume --volume-driver --volumes-from --workdir').split(' '));
const SWITCHES = new Set(('--build --detach --disable-content-trust --help --init --interactive --no-deps --no-healthcheck --oom-kill-disable --privileged --publish-all '
  + '--quiet --quiet-pull --read-only --remove-orphans --replace --rm --service-ports --sig-proxy --tty --use-aliases').split(' '));
/** `-itv /a:/b`: switches, then at most one letter with a value, which may follow at once. */
const LETTERS = /^-([ditPqT]*)([acehlmpuvw])?(.*)$/;
const LETTER_OPTIONS: Readonly<Record<string, string>> = { v: '--volume', w: '--workdir' };

/** The value is a path in the container, or a program there. */
const IN_CONTAINER = new Set(['--workdir', '--tmpfs', '--entrypoint']);

/** `$PWD/site` and `"$(pwd)"/site` are the folder that the line runs in. */
const ownFolder = (word: string) => word.replaceAll('"', '').replace(/^(?:\$PWD|\$\{PWD\}|\$\(pwd\)|`pwd`)(?=$|[\\/])/, '.');
/** A name alone is a volume that Docker keeps. */
const isPath = (word: string) => /[\\/~$]/.test(word) || /^\.{1,2}$/.test(word);

/** What `-v` takes from this machine: nothing for a volume with a name, or without one. */
function sourceOfVolume(volume: string): string | undefined {
  const at = volume.indexOf(':', /^"?[A-Za-z]:[\\/]/.test(volume) ? 3 : 0);
  const source = at === -1 ? '' : ownFolder(volume.slice(0, at));
  return isPath(source) ? source : undefined;
}

/** What `--mount` takes from this machine, also by way of a volume that stands for a folder (`volume-opt=device=/etc`). */
function sourcesOfMount(mount: string): string[] {
  return mount.split(',').flatMap((field) => {
    const [, source] = /^(?:source|src|volume-opt=device)=(.*)$/.exec(field.replaceAll('"', '')) ?? [];
    return source !== undefined && isPath(ownFolder(source)) ? [ownFolder(source)] : [];
  });
}

/** The option a word is, its value where it stands in the same word, and whether the next word is its value; null for one that is not known. */
function readOption(word: string): { option: string; value?: string; takesNext: boolean } | null {
  if (word.startsWith('--')) {
    const at = word.indexOf('=');
    if (at !== -1) return { option: word.slice(0, at), value: word.slice(at + 1), takesNext: false };
    return VALUE_OPTIONS.has(word) ? { option: word, takesNext: true } : SWITCHES.has(word) ? { option: word, takesNext: false } : null;
  }
  const [, , letter, rest = ''] = LETTERS.exec(word) ?? [];
  if (letter === undefined) return rest === '' ? { option: word, takesNext: false } : null;
  const option = LETTER_OPTIONS[letter] ?? `-${letter}`;
  return rest === '' ? { option, takesNext: true } : { option, value: rest.replace(/^=/, ''), takesNext: false };
}

/** Options of `kubectl cp` that take the next word as their value, beside those that stand before every subcommand. */
const POD_OPTIONS = new Set(['-c', '--container', '--retries']);

/** The files of `cp`: `web:/var/log/x` and `shop/web-0:/x` are in a container, `C:\\x` and `./a` are on this machine. */
function copied(argv: readonly string[], from: number): ContainerLine {
  const operands: Array<{ word: string; index: number }> = [];
  for (let index = from; index < argv.length; index += 1) {
    const length = POD_OPTIONS.has(argv[index]!) ? 2 : optionLength(argv, index);
    if (length === 0) operands.push({ word: argv[index]!, index });
    else index += length - 1;
  }
  return {
    hostFiles: operands.flatMap(({ word, index }) => /^(?:\w[\w.-]*\/)?\w[\w.-]+:/.test(word) ? []
      : [index === operands.at(-1)!.index ? { word, access: 'write' as const } : { word, access: 'read' as const, all: true as const }]),
    settled: new Set(operands.map(({ index }) => index - 1)),
  };
}

/** `kubectl exec web-0 -- cat /etc/hosts`: what stands behind the `--` runs in the pod. */
function inPod(argv: readonly string[], from: number): ContainerLine | null {
  const at = argv.indexOf('--', from);
  return at === -1 ? null : { hostFiles: [], settled: new Set(argv.map((_, index) => index).slice(at)) };
}

/**
 * Reads the line of `docker run`, `create`, `exec` and `cp`, of Podman's, of `docker compose`, and of `kubectl exec` and
 * `cp`. Null for every other line, and for one with an option that is not known: its words are then read as those of any
 * program, which asks sooner. The numbers in `settled` count the arguments, without the program.
 */
export function containerLine(argv: readonly string[]): ContainerLine | null {
  const name = commandBaseName(argv[0] ?? '');
  if (!/^(?:docker|docker-compose|podman|kubectl|oc)$/.test(name)) return null;
  const words = name === 'docker-compose' ? ['docker', ...argv.slice(1)] : argv;
  let at = 1;
  const passOptions = () => {
    for (let length = optionLength(words, at); length > 0; length = optionLength(words, at)) at += length;
  };
  passOptions();
  const group = words[at];
  if (group === 'container' || group === 'compose') {
    at += 1;
    passOptions();
  }
  const does = words[at];
  if (does === 'cp') return copied(words, at + 1);
  if (name === 'kubectl' || name === 'oc') return does === 'exec' ? inPod(words, at + 1) : null;
  if (does !== 'run' && does !== 'exec' && !(does === 'create' && group !== 'compose' && name !== 'docker-compose')) return null;

  const hostFiles: HostFile[] = [];
  const settled = new Set<number>();
  for (at += 1; at < words.length && words[at]!.startsWith('-'); at += 1) {
    const read = readOption(words[at]!);
    if (!read) return null;
    if (read.takesNext) at += 1;
    const value = read.takesNext ? words[at] ?? '' : read.value ?? '';
    const sources = read.option === '--volume' ? [sourceOfVolume(value)].filter(source => source !== undefined)
      : read.option === '--mount' ? sourcesOfMount(value)
        : read.option === '--device' ? [/^(?:[A-Za-z]:(?=[\\/]))?[^:]*/.exec(value)![0]] : undefined;
    for (const word of sources ?? []) hostFiles.push({ word, access: 'write' });
    if (read.option === '--env-file' || read.option === '--label-file') hostFiles.push({ word: value, access: 'read' });
    else if (!sources && !IN_CONTAINER.has(read.option)) continue;
    settled.add(at - 1);
  }
  // The image or the container, and what runs in it
  for (; at < words.length; at += 1) settled.add(at - 1);
  return { hostFiles, settled };
}
