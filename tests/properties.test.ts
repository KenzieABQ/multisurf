import { describe, expect, it } from 'vitest'
import { escapeValue, Properties, unescapeValue } from '../src/main/properties'

const SAMPLE = `#Minecraft server properties
#Wed Nov 26 12:00:00 CET 2026
allow-flight=false
motd=A Minecraft Server
server-port=25565
some-future-key=keep me
`

describe('Properties', () => {
  it('keeps comments, order and unknown keys when editing', () => {
    const props = new Properties(SAMPLE)
    props.set('server-port', 25570)
    expect(props.toString()).toBe(SAMPLE.replace('server-port=25565', 'server-port=25570'))
  })

  it('appends keys that were missing', () => {
    const props = new Properties(SAMPLE)
    props.set('max-players', 10)
    expect(props.toString().endsWith('some-future-key=keep me\nmax-players=10\n')).toBe(true)
  })

  it('reads values, including empty ones', () => {
    const props = new Properties('level-seed=\nmotd=Hello world\n')
    expect(props.get('level-seed')).toBe('')
    expect(props.get('motd')).toBe('Hello world')
    expect(props.get('missing')).toBeUndefined()
  })

  it('round-trips names with accents and emoji', () => {
    const props = new Properties()
    props.set('motd', 'Café ⛏️ server')
    const reread = new Properties(props.toString())
    expect(reread.get('motd')).toBe('Café ⛏️ server')
    expect(props.toString()).not.toMatch(/[^\x00-\x7f]/)
  })
})

describe('escaping', () => {
  it('escapes backslashes and leading spaces', () => {
    expect(escapeValue('a\\b')).toBe('a\\\\b')
    expect(escapeValue(' lead')).toBe('\\ lead')
    expect(unescapeValue(escapeValue(' lead\\x'))).toBe(' lead\\x')
  })
})
