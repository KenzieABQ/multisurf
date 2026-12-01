// Multisurf's code names some Electron types through the global `Electron` namespace.
declare namespace Electron {
  type OpenDialogOptions = import('./shims/electron').OpenDialogOptions
  type SaveDialogOptions = import('./shims/electron').SaveDialogOptions
}
