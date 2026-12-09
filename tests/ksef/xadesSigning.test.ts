import '../support/setupKsefLive'
import { beforeAll, describe, expect, it } from 'vitest'
import { signXmlWithCertificate } from '../../src/ksef/xadesSigning'
import { randomNip, sealCredentials } from '../support/ksefSeal'

// KSeF TE answers 400, exception 9105 "Nieprawidłowy podpis." when either part is missing;
// the details name the cause.
describe('signXmlWithCertificate', () => {
  let signed: string

  beforeAll(async () => {
    signed = await signXmlWithCertificate('<AuthTokenRequest xmlns="http://ksef.mf.gov.pl/auth/token/2.0"/>', sealCredentials(randomNip()))
  })

  it('emits the enveloped reference with an explicit empty URI ("referencję \'null\'" otherwise)', () => {
    expect(signed).toMatch(/<(\w+:)?Reference\b[^>]*\sURI=""/)
  })

  it('carries a XAdES SigningCertificate ("The signature does not correspond to the expected format(s)!" otherwise)', () => {
    expect(signed).toMatch(/<(\w+:)?SigningCertificate(V2)?\b/)
  })
})
