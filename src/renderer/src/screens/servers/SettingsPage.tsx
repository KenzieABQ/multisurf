import { useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import type { ServerSummary, SettingsData, StartupOptions } from '@shared/types'
import { confirmed } from '@/components/overlays'
import { BrandIcon, ServerAvatar } from '@/components/icons'
import { Group, Page, Row, Section } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { useData } from '@/lib/hooks'
import { GROUPS, KNOWN_KEYS, type Field } from '@/lib/settings-schema'
import { isActive, KIND_LABEL, KIND_TECH } from '@/lib/status'
import { cn, errorMessage, formatMemory } from '@/lib/utils'
import { GameRulesPanel } from './GameRulesPanel'
import { useFind } from '@/components/chrome'
import { MotdField } from '@/components/MotdEditor'
import { confirmDialog } from '@/components/overlays'
import { NumberField } from '@/components/ui/number-field'
import { TimeField } from '@/components/ui/time-field'

type Tab = 'server' | 'rules' | 'startup' | 'software'

export function SettingsPage({ server, controls }: { server: ServerSummary; controls: ReactNode }) {
  const id = server.config.id
  // Other pages can open a specific tab, such as Overview's "Update…".
  const [tab, setTab] = useState<Tab>(() => {
    const wanted = sessionStorage.getItem('settings-tab') as Tab | null
    sessionStorage.removeItem('settings-tab')
    return wanted ?? 'server'
  })
  const { data } = useData(id, 'settings', () => window.api.getSettings(id), [server.state.live])
  return (
    <Page title="Settings" actions={controls}>
      <div className="sticky top-0 z-20 -mx-8 mb-1 flex items-center gap-3 bg-canvas px-8 pb-3 pt-2">
        <Segmented
          label="Settings section"
          value={tab}
          onValueChange={setTab}
          options={[
            { value: 'server', label: 'Server' },
            { value: 'rules', label: 'Game rules' },
            { value: 'startup', label: 'Startup' },
            { value: 'software', label: 'Manage' }
          ]}
        />
      </div>
      {tab === 'rules' ? (
        <GameRulesPanel server={server} />
      ) : tab === 'software' ? (
        <SoftwarePanel server={server} />
      ) : data ? (
        <SettingsForm key={`${tab}-${JSON.stringify(data)}`} server={server} initial={data} tab={tab} />
      ) : null}
    </Page>
  )
}

function SettingsForm({ server, initial, tab }: { server: ServerSummary; initial: SettingsData; tab: 'server' | 'startup' }) {
  const id = server.config.id
  const [name, setName] = useState(initial.name)
  const [memoryMb, setMemoryMb] = useState(initial.memoryMb)
  const [props, setProps] = useState(initial.properties)
  const [startup, setStartup] = useState(initial.startup)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  useFind(search)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changedProps = useMemo(() => Object.fromEntries(Object.entries(props).filter(([k, v]) => initial.properties[k] !== v)), [props, initial.properties])
  const startupChanged = JSON.stringify(startup) !== JSON.stringify(initial.startup)
  const dirty = name !== initial.name || memoryMb !== initial.memoryMb || startupChanged || Object.keys(changedProps).length > 0
  const running = isActive(server.state.status)
  const needsRestart = running && (memoryMb !== initial.memoryMb || startup.javaArgs !== initial.startup.javaArgs || Object.keys(changedProps).some((k) => !initial.liveKeys.includes(k)))

  const set = (key: string, value: string) => {
    setProps((p) => ({ ...p, [key]: value }))
    setError(null)
  }
  const q = query.trim().toLowerCase()
  const matches = (f: { key: string; label: string; description?: string }) =>
    !q || f.key.includes(q) || f.label.toLowerCase().includes(q) || (f.description ?? '').toLowerCase().includes(q)
  // Before the first start the file is short, so show every common control; afterwards exactly what this version has.
  const shown = (key: string) => (initial.complete ? key in initial.properties : ['gamemode', 'difficulty', 'max-players', 'server-port', 'view-distance', 'simulation-distance', 'allow-flight', 'spawn-protection', 'level-seed', 'level-type', 'white-list', 'online-mode'].includes(key))

  async function save(restart: boolean) {
    if (!name.trim()) return setError('Give your server a name.')
    setSaving(true)
    try {
      const result = await window.api.saveSettings(id, {
        name: name !== initial.name ? name : undefined,
        memoryMb: memoryMb !== initial.memoryMb ? memoryMb : undefined,
        properties: changedProps,
        startup: startupChanged ? startup : undefined
      })
      if (restart) await window.api.restartServer(id)
      toast(
        restart
          ? 'Saved. Restarting…'
          : result.restartNeeded
            ? result.appliedLive.length
              ? `Saved. ${result.appliedLive.length} applied now, the rest after a restart.`
              : 'Saved. Changes apply after a restart.'
            : result.appliedLive.length
              ? 'Saved and applied'
              : 'Saved'
      )
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const badge = (key: string) =>
    initial.pending.includes(key) ? (
      <span className="rounded-[4px] bg-warning/15 px-1.5 py-px text-xs text-warning">After restart</span>
    ) : null

  return (
    <div className="pb-20">
      {tab === 'server' ? (
        <>
          <div className="relative mt-2 w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
            <Input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a setting  ⌘F" aria-label="Find a setting" className="pl-8" />
          </div>

          {(!q || 'name message of the day motd icon'.includes(q)) && (
            <Section title="General">
              <Group>
                <Row label="Name" description="Only shown in this app.">
                  <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="w-64" aria-label="Server name" />
                </Row>
                <MotdField
                  badge={badge('motd')}
                  value={props.motd ?? ''}
                  onChange={(v) => set('motd', v)}
                  serverName={name || server.config.name}
                  serverId={id}
                  kind={server.config.kind}
                  iconVersion={server.iconVersion}
                  players={{ online: server.players.online.length, max: Number(props['max-players']) || server.players.max }}
                />
                <Row label="Server icon" description="Shown next to the server in friends’ server list.">
                  <ServerAvatar id={id} kind={server.config.kind} iconVersion={server.iconVersion} size={28} />
                  <Button onClick={() => window.api.chooseServerIcon(id).catch((err) => toast.error(errorMessage(err)))}>Choose…</Button>
                  {server.iconVersion && (
                    <Button variant="ghost" onClick={() => window.api.removeServerIcon(id)}>
                      Remove
                    </Button>
                  )}
                </Row>
              </Group>
            </Section>
          )}

          {GROUPS.map((group) => {
            const fields = group.fields.filter((f) => shown(f.key) && matches(f))
            const showMemory = group.title === 'Performance' && (!q || 'memory ram'.includes(q))
            if (!fields.length && !showMemory) return null
            return (
              <Section key={group.title} title={group.title} description={group.description}>
                <Group>
                  {showMemory && (
                    <Row label="Memory" description="More helps with more players and add-ons.">
                      <div className="flex w-64 items-center gap-3">
                        <Slider min={1024} max={initial.maxMemoryMb} step={512} value={[memoryMb]} onValueChange={([v]) => setMemoryMb(v)} aria-label="Memory" />
                        <span className="w-12 text-right text-sm tabular-nums text-fg-2">{formatMemory(memoryMb)}</span>
                      </div>
                    </Row>
                  )}
                  {fields.map((field) => (
                    <FieldRow key={field.key} field={field} value={props[field.key]} onChange={(v) => set(field.key, v)} badge={badge(field.key)} />
                  ))}
                </Group>
              </Section>
            )
          })}

          <AdvancedSettings props={props} initial={initial.properties} onChange={set} query={q} />
          {!initial.complete && <p className="mt-6 text-sm text-fg-3">Start the server once to see every setting this version has.</p>}
        </>
      ) : (
        <StartupForm startup={startup} onChange={setStartup} />
      )}

      {(dirty || error) && (
        <div className="fixed bottom-5 left-[calc(50%+116px)] z-30 flex -translate-x-1/2 animate-pop-in items-center gap-3 rounded-[12px] bg-menu py-2 pl-4 pr-2 shadow-[0_0_0_0.5px_rgb(var(--tint-rgb)/0.14),0_16px_40px_var(--drop-strong)]">
          <span className={cn('text-base', error ? 'text-danger' : 'text-fg-2')}>{error ?? (needsRestart ? 'Some changes need a restart' : 'Unsaved changes')}</span>
          <Button
            variant="ghost"
            onClick={() => {
              setName(initial.name)
              setMemoryMb(initial.memoryMb)
              setProps(initial.properties)
              setStartup(initial.startup)
              setError(null)
            }}
          >
            Discard
          </Button>
          {needsRestart ? (
            <>
              <Button onClick={() => save(false)} disabled={saving}>
                Save
              </Button>
              <Button variant="primary" onClick={() => save(true)} disabled={saving}>
                {saving && <Loader2 className="animate-spin" />}
                Save and restart
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={() => save(false)} disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              Save
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

function FieldRow({ field, value, onChange, badge }: { field: Field; value: string | undefined; onChange: (v: string) => void; badge: ReactNode }) {
  let control: ReactNode
  switch (field.kind) {
    case 'switch':
      control = <Switch checked={value === 'true'} onCheckedChange={(v) => onChange(String(v))} aria-label={field.label} />
      break
    case 'text':
    case 'mono':
    case 'password':
      control = (
        <Input
          type={field.kind === 'password' ? 'password' : 'text'}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          className={cn('w-64', field.kind === 'mono' && 'font-mono text-sm')}
          aria-label={field.label}
        />
      )
      break
    case 'number':
      control = (
        <NumberField
          value={value}
          onChange={(n) => onChange(String(n))}
          min={field.min}
          max={field.max}
          step={field.max - field.min > 10000 ? 100 : 1}
          unit={field.unit}
          aria-label={field.label}
        />
      )
      break
    case 'slider': {
      const n = Number(value) || field.min
      control = (
        <div className="flex w-64 items-center gap-3">
          <Slider min={field.min} max={field.max} step={1} value={[n]} onValueChange={([v]) => onChange(String(v))} aria-label={field.label} />
          <span className="w-16 text-right text-sm tabular-nums text-fg-2">
            {n} {field.unit}
          </span>
        </div>
      )
      break
    }
    case 'select': {
      const options = field.options.some((o) => o.value === value) || value === undefined ? field.options : [...field.options, { value, label: value }]
      control = <Select value={value ?? field.options[0].value} options={options} onValueChange={onChange} className="w-52" aria-label={field.label} />
      break
    }
    case 'segmented':
      control = <Segmented label={field.label} value={value ?? field.options[0].value} options={field.options} onValueChange={onChange} />
      break
  }
  return (
    <Row
      label={
        <span className="flex items-center gap-1.5">
          {field.label} {badge}
        </span>
      }
      description={field.description}
    >
      {control}
    </Row>
  )
}

/** Keys the friendly controls don't cover, such as ones added by future versions. */
function AdvancedSettings({ props, initial, onChange, query }: { props: Record<string, string>; initial: Record<string, string>; onChange: (k: string, v: string) => void; query: string }) {
  const [open, setOpen] = useState(false)
  const keys = Object.keys(props)
    .filter((k) => !KNOWN_KEYS.has(k) && (!query || k.includes(query)))
    .sort()
  if (!keys.length) return null
  const visible = open || !!query
  return (
    <Section
      title={
        <button className="-ml-1 flex items-center gap-1 rounded px-1 hover:text-fg-2" onClick={() => setOpen((v) => !v)} aria-expanded={visible}>
          <ChevronRight className={cn('size-3.5 text-fg-3 transition-transform', visible && 'rotate-90')} />
          More settings
          <span className="font-normal text-fg-3">{keys.length}</span>
        </button>
      }
      description={visible ? 'Settings this app has no plain name for yet, as the server names them.' : undefined}
    >
      {visible && (
        <Group>
          {keys.map((key) => (
            <div key={key} className="flex items-center gap-4 px-3.5 py-1.5">
              <span className={cn('selectable w-64 shrink-0 truncate font-mono text-sm', props[key] !== initial[key] ? 'text-fg' : 'text-fg-2')}>{key}</span>
              <Input value={props[key]} onChange={(e) => onChange(key, e.target.value)} className="h-6 font-mono text-sm" aria-label={key} />
            </div>
          ))}
        </Group>
      )}
    </Section>
  )
}

function StartupForm({ startup, onChange }: { startup: StartupOptions; onChange: (s: StartupOptions) => void }) {
  const set = (patch: Partial<StartupOptions>) => onChange({ ...startup, ...patch })
  return (
    <>
      <Section title="Starting and restarting" className="mt-3">
        <Group>
          <Row label="Start when the app opens" description="Turn on “Open at login” in App settings to start it when your Mac starts.">
            <Switch checked={startup.autoStart} onCheckedChange={(v) => set({ autoStart: v })} aria-label="Start when the app opens" />
          </Row>
          <Row label="Restart after a crash" description="Tries up to three times in ten minutes.">
            <Switch checked={startup.restartOnCrash} onCheckedChange={(v) => set({ restartOnCrash: v })} aria-label="Restart after a crash" />
          </Row>
          <Row label="Restart every day" description="Players get a one-minute warning. A daily restart keeps long-running servers smooth.">
            {startup.dailyRestart !== null && (
              <TimeField value={startup.dailyRestart} onChange={(v) => set({ dailyRestart: v })} label="Restart time" />
            )}
            <Switch checked={startup.dailyRestart !== null} onCheckedChange={(v) => set({ dailyRestart: v ? '04:00' : null })} aria-label="Restart every day" />
          </Row>
        </Group>
      </Section>
      <Section title="Java" description="For experienced users. Wrong flags can stop the server from starting.">
        <Group>
          <Row label="Extra Java arguments" description="Added after the memory settings, for example -XX:+UseZGC.">
            <Input value={startup.javaArgs} onChange={(e) => set({ javaArgs: e.target.value })} placeholder="None" className="w-80 font-mono text-sm" aria-label="Extra Java arguments" />
          </Row>
        </Group>
      </Section>
    </>
  )
}

function SoftwarePanel({ server }: { server: ServerSummary }) {
  const { config, state } = server
  const { data: versions } = useData(config.id, null, () => window.api.listVersions(config.kind), [config.kind])
  const [target, setTarget] = useState(config.version)
  const [busy, setBusy] = useState(false)
  const stopped = !isActive(state.status) && state.status !== 'installing'
  const currentIndex = versions?.findIndex((v) => v.id === config.version) ?? -1
  const targetIndex = versions?.findIndex((v) => v.id === target) ?? -1
  const downgrade = currentIndex !== -1 && targetIndex > currentIndex

  async function change() {
    if (!stopped) return toast('Stop the server before changing its version.')
    const same = target === config.version
    const ok = await confirmed({
      title: same ? `Update to the newest ${KIND_TECH[config.kind]} build of ${target}?` : `Change to Minecraft ${target}?`,
      detail: downgrade
        ? 'Going back to an older version can damage a world. The world is backed up first, but only continue if you know you need this.'
        : 'The world is backed up first, then the new version downloads. Friends need the same version in their game.',
      confirmLabel: same ? 'Update' : 'Change Version',
      destructive: downgrade
    })
    if (!ok) return
    setBusy(true)
    try {
      await window.api.changeVersion(config.id, target)
      toast(`Now on ${KIND_TECH[config.kind]} ${target}`)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="mt-3 flex items-center gap-4">
        <BrandIcon kind={config.kind} size={48} />
        <div>
          <div className="text-lg font-semibold">
            {KIND_TECH[config.kind]} {config.version}
          </div>
          <div className="text-sm text-fg-3">
            {KIND_LABEL[config.kind]}
            {config.build ? ` · build ${config.build}` : ''}
            {config.loaderVersion ? ` · loader ${config.loaderVersion}` : ''} · Java {config.javaMajor || '–'}
          </div>
        </div>
      </div>
      <Section title="Version">
        <Group>
          <Row
            label="Minecraft version"
            description={downgrade ? 'This is older than the current version. Worlds don’t always survive going back.' : 'Choose the same version to get the newest build of it.'}
          >
            <Select
              value={target}
              options={(versions ?? [{ id: config.version, latest: false }]).map((v) => ({ value: v.id, label: v.latest ? `${v.id} (latest)` : v.id }))}
              onValueChange={setTarget}
              className="w-40"
              aria-label="Minecraft version"
            />
            <Button variant={downgrade ? 'danger' : 'primary'} onClick={change} disabled={busy} tip={stopped ? undefined : 'Stop the server first'}>
              {busy && <Loader2 className="animate-spin" />}
              {target === config.version ? 'Update build…' : 'Change…'}
            </Button>
          </Row>
        </Group>
      </Section>
      <p className="mt-4 text-sm text-fg-3">The server’s world is backed up before any change, so you can restore it from Backups.</p>
      <DeleteSection server={server} />
    </>
  )
}

/** Deleting is guarded twice: protection must be off, then the name must be typed. */
function DeleteSection({ server }: { server: ServerSummary }) {
  const { config, state } = server
  const running = isActive(state.status) || state.status === 'installing'

  async function remove() {
    if (config.protected) return toast('Turn off deletion protection first.')
    if (running) return toast('Stop the server before deleting it.')
    const { confirmed, checked } = await confirmDialog({
      title: `Delete ${config.name}?`,
      detail: 'The server folder, world included, moves to the Trash. You can put it back from there until you empty the Trash.',
      confirmLabel: 'Delete Server',
      destructive: true,
      typeToConfirm: config.name,
      checkbox: { label: 'Also keep a backup of the world in Multisurf', defaultChecked: true }
    })
    if (!confirmed) return
    try {
      await window.api.deleteServer(config.id, { keepBackup: checked })
      toast(`${config.name} moved to the Trash`)
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <Section title="Delete server">
      <Group>
        <Row label="Deletion protection" description="While this is on, the server can’t be deleted, from here or by accident.">
          <Switch checked={config.protected} onCheckedChange={(v) => window.api.setProtected(config.id, v).catch((err) => toast.error(errorMessage(err)))} aria-label="Deletion protection" />
        </Row>
        <Row
          label="Delete this server"
          description={config.protected ? 'Turn off deletion protection to delete.' : running ? 'Stop the server first.' : 'You’ll be asked to type the server’s name.'}
        >
          <Button variant="danger" onClick={remove} tip={config.protected ? 'Protected' : undefined}>
            Delete server…
          </Button>
        </Row>
      </Group>
    </Section>
  )
}
