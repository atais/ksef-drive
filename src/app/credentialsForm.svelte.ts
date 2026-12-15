import type { KsefCredentials } from '../ksef/ksefAuth'
import { normalizeRelayUrl } from '../ksef/relayUrl'
import { isValidNip, NIP_LENGTH, toNipInput } from '../ksef/nip'
import { errorMessage } from './errors'
import { i18n } from './i18n.svelte'

export type PemField = 'certPem' | 'keyPem'

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}

export class CredentialsForm {
  nip = $state('')
  certPem = $state('')
  keyPem = $state('')
  keyPassword = $state('')
  relay = $state('')
  ownRelay = $state(false)
  error = $state('')

  readonly isEdit: boolean
  private current: KsefCredentials | null

  constructor(current: KsefCredentials | null) {
    this.current = current
    this.isEdit = !!current
    this.nip = current?.nip ?? ''
    this.relay = current?.proxyUrl ?? ''
    this.ownRelay = !!current?.proxyUrl
  }

  get dirty(): boolean {
    const current = this.current
    if (!current) return true
    const relayChanged = this.ownRelay
      ? this.relay.trim() !== (current.proxyUrl ?? '')
      : !!current.proxyUrl
    return (
      relayChanged ||
      this.nip !== current.nip ||
      this.certPem !== '' ||
      this.keyPem !== '' ||
      this.keyPassword !== ''
    )
  }

  setNip(value: string) {
    this.nip = toNipInput(value)
  }

  async loadPem(field: PemField, file: File | undefined) {
    if (!file) return
    this[field] = await readFileAsText(file)
  }

  private build(): KsefCredentials | null {
    if (!isValidNip(this.nip)) {
      this.error = `NIP must be ${NIP_LENGTH} digits`
      return null
    }

    const certPem = this.certPem || this.current?.certPem || ''
    const keyPem = this.keyPem || this.current?.keyPem || ''
    const keyPassword = this.keyPassword || this.current?.keyPassword || ''

    if (!certPem || !keyPem) {
      this.error = i18n.t('credentials.uploadBothError')
      return null
    }

    const credentials: KsefCredentials = { method: 'certificate', nip: this.nip, certPem, keyPem, keyPassword }
    if (this.ownRelay) {
      const proxyUrl = normalizeRelayUrl(this.relay)
      if (!proxyUrl) {
        this.error = i18n.t('credentials.relayInvalid')
        return null
      }
      credentials.proxyUrl = proxyUrl
    }
    return credentials
  }

  async submit(save: (credentials: KsefCredentials) => Promise<void>) {
    this.error = ''
    const credentials = this.build()
    if (!credentials) return

    try {
      await save(credentials)
    } catch (error) {
      this.error = errorMessage(error, i18n.t('credentials.saveFailed'))
    }
  }
}
