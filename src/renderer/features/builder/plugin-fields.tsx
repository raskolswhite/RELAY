import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { InstalledPlugin, PluginAction, PluginActionParam, PluginEventTrigger } from '@shared/types/domain'
import { Checkbox } from '../../components/ui/checkbox'
import { Input } from '../../components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select'

function useInstalledPlugins(): { plugins: InstalledPlugin[]; loading: boolean } {
  const [plugins, setPlugins] = useState<InstalledPlugin[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    if (typeof window.api.pluginsList !== 'function') {
      setLoading(false)
      return () => { active = false }
    }
    void window.api.pluginsList()
      .then((res) => { if (active && res.ok) setPlugins(res.data ?? []) })
      .catch(() => { if (active) setPlugins([]) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return { plugins, loading }
}

export function PluginTriggerFields({
  trigger,
  onChange
}: {
  trigger: PluginEventTrigger
  onChange: (next: PluginEventTrigger) => void
}): JSX.Element {
  const { plugins, loading } = useInstalledPlugins()
  const triggerPlugins = plugins.filter((plugin) => plugin.manifest.triggers.length > 0)
  const selectedPlugin = triggerPlugins.find((p) => p.manifest.id === trigger.pluginId) ?? triggerPlugins[0]

  useEffect(() => {
    if (!trigger.pluginId && selectedPlugin) {
      const firstTrigger = selectedPlugin.manifest.triggers[0]
      if (firstTrigger) {
        onChange({ ...trigger, pluginId: selectedPlugin.manifest.id, triggerId: firstTrigger.id })
      }
    }
  }, [onChange, selectedPlugin, trigger])

  if (loading) return <p className="text-xs text-muted-foreground">Loading plug-in triggers…</p>
  if (triggerPlugins.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
        No installed plug-ins declare custom triggers yet.{' '}
        <Link to="/plugins" className="font-medium text-primary underline underline-offset-2">
          Add a plug-in
        </Link>{' '}
        to connect one here.
      </div>
    )
  }

  return (
    <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-xs text-muted-foreground">
        Plug-in
        <Select
          value={trigger.pluginId || selectedPlugin?.manifest.id || ''}
          onValueChange={(pluginId) => {
            const plugin = triggerPlugins.find((p) => p.manifest.id === pluginId)
            const firstTrigger = plugin?.manifest.triggers[0]?.id ?? ''
            onChange({ ...trigger, pluginId, triggerId: firstTrigger })
          }}
        >
          <SelectTrigger aria-label="Plug-in">
            <SelectValue placeholder="Choose plug-in" />
          </SelectTrigger>
          <SelectContent>
            {triggerPlugins.map((plugin) => (
              <SelectItem key={plugin.manifest.id} value={plugin.manifest.id}>
                {plugin.manifest.name}{!plugin.enabled ? ' (disabled)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <label className="grid gap-1 text-xs text-muted-foreground">
        Plug-in event
        <Select
          value={trigger.triggerId}
          onValueChange={(triggerId) => onChange({ ...trigger, triggerId })}
        >
          <SelectTrigger aria-label="Plug-in trigger event">
            <SelectValue placeholder="Choose event" />
          </SelectTrigger>
          <SelectContent>
            {(selectedPlugin?.manifest.triggers ?? []).map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <p className="text-xs text-muted-foreground sm:col-span-2">
        Third-party plug-in triggers fire when the selected plug-in calls <code className="rounded bg-muted px-1">relay.emitTrigger(&quot;{trigger.triggerId || 'event'}&quot;)</code>.
      </p>
    </div>
  )
}

export function PluginActionFields({
  action,
  title,
  index,
  update
}: {
  action: PluginAction
  title: string
  index: number
  update: (index: number, patch: Record<string, unknown>) => void
}): JSX.Element {
  const { plugins, loading } = useInstalledPlugins()
  const actionPlugins = plugins.filter((plugin) => plugin.manifest.actions.length > 0)
  const selectedPlugin = actionPlugins.find((p) => p.manifest.id === action.pluginId) ?? actionPlugins[0]
  const selectedAction = selectedPlugin?.manifest.actions.find((a) => a.id === action.actionId) ?? selectedPlugin?.manifest.actions[0]

  useEffect(() => {
    if (!action.pluginId && selectedPlugin && selectedAction) {
      update(index, {
        pluginId: selectedPlugin.manifest.id,
        actionId: selectedAction.id,
        params: defaultParams(selectedAction.params)
      })
    }
  }, [action.pluginId, index, selectedAction, selectedPlugin, update])

  if (loading) return <p className="text-xs text-muted-foreground">Loading plug-in actions…</p>
  if (actionPlugins.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
        No installed plug-ins declare rule actions yet.{' '}
        <Link to="/plugins" className="font-medium text-primary underline underline-offset-2">
          Add a plug-in
        </Link>{' '}
        to connect one here.
      </div>
    )
  }

  const params = action.params ?? {}

  const setParam = (key: string, value: string | number | boolean): void => {
    update(index, { params: { ...params, [key]: value } })
  }

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <label className="grid gap-1 text-xs">
        Plug-in
        <Select
          value={action.pluginId || selectedPlugin?.manifest.id || ''}
          onValueChange={(pluginId) => {
            const plugin = actionPlugins.find((p) => p.manifest.id === pluginId)
            const firstAction = plugin?.manifest.actions[0]
            update(index, {
              pluginId,
              actionId: firstAction?.id ?? '',
              params: defaultParams(firstAction?.params)
            })
          }}
        >
          <SelectTrigger aria-label={`Plug-in for ${title} step ${index + 1}`}>
            <SelectValue placeholder="Choose plug-in" />
          </SelectTrigger>
          <SelectContent>
            {actionPlugins.map((plugin) => (
              <SelectItem key={plugin.manifest.id} value={plugin.manifest.id}>
                {plugin.manifest.name}{!plugin.enabled ? ' (disabled)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      <label className="grid gap-1 text-xs">
        Plug-in action
        <Select
          value={action.actionId || selectedAction?.id || ''}
          onValueChange={(actionId) => {
            const def = selectedPlugin?.manifest.actions.find((a) => a.id === actionId)
            update(index, { actionId, params: defaultParams(def?.params) })
          }}
        >
          <SelectTrigger aria-label={`Plug-in action for ${title} step ${index + 1}`}>
            <SelectValue placeholder="Choose action" />
          </SelectTrigger>
          <SelectContent>
            {(selectedPlugin?.manifest.actions ?? []).map((def) => (
              <SelectItem key={def.id} value={def.id}>
                {def.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </label>

      {(selectedAction?.params ?? []).map((param) => {
        const current = params[param.key] ?? param.defaultValue ?? (param.type === 'boolean' ? false : param.type === 'number' ? 0 : '')
        if (param.type === 'boolean') {
          return (
            <label key={param.key} className="flex items-center gap-2 text-xs md:col-span-2">
              <Checkbox
                checked={Boolean(current)}
                onCheckedChange={(checked) => setParam(param.key, checked === true)}
              />
              {param.label}
            </label>
          )
        }
        return (
          <label key={param.key} className="grid gap-1 text-xs">
            {param.label}
            <Input
              type={param.type === 'number' ? 'number' : 'text'}
              value={String(current)}
              placeholder={param.placeholder}
              onChange={(event) => setParam(
                param.key,
                param.type === 'number' ? Number(event.target.value) : event.target.value
              )}
            />
          </label>
        )
      })}

      <p className="text-xs text-muted-foreground md:col-span-2">
        Third-party plug-in actions run in an isolated plug-in worker. Make sure the plug-in is enabled on the Plug-ins page.
      </p>
    </div>
  )
}

function defaultParams(params?: PluginActionParam[]): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const param of params ?? []) {
    if (param.defaultValue !== undefined) out[param.key] = param.defaultValue
    else if (param.type === 'boolean') out[param.key] = false
    else if (param.type === 'number') out[param.key] = 0
    else out[param.key] = ''
  }
  return out
}
