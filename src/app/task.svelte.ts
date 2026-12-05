// Every store runs user actions the same way: mark what's in flight, clear the
// last error, run, report a failure as a message rather than a rejection, and
// clear the flag whichever way it went. This is that, once.
//
// The key identifies *which* row is busy — a ksefNumber, a file id — so a
// table can spin one button rather than all of them. Stores with only one
// action at a time pass no key and read `busy`. Keys don't interfere: one
// action finishing or failing never clears another key's busy flag, and a run
// clears an error only when nothing else is in flight or the error is its own.

import { errorMessage } from './errors'

const SINGLE = '@single'

export class TaskState {
  private message = $state<string | null>(null)
  // The key of the action the message came from; only that key clears it.
  private messageKey = SINGLE
  private inFlight = $state<string[]>([])

  readonly busy = $derived(this.inFlight.length > 0)

  get error(): string | null {
    return this.message
  }

  // Direct assignment (validation messages) belongs to no action in particular.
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

  // Returns undefined when the action failed; `error` holds the reason. A
  // caller that needs to know can compare against undefined, but most just
  // let the error field surface in the UI.
  async run<T>(fallback: string, action: () => Promise<T>, key = SINGLE): Promise<T | undefined> {
    // A new run clears the old error, unless another action is still in flight and the error may be its.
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
