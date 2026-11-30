// Indents KSeF XML for display. Text-only elements stay on one line, so values
// like <P_1>2026-01-01</P_1> aren't split. Display only — never used to re-save XML.
export function formatXml(xml: string): string {
  const tokens = xml.replace(/>\s+</g, '><').trim().match(/<[^>]+>|[^<]+/g) ?? []
  const out: string[] = []
  let depth = 0
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const isClose = t.startsWith('</')
    const isOpen = t.startsWith('<') && !isClose && !/^<[?!]/.test(t) && !t.endsWith('/>')
    if (isClose) depth = Math.max(0, depth - 1)
    // <a>text</a> -> single line
    if (isOpen && tokens[i + 1] && !tokens[i + 1].startsWith('<') && tokens[i + 2]?.startsWith('</')) {
      out.push('  '.repeat(depth) + t + tokens[i + 1] + tokens[i + 2])
      i += 2
      continue
    }
    out.push('  '.repeat(depth) + t)
    if (isOpen) depth++
  }
  return out.join('\n')
}
