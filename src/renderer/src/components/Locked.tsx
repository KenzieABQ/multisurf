import type { ReactNode } from 'react'
import { Eye } from 'lucide-react'
import { NEEDS, roleLabel, useAccess, type Role } from '@/lib/remote'
import { cn } from '@/lib/utils'

/**
 * Controls the current role can't use on another Mac: still shown, so people see what
 * exists, but inert. The host checks every call anyway (src-tauri/src/remote/gate.rs).
 */
export function Locked({ need, dim = true, children }: { need: Role; dim?: boolean; children: ReactNode }) {
  const access = useAccess()
  if (access.can(need)) return <>{children}</>
  return (
    <div inert title={NEEDS[need]} className={cn('contents', dim && '[&>*]:opacity-40')}>
      {children}
    </div>
  )
}

/** In a title bar instead of Start and Stop, for a Viewer. */
export function ViewOnly() {
  const { mac } = useAccess()
  return (
    <span className="flex items-center gap-1.5 px-2 text-sm text-fg-3" title={`You’re a ${roleLabel(mac?.role)} on ${mac?.name ?? 'this Mac'}`}>
      <Eye className="size-3.5" />
      View only
    </span>
  )
}

/** Where the console's command box would be, for a Viewer. */
export function NoCommands({ className }: { className?: string }) {
  const { mac } = useAccess()
  return (
    <p className={cn('rounded-[10px] bg-fill px-3 py-2.5 text-sm text-fg-3', className)}>
      Sending commands needs Moderator access on {mac?.name ?? 'this Mac'}.
    </p>
  )
}
