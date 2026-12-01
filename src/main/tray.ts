// The menu bar icon is drawn by the app (src-tauri/src/tray.rs). The server code only
// says whether it should show, through this interface; the engine forwards that.

export interface MenuBarIcon {
  setVisible(visible: boolean): void
}
