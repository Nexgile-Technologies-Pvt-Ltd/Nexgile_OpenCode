import { describe, it, expect } from 'bun:test';
import { agentBubblewrapArgs, agentDarwinProfile, bubblewrapArgs, buildDarwinSandboxProfile } from './script-isolation.ts';

const PLACES = { writable: '/home/mia/s/data', readable: ['/tmp/own/script.js', '/home/mia/s/in.csv'], program: ['/home/mia/.nvm/bin/node'] };

describe('the sandbox of a script of the person', () => {
  it('on macOS one profile allows writes in the session and denies the network', () => {
    const profile = buildDarwinSandboxProfile('/tmp/craft-session');
    expect(profile).toContain('(allow file-write* (subpath "/tmp/craft-session"))');
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(deny network*)');
  });

  it('on Linux one bubblewrap takes the network and the services of the machine away, and leaves only the session writable', () => {
    const args = bubblewrapArgs('/tmp/craft-session');
    expect(args).toContain('--unshare-net');
    expect(args).toContain('--unshare-pid');
    expect(args.join(' ')).toContain('--ro-bind / / --tmpfs /run ');
    expect(args.join(' ')).toContain(' --bind /tmp/craft-session /tmp/craft-session --proc');
    expect(args.filter(arg => arg === '--bind')).toHaveLength(1);
    expect(args.at(-1)).toBe('--');
  });
});

describe('the sandbox of a script of an agent', () => {
  it('on Linux shows the system, its program and its files, and never the whole disk', () => {
    const args = agentBubblewrapArgs(PLACES);
    const mounts = args.flatMap((arg, at) => (/^--(?:ro-)?bind/.test(arg) ? [args[at + 1]!] : []));
    expect(mounts).toContain('/usr');
    for (const open of ['/', '/home', '/home/mia', '/root', '/run', '/tmp', '/var', '/etc', '/mnt', '/media', '/opt', '/home/mia/s']) expect(mounts).not.toContain(open);
    expect(mounts.slice(-4)).toEqual(['/home/mia/.nvm/bin/node', '/tmp/own/script.js', '/home/mia/s/in.csv', '/home/mia/s/data']);
    expect(args.join(' ')).toContain('--bind /home/mia/s/data /home/mia/s/data --remount-ro / --chdir /home/mia/s/data');
    expect(args.filter(arg => arg === '--bind')).toHaveLength(1);
    for (const own of ['--unshare-net', '--unshare-pid', '--unshare-ipc', '--new-session', '--die-with-parent']) expect(args).toContain(own);
    expect(args.join(' ')).toContain('--cap-drop ALL');
    expect(args.at(-1)).toBe('--');
  });

  it('on macOS hides where people keep their files, and opens what it was given after that', () => {
    const profile = agentDarwinProfile({ writable: '/Users/mia/s/data', readable: ['/private/var/folders/x/own/script.js', '/Users/mia/s/in "1".csv'], program: ['/opt/homebrew/bin/node', '/Users/mia/.nvm/lib'] }, ['/Users/mia']);
    const hides = profile.indexOf('(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders") (subpath "/Users/mia"))');
    const opens = profile.indexOf('(allow file-read* (subpath "/Users/mia/.nvm/lib") (subpath "/private/var/folders/x/own/script.js") (subpath "/Users/mia/s/in \\"1\\".csv") (subpath "/Users/mia/s/data"))');
    expect(hides).toBeGreaterThan(profile.indexOf('(allow file-read*)'));
    expect(opens).toBeGreaterThan(hides);
    // only that the folders on the way are there
    expect(profile).toContain('(literal "/Users") ');
    expect(profile).not.toContain('(allow file-read* (subpath "/Users/mia/s"))');
    expect(profile).toContain('(deny file-write*) (allow file-write* (subpath "/Users/mia/s/data") (literal "/dev/null")) (deny network*)');
    expect(profile).toStartWith('(version 1) (deny default)');
  });

  it('on macOS a home folder somewhere else is hidden too', () => {
    expect(agentDarwinProfile({ writable: '/srv/mia/s/data', readable: [], program: [] }, ['/srv/mia'])).toContain('(subpath "/srv/mia"))');
  });
});
