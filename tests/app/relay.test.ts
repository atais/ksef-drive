import { describe, expect, it } from 'vitest'
import { relayChanged } from '../../src/app/relay'

describe('relayChanged', () => {
  it('trusts the default relay on a browser that recorded nothing, but not a custom one', () => {
    expect(relayChanged(null, '')).toBe(false)
    expect(relayChanged(null, 'https://a.example.test')).toBe(true)
  })

  it('is false when the relay is the one seen last', () => {
    expect(relayChanged('https://a.example.test', 'https://a.example.test')).toBe(false)
    expect(relayChanged('', '')).toBe(false)
  })

  it('flags a relay added, swapped or removed', () => {
    expect(relayChanged('', 'https://evil.example.test')).toBe(true)
    expect(relayChanged('https://a.example.test', 'https://evil.example.test')).toBe(true)
    expect(relayChanged('https://a.example.test', '')).toBe(true)
  })
})
