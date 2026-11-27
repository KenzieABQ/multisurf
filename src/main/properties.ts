// Reads and writes server.properties while keeping comments, order and keys
// this app doesn't know about.

type Line = { kind: 'raw'; text: string } | { kind: 'pair'; key: string; value: string }

export class Properties {
  private lines: Line[]

  constructor(text = '') {
    this.lines = text
      .split(/\r?\n/)
      .filter((line, i, all) => !(i === all.length - 1 && line === ''))
      .map(parseLine)
  }

  get(key: string): string | undefined {
    for (const line of this.lines) if (line.kind === 'pair' && line.key === key) return unescapeValue(line.value)
    return undefined
  }

  keys(): string[] {
    return this.lines.flatMap((l) => (l.kind === 'pair' ? [l.key] : []))
  }

  set(key: string, value: string | number | boolean): void {
    const escaped = escapeValue(String(value))
    const existing = this.lines.find((l) => l.kind === 'pair' && l.key === key)
    if (existing && existing.kind === 'pair') existing.value = escaped
    else this.lines.push({ kind: 'pair', key, value: escaped })
  }

  toString(): string {
    return this.lines.map((l) => (l.kind === 'raw' ? l.text : `${l.key}=${l.value}`)).join('\n') + '\n'
  }
}

function parseLine(text: string): Line {
  const trimmed = text.trimStart()
  if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('!')) return { kind: 'raw', text }
  const match = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(trimmed)
  if (!match) return { kind: 'raw', text }
  return { kind: 'pair', key: match[1], value: match[2] }
}

export function escapeValue(value: string): string {
  let out = ''
  for (const ch of value) {
    const code = ch.codePointAt(0)!
    if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (ch === '\r') out += '\\r'
    else if (ch === '\t') out += '\\t'
    else if (code > 0x7e) {
      // Java properties are Latin-1, so escape anything outside ASCII as UTF-16 units.
      for (let i = 0; i < ch.length; i++) out += '\\u' + ch.charCodeAt(i).toString(16).padStart(4, '0')
    } else out += ch
  }
  return out.startsWith(' ') ? '\\' + out : out
}

export function unescapeValue(value: string): string {
  return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_m, seq: string) => {
    if (seq[0] === 'u' && seq.length === 5) return String.fromCharCode(parseInt(seq.slice(1), 16))
    return seq === 'n' ? '\n' : seq === 'r' ? '\r' : seq === 't' ? '\t' : seq
  })
}
