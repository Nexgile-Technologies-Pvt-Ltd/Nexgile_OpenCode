/** MCH-8 (#2333): which workspaces get the machine's virtualisation, and what is said where there is none. */
import { describe, expect, test } from 'bun:test'
import { groupOfKvm, kvmArgs, type Look } from './docker-kvm.ts'

const device = (mode: number, gid = 992, isDevice = true): Look => (path) => {
  expect(path).toBe('/dev/kvm')
  return { mode: 0o020000 | mode, gid, isCharacterDevice: () => isDevice }
}
const missing: Look = () => {
  throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })
}

describe('the virtualisation of a machine for its workspaces', () => {
  test('goes to those that are large enough for a phone, with the group that may use it', () => {
    expect(kvmArgs('large', device(0o660))).toEqual(['--device', '/dev/kvm', '--group-add', '992'])
    expect(kvmArgs('gpu', device(0o666))).toEqual(['--device', '/dev/kvm'])
  })
  test('is not even looked at for smaller ones', () => {
    for (const size of ['small', 'medium'] as const) expect(kvmArgs(size, missing)).toEqual([])
  })
  test('is refused in words where there is none, or where it is for root alone', () => {
    expect(() => groupOfKvm(missing)).toThrow('has no /dev/kvm')
    expect(() => groupOfKvm(device(0o660, 992, false))).toThrow('is not a device')
    // the group root opens far more than this one device
    expect(() => groupOfKvm(device(0o660, 0))).toThrow('for root alone')
    expect(() => groupOfKvm(device(0o600))).toThrow('for root alone')
    expect(() => groupOfKvm(device(0o640))).toThrow('for root alone')
    expect(groupOfKvm(device(0o666, 0))).toBeNull()
  })
})
