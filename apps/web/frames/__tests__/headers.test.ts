/** The frames origin's headers (WEB-13, frames/headers.ts) and the origins the environment names. */
import { describe, expect, test } from 'bun:test'
import { ARTIFACT_FRAME_CSP } from '@nexgile/shared/artifacts/frame-policy'
import { framesContentSecurityPolicy, framesSecurityHeaders, isOrigin, kitFileHeaders, parseOrigins } from '../headers'
import { framesEnvironment } from '../dev-server'

const FRAMES = 'https://frames.example.test'

describe('framesSecurityHeaders', () => {
  test('exactly the headers of the issue, and never a cookie', () => {
    const headers = framesSecurityHeaders(FRAMES, ['https://app.example.test'])
    expect(headers).toEqual({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'unsafe-inline' https://frames.example.test/kit/; style-src 'unsafe-inline' https://frames.example.test/kit/; " +
        "font-src https://frames.example.test/kit/ data:; img-src data: blob:; media-src data: blob:; worker-src blob:; connect-src 'none'; " +
        "frame-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors https://app.example.test",
      'Connection-Allowlist': '(response-origin)',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), clipboard-read=()',
    })
    expect(Object.keys(headers).map(name => name.toLowerCase())).not.toContain('set-cookie')
  })

  test('the policy is the artifact frame policy with the kit on the frames origin, plus frame-ancestors', () => {
    const policy = framesContentSecurityPolicy(FRAMES, ['https://a.test', 'https://b.test'])
    const desktop = ARTIFACT_FRAME_CSP.replace(/(^|\s)kit:(?=;|\s|$)/g, `$1${FRAMES}/kit/`)
    expect(policy).toBe(`${desktop}; frame-ancestors https://a.test https://b.test`)
  })

  test('kit files: any origin may read them (module scripts from an opaque origin), an hour of cache', () => {
    expect(kitFileHeaders()).toEqual({
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
  })
})

describe('origins', () => {
  test('parseOrigins takes commas and spaces and drops repeats', () => {
    expect(parseOrigins(' http://localhost:5180, http://127.0.0.1:5180  http://localhost:5180 ', 'X')).toEqual(['http://localhost:5180', 'http://127.0.0.1:5180'])
  })

  test('parseOrigins names the variable and the value that is not an origin', () => {
    for (const bad of ['https://app.example.test/', 'https://app.example.test/path', 'app.example.test', 'ftp://x.test', "https://a.test';", 'https://A.test']) {
      expect(() => parseOrigins(bad, 'NEXGILE_FRAMES_APP_ORIGINS')).toThrow(/NEXGILE_FRAMES_APP_ORIGINS: .* is not an origin/)
    }
  })

  test('isOrigin', () => {
    expect(isOrigin('https://frames.example.test')).toBe(true)
    expect(isOrigin('http://127.0.0.1:5181')).toBe(true)
    expect(isOrigin('https://frames.example.test:443')).toBe(false)
  })

  test('framesEnvironment: the development defaults, and refuses frames in an app origin', () => {
    expect(framesEnvironment({})).toEqual({ framesOrigin: 'http://127.0.0.1:5181', appOrigins: ['http://localhost:5180', 'http://127.0.0.1:5180'] })
    expect(() => framesEnvironment({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'http://localhost:5180' })).toThrow(/must not be one of the app origins/)
    expect(() => framesEnvironment({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.example.test/x' })).toThrow(/NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN/)
    expect(() => framesEnvironment({ NEXGILE_FRAMES_APP_ORIGINS: ' , ' })).toThrow(/names no origin/)
  })
})
