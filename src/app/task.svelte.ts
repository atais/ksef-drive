// Keys don't interfere: one action finishing or failing never clears another key's busy flag; a run clears an error
// only when nothing else is in flight or the error is its own.
import { errorMessage } from './errors'

const SINGLE = '@single'

export class TaskState {
  private message = $state<string | null>(null)
  private messageKey = SINGLE
  private inFlight = $state<string[]>([])

  readonly busy = $derived(this.inFlight.length > 0)

  get error(): string | null {
    return this.message
  }

  set error(value: string | null) {
    this.message = value
    this.messageKey = SINGLE
  }

  isBusy(key: string): boolean {
    return this.inFlight.includes(key)
  }

  clearError() {
    this.error = null
  }

  async run<T>(fallback: string, action: () => Promise<T>, key = SINGLE): Promise<T | undefined> {
    if (this.inFlight.length === 0 || this.messageKey === key) this.message = null
    this.inFlight = [...this.inFlight, key]
    try {
      return await action()
    } catch (error) {
      this.message = errorMessage(error, fallback)
      this.messageKey = key
      return undefined
    } finally {
      const at = this.inFlight.indexOf(key)
      this.inFlight = this.inFlight.filter((_, index) => index !== at)
    }
  }
}
