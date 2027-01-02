import { expect, test } from 'bun:test'
import { featureInImage, officialFeature } from '../image.ts'

const f = (id: string, version?: string) => featureInImage({ id, options: version === undefined ? {} : { version } })

test('what our image has needs no installation', () => {
  expect(f('ghcr.io/devcontainers/features/node:1')).toBe(true)
  expect(f('ghcr.io/devcontainers/features/node:1', 'lts')).toBe(true)
  expect(f('ghcr.io/devcontainers/features/node:1', '24')).toBe(true)
  expect(f('ghcr.io/devcontainers/features/node:1', '22')).toBe(false)
  expect(f('ghcr.io/devcontainers/features/node:1', '18')).toBe(false)
  expect(f('devcontainers/features/git')).toBe(true)
  expect(f('ghcr.io/devcontainers/features/github-cli:1', 'latest')).toBe(true)
  expect(f('ghcr.io/devcontainers/features/python:1', '3.9')).toBe(false)
  expect(f('ghcr.io/devcontainers/features/go:1')).toBe(false)
  expect(f('ghcr.io/somebody/features/node:1')).toBe(false)
  expect(f('ghcr.io/devcontainers/features/constructor:1')).toBe(false)
  expect(officialFeature('ghcr.io/devcontainers/features/docker-in-docker:2')).toBe('docker-in-docker')
})
