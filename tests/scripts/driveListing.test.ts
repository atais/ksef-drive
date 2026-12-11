import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { renderDriveListing } from '../../scripts/screenshots/driveListing'

const PATH = ['KSEFdrive', '2026', '11.2026', '_Sprzedaż']
const FILES = [
  { name: 'FV-2026-002.pdf', size: 1258291 },
  { name: '.FV-2026-002.xml', size: 12288 },
  { name: 'FV-2026-001.pdf', size: 13107 },
  { name: '.FV-2026-001.xml', size: 12000 },
]
const ROW_MARKER = '<tr role="row" class="qwPkcb'

const countRows = (html: string) => html.split(ROW_MARKER).length - 1

const ALLOWED_CSS_NAMES = ['border-start-start-radius', '-webkit-tap-highlight-color']
const idLikeTokens = (text: string) =>
  (text.match(/[A-Za-z0-9_-]{25,}/g) ?? []).filter((token) => !ALLOWED_CSS_NAMES.includes(token))

describe('renderDriveListing', () => {
  it('renders EN and PL with four rows, the Drive labels and no placeholder left', () => {
    const en = renderDriveListing('en', PATH, FILES)
    expect(en).not.toContain('{{')
    expect(en).toContain('My Drive')
    expect(en).toContain('>me<')
    expect(countRows(en)).toBe(4)

    const pl = renderDriveListing('pl', PATH, FILES)
    expect(pl).not.toContain('{{')
    expect(pl).toContain('Mój dysk')
    expect(pl).toContain('>ja<')
    expect(countRows(pl)).toBe(4)
  })

  it('escapes file names', () => {
    const html = renderDriveListing('en', PATH, [{ name: '<b>&".pdf', size: 10 }])
    expect(html).toContain('&lt;b&gt;&amp;&quot;.pdf')
    expect(html).not.toContain('<b>&"')
  })

  it('sorts rows by name whatever the input order', () => {
    const html = renderDriveListing('pl', PATH, [...FILES].reverse())
    const names = FILES.map((file) => file.name).sort()
    const positions = names.map((name) => html.indexOf(name))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
  })

  it.each(['listing.html', 'row.html', 'icon-pdf.svg', 'icon-xml.svg'])(
    '%s has no script, link, image, URL, @, data-, comment or ID-like token',
    (file) => {
      const text = readFileSync(new URL(`../../scripts/screenshots/drive/${file}`, import.meta.url), 'utf8').replace(
        /\sd="[^"]*"/g,
        '',
      )
      expect(text).not.toMatch(/<script/i)
      expect(text).not.toMatch(/<link/i)
      expect(text).not.toMatch(/<img/i)
      expect(text).not.toMatch(/https?:\/\//)
      expect(text).not.toContain('@')
      expect(text).not.toContain('data-')
      expect(text).not.toContain('<!--')
      expect(text).not.toContain('/*')
      expect(idLikeTokens(text)).toEqual([])
    },
  )

  it('guard flags a lowercase-only ID-like token', () => {
    const leak = 'abcdefghijkl' + 'mnopqrstuvwxyzabcd'
    expect(idLikeTokens(`<span>${leak}</span>`)).toEqual([leak])
  })
})
