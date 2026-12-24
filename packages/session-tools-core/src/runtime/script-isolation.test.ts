import { describe, it, expect } from 'bun:test';
import { bubblewrapArgs, buildDarwinSandboxProfile } from './script-isolation.ts';

describe('script isolation', () => {
  it('on macOS one profile allows writes in the session and denies the network', () => {
    const profile = buildDarwinSandboxProfile('/tmp/craft-session');
    expect(profile).toContain('(allow file-write* (subpath "/tmp/craft-session"))');
    expect(profile).toContain('(deny file-write*)');
    expect(profile).toContain('(deny network*)');
  });

  it('on Linux one bubblewrap takes the network away and leaves only the session writable', () => {
    const args = bubblewrapArgs('/tmp/craft-session');
    expect(args).toContain('--unshare-net');
    expect(args).toContain('--unshare-pid');
    expect(args.join(' ')).toContain('--ro-bind / / --bind /tmp/craft-session /tmp/craft-session');
    expect(args.filter(arg => arg === '--bind')).toHaveLength(1);
    expect(args.at(-1)).toBe('--');
  });
});
