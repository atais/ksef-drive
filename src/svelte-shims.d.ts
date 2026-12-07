declare module '*.svelte' {
  import type { Component } from 'svelte'
  const component: Component<Record<string, unknown>>
  export default component
}

declare const __APP_VERSION__: string

declare module '@akmf/ksef-fe-invoice-converter' {
  export function generateInvoice(
    file: File,
    additionalData: { nrKSeF: string; acDate?: string; qrCode?: string; qr2Code?: string; creator?: string },
    formatType: 'blob'
  ): Promise<Blob>
}
