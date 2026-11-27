import { Menu, nativeImage, Tray, clipboard, type MenuItemConstructorOptions } from 'electron'
import type { ServerSummary } from '@shared/types'
import type { ServerManager } from './server-manager'
import { lanAddress } from './system'

const STATUS: Record<string, string> = {
  installing: 'Setting up',
  stopped: 'Stopped',
  starting: 'Starting',
  running: 'Running',
  stopping: 'Stopping',
  crashed: 'Stopped unexpectedly'
}

/** The menu bar icon: every server's status, with start and stop, without opening the window. */
export class MenuBarIcon {
  private tray: Tray | null = null
  private timer?: NodeJS.Timeout

  constructor(
    private readonly m: ServerManager,
    private readonly showServer: (id?: string) => void
  ) {
    m.on('update', () => this.schedule())
    m.on('removed', () => this.schedule())
  }

  setVisible(visible: boolean): void {
    if (visible && !this.tray) {
      this.tray = new Tray(cubeIcon())
      this.tray.setToolTip('Multisurf')
      this.render()
    } else if (!visible && this.tray) {
      this.tray.destroy()
      this.tray = null
    }
  }

  private schedule(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.render(), 150)
  }

  private render(): void {
    if (!this.tray) return
    const servers = this.m.list()
    const items: MenuItemConstructorOptions[] = servers.length
      ? servers.map((s) => this.serverItem(s))
      : [{ label: 'No servers yet', enabled: false }]
    const running = servers.filter((s) => s.state.status === 'running').length
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: running ? `${running} of ${servers.length} running` : 'No servers running', enabled: false },
        { type: 'separator' },
        ...items,
        { type: 'separator' },
        { label: 'Open Multisurf', click: () => this.showServer() },
        { role: 'quit', label: 'Quit Multisurf' }
      ])
    )
  }

  private serverItem(s: ServerSummary): MenuItemConstructorOptions {
    const id = s.config.id
    const running = s.state.status === 'running'
    const busy = ['starting', 'stopping', 'installing'].includes(s.state.status)
    const detail = running ? `${s.players.online.length} of ${s.players.max} online` : STATUS[s.state.status]
    const lan = lanAddress()
    return {
      label: `${running ? '●' : '○'}  ${s.config.name}  —  ${detail}`,
      submenu: [
        running || busy
          ? { label: 'Stop', enabled: !busy || s.state.status === 'starting', click: () => void this.m.stop(id) }
          : { label: 'Start', click: () => void this.m.start(id) },
        { label: 'Restart', enabled: running, click: () => void this.m.restart(id) },
        { type: 'separator' },
        ...(s.config.tunnel.enabled && s.config.tunnel.address
          ? [{ label: 'Copy Public Address', click: () => clipboard.writeText(s.config.tunnel.address!) }]
          : []),
        {
          label: 'Copy Wi-Fi Address',
          enabled: !!lan,
          click: () => clipboard.writeText(s.config.port === 25565 ? lan! : `${lan}:${s.config.port}`)
        },
        { label: 'Show in Multisurf', click: () => this.showServer(id) }
      ]
    }
  }
}

/** Draws a cube outline as a template image, so macOS tints it for light and dark menu bars. */
function cubeIcon() {
  const size = 36 // Shown at 18 points on Retina screens.
  const pts = { top: [18, 3], rt: [32, 11], c: [18, 19], lt: [4, 11], b: [18, 33], rb: [32, 25], lb: [4, 25] } as const
  const segments: [readonly number[], readonly number[]][] = [
    [pts.top, pts.rt],
    [pts.rt, pts.c],
    [pts.c, pts.lt],
    [pts.lt, pts.top],
    [pts.lt, pts.lb],
    [pts.lb, pts.b],
    [pts.b, pts.rb],
    [pts.rb, pts.rt],
    [pts.c, pts.b]
  ]
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let d = Infinity
      for (const [a, b] of segments) d = Math.min(d, distance(x + 0.5, y + 0.5, a, b))
      const alpha = Math.max(0, Math.min(1, 2.1 - d))
      buf[(y * size + x) * 4 + 3] = Math.round(alpha * 255)
    }
  }
  const image = nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 })
  image.setTemplateImage(true)
  return image
}

function distance(px: number, py: number, [ax, ay]: readonly number[], [bx, by]: readonly number[]): number {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}
