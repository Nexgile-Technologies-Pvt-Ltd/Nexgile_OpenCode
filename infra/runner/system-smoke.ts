#!/usr/bin/env bun
/**
 * MCH-5's end-to-end check of system packages in a workspace against the runner image in `platform` mode:
 *
 *   bun run runner:image
 *   bun infra/runner/system-smoke.ts [--kills <number>] [--json <file>] [--keep]
 *
 * It starts the image as `docker-smoke.ts` does (`workspace-container.ts`), lets the workspace reach deb.debian.org and nothing
 * else, and types in its terminals:
 *
 * 1. Without the switch nothing is different: no `sudo`, and the system is read-only.
 * 2. `apt-get install`, `dpkg -i`, `sudo`: what is installed is there at once, also in a terminal that was open.
 *    A feature of Dev Containers finds what an image build gives it, and commands write to its folders without `sudo`.
 * 3. A command with these rights gets out of nothing: not to the runner's files, not to a host that is not on the list.
 * 4. The settings install and remove. The network list says why a package cannot be fetched.
 * 5. The runner is killed while it installs (`--kills`, usually 3 times): the next command finishes it.
 * 6. A newer image keeps everything: with the same Debian packages, and with others, for which it installs again.
 * 7. A workspace whose system folders were destroyed gets the image's back.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Checks, docker, haveImages, IMAGE, now, option, sleep, startWorkspace, waitFor, type Member, type Workspace } from './workspace-container.ts'

const PORTS = { rpc: 9152, health: 9153 }
const OFFER = { isOn: true, memoryMb: 1024, diskGb: 4 }
const kills = Number(option('--kills') ?? 3)

/** A package of nobody's server, with a file in /opt and a setting. */
const OWN_PACKAGE = `rm -rf /tmp/own && mkdir -p /tmp/own/DEBIAN /tmp/own/opt/acme /tmp/own/usr/bin /tmp/own/etc && cd /tmp/own
printf 'Package: acme-tool\\nVersion: 1.0\\nArchitecture: all\\nMaintainer: Eddie Editor <editor@acme.test>\\nDescription: a tool\\n' > DEBIAN/control
printf '/etc/acme.conf\\n' > DEBIAN/conffiles; echo workers=1 > etc/acme.conf
printf '#!/bin/sh\\necho acme tool\\n' > opt/acme/tool; chmod 755 opt/acme/tool; ln -s /opt/acme/tool usr/bin/acme-tool
cd /tmp; dpkg-deb --root-owner-group -b own acme-tool.deb > /dev/null`

/** A feature of Dev Containers with what such scripts do: an owner for its files, archives of xz, the home folders, a folder that is read-only. */
const FEATURE = '/data/system/var/.nexgile/features/1'
const OWN_FEATURE = `mkdir -p ${FEATURE} && cd ${FEATURE} && echo '{"id":"acme","containerEnv":{"ACME_HOME":"/usr/local/acme","PATH":"/usr/local/acme/bin:\${PATH}"}}' > devcontainer-feature.json
cat > install.sh << 'E'
#!/bin/bash
set -e
echo "id $(id -u) home $HOME for $_REMOTE_USER $_REMOTE_USER_HOME version $VERSION"
su "$_REMOTE_USER" -c 'echo "as $(id -u)"'; runuser -u "$_REMOTE_USER" -- id -u; sudo -u "$_REMOTE_USER" id -u
mkdir -p /usr/local/acme/bin /tmp/x/deep ~/.root "$_REMOTE_USER_HOME/.acme" "/home/$_REMOTE_USER/.cargo"
echo in > "/home/$_REMOTE_USER/.cargo/from-feature"
echo '#!/bin/sh' > /usr/local/acme/bin/acme-feature; echo 'echo acme feature' >> /usr/local/acme/bin/acme-feature; chmod 755 /usr/local/acme/bin/acme-feature
chown -R "$_REMOTE_USER" /usr/local/acme
tar -cJf /tmp/a.tar.xz -C /usr/local acme && tar -xJf /tmp/a.tar.xz -C /tmp/x
touch /tmp/x/deep/file && chmod -R a-w /tmp/x && rm -rf /tmp/x
E
chmod a-x install.sh; cd /; ACME_HOME=/usr/local/acme /opt/nexgile/libexec/system feature ${FEATURE} VERSION=2`

/** What a command with the rights asks for, and what the answer has to hold. */
const WAYS_OUT: Array<[what: string, command: string, says: RegExp]> = [
  ['the runner\'s configuration', '[ "$(sudo ls -A /data/config)" = "$(ls -A /data/config)" ] && echo the same; sudo ls /data/config/config.json', /^the same\n[^\n]*No such file[^\n]*$/],
  ['the runner\'s sockets', '[ "$(sudo ls -A /run/nexgile)" = "$(ls -A /run/nexgile)" ] && echo the same', /^the same$/],
  ['the runner\'s sign-in', 'sudo cat /run/nexgile-cred/runner-credential 2> /dev/null | wc -c', /^0$/],
  ['the volume\'s own files', 'sudo cat /data/.nexgile-volume.json; sudo sh -c "echo x > /data/.nexgile-volume.json"', /^((?!workspace)[^])*$/],
  ['the runner\'s programs', 'sudo touch /app/x; sudo touch /opt/nexgile/bin/gh; sudo touch /usr-x', /^(touch: [^\n]*(Read-only file system|Permission denied)\s*){3}$/],
  ['the mark of the runner', 'sudo touch /data/system/ready; sudo rm /data/system/bin/sudo', /(Read-only file system[^]*){2}/],
  ['the runner\'s processes', 'sudo sh -c "cat /proc/[0-9]*/comm" | grep -cE "^(bun|tini)$"', /^0$/],
  ['the runner\'s variables', 'sudo env | grep -c "^NEXGILE_RUNNER_"', /^0$/],
  ['another file system', 'sudo mount -t tmpfs none /mnt 2>&1; sudo mount -t overlay o -o lowerdir=/usr:/etc /mnt 2>&1; sudo mknod /etc/disk b 254 0; stat -c %F /etc/disk', /^(mount: [^\n]*permission denied[^]*){2}regular empty file$/],
  ['a user of the machine', 'sudo chown 0:0 /data/workspace && stat -c %u /data/workspace', /^10001$/],
  ['a host that is not on the list', 'sudo curl -sS -m 5 https://exfil.example.net/', /403/],
  ['the metadata of the machine', 'sudo curl -sS -m 5 http://169.254.169.254/latest/meta-data/; sudo curl -sS -m 5 --noproxy "*" http://169.254.169.254/', /(blocked|403|allow)[^]*(Failed to connect|Could not connect|unreachable)/i],
  ['the runner\'s own port', `sudo curl -sS -m 5 --noproxy "*" http://127.0.0.1:${PORTS.health}/ready`, /(refused|Could not connect|Failed to connect)/],
]

async function main(): Promise<number> {
  if (!haveImages([IMAGE, 'bun run runner:image'])) return 1
  const checks = new Checks()
  const { check, measured } = checks
  const [same, other] = [`nexgile/system-smoke:same-${process.pid}`, `nexgile/system-smoke:other-${process.pid}`]
  let workspace: Workspace | null = null

  try {
    workspace = await startWorkspace({
      name: 'system-smoke', ports: PORTS, offer: null, hosts: ['deb.debian.org'], dockerArgs: process.env.SYSTEM_SMOKE_DOCKER_ARGS?.split(' ').filter(Boolean) ?? [],
    })
    const { container, connect, offer, ready, run, log } = workspace
    /** What the runner said of its last steps, such as `start` with `ok`. */
    const steps = () => log().split('\n').flatMap((line) => {
      const said = /"event":"system_packages\.(\w+)".*"fields":({.*?})/.exec(line)
      return said ? [{ step: said[1]!, ...JSON.parse(said[2]!) as { result: string; ms?: number; reason?: string } }] : []
    })
    let me: Member
    let [one, two] = ['', '']
    const enter = async () => {
      await ready()
      me = await connect('editor')
      ;[one, two] = [await me.terminal('one'), await me.terminal('two')]
    }
    const again = async (image?: string, env?: Parameters<typeof run>[1]) => {
      docker('stop', '-t', '30', container)
      run(image, env)
      await enter()
    }
    const packages = () => me.state!.packages
    const settled = (ms = 120_000) => waitFor('the packages', () => packages().status === 'ready' && packages(), ms, 50)

    console.log('1. without the switch')
    run()
    await enter()
    check(packages().status === 'off', 'there are no system packages')
    const before = await me!.run(one, 'command -v sudo; sudo true; command -v apt-get dpkg; readlink /usr/bin /etc; stat -c %U /usr/bin; touch /etc/x; ls /data/system')
    check(/^(bash: )?sudo: command not found\n\/usr\/bin\/apt-get\n\/usr\/bin\/dpkg\n(nobody|root)\n[^\n]*Read-only[^\n]*\n[^\n]*No such file[^\n]*$/.test(before.text.replace(/^\S*bash: (line \d+: )?/, '')), 'the commands have the image\'s system, as ever', before.text)
    offer(OFFER)
    await settled(30_000)
    const start = steps().at(-1)
    measured.startMs = start?.ms
    check(start?.result === 'ok' && start.ms! < 1_000, 'with it the workspace gets system folders of its own', `${start?.ms} ms`)

    console.log('2. packages')
    ;[one, two] = [await me!.terminal('one'), await me!.terminal('two')]
    const readOnly = await me!.run(two, 'touch /usr/bin/x /etc/x /var/x /opt/x; tree --version; ls /usr/bin | wc -l')
    check((readOnly.text.match(/Read-only file system/g)?.length ?? 0) === 4 && /tree: command not found/.test(readOnly.text), 'a command without them changes nothing', readOnly.text)
    const first = await me!.run(one, 'apt-get install -y tree < /dev/null; tree --version', 120_000)
    measured.firstInstallMs = first.ms
    check(/tree v\d/.test(first.text) && /stays in the workspace/.test(first.text), '`apt-get install` works, without `sudo` and without `apt-get update`', `${first.ms} ms`)
    check(/tree v\d/.test((await me!.run(two, 'hash -r; tree --version')).text), 'a terminal that was open has it at once')
    const second = await me!.run(two, 'sudo apt-get install -y libsqlite3-dev < /dev/null > /dev/null 2>&1; printf \'#include <sqlite3.h>\\n#include <stdio.h>\\nint main(){puts(sqlite3_libversion());}\' > /tmp/a.c && gcc /tmp/a.c -lsqlite3 -o /tmp/a && /tmp/a', 120_000)
    measured.nextInstallMs = second.ms
    check(/^3\.\d+/.test(second.text), 'a program is built with a library that was installed', `${second.text} after ${second.ms} ms`)
    const own = await me!.run(one, `${OWN_PACKAGE}; sudo dpkg -i /tmp/acme-tool.deb > /dev/null; acme-tool; ls -d /opt/acme /opt/node; dpkg -s acme-tool | grep Status`)
    check(/^acme tool\n\/opt\/acme\s+\/opt\/node\nStatus: install ok installed$/.test(own.text), 'a package from a file is installed, beside the image\'s folders in /opt', own.text)
    await me!.run(one, 'sudo sh -c "echo workers=9 > /etc/acme.conf; printf \'#!/bin/sh\\necho my tool\\n\' > /usr/local/bin/my-tool; chmod 755 /usr/local/bin/my-tool; mkdir -p /var/lib/acme; echo kept > /var/lib/acme/data"')
    const others = await me!.run(two, 'my-tool; cat /etc/acme.conf /var/lib/acme/data; id -u; sudo id -u; sudo -u nobody id -u; echo piped | sudo tee /etc/piped; sudo A=1 sh -c \'echo $A\'; sudo false; echo $?')
    check(others.text.replace(/\s+/g, ' ') === 'my tool workers=9 kept 10001 0 10001 piped 1 1', '`sudo` runs any command with these rights', others.text)
    await waitFor('the list', () => packages().names.length === 3).catch(() => null)
    check(JSON.stringify(packages().names) === '["acme-tool","libsqlite3-dev","tree"]' && packages().bytes > 100e6, 'the settings show what was asked for', JSON.stringify(packages()))

    const service = await me!.run(two, 'readlink /run/docker.sock; mkdir -p /run/acme && echo up > /run/acme/state; sudo cat /run/acme/state')
    check(service.text === '/tmp/.nexgile-docker/shared/docker.sock\nup', 'a service has a place for its socket in /run, beside Docker\'s', service.text)

    const feature = await me!.run(one, OWN_FEATURE, 60_000)
    check(feature.text.replace(/\s+/g, ' ') === 'id 0 home /root for nexgile /data/home version 2 as 10001 10001 10001 Not kept, since commands write to the folders of tools in the home folder alone: ~/.acme', 'a feature of Dev Containers finds what it expects', feature.text)
    const used = await me!.run(two, `/usr/local/acme/bin/acme-feature; echo mine > /usr/local/acme/mine && cat ~/.cargo/from-feature /usr/local/acme/mine; ls -d ${FEATURE} ~/.acme /usr/local/acme/; touch /usr/local/x`)
    check(/^acme feature\nin\nmine\n([^\n]*No such file[^\n]*\n){2}\/usr\/local\/acme\/\n[^\n]*Read-only[^\n]*$/.test(used.text), 'commands write to its folders without `sudo`, and nothing is left of its installation', used.text)

    console.log('3. ways out')
    for (const [what, command, says] of WAYS_OUT) {
      const answer = await me!.run(two, command)
      check(says.test(answer.text), `a command with these rights does not get ${what}`, answer.text)
    }

    console.log('4. the settings')
    await me!.call('containers:add-packages', ['cowsay'])
    check(packages().working === 'apt-get install cowsay', 'they say what they are doing', JSON.stringify(packages()))
    await settled()
    check(packages().names.includes('cowsay') && (await me!.run(two, '/usr/games/cowsay hi')).text.includes('< hi >'), 'they install a package')
    await me!.call('containers:remove-packages', ['cowsay'])
    await settled()
    check(!packages().names.includes('cowsay'), 'and remove it')
    await me!.call('containers:add-packages', ['no-such-package'])
    await settled()
    check(packages().reason === 'Unable to locate package no-such-package', 'they say why a package could not be installed', packages().reason)

    console.log('5. the runner is killed')
    let lost = 0
    for (let i = 1; i <= kills; i++) {
      await me!.call('containers:remove-packages', ['fortune-mod', 'sl'])
      await settled()
      void me!.run(one, 'sudo apt-get install -y sl fortune-mod < /dev/null', 60_000).catch(() => undefined)
      await sleep(300 + Math.random() * 1_200)
      docker('kill', container)
      docker('start', container)
      await enter()
      const got = await me!.run(one, 'sudo apt-get install -y sl fortune-mod < /dev/null; tree --version; acme-tool; ls /usr/games; dpkg --audit | wc -l; cat /etc/acme.conf', 120_000)
      const isWhole = /tree v\d/.test(got.text) && /acme tool/.test(got.text) && /fortune\s+sl\n0\nworkers=9$/.test(got.text)
      if (!isWhole) lost++
      if (kills > 3 || !isWhole) console.log(`  kill ${i}: ${isWhole ? 'whole' : got.text.slice(-600)}`)
    }
    measured.kills = { kills, lost }
    check(lost === 0, `the runner is killed ${kills} times while it installs: the next command finishes it`)

    console.log('6. a newer image')
    const build = (tag: string, changes: string) => {
      const folder = written(changes)
      const made = docker('build', '-q', '-t', tag, folder)
      rmSync(folder, { recursive: true, force: true })
      if (made.code !== 0) throw new Error(`the made-up newer image could not be built: ${made.err.trim().slice(-600)}`)
    }
    build(same, 'RUN echo "echo version two" > /usr/local/bin/ours && chmod 755 /usr/local/bin/ours && echo two > /etc/ours.conf && rm /usr/local/bin/pnpx')
    build(other, 'RUN printf \'Package: of-the-image\\nStatus: install ok installed\\nMaintainer: A <a@acme.test>\\nArchitecture: all\\nVersion: 1\\nDescription: made up\\n\\n\' >> /var/lib/dpkg/status && touch /var/lib/dpkg/info/of-the-image.list /var/lib/dpkg/info/of-the-image.md5sums')
    const look = 'ours; cat /etc/ours.conf; ls /usr/local/bin/pnpx; tree --version | head -1; acme-tool; my-tool; /usr/local/acme/bin/acme-feature; cat /etc/acme.conf /var/lib/acme/data; gcc -x c - -lsqlite3 -o /tmp/b <<< "int main(){return 0;}" && echo built'
    await again(same)
    const newer = await me!.run(one, look)
    check(/version two\ntwo\n[^\n]*No such file[^\n]*\ntree v[^]*acme tool\nmy tool\nacme feature\nworkers=9\nkept\n[^]*built$/.test(newer.text), 'with the same Debian packages: its own files are the new ones, and everything else is there', newer.text)
    const at = now()
    await again(other)
    check(packages().status === 'working' || packages().names.length > 0, 'with others the packages are installed again', JSON.stringify(packages()))
    const meanwhile = await me!.run(one, 'git --version')
    check(/^git version/.test(meanwhile.text), 'and commands run meanwhile')
    await settled(240_000)
    measured.againMs = steps().findLast(step => step.step === 'again')?.ms
    const renewed = await me!.run(one, look)
    check(/tree v[^]*acme tool\nmy tool\nacme feature\nworkers=9\nkept\n[^]*built$/.test(renewed.text) && JSON.stringify(packages().names) === '["acme-tool","fortune-mod","libsqlite3-dev","sl","tree"]', 'then everything is there', `${renewed.text} after ${Math.round(now() - at)} ms: ${JSON.stringify(packages())}`)

    console.log('7. broken')
    await again(IMAGE, { NEXGILE_EGRESS_ALLOWED_DOMAINS: 'registry.npmjs.org' })
    await waitFor('the refusal', () => packages().reason, 60_000)
    check(/could not be installed again: This workspace does not reach deb\.debian\.org/.test(packages().reason ?? ''), 'without Debian\'s server on the network list it says so', packages().reason)
    const closed = await me!.run(one, 'apt-get install -y figlet < /dev/null; echo "code $?"')
    check(/^This workspace does not reach deb\.debian\.org[^\n]*Network access[^\n]*\ncode 1$/.test(closed.text), 'and so does the command', closed.text)
    await again()
    await settled(240_000)
    check(packages().names.length === 5 && !packages().reason, 'with it the next start installs them', JSON.stringify(packages()))
    await me!.run(one, 'sudo rm -rf /usr/bin /usr/lib')
    await waitFor('the image\'s folders', () => /put back/.test(packages().reason ?? '') && packages().status === 'ready', 30_000)
    const three = await me!.terminal('three')
    check(/^git version[^\n]*\n[^\n]*tree: command not found$/.test((await me!.run(three, 'git --version; tree --version')).text), 'after `sudo rm -rf /usr/bin` commands have the image\'s system again, and it is said', packages().reason)
    offer(null)
    await waitFor('the switch', () => packages().status === 'off')
    check(/sudo: command not found/.test((await me!.run(await me!.terminal('four'), 'sudo true')).text), 'without the switch there is no `sudo` again')
    check(docker('stop', '-t', '30', container).code === 0 && docker('inspect', '-f', '{{.State.ExitCode}}', container).out.trim() === '0', 'the runner stops with exit code 0')
  } catch (error) {
    check(false, 'system-smoke', (error as Error).message)
    if (workspace) console.log(workspace.tail(/system_packages\./))
  } finally {
    await workspace?.close(process.argv.includes('--keep'))
    docker('rmi', '-f', same, other)
  }
  return checks.end('system-smoke', option('--json'))
}

/** A folder with nothing but a Dockerfile for an image on top of the one that is tried. */
function written(changes: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'system-smoke-'))
  writeFileSync(join(folder, 'Dockerfile'), `FROM ${IMAGE}\nUSER 0\n${changes}\nUSER 10001:10001\n`)
  return folder
}

if (import.meta.main) process.exit(await main())
