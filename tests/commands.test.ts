import { describe, expect, it } from 'vitest'
import { chatCommand, complete } from '../src/renderer/src/lib/commands'

const ctx = { online: ['jeb_', 'Notch'], known: ['Notch', 'Grumm'], gamerules: ['keep_inventory', 'mob_griefing'] }

describe('command autocomplete', () => {
  it('suggests commands by prefix, with or without a slash', () => {
    expect(complete('ga', ctx).suggestions.map((s) => s.value)).toEqual(['gamemode', 'gamerule'])
    expect(complete('/ki', ctx).suggestions.map((s) => s.value)).toEqual(['kick', 'kill'])
  })

  it('offers choices, then players with online ones first', () => {
    expect(complete('gamemode cr', ctx).suggestions.map((s) => s.value)).toEqual(['creative'])
    const players = complete('gamemode creative ', ctx)
    expect(players.expecting).toBe('<player>')
    expect(players.suggestions.map((s) => s.value)).toEqual(['jeb_', 'Notch', 'Grumm', '@a', '@p', '@r', '@s'])
    expect(players.suggestions[0].tag).toBe('online')
  })

  it('follows sub-commands', () => {
    expect(complete('whitelist a', ctx).suggestions.map((s) => s.value)).toEqual(['add'])
    expect(complete('whitelist add G', ctx).suggestions.map((s) => s.value)).toEqual(['Grumm'])
    expect(complete('time set n', ctx).suggestions.map((s) => s.value)).toEqual(['noon', 'night'])
    expect(complete('gamerule keep', ctx).suggestions.map((s) => s.value)).toEqual(['keep_inventory'])
  })

  it('stops suggesting once a word is complete or the argument is free text', () => {
    expect(complete('list', ctx).suggestions).toEqual([])
    expect(complete('say hel', ctx).suggestions).toEqual([])
    expect(complete('say hel', ctx).expecting).toBe('<message>')
  })

  it('sends chat as a named speaker without breaking on quotes', () => {
    expect(chatCommand('Alex', 'hi "all"')).toBe('tellraw @a ["","<Alex> ","hi \\"all\\""]')
  })
})
