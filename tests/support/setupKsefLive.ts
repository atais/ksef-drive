// Under Node there is no self, so xadesjs gets no crypto engine and no DOMParser, XMLSerializer or XPath selector from globals.
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import * as xadesjs from 'xadesjs'
import xpath from 'xpath'

xadesjs.Application.setEngine('NodeJS', globalThis.crypto)
xadesjs.setNodeDependencies({ DOMParser, XMLSerializer, xpath })
