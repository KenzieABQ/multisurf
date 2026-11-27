import { describe, expect, it } from 'vitest'
import { activityOf } from '../src/shared/activity'
import type { LogLine } from '../src/shared/types'
import { liveValue } from '../src/main/mgmt'
import { parseJavaArgs } from '../src/main/server-manager'
import { isPrivateAddress, parseDescription } from '../src/main/upnp'

const line = (text: string, level: LogLine['level'] = 'info'): LogLine => ({ n: 1, time: 0, text, level })

describe('activity', () => {
  it('reads joins, leaves and chat in both log formats', () => {
    expect(activityOf(line('[18:04:02 INFO]: Alex joined the game'))).toMatchObject({ kind: 'join', player: 'Alex' })
    expect(activityOf(line('[18:04:02] [Server thread/INFO]: Alex left the game'))).toMatchObject({ kind: 'leave', player: 'Alex' })
    expect(activityOf(line('[18:05:40 INFO]: <Sam> hello there'))).toMatchObject({ kind: 'chat', player: 'Sam', text: 'hello there' })
    expect(activityOf(line('[18:05:40 INFO]: [Not Secure] <Sam> hi'))).toMatchObject({ kind: 'chat', player: 'Sam' })
  })

  it('reads deaths and advancements', () => {
    expect(activityOf(line('[18:06:55 INFO]: Sam was slain by Zombie'))).toMatchObject({ kind: 'death', player: 'Sam' })
    expect(activityOf(line('[18:06:55 INFO]: Alex fell from a high place'))).toMatchObject({ kind: 'death' })
    expect(activityOf(line('[18:07:02 INFO]: Alex has made the advancement [Stone Age]'))).toMatchObject({ kind: 'advancement', text: 'Alex earned Stone Age' })
    expect(activityOf(line('[18:07:02 INFO]: Alex has completed the challenge [Monsters Hunted]'))).toMatchObject({ kind: 'advancement' })
  })

  it('ignores ordinary output and chat that only looks like an event', () => {
    expect(activityOf(line('[18:02:12 INFO]: Preparing level "world"'))).toBeNull()
    expect(activityOf(line('[18:05:40 INFO]: <Sam> Alex joined the game'))).toMatchObject({ kind: 'chat' })
    expect(activityOf(line('> list', 'command'))).toBeNull()
  })
})

describe('router discovery', () => {
  const xml = `<?xml version="1.0"?><root><device><friendlyName>Home Router</friendlyName><deviceList><device><serviceList>
    <service><serviceType>urn:schemas-upnp-org:service:WANCommonInterfaceConfig:1</serviceType><controlURL>/ctl/CmnIfCfg</controlURL></service>
    <service><serviceType>urn:schemas-upnp-org:service:WANIPConnection:1</serviceType><controlURL>/ctl/IPConn</controlURL></service>
    </serviceList></device></deviceList></device></root>`

  it('finds the WAN connection service and resolves its address', () => {
    expect(parseDescription(xml, 'http://192.168.1.1:5000/rootDesc.xml')).toEqual({
      controlUrl: 'http://192.168.1.1:5000/ctl/IPConn',
      serviceType: 'urn:schemas-upnp-org:service:WANIPConnection:1',
      name: 'Home Router'
    })
  })

  it('returns null for devices that are not routers', () => {
    expect(parseDescription('<root><device><friendlyName>TV</friendlyName></device></root>', 'http://192.168.1.9/')).toBeNull()
  })

  it('spots addresses the internet cannot reach', () => {
    expect(isPrivateAddress('100.72.1.5')).toBe(true)
    expect(isPrivateAddress('10.0.0.1')).toBe(true)
    expect(isPrivateAddress('172.20.0.1')).toBe(true)
    expect(isPrivateAddress('203.0.113.42')).toBe(false)
  })
})

describe('java arguments', () => {
  it('keeps flags and drops anything that could run something else', () => {
    expect(parseJavaArgs('-XX:+UseZGC  -Dfoo=bar rm -rf / -jar evil.jar -cp x')).toEqual(['-XX:+UseZGC', '-Dfoo=bar', '-rf'])
    expect(parseJavaArgs('')).toEqual([])
  })
})

describe('live settings', () => {
  it('converts property text to API values', () => {
    expect(liveValue('int', '12')).toBe(12)
    expect(liveValue('bool', 'true')).toBe(true)
    expect(liveValue('string', 'hard')).toBe('hard')
  })
})
