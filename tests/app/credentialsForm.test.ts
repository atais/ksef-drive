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
  it('saves a normalized https relay as proxyUrl', async () => {
    const form = new CredentialsForm(CURRENT)
    form.relay = ' https://relay.example.test/ '
    expect(await submit(form)).toEqual([{ ...CURRENT, proxyUrl: 'https://relay.example.test' }])
  })

  it('saves no proxyUrl when the field is empty', async () => {
    const form = new CredentialsForm({ ...CURRENT, proxyUrl: 'https://relay.example.test' })
    form.relay = ''
    const [saved] = await submit(form)
    expect(saved).not.toHaveProperty('proxyUrl')
  })

  it('shows the stored relay in the field', () => {
    expect(new CredentialsForm({ ...CURRENT, proxyUrl: 'https://relay.example.test' }).relay).toBe('https://relay.example.test')
  })

  it('refuses a non-https relay and saves nothing', async () => {
    const form = new CredentialsForm(CURRENT)
    form.relay = 'http://relay.example.test'
    expect(await submit(form)).toEqual([])
    expect(form.error).toMatch(/https/)
  })
})
