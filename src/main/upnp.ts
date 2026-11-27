import { createSocket } from 'node:dgram'
import { USER_AGENT } from './http'

// Universal Plug and Play: the standard way an app asks a home router to forward a
// port. Many routers support it; some have it switched off.

const SSDP_ADDRESS = '239.255.255.250'
const SSDP_PORT = 1900
const SERVICE_TYPES = [
  'urn:schemas-upnp-org:service:WANIPConnection:2',
  'urn:schemas-upnp-org:service:WANIPConnection:1',
  'urn:schemas-upnp-org:service:WANPPPConnection:1'
]

export interface Gateway {
  controlUrl: string
  serviceType: string
  name: string
}

let cached: { gateway: Gateway | null; at: number } | null = null

/** Finds the router's port-forwarding service, or null when there is none. */
export async function findGateway(force = false): Promise<Gateway | null> {
  if (!force && cached && Date.now() - cached.at < 5 * 60_000) return cached.gateway
  const locations = await discover(2500)
  let gateway: Gateway | null = null
  for (const location of locations) {
    try {
      const xml = await (await fetch(location, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(4000) })).text()
      gateway = parseDescription(xml, location)
      if (gateway) break
    } catch {
      // Try the next device that answered.
    }
  }
  cached = { gateway, at: Date.now() }
  return gateway
}

function discover(timeoutMs: number): Promise<string[]> {
  return new Promise((resolve) => {
    const found = new Set<string>()
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    const done = () => {
      try {
        socket.close()
      } catch {
        // Already closed.
      }
      resolve([...found])
    }
    socket.on('message', (msg) => {
      const location = /^location:\s*(\S+)/im.exec(msg.toString())?.[1]
      if (location?.startsWith('http://')) found.add(location)
    })
    socket.on('error', done)
    socket.bind(() => {
      for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', ...SERVICE_TYPES]) {
        const search = `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP_ADDRESS}:${SSDP_PORT}\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`
        socket.send(search, SSDP_PORT, SSDP_ADDRESS)
      }
    })
    setTimeout(done, timeoutMs)
  })
}

/** Reads a router's device description and finds the WAN connection service. */
export function parseDescription(xml: string, location: string): Gateway | null {
  const name = /<friendlyName>([^<]*)<\/friendlyName>/i.exec(xml)?.[1]?.trim() || 'Router'
  const base = /<URLBase>([^<]*)<\/URLBase>/i.exec(xml)?.[1]?.trim() || location
  const services = xml.match(/<service>[\s\S]*?<\/service>/gi) ?? []
  for (const type of SERVICE_TYPES) {
    for (const service of services) {
      if (!service.includes(type)) continue
      const control = /<controlURL>([^<]*)<\/controlURL>/i.exec(service)?.[1]?.trim()
      if (control) return { controlUrl: new URL(control, base).toString(), serviceType: type, name }
    }
  }
  return null
}

async function soap(gw: Gateway, action: string, args: Record<string, string | number>): Promise<string> {
  const body =
    `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">` +
    `<s:Body><u:${action} xmlns:u="${gw.serviceType}">` +
    Object.entries(args)
      .map(([k, v]) => `<${k}>${escapeXml(String(v))}</${k}>`)
      .join('') +
    `</u:${action}></s:Body></s:Envelope>`
  const res = await fetch(gw.controlUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${gw.serviceType}#${action}"`, 'User-Agent': USER_AGENT },
    body,
    signal: AbortSignal.timeout(6000)
  })
  const text = await res.text()
  if (!res.ok) {
    const code = /<errorCode>(\d+)<\/errorCode>/.exec(text)?.[1]
    const desc = /<errorDescription>([^<]*)<\/errorDescription>/.exec(text)?.[1]
    throw new Error(code ? `The router refused (${code}${desc ? `: ${desc}` : ''}).` : `The router refused (${res.status}).`)
  }
  return text
}

export async function externalIp(gw: Gateway): Promise<string | null> {
  const xml = await soap(gw, 'GetExternalIPAddress', {})
  return /<NewExternalIPAddress>([^<]*)<\/NewExternalIPAddress>/i.exec(xml)?.[1]?.trim() || null
}

/** Forwards TCP `port` to this Mac. The lease is renewed while the server runs. */
export async function addMapping(gw: Gateway, port: number, internalClient: string, description: string, leaseSeconds = 3600): Promise<void> {
  await soap(gw, 'AddPortMapping', {
    NewRemoteHost: '',
    NewExternalPort: port,
    NewProtocol: 'TCP',
    NewInternalPort: port,
    NewInternalClient: internalClient,
    NewEnabled: 1,
    NewPortMappingDescription: description.slice(0, 60),
    NewLeaseDuration: leaseSeconds
  })
}

export async function removeMapping(gw: Gateway, port: number): Promise<void> {
  await soap(gw, 'DeletePortMapping', { NewRemoteHost: '', NewExternalPort: port, NewProtocol: 'TCP' })
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!)
}

/** Addresses that can't be reached from the internet, which means the provider uses carrier-grade NAT. */
export function isPrivateAddress(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
}
