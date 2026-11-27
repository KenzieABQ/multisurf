import { app, BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import type { AppCommand } from '@shared/types'

/** The menu bar. Commands go to the focused window, which knows the selected server. */
export function buildAppMenu(): void {
  const send = (command: AppCommand) => () => BrowserWindow.getFocusedWindow()?.webContents.send('menu:command', command)
  const isDev = !app.isPackaged

  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'New Server…', accelerator: 'CmdOrCtrl+N', click: send('new-server') },
        { type: 'separator' },
        { label: 'Show Server Folder', accelerator: 'CmdOrCtrl+Shift+O', click: send('show-folder') },
        { label: 'App Settings…', accelerator: 'CmdOrCtrl+Shift+,', click: send('app-settings') },
        { type: 'separator' },
        { role: 'close' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Find', accelerator: 'CmdOrCtrl+F', click: send('find') }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle Sidebar', accelerator: 'Ctrl+CmdOrCtrl+S', click: send('toggle-sidebar') },
        { type: 'separator' },
        { label: 'Overview', accelerator: 'CmdOrCtrl+1', click: send('nav:overview') },
        { label: 'Console', accelerator: 'CmdOrCtrl+2', click: send('nav:console') },
        { label: 'Players', accelerator: 'CmdOrCtrl+3', click: send('nav:players') },
        { label: 'World', accelerator: 'CmdOrCtrl+4', click: send('nav:world') },
        { label: 'Plugins or Mods', accelerator: 'CmdOrCtrl+5', click: send('nav:addons') },
        { label: 'Backups', accelerator: 'CmdOrCtrl+6', click: send('nav:backups') },
        { label: 'Network', accelerator: 'CmdOrCtrl+7', click: send('nav:network') },
        { label: 'Files', accelerator: 'CmdOrCtrl+8', click: send('nav:files') },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: send('nav:settings') },
        ...(isDev
          ? ([{ type: 'separator' }, { role: 'reload', accelerator: 'Alt+CmdOrCtrl+R' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])
          : []),
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      // Same keys as Xcode: ⌘R runs, ⌘. stops.
      label: 'Server',
      submenu: [
        { label: 'Start', accelerator: 'CmdOrCtrl+R', click: send('start') },
        { label: 'Stop', accelerator: 'CmdOrCtrl+.', click: send('stop') },
        { label: 'Restart', accelerator: 'CmdOrCtrl+Shift+R', click: send('restart') }
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
