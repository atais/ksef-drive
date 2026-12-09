import { describe, expect, it } from 'vitest'
import { isValidNip, normalizeNip, sameNip, toNipInput } from '../../src/ksef/nip'

describe('nip', () => {
  it('normalizeNip strips spaces and dashes', () => {
    expect(normalizeNip('123-456 78-90')).toBe('1234567890')
  })

  it('normalizeNip maps null and undefined to an empty string', () => {
    expect(normalizeNip(null)).toBe('')
    expect(normalizeNip(undefined)).toBe('')
  })

  it('isValidNip accepts ten digits in any spelling', () => {
    expect(isValidNip('123-456-78-90')).toBe(true)
    expect(isValidNip('123')).toBe(false)
  })

  it('isValidNip checks the shape only: a ten-digit NIP with a wrong checksum is accepted', () => {
    expect(isValidNip('1234567890')).toBe(true)
  })

  it('isValidNip rejects wrong lengths, letters and empty input', () => {
    expect(isValidNip('123456789')).toBe(false)
    expect(isValidNip('12345678901')).toBe(false)
    expect(isValidNip('12345678AB')).toBe(false)
    expect(isValidNip('')).toBe(false)
  })

  it('toNipInput keeps digits only and caps them at ten', () => {
    expect(toNipInput('12a-34 5')).toBe('12345')
    expect(toNipInput('1234567890123')).toBe('1234567890')
    expect(toNipInput('')).toBe('')
  })

  it('sameNip matches two spellings of the same NIP', () => {
    expect(sameNip('123-456-78-90', '1234567890')).toBe(true)
    expect(sameNip(' 123 456 78 90 ', '1234567890')).toBe(true)
  })

  it('sameNip is false for different numbers', () => {
    expect(sameNip('1234567890', '1234567891')).toBe(false)
  })

  it('sameNip is false when either side is missing or empty', () => {
    expect(sameNip(null, null)).toBe(false)
    expect(sameNip(undefined, '')).toBe(false)
    expect(sameNip('', '')).toBe(false)
    expect(sameNip('1234567890', undefined)).toBe(false)
  })
})
