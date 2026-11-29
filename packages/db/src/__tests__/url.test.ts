import { describe, expect, test } from 'bun:test'
import { databaseName, databasePassword, databaseUser, isPostgresUrl, redactDatabaseUrl, sslMode, withCredentials } from '../url.ts'

const URL_A = 'postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile?sslmode=require'

describe('connection string helpers', () => {
  test('redactDatabaseUrl hides the password and keeps the rest', () => {
    const r = redactDatabaseUrl(URL_A)
    expect(r).not.toContain('nexgile-dev')
    expect(r).toBe('postgres://nexgile:***@127.0.0.1:5442/nexgile?sslmode=require')
    expect(redactDatabaseUrl('postgres://u@h/db')).toBe('postgres://u@h/db')
  })

  test('redactDatabaseUrl never echoes an unparsable value', () => {
    expect(redactDatabaseUrl('not a url with secret')).toBe('[invalid database URL]')
  })

  test('parts are decoded', () => {
    const url = 'postgresql://app%40corp:p%40ss%2Fword@db.example:5432/my_db'
    expect(databaseUser(url)).toBe('app@corp')
    expect(databasePassword(url)).toBe('p@ss/word')
    expect(databaseName(url)).toBe('my_db')
    expect(databasePassword('postgres://u@h/db')).toBeNull()
    expect(databaseName('postgres://u@h')).toBeNull()
    expect(databaseUser('nope')).toBeNull()
  })

  test('withCredentials changes user, password and database and keeps options', () => {
    const next = withCredentials(URL_A, { user: 'nexgile_app', password: 'p@ss word', database: 'other' })
    expect(databaseUser(next)).toBe('nexgile_app')
    expect(databasePassword(next)).toBe('p@ss word')
    expect(databaseName(next)).toBe('other')
    expect(sslMode(next)).toBe('require')
    expect(new URL(next).port).toBe('5442')
  })

  test('sslMode reads the query parameter', () => {
    expect(sslMode(URL_A)).toBe('require')
    expect(sslMode('postgres://u@h/db?sslmode=verify-full')).toBe('verify-full')
    expect(sslMode('postgres://u@h/db')).toBeNull()
    expect(sslMode('garbage')).toBeNull()
  })

  test('isPostgresUrl', () => {
    expect(isPostgresUrl(URL_A)).toBe(true)
    expect(isPostgresUrl('postgresql://h/db')).toBe(true)
    expect(isPostgresUrl('mysql://h/db')).toBe(false)
    expect(isPostgresUrl('postgres:///db')).toBe(false)
    expect(isPostgresUrl('')).toBe(false)
  })
})
