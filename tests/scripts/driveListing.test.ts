import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderDriveListing } from '../../scripts/screenshots/driveListing'

const PATH = ['KSEFdrive', '2026', '11.2026', '_Sprzedaż']
const FILES = [
  { name: '1112223332-20261128-7C0D5E-19.pdf' },
  { name: '.1112223332-20261128-7C0D5E-19.xml' },
  { name: '4445556667-20261128-9A1B2C-23.pdf' },
  { name: '.4445556667-20261128-9A1B2C-23.xml' },
]
const ROW_MARKER = '<tr role="row" class="qwPkcb'

const countRows = (html: string) => html.split(ROW_MARKER).length - 1

// The Drive CSS and class names legitimately hold long tokens, and the page carries inline icons as data: URIs.
const PLACEHOLDER = /^\{\{\w+\}\}$/
const LABEL_ATTRS = /\s(id|name|alt|title|aria-label|data-[\w-]*id)="([^"]*)"/g
const MAX_IMAGE_BYTES = 6 * 1024
// Google's own page and widget ids, the same for every account.
const ALLOWED_ATTR_VALUES = new Set(['drive-main-page', 'gb', 'q', 'gbwa', '6,8,5,3,14'])

const ownerDataLeaks = (text: string): string[] => {
  const found: string[] = []
  if (/<script/i.test(text)) found.push('script')
  if (/<link\b/i.test(text)) found.push('link')
  if (/<!--/.test(text)) found.push('comment')
  if (/https?:\/\//i.test(text)) found.push('url')
  if (/gmail|googleusercontent|lh3\.google|gstatic/i.test(text)) found.push('google host')
  if (/&#0*64;|&commat;|%40/i.test(text)) found.push('encoded @')
  for (const email of text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []) {
    if (!email.endsWith('@example.com')) found.push('email')
  }
  if (/\d{12,}/.test(text.replace(/base64,[A-Za-z0-9+/=%]+/g, ''))) found.push('long number')
  for (const [, mime, data] of text.matchAll(/data:([^;,]+);base64,([A-Za-z0-9+/=]+)/g)) {
    if (!/^image\/(png|gif|svg\+xml)$/.test(mime)) found.push(`data:${mime}`)
    if (Buffer.from(data, 'base64').length > MAX_IMAGE_BYTES) found.push(`large ${mime}`)
  }
  for (const [, mime] of text.matchAll(/data:([^;,]+),/g)) {
    if (mime !== 'image/svg+xml') found.push(`data:${mime}`)
  }
  const markup = text.replace(/<style[\s\S]*?<\/style>/gi, '')
  for (const [, node] of markup.matchAll(/>([^<]+)</g)) {
    if (node.trim() && !PLACEHOLDER.test(node.trim())) found.push(`text "${node.trim().slice(0, 20)}"`)
  }
  for (const [, attr, value] of markup.matchAll(LABEL_ATTRS)) {
    if (value && !PLACEHOLDER.test(value) && !ALLOWED_ATTR_VALUES.has(value)) found.push(`${attr}="${value.slice(0, 20)}"`)
  }
  return found
}

describe('renderDriveListing', () => {
  it('renders EN and PL with four rows, the Drive labels and no placeholder left', () => {
    const en = renderDriveListing('en', PATH, FILES)
    expect(en).not.toContain('{{')
    expect(en).toContain('Search in Drive')
    expect(en).toContain('Shared with me')
    expect(en).toContain('Last modified')
    expect(countRows(en)).toBe(4)

    const pl = renderDriveListing('pl', PATH, FILES)
    expect(pl).not.toContain('{{')
    expect(pl).toContain('Szukaj na Dysku')
    expect(pl).toContain('Udostępnione mnie')
    expect(pl).toContain('Data modyfikacji')
    expect(countRows(pl)).toBe(4)
  })

  it('puts the folder and its parent in the breadcrumb and the details panel', () => {
    const html = renderDriveListing('en', PATH, FILES)
    expect(html).toContain('>11.2026<')
    expect(html).toContain('>_Sprzedaż<')
    expect(html).toContain('srcdoc="')
  })

  it('escapes file names and folder names, twice inside the panel srcdoc', () => {
    const html = renderDriveListing('en', ['a', 'b', '<i>&"', 'c'], [{ name: '<b>&".pdf' }])
    expect(html).toContain('&lt;b&gt;&amp;&quot;.pdf')
    expect(html).not.toContain('<b>&"')
    expect(html).toContain('>&lt;i&gt;&amp;&quot;<')
    expect(html).toContain('&amp;lt;i&amp;gt;&amp;amp;&amp;quot;')
  })

  it('sorts rows by name whatever the input order', () => {
    const html = renderDriveListing('pl', PATH, [...FILES].reverse())
    const names = FILES.map((file) => file.name).sort()
    const positions = names.map((name) => html.indexOf(name))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  it('rejects a path without a parent folder', () => {
    expect(() => renderDriveListing('en', ['only'], FILES)).toThrow(/parent/)
  })

  it('rejects a file type without a Drive row', () => {
    expect(() => renderDriveListing('en', PATH, [{ name: 'a.zip' }])).toThrow(/no Drive row/)
  })

  it.each(['listing.html', 'panel.html', 'row-pdf.html', 'row-xml.html'])('%s holds no owner data', (file) => {
    const text = readFileSync(new URL(`../../scripts/screenshots/drive/${file}`, import.meta.url), 'utf8')
    expect(ownerDataLeaks(text)).toEqual([])
  })

  it('guard flags owner-data shapes', () => {
    expect(ownerDataLeaks('<p>jan.kowalski@gmail.com</p>')).toContain('email')
    expect(ownerDataLeaks('<a data-x="ksiegowa@example.com"></a>')).toEqual([])
    expect(ownerDataLeaks('<img src="https://lh3.googleusercontent.com/a">')).toEqual(
      expect.arrayContaining(['url', 'google host']),
    )
    expect(ownerDataLeaks('<img src="data:image/jpeg;base64,AAAA">')).toContain('data:image/jpeg')
    expect(ownerDataLeaks('<div data-hovercard-id="11111111111111111111"></div>')).toContain('long number')
    expect(ownerDataLeaks('<script>1</script>')).toContain('script')
    expect(ownerDataLeaks('<div>B</div>')).toContain('text "B"')
    expect(ownerDataLeaks('<div>{{sharedInitial}}</div>')).toEqual([])
    expect(ownerDataLeaks('<span aria-label="Jan Kowalski"></span>')).toContain('aria-label="Jan Kowalski"')
    expect(ownerDataLeaks('<p>jan&#64;firma.pl</p>')).toContain('encoded @')
    expect(ownerDataLeaks(`<img src="data:image/png;base64,${Buffer.alloc(7000).toString('base64')}">`)).toContain('large image/png')
  })
})
