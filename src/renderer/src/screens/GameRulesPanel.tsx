import { useRef, useState } from 'react'
import { Gamepad2, Search } from 'lucide-react'
import { toast } from 'sonner'
import type { GameRule, ServerSummary } from '@shared/types'
import { Empty, Group, Row, Section } from '@/components/layout'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/ui/number-field'
import { useFind } from '@/components/chrome'
import { Switch } from '@/components/ui/switch'
import { useData } from '@/lib/hooks'
import { GAME_RULES, ruleLabel, ruleName } from '@/lib/settings-schema'
import { errorMessage } from '@/lib/utils'


/** Game rules live in the world. The server reports them while it runs; changes made while it's stopped apply at the next start. */
export function GameRulesPanel({ server }: { server: ServerSummary }) {
  const id = server.config.id
  const { data } = useData(id, 'gamerules', () => window.api.getGameRules(id), [server.state.live])
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  useFind(search)

  if (!data) return null
  if (!data.rules.length) {
    return (
      <Empty icon={<Gamepad2 />} title={data.supported === false ? 'This version can’t change game rules from the app' : 'Start the server once to see its game rules'}>
        {data.supported === false
          ? 'Minecraft added this in 1.21.9. On this version, type /gamerule in the Console.'
          : 'Game rules belong to the world, so the app reads them from the running server. After that you can change them any time.'}
      </Empty>
    )
  }

  const value = (r: GameRule) => (r.key in data.pending ? data.pending[r.key] : r.value)
  const set = (key: string, v: boolean | number) => window.api.setGameRule(id, key, v).catch((err) => toast.error(errorMessage(err)))

  const q = query.trim().toLowerCase()
  const matches = (r: GameRule) => !q || r.key.includes(q.replace(/ /g, '_')) || ruleLabel(r.key).toLowerCase().includes(q)
  const order = Object.keys(GAME_RULES)
  const popular = data.rules
    .filter((r) => GAME_RULES[ruleName(r.key)]?.popular && matches(r))
    .sort((a, b) => order.indexOf(ruleName(a.key)) - order.indexOf(ruleName(b.key)))
  const rest = data.rules.filter((r) => !GAME_RULES[ruleName(r.key)]?.popular && matches(r)).sort((a, b) => ruleLabel(a.key).localeCompare(ruleLabel(b.key)))
  const pendingCount = Object.keys(data.pending).length

  return (
    <div className="pb-16">
      <div className="mt-2 flex items-center gap-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-fg-3" aria-hidden="true" />
          <Input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a game rule  ⌘F" aria-label="Find a game rule" className="pl-8" />
        </div>
        <span className="flex items-center gap-1.5 text-sm text-fg-3">
          {data.live ? (
            'Changes apply instantly'
          ) : pendingCount ? (
            `${pendingCount} ${pendingCount === 1 ? 'change' : 'changes'} will apply when the server starts`
          ) : (
            'Changes apply when the server starts'
          )}
        </span>
      </div>
      {popular.length > 0 && <RuleGroup title="Common" rules={popular} value={value} onSet={set} pending={data.pending} />}
      {rest.length > 0 && <RuleGroup title="Everything else" rules={rest} value={value} onSet={set} pending={data.pending} />}
    </div>
  )
}

interface RuleGroupProps {
  title: string
  rules: GameRule[]
  value: (r: GameRule) => boolean | number
  onSet: (key: string, v: boolean | number) => void
  pending: Record<string, boolean | number>
}

function RuleGroup({ title, rules, value, onSet, pending }: RuleGroupProps) {
  return (
    <Section title={title}>
      <Group>
        {rules.map((r) => {
          const v = value(r)
          const info = GAME_RULES[ruleName(r.key)]
          return (
            <Row
              key={r.key}
              label={
                <span className="flex items-center gap-1.5">
                  {ruleLabel(r.key)}
                  {r.key in pending && <span className="rounded-[4px] bg-warning/15 px-1.5 py-px text-xs text-warning">At next start</span>}
                </span>
              }
              description={
                <>
                  {info?.description ? `${info.description} ` : ''}
                  <span className="selectable font-mono text-xs">{ruleName(r.key)}</span>
                </>
              }
            >
              {r.type === 'boolean' ? (
                <Switch checked={v === true} onCheckedChange={(next) => onSet(r.key, next)} aria-label={ruleLabel(r.key)} />
              ) : (
                <NumberRule value={Number(v)} onCommit={(n) => onSet(r.key, n)} label={ruleLabel(r.key)} />
              )}
            </Row>
          )
        })}
      </Group>
    </Section>
  )
}

/** Commits on Enter or when focus leaves, so typing "100" doesn't send 1, then 10. Steppers apply at once. */
function NumberRule({ value, onCommit, label }: { value: number; onCommit: (n: number) => void; label: string }) {
  return <NumberField value={value} onChange={onCommit} commitOnBlur min={0} aria-label={label} />
}
