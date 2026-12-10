/**
 * V4 signed URLs for the `gcs` driver (PLT-19): the canonical request and the string to sign, against Google's
 * conformance vectors (googleapis/conformance-tests, storage/v1/v4_signatures.json, Apache-2.0; the cases that use the
 * path style and the default host). The signature itself is the service account's (IAM `signBlob`), checked in
 * test/gcs-store.test.ts with the stand-in's key.
 */
import { describe, expect, test } from 'bun:test'
import { rfc3986, signV4, v4Parts, V4_MAX_EXPIRES_SECONDS } from '../gcs-sign.ts'

interface Vector {
  description: string
  bucket: string
  object: string
  method: 'GET' | 'PUT'
  expiration: number
  timestamp: string
  headers?: Record<string, string>
  queryParameters?: Record<string, string>
  expectedCanonicalRequest: string
  expectedStringToSign: string
}

const EMAIL = 'test-iam-credentials@dummy-project-id.iam.gserviceaccount.com'

const VECTORS: Vector[] = [
  {
    "description": "Simple PUT",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "PUT",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "expectedCanonicalRequest": "PUT\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-SignedHeaders=host\nhost:storage.googleapis.com\n\nhost\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\n78742860705da91404222d5d66ff89850292471199c3c2808d116ad12e6177b4"
  },
  {
    "description": "Vary expiration and timestamp",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "GET",
    "expiration": 20,
    "timestamp": "2019-03-01T09:00:00Z",
    "expectedCanonicalRequest": "GET\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190301%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190301T090000Z&X-Goog-Expires=20&X-Goog-SignedHeaders=host\nhost:storage.googleapis.com\n\nhost\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190301T090000Z\n20190301/auto/storage/goog4_request\n779f19fdb6fd381390e2d5af04947cf21750277ee3c20e0c97b7e46a1dff8907"
  },
  {
    "description": "Slashes in object name should not be URL encoded",
    "bucket": "test-bucket",
    "object": "path/with/slashes/under_score/amper&sand/file.ext",
    "method": "GET",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "headers": {
      "header/name/with/slash": "should-be-encoded"
    },
    "expectedCanonicalRequest": "GET\n/test-bucket/path/with/slashes/under_score/amper%26sand/file.ext\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-SignedHeaders=header%2Fname%2Fwith%2Fslash%3Bhost\nheader/name/with/slash:should-be-encoded\nhost:storage.googleapis.com\n\nheader/name/with/slash;host\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\nf1d206dd8cbe1b892d4081ccddae0927d9f5fee5653fb2a2f43e7c20ed455cad"
  },
  {
    "description": "Simple headers",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "GET",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "headers": {
      "BAR": "BAR-value",
      "foo": "foo-value"
    },
    "expectedCanonicalRequest": "GET\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-SignedHeaders=bar%3Bfoo%3Bhost\nbar:BAR-value\nfoo:foo-value\nhost:storage.googleapis.com\n\nbar;foo;host\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\n59c1ac1a6ee7d773d5c4487ecc861d60b71c4871dd18fc7d8485fac09df1d296"
  },
  {
    "description": "Headers should be trimmed",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "GET",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "headers": {
      "collapsed": "abc    def",
      "leading": "    xyz",
      "trailing": "abc    ",
      "tabs": "\tabc\t\t\t\tdef\t"
    },
    "expectedCanonicalRequest": "GET\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-SignedHeaders=collapsed%3Bhost%3Bleading%3Btabs%3Btrailing\ncollapsed:abc def\nhost:storage.googleapis.com\nleading:xyz\ntabs:abc def\ntrailing:abc\n\ncollapsed;host;leading;tabs;trailing\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\n19153e83555808dbfeb8969043cc8ce8d5db0cce91dc11fb9df58b8130f09d42"
  },
  {
    "description": "Query Parameter Encoding",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "GET",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "queryParameters": {
      "aA0é/=%-_.~": "~ ._-%=/é0Aa"
    },
    "expectedCanonicalRequest": "GET\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-SignedHeaders=host&aA0%C3%A9%2F%3D%25-_.~=~%20._-%25%3D%2F%C3%A90Aa\nhost:storage.googleapis.com\n\nhost\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\n448f96c23dafa8210900554e138b2b5fd55bc53ef53b8637cecc3edec45a8fcf"
  },
  {
    "description": "Query Parameter Ordering",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "GET",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "queryParameters": {
      "prefix": "/foo",
      "X-Goog-Meta-Foo": "bar"
    },
    "expectedCanonicalRequest": "GET\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-Meta-Foo=bar&X-Goog-SignedHeaders=host&prefix=%2Ffoo\nhost:storage.googleapis.com\n\nhost\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\n4dafe74ad142f32b7c25fc4e6b38fd3b8a6339d7f112247573fb0066f637db6c"
  },
  {
    "description": "Header Ordering",
    "bucket": "test-bucket",
    "object": "test-object",
    "method": "GET",
    "expiration": 10,
    "timestamp": "2019-02-01T09:00:00Z",
    "headers": {
      "X-Goog-Date": "20190201T090000Z"
    },
    "expectedCanonicalRequest": "GET\n/test-bucket/test-object\nX-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=test-iam-credentials%40dummy-project-id.iam.gserviceaccount.com%2F20190201%2Fauto%2Fstorage%2Fgoog4_request&X-Goog-Date=20190201T090000Z&X-Goog-Expires=10&X-Goog-SignedHeaders=host%3Bx-goog-date\nhost:storage.googleapis.com\nx-goog-date:20190201T090000Z\n\nhost;x-goog-date\nUNSIGNED-PAYLOAD",
    "expectedStringToSign": "GOOG4-RSA-SHA256\n20190201T090000Z\n20190201/auto/storage/goog4_request\n4052143280d90d5f4a8c878ff7418be6fee5d34e50b1da28d8081a094b88fa61"
  }
]

describe('gcs V4 signing (conformance vectors)', () => {
  for (const v of VECTORS) {
    test(v.description, () => {
      const parts = v4Parts({
        method: v.method,
        origin: 'https://storage.googleapis.com',
        bucket: v.bucket,
        object: v.object,
        email: EMAIL,
        now: new Date(v.timestamp),
        expiresInSeconds: v.expiration,
        ...(v.headers ? { headers: v.headers } : {}),
        ...(v.queryParameters ? { query: v.queryParameters } : {}),
      })
      expect(parts.canonicalRequest).toBe(v.expectedCanonicalRequest)
      expect(parts.stringToSign).toBe(v.expectedStringToSign)
    })
  }
})

describe('gcs V4 signing', () => {
  const base = { method: 'GET' as const, origin: 'http://127.0.0.1:4443', bucket: 'b', object: 'orgs/x/y', email: EMAIL, now: new Date('2026-12-03T10:00:00Z') }

  test('the URL is the origin, the path and the canonical query, then the hex signature; the host keeps its port', async () => {
    const url = await signV4({ ...base, expiresInSeconds: 60, query: { 'response-content-type': 'text/plain' } }, async () => new Uint8Array([0xde, 0xad, 0xbe, 0xef]))
    expect(url.startsWith('http://127.0.0.1:4443/b/orgs/x/y?X-Goog-Algorithm=GOOG4-RSA-SHA256&')).toBe(true)
    expect(url.endsWith('&response-content-type=text%2Fplain&X-Goog-Signature=deadbeef')).toBe(true)
    expect(v4Parts({ ...base, expiresInSeconds: 60 }).canonicalRequest).toContain('\nhost:127.0.0.1:4443\n')
  })

  test('a lifetime outside 1 second to 7 days is refused before anything is signed', async () => {
    let signed = 0
    for (const bad of [0, -1, 1.5, V4_MAX_EXPIRES_SECONDS + 1]) {
      await expect(signV4({ ...base, expiresInSeconds: bad }, async () => {
        signed++
        return new Uint8Array()
      })).rejects.toThrow(RangeError)
    }
    expect(signed).toBe(0)
    expect(() => v4Parts({ ...base, expiresInSeconds: V4_MAX_EXPIRES_SECONDS })).not.toThrow()
  })

  test("RFC 3986 encoding leaves only unreserved characters: !'()* and spaces are encoded", () => {
    expect(rfc3986("a-b_c.d~e !'()*/")).toBe('a-b_c.d~e%20%21%27%28%29%2A%2F')
  })
})
