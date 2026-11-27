import type { ReactNode } from 'react'

// Light syntax colouring for the config files servers are made of. Line by line and
// regex-based: enough to tell keys, values and comments apart, cheap enough to run
// on every keystroke. Colours come from the console palette, so they follow the theme.

export type Lang = 'properties' | 'yaml' | 'json' | 'toml' | 'log' | 'plain'

export function langOf(name: string): Lang {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  if (['properties', 'cfg', 'conf', 'ini', 'env', 'secret'].includes(ext)) return 'properties'
  if (ext === 'yml' || ext === 'yaml') return 'yaml'
  if (ext === 'json' || ext === 'json5' || ext === 'mcmeta') return 'json'
  if (ext === 'toml') return 'toml'
  if (ext === 'log') return 'log'
  return 'plain'
}

const C = {
  comment: 'var(--log-dim)',
  key: 'var(--log-red)',
  string: 'var(--log-green)',
  number: 'var(--log-orange)',
  keyword: 'var(--log-cyan)',
  section: 'var(--log-purple)',
  punct: 'var(--log-dim)'
}

const span = (color: string, text: string, key: number, italic = false) => (
  <span key={key} style={{ color, fontStyle: italic ? 'italic' : undefined }}>
    {text}
  </span>
)

/** Colours a value: quoted strings, numbers, booleans and null. */
function value(text: string, start: number): ReactNode[] {
  const out: ReactNode[] = []
  let k = start
  let last = 0
  for (const m of text.matchAll(/("(?:[^"\\]|\\.)*"?|'[^']*'?)|(\b-?\d+(?:\.\d+)?\b)|(\b(?:true|false|null|yes|no|on|off)\b)/gi)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    out.push(span(m[1] ? C.string : m[2] ? C.number : C.keyword, m[0], k++))
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

function line(text: string, lang: Lang): ReactNode {
  if (lang === 'plain' || !text) return text
  if (lang === 'log') {
    if (/\b(ERROR|SEVERE|FATAL)\b/.test(text)) return span('var(--log-red)', text, 0)
    if (/\bWARN(ING)?\b/.test(text)) return span('var(--log-yellow)', text, 0)
    return text
  }

  const comment = lang === 'json' ? null : /^(\s*)([#;!].*)$/.exec(text)
  if (comment) return [comment[1], span(C.comment, comment[2], 0, true)]

  if (lang === 'toml' || lang === 'properties') {
    const section = /^(\s*)(\[[^\]]*\]\]?)(.*)$/.exec(text)
    if (section) return [section[1], span(C.section, section[2], 0), section[3]]
    const pair = /^(\s*)([^=:#\s][^=:]*?)(\s*[=:]\s*)(.*)$/.exec(text)
    if (pair) return [pair[1], span(C.key, pair[2], 0), span(C.punct, pair[3], 1), ...(lang === 'toml' ? value(pair[4], 2) : [span('var(--log-fg)', pair[4], 2)])]
    return text
  }

  if (lang === 'yaml') {
    const pair = /^(\s*(?:- )?)([^:#'"\s][^:#]*?|"[^"]*"|'[^']*')(:)(\s.*|$)/.exec(text)
    if (pair) {
      const [, indent, key, colon, rest] = pair
      const hash = rest.search(/\s#/)
      const body = hash >= 0 ? rest.slice(0, hash) : rest
      return [indent, span(C.key, key, 0), span(C.punct, colon, 1), ...value(body, 2), ...(hash >= 0 ? [span(C.comment, rest.slice(hash), 99, true)] : [])]
    }
    const item = /^(\s*- )(.*)$/.exec(text)
    if (item) return [span(C.punct, item[1], 0), ...value(item[2], 1)]
    return value(text, 0)
  }

  // JSON: keys are strings followed by a colon.
  const out: ReactNode[] = []
  let k = 0
  let last = 0
  for (const m of text.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|(\b-?\d+(?:\.\d+)?(?:e[+-]?\d+)?\b)|(\b(?:true|false|null)\b)|(\/\/.*$)/gi)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1]) {
      out.push(span(m[2] ? C.key : C.string, m[1], k++))
      if (m[2]) out.push(span(C.punct, m[2], k++))
    } else out.push(span(m[3] ? C.number : m[4] ? C.keyword : C.comment, m[0], k++, !!m[5]))
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

/** One element per line. Large files are left plain so typing stays quick. */
export function highlight(text: string, lang: Lang): ReactNode[] {
  const lines = text.split('\n')
  const plain = lang === 'plain' || text.length > 300_000
  return lines.map((l, i) => (
    <div key={i} className="min-h-[1lh]">
      {plain ? l : line(l, lang)}
    </div>
  ))
}
