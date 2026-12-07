import * as forge from 'node-forge'
import type { KsefCredentials } from '../../src/ksef/ksefAuth'

const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7]
const DAY_MS = 86_400_000

export const TNIP_PATTERN = /^[1-9]((\d[1-9])|([1-9]\d))\d{7}$/

// Random NIP with a valid checksum (mod 11; a remainder of 10 has no NIP) that also matches TNIP_PATTERN.
export function randomNip(): string {
  for (;;) {
    const digits = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10))
    const check = digits.reduce((sum, digit, i) => sum + digit * NIP_WEIGHTS[i], 0) % 11
    if (check === 10) continue
    const nip = [...digits, check].join('')
    if (TNIP_PATTERN.test(nip)) return nip
  }
}

// Self-signed RSA-2048 seal whose subject carries VATPL-<nip> (organizationIdentifier, OID 2.5.4.97).
// Key is PKCS#8 encrypted with a random password, as the app's PEM import expects.
export function sealCredentials(nip: string): KsefCredentials {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 })
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = `01${forge.util.bytesToHex(forge.random.getBytesSync(8))}`
  cert.validity.notBefore = new Date(Date.now() - DAY_MS)
  cert.validity.notAfter = new Date(Date.now() + 365 * DAY_MS)
  const subject = [
    { name: 'commonName', value: 'KSeF test seal' },
    { name: 'organizationName', value: 'KSeF test' },
    { type: '2.5.4.97', value: `VATPL-${nip}` },
    { name: 'countryName', value: 'PL' },
  ]
  cert.setSubject(subject)
  cert.setIssuer(subject)
  cert.sign(keys.privateKey, forge.md.sha256.create())

  const keyPassword = forge.util.bytesToHex(forge.random.getBytesSync(12))
  const privateKeyInfo = forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(keys.privateKey))
  return {
    method: 'certificate',
    nip,
    certPem: forge.pki.certificateToPem(cert),
    keyPem: forge.pki.encryptedPrivateKeyToPem(forge.pki.encryptPrivateKeyInfo(privateKeyInfo, keyPassword, { algorithm: 'aes256' })),
    keyPassword,
  }
}
