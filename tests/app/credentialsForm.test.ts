import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KsefCredentials } from '../../src/ksef/ksefAuth'
import { englishStorage } from '../support/helpers'

const CURRENT: KsefCredentials = { method: 'certificate', nip: '1234567890', certPem: 'C', keyPem: 'K', keyPassword: 'P' }

let CredentialsForm: typeof import('../../src/app/credentialsForm.svelte').CredentialsForm

beforeEach(async () => {
  vi.stubGlobal('localStorage', englishStorage)
  vi.resetModules()
  ;({ CredentialsForm } = await import('../../src/app/credentialsForm.svelte'))
})

async function submit(form: InstanceType<typeof CredentialsForm>) {
  const saved: KsefCredentials[] = []
  await form.submit(async (credentials) => void saved.push(credentials))
  return saved
}

describe('CredentialsForm relay', () => {
  it('saves a normalized https relay as proxyUrl when the own relay is chosen', async () => {
    const form = new CredentialsForm(CURRENT)
    form.ownRelay = true
    form.relay = ' https://relay.example.test/ '
    expect(await submit(form)).toEqual([{ ...CURRENT, proxyUrl: 'https://relay.example.test' }])
  })

  it('saves no proxyUrl when the shared relay is chosen, whatever the field holds', async () => {
    const form = new CredentialsForm({ ...CURRENT, proxyUrl: 'https://relay.example.test' })
    form.ownRelay = false
    const [saved] = await submit(form)
    expect(saved).not.toHaveProperty('proxyUrl')
  })

  it('starts on the own relay and shows its URL when one is stored', () => {
    const form = new CredentialsForm({ ...CURRENT, proxyUrl: 'https://relay.example.test' })
    expect(form.ownRelay).toBe(true)
    expect(form.relay).toBe('https://relay.example.test')
  })

  it('starts on the shared relay when none is stored', () => {
    expect(new CredentialsForm(CURRENT).ownRelay).toBe(false)
  })

  it('refuses a non-https relay and saves nothing', async () => {
    const form = new CredentialsForm(CURRENT)
    form.ownRelay = true
    form.relay = 'http://relay.example.test'
    expect(await submit(form)).toEqual([])
    expect(form.error).toMatch(/https/)
  })

  it('refuses the own relay with an empty URL instead of falling back to the shared one', async () => {
    const form = new CredentialsForm(CURRENT)
    form.ownRelay = true
    expect(await submit(form)).toEqual([])
    expect(form.error).toMatch(/https/)
  })
})

describe('CredentialsForm dirty', () => {
  it('is clean right after opening stored credentials', () => {
    expect(new CredentialsForm(CURRENT).dirty).toBe(false)
    expect(new CredentialsForm({ ...CURRENT, proxyUrl: 'https://relay.example.test' }).dirty).toBe(false)
  })

  it('is dirty for a new form', () => {
    expect(new CredentialsForm(null).dirty).toBe(true)
  })

  it('turns dirty on a changed NIP, a loaded file, a typed password or a relay switch', () => {
    const nip = new CredentialsForm(CURRENT)
    nip.setNip('9876543210')
    expect(nip.dirty).toBe(true)

    const cert = new CredentialsForm(CURRENT)
    cert.certPem = 'NEW'
    expect(cert.dirty).toBe(true)

    const password = new CredentialsForm(CURRENT)
    password.keyPassword = 'x'
    expect(password.dirty).toBe(true)

    const own = new CredentialsForm(CURRENT)
    own.ownRelay = true
    own.relay = 'https://relay.example.test'
    expect(own.dirty).toBe(true)

    const shared = new CredentialsForm({ ...CURRENT, proxyUrl: 'https://relay.example.test' })
    shared.ownRelay = false
    expect(shared.dirty).toBe(true)
  })
})
