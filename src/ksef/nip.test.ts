import { describe, expect, it } from 'vitest'
import { isValidNip, normalizeNip } from './nip'

describe('nip', () => {
  it('normalizeNip strips spaces and dashes', () => {
    expect(normalizeNip('123-456 78-90')).toBe('1234567890')
  })

  it('isValidNip accepts ten digits in any spelling', () => {
    expect(isValidNip('123-456-78-90')).toBe(true)
    expect(isValidNip('123')).toBe(false)
  })
})
