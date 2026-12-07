export interface ConfirmRequest {
  title: string
  details?: string[]
  confirmLabel?: string
  danger?: boolean
}

class ConfirmDialog {
  request = $state<ConfirmRequest | null>(null)
  private resolve: ((answer: boolean) => void) | null = null

  ask(request: ConfirmRequest): Promise<boolean> {
    // A second question while one is open would strand the first promise, so
    // the outgoing one is answered "no" before it's replaced.
    this.answer(false)
    this.request = { ...request, details: request.details?.filter(Boolean) }
    return new Promise((resolve) => (this.resolve = resolve))
  }

  answer(confirmed: boolean) {
    const resolve = this.resolve
    this.resolve = null
    this.request = null
    resolve?.(confirmed)
  }
}

export const confirmDialog = new ConfirmDialog()

export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return confirmDialog.ask(request)
}
