import { describe, expect, it } from 'vitest'
import { normalizeRelayUrl } from '../../src/ksef/relayUrl'

describe('normalizeRelayUrl', () => {
  it.each([
    ['https://relay.example.workers.dev', 'https://relay.example.workers.dev'],
    ['  https://relay.example.workers.dev/  ', 'https://relay.example.workers.dev'],
    ['https://relay.example.test/v2//', 'https://relay.example.test/v2'],
    ['https://relay.example.test:8443', 'https://relay.example.test:8443'],
  ])('accepts %j as %j', (input, expected) => {
    expect(normalizeRelayUrl(input)).toBe(expected)
  })

  it.each([
    'http://relay.example.test',
    'ftp://relay.example.test',
    'javascript:alert(1)',
    'relay.example.test',
    '',
    'https://user:pass@relay.example.test',
    'https://relay.example.test?x=1',
    'https://relay.example.test#frag',
  ])('rejects %j', (input) => {
    expect(normalizeRelayUrl(input)).toBeNull()
  })
})
