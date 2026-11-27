import { describe, expect, it } from 'vitest'
import { diagnose, isReadyLine, levelOf, stripAnsi } from '../src/main/log-parse'
import { memoryLimits } from '../src/main/system'

const ctx = { port: 25565, memoryMb: 2048, javaMajor: 25, nextFreePort: 25566, maxMemoryMb: 5120 }

describe('log levels', () => {
  it('reads Vanilla and Paper formats', () => {
    expect(levelOf('[12:00:00] [Server thread/WARN]: Can’t keep up!')).toBe('warn')
    expect(levelOf('[12:00:00 WARN]: Can’t keep up!')).toBe('warn')
    expect(levelOf('[12:00:00] [Server thread/ERROR]: Encountered an unexpected exception')).toBe('error')
    expect(levelOf('[12:00:00 ERROR]: Could not load plugin')).toBe('error')
    expect(levelOf('[12:00:00 INFO]: Alex joined the game')).toBe('info')
  })

  it('does not mistake chat for a warning', () => {
    expect(levelOf('[12:00:00 INFO]: <Alex> WARN everyone, creeper!')).toBe('info')
  })

  it('removes terminal colors', () => {
    expect(stripAnsi('\x1b[32mDone\x1b[0m')).toBe('Done')
  })
})

describe('ready line', () => {
  it('matches both formats', () => {
    expect(isReadyLine('[18:02:19] [Server thread/INFO]: Done (7.912s)! For help, type "help"')).toBe(true)
    expect(isReadyLine('[18:02:19 INFO]: Done (12.03s)! For help, type "help"')).toBe(true)
  })
  it('ignores players typing it', () => {
    expect(isReadyLine('[18:02:19 INFO]: <Alex> Done (1s)! lol')).toBe(false)
  })
})

describe('diagnose', () => {
  it('offers a free port when the port is taken', () => {
    const p = diagnose(['[12:00:00 WARN]: **** FAILED TO BIND TO PORT!'], ctx)
    expect(p.code).toBe('port-in-use')
    expect(p.fix?.action).toEqual({ type: 'change-port', port: 25566 })
  })

  it('offers more memory after running out', () => {
    const p = diagnose(['java.lang.OutOfMemoryError: Java heap space'], ctx)
    expect(p.fix?.action).toEqual({ type: 'set-memory', memoryMb: 3072 })
  })

  it('offers less memory when the Mac refuses', () => {
    const p = diagnose(['Error occurred during initialization of VM', 'Could not reserve enough space for object heap'], ctx)
    expect(p.code).toBe('not-enough-memory')
    expect(p.fix?.action).toEqual({ type: 'set-memory', memoryMb: 1024 })
  })

  it('spots the wrong Java', () => {
    const p = diagnose(['java.lang.UnsupportedClassVersionError: net/minecraft/server/Main has been compiled by a more recent version'], ctx)
    expect(p.code).toBe('wrong-java')
  })

  it('falls back to the console', () => {
    expect(diagnose(['something odd'], ctx).fix?.action).toEqual({ type: 'open-console' })
  })
})

describe('memory limits', () => {
  it('recommends 2 GB on an 8 GB Mac and leaves room for macOS', () => {
    expect(memoryLimits(8192)).toEqual({ totalMemoryMb: 8192, maxMemoryMb: 5120, recommendedMemoryMb: 2048 })
  })
  it('caps the recommendation at 4 GB', () => {
    expect(memoryLimits(32768).recommendedMemoryMb).toBe(4096)
  })
  it('never goes below 1 GB', () => {
    expect(memoryLimits(4096)).toEqual({ totalMemoryMb: 4096, maxMemoryMb: 1024, recommendedMemoryMb: 1024 })
  })
})
