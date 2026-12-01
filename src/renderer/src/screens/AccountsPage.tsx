import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { api, type UuidPreview } from '@/lib/api'
import type { Launcher } from '@/lib/useLauncher'
import { CopyButton } from '@/components/bits'
import { AccountAvatar } from '@/components/version-icons'
import { Empty, Group, Page, Section } from '@/components/layout'
import { confirmed } from '@/components/overlays'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/utils'

/** Fired by ⌘N and the switcher's "New offline account…". */
export const NEW_ACCOUNT_EVENT = 'multisurf:new-account'

export function AccountsPage({ launcher, actions }: { launcher: Launcher; actions: ReactNode }) {
  const { store } = launcher
  const [name, setName] = useState('')
  const [preview, setPreview] = useState<UuidPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const focus = () => input.current?.focus()
    window.addEventListener(NEW_ACCOUNT_EVENT, focus)
    return () => window.removeEventListener(NEW_ACCOUNT_EVENT, focus)
  }, [])

  // Live UUID preview, from the same Rust code that creates the account.
  useEffect(() => {
    const n = name.trim()
    if (!n) return setPreview(null)
    const t = window.setTimeout(() => api.previewOfflineUuid(n).then(setPreview).catch(() => {}), 120)
    return () => window.clearTimeout(t)
  }, [name])

  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      await launcher.createProfile(name.trim())
      toast(`Added ${name.trim()}`)
      setName('')
      setError(null)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const remove = async (id: string, username: string) => {
    const ok = await confirmed({
      title: `Remove ${username}?`,
      detail: 'Their worlds and server progress stay. Adding the same name again gives back the same UUID.',
      confirmLabel: 'Remove',
      destructive: true
    })
    if (ok) launcher.deleteProfile(id)
  }

  const hint = error ?? preview?.error
  return (
    <Page title="Accounts" actions={actions}>
      <Section title="New offline account" description="Offline accounts work in single-player, on LAN, and on servers with online-mode turned off.">
        <Group>
          <form onSubmit={add} className="flex min-h-13 items-center gap-3 px-4 py-3">
            {name.trim() ? <AccountAvatar name={name.trim()} size={30} /> : <span className="size-[30px] shrink-0 rounded-[5px] bg-fill" />}
            <div className="min-w-0 flex-1">
              <Input
                ref={input}
                autoFocus
                value={name}
                maxLength={16}
                placeholder="Username"
                aria-label="Username"
                aria-invalid={!!error}
                onChange={(e) => {
                  setName(e.target.value)
                  setError(null)
                }}
              />
              <div className="mt-1.5 h-4 truncate text-sm">
                {hint ? (
                  <span className={error ? 'text-danger' : 'text-fg-3'}>{hint}</span>
                ) : preview ? (
                  <span className="text-fg-3">
                    UUID <span className="selectable font-mono text-fg-2">{preview.uuid}</span>
                  </span>
                ) : (
                  <span className="text-fg-3">3 to 16 letters, numbers or underscores.</span>
                )}
              </div>
            </div>
            <Button type="submit" variant="primary" className="self-start" disabled={!name.trim() || !!preview?.error}>
              Add
            </Button>
          </form>
        </Group>
      </Section>

      <Section
        title="Accounts"
        description="The UUID is the one vanilla offline-mode servers give this name, so inventories and permissions carry over."
      >
        {store.profiles.length === 0 ? (
          <Group>
            <Empty icon={<Users />} title="No accounts yet">
              Add one above to start playing.
            </Empty>
          </Group>
        ) : (
          <Group>
            {store.profiles.map((p) => {
              const active = p.id === store.activeId
              return (
                <div key={p.id} className="group flex min-h-14 items-center gap-3 px-4 py-2.5">
                  <AccountAvatar name={p.username} size={32} />
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="flex items-center gap-2 text-base font-medium">
                      <span className="selectable">{p.username}</span>
                      {active && (
                        <span className="flex items-center gap-1 rounded-[5px] bg-accent/15 px-1.5 py-px text-xs font-medium text-accent">
                          <Check className="size-3" /> Playing as
                        </span>
                      )}
                    </div>
                    <div className="selectable mt-0.5 truncate font-mono text-sm text-fg-3">{p.uuid}</div>
                  </div>
                  <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                    <CopyButton value={p.uuid} label="Copy UUID" small />
                  </span>
                  <Button variant="ghost" size="icon-sm" tip="Remove" aria-label={`Remove ${p.username}`} onClick={() => remove(p.id, p.username)}>
                    <Trash2 />
                  </Button>
                  {!active && (
                    <Button size="sm" onClick={() => launcher.selectProfile(p.id)}>
                      Play as
                    </Button>
                  )}
                </div>
              )
            })}
          </Group>
        )}
      </Section>
    </Page>
  )
}
