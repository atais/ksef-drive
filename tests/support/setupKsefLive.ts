// Live KSeF test-environment runs only (`npm run test:ksef`, vitest --mode ksef).
// xadesjs detects WebCrypto and the DOM only in browsers; under Node register the
// Node crypto engine and the xmldom/xpath pair it needs. Not loaded by `npm test`.
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import * as xadesjs from 'xadesjs'
import xpath from 'xpath'

xadesjs.Application.setEngine('NodeJS', globalThis.crypto)
xadesjs.setNodeDependencies({ DOMParser, XMLSerializer, xpath })
