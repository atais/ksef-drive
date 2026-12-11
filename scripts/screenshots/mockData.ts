import type { InvoiceMetadata } from '../../src/ksef/invoiceApi'

const NIP_WEIGHTS = [6, 5, 7, 2, 3, 4, 5, 6, 7]
const ADDRESS = 'ul. Przykładowa 1, 00-001 Warszawa'

// A remainder of 10 has no NIP, so the digit check below rejects it on its own.
export function isValidNipChecksum(nip: string | undefined): boolean {
  if (!nip || !/^\d{10}$/.test(nip)) return false
  const sum = NIP_WEIGHTS.reduce((acc, weight, i) => acc + weight * Number(nip[i]), 0)
  return sum % 11 === Number(nip[9])
}

export const OWNER = {
  name: 'Jan Testowy',
  email: 'jan.testowy@example.com',
  nip: '1112223332',
  companyName: 'Jan Testowy Usługi IT',
}

const COUNTERPARTY = {
  alfa: { nip: '2468135794', name: 'Alfa Usługi Sp. z o.o.' },
  beta: { nip: '1357924688', name: 'Beta Handel s.c.' },
  gamma: { nip: '5554443334', name: 'Gamma Consulting' },
  delta: { nip: '9876543210', name: 'Delta Dostawy' },
}

const OWNER_PARTY = { nip: OWNER.nip, name: OWNER.companyName }

interface MockInvoiceInput {
  sold: boolean
  counterparty: { nip: string; name: string }
  issueDate: string
  invoiceNumber: string
  ksefNumber: string
  net: number
  vat: number
}

function mockInvoice(input: MockInvoiceInput): InvoiceMetadata {
  const seller = input.sold ? OWNER_PARTY : input.counterparty
  const buyer = input.sold ? input.counterparty : OWNER_PARTY
  const at = `${input.issueDate}T12:00:00+01:00`
  return {
    ksefNumber: input.ksefNumber,
    invoiceNumber: input.invoiceNumber,
    issueDate: input.issueDate,
    invoicingDate: at,
    acquisitionDate: at,
    permanentStorageDate: at,
    seller: { nip: seller.nip, name: seller.name },
    buyer: { identifier: { type: 'Nip', value: buyer.nip }, name: buyer.name },
    netAmount: input.net,
    grossAmount: Math.round((input.net + input.vat) * 100) / 100,
    vatAmount: input.vat,
    currency: 'PLN',
    invoicingMode: 'Online',
    invoiceType: 'VAT',
  }
}

export const MOCK_INVOICES: InvoiceMetadata[] = [
  mockInvoice({ sold: true, counterparty: COUNTERPARTY.alfa, issueDate: '2026-12-03', invoiceNumber: 'FV/2026/12/001', ksefNumber: '1112223332-20261203-3F9A21-B4', net: 1000, vat: 230 }),
  mockInvoice({ sold: true, counterparty: COUNTERPARTY.beta, issueDate: '2026-11-28', invoiceNumber: 'FV/2026/11/002', ksefNumber: '1112223332-20261128-7C0D5E-19', net: 4000, vat: 920 }),
  mockInvoice({ sold: true, counterparty: COUNTERPARTY.gamma, issueDate: '2026-11-20', invoiceNumber: 'FV/2026/11/003', ksefNumber: '1112223332-20261120-A81E40-6F', net: 500, vat: 115 }),
  mockInvoice({ sold: true, counterparty: COUNTERPARTY.alfa, issueDate: '2026-10-14', invoiceNumber: 'FV/2026/10/001', ksefNumber: '1112223332-20261014-2D6B9C-E3', net: 2000, vat: 460 }),
  mockInvoice({ sold: false, counterparty: COUNTERPARTY.delta, issueDate: '2026-12-05', invoiceNumber: 'FZ/2026/12/417', ksefNumber: '9876543210-20261205-5B12F8-0A', net: 252.44, vat: 58.06 }),
  mockInvoice({ sold: false, counterparty: COUNTERPARTY.beta, issueDate: '2026-11-25', invoiceNumber: 'FZ/2026/11/88', ksefNumber: '1357924688-20261125-C94E07-D2', net: 73.16, vat: 16.83 }),
  mockInvoice({ sold: false, counterparty: COUNTERPARTY.alfa, issueDate: '2026-11-11', invoiceNumber: 'FZ/2026/11/203', ksefNumber: '2468135794-20261111-18A3D6-7B', net: 1500, vat: 345 }),
  mockInvoice({ sold: false, counterparty: COUNTERPARTY.delta, issueDate: '2026-10-30', invoiceNumber: 'FZ/2026/10/951', ksefNumber: '9876543210-20261030-E07C49-58', net: 449, vat: 103.27 }),
  mockInvoice({ sold: false, counterparty: COUNTERPARTY.gamma, issueDate: '2026-10-02', invoiceNumber: 'FZ/2026/10/12', ksefNumber: '5554443334-20261002-62F1B0-C9', net: 1800, vat: 414 }),
  mockInvoice({ sold: true, counterparty: COUNTERPARTY.gamma, issueDate: '2026-09-18', invoiceNumber: 'FV/2026/09/044', ksefNumber: '1112223332-20260918-0B8E3D-41', net: 600, vat: 138 }),
]

const money = (amount: number) => amount.toFixed(2)

export function buildInvoiceXml(row: InvoiceMetadata): string {
  const netCents = Math.round(row.netAmount * 100)
  const firstLineCents = Math.round(netCents * 0.6)
  const lines = [
    { name: 'Usługa doradcza', cents: firstLineCents },
    { name: 'Licencja roczna', cents: netCents - firstLineCents },
  ]
  const lineXml = lines
    .map(
      (line, i) => `
    <FaWiersz>
      <NrWierszaFa>${i + 1}</NrWierszaFa>
      <P_7>${line.name}</P_7>
      <P_8A>szt.</P_8A>
      <P_8B>1</P_8B>
      <P_9A>${money(line.cents / 100)}</P_9A>
      <P_11>${money(line.cents / 100)}</P_11>
      <P_12>23</P_12>
    </FaWiersz>`,
    )
    .join('')

  return `<?xml version="1.0" encoding="UTF-8"?>
<Faktura xmlns="http://crd.gov.pl/wzor/2025/06/25/13775/">
  <Naglowek>
    <KodFormularza kodSystemowy="FA (3)" wersjaSchemy="1-0E">FA</KodFormularza>
    <WariantFormularza>3</WariantFormularza>
    <DataWytworzeniaFa>${row.issueDate}T12:00:00Z</DataWytworzeniaFa>
    <SystemInfo>ksef-drive mock</SystemInfo>
  </Naglowek>
  <Podmiot1>
    <DaneIdentyfikacyjne>
      <NIP>${row.seller.nip}</NIP>
      <Nazwa>${row.seller.name}</Nazwa>
    </DaneIdentyfikacyjne>
    <Adres>
      <KodKraju>PL</KodKraju>
      <AdresL1>${ADDRESS}</AdresL1>
    </Adres>
  </Podmiot1>
  <Podmiot2>
    <DaneIdentyfikacyjne>
      <NIP>${row.buyer.identifier.value}</NIP>
      <Nazwa>${row.buyer.name}</Nazwa>
    </DaneIdentyfikacyjne>
    <Adres>
      <KodKraju>PL</KodKraju>
      <AdresL1>${ADDRESS}</AdresL1>
    </Adres>
    <JST>2</JST>
    <GV>2</GV>
  </Podmiot2>
  <Fa>
    <KodWaluty>${row.currency}</KodWaluty>
    <P_1>${row.issueDate}</P_1>
    <P_1M>Warszawa</P_1M>
    <P_2>${row.invoiceNumber}</P_2>
    <P_6>${row.issueDate}</P_6>
    <P_13_1>${money(row.netAmount)}</P_13_1>
    <P_14_1>${money(row.vatAmount)}</P_14_1>
    <P_15>${money(row.grossAmount)}</P_15>
    <Adnotacje>
      <P_16>2</P_16>
      <P_17>2</P_17>
      <P_18>2</P_18>
      <P_18A>2</P_18A>
      <Zwolnienie>
        <P_19N>1</P_19N>
      </Zwolnienie>
      <NoweSrodkiTransportu>
        <P_22N>1</P_22N>
      </NoweSrodkiTransportu>
      <P_23>2</P_23>
      <PMarzy>
        <P_PMarzyN>1</P_PMarzyN>
      </PMarzy>
    </Adnotacje>
    <RodzajFaktury>VAT</RodzajFaktury>${lineXml}
  </Fa>
</Faktura>
`
}
