import { describe, expect, it } from 'bun:test'
import { WORKBENCH_MAX_TEXT_BYTES } from '@nexgile/shared/protocol'
import { decodeTextFile, encodeTextForEol } from '../rpc/workbench'

describe('workbench file decoding', () => {
  it('reads UTF-8 text, strips a BOM and detects CRLF', () => {
    const file = decodeTextFile('/a.txt', Buffer.from('﻿one\r\ntwo\r\n', 'utf-8'), 5)
    expect(file.content).toBe('one\r\ntwo\r\n')
    expect(file.eol).toBe('CRLF')
    expect(file.mtimeMs).toBe(5)
    expect(file.binary).toBeUndefined()
  })

  it('flags binary and oversized files instead of returning their bytes', () => {
    expect(decodeTextFile('/b', Buffer.from([0x50, 0x4b, 0x00, 0x01]), 1).binary).toBe(true)
    const big = decodeTextFile('/c', Buffer.alloc(WORKBENCH_MAX_TEXT_BYTES + 1, 0x61), 1)
    expect(big.tooLarge).toBe(true)
    expect(big.content).toBe('')
  })

  it('writes back with the file\'s line endings', () => {
    expect(encodeTextForEol('a\nb\n', 'CRLF')).toBe('a\r\nb\r\n')
    expect(encodeTextForEol('a\r\nb\n', 'CRLF')).toBe('a\r\nb\r\n')
    expect(encodeTextForEol('a\nb', 'LF')).toBe('a\nb')
  })
})
