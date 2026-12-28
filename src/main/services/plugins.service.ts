import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { PluginManifestSchema } from '../../shared/ipc/schemas'
import type {
  CreatePluginInput,
  InstalledPlugin,
  PluginExecutionResult,
  PluginManifest,
  PluginPermission,
  PluginReview
} from '../../shared/types/domain'
import { PLUGIN_WORKER_SCRIPT } from './plugin-worker-bootstrap'

interface PersistedPluginMeta {
  enabled: boolean
  installedAt: number
  updatedAt: number
  sourcePath: string | null
  lastError: string | null
  lastRunAt: number | null
}

interface WorkerPendingInvoke {
  resolve: (result: PluginExecutionResult) => void
  timer: NodeJS.Timeout
}

interface ActiveWorker {
  pluginId: string
  child: ChildProcess
  ready: Promise<void>
  pendingInvokes: Map<number, WorkerPendingInvoke>
  nextInvokeId: number
  stopping: boolean
}

export interface PluginHostBridge {
  log: (entry: { pluginId: string; level: string; message: string }) => void
  notify: (plugin: InstalledPlugin, title: string, message: string) => void | Promise<void>
  emitTrigger: (pluginId: string, triggerId: string, payload: Record<string, unknown>) => void | Promise<void>
  runRule: (pluginId: string, ruleIdOrName: string) => Promise<boolean>
  onPluginsChanged?: (plugins: InstalledPlugin[]) => void
}

const DEFAULT_ENTRY = 'index.js'
const WORKER_TIMEOUT_MS = 15_000

export class PluginService {
  private readonly workers = new Map<string, ActiveWorker>()
  private started = false

  constructor(
    private readonly pluginsDir: string,
    private readonly host: PluginHostBridge
  ) {}

  getPluginsDir(): string {
    mkdirSync(this.pluginsDir, { recursive: true })
    return this.pluginsDir
  }

  getPluginDir(pluginId: string): string {
    const safeId = assertValidPluginId(pluginId)
    return path.join(this.getPluginsDir(), safeId)
  }

  async start(): Promise<void> {
    this.started = true
    this.getPluginsDir()
    for (const plugin of this.list()) {
      if (!plugin.enabled) continue
      try {
        await this.ensureWorker(plugin.manifest.id)
      } catch (error) {
        this.recordError(plugin.manifest.id, error instanceof Error ? error.message : String(error))
      }
    }
  }

  async stop(): Promise<void> {
    this.started = false
    const ids = [...this.workers.keys()]
    await Promise.all(ids.map((id) => this.stopWorker(id)))
  }

  list(): InstalledPlugin[] {
    const root = this.getPluginsDir()
    const entries = readdirSync(root, { withFileTypes: true })
    const plugins: InstalledPlugin[] = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const loaded = this.readPluginFromDir(path.join(root, entry.name))
      if (loaded) plugins.push(loaded)
    }
    return plugins.sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
  }

  get(pluginId: string): InstalledPlugin | null {
    const dir = this.getPluginDir(pluginId)
    if (!existsSync(dir)) return null
    return this.readPluginFromDir(dir)
  }

  reviewSource(sourcePath: string): PluginReview {
    const resolved = path.resolve(sourcePath)
    if (!existsSync(resolved)) throw new Error('The selected plug-in path does not exist.')
    const parsed = this.parseExternalSource(resolved)
    const warnings = buildReviewWarnings(parsed.manifest)
    const existingPlugin = existsSync(path.join(this.getPluginsDir(), parsed.manifest.id))
    return {
      manifest: parsed.manifest,
      codePreview: parsed.codePreview.slice(0, 24_000),
      sourceKind: parsed.sourceKind,
      sourcePath: resolved,
      existingPlugin,
      warnings
    }
  }

  async installFromPath(sourcePath: string, enableAfterInstall = false): Promise<InstalledPlugin> {
    const resolved = path.resolve(sourcePath)
    const parsed = this.parseExternalSource(resolved)
    const targetDir = this.getPluginDir(parsed.manifest.id)
    const now = Date.now()
    const previousMeta = this.readMeta(targetDir)

    mkdirSync(targetDir, { recursive: true })
    if (parsed.sourceDir) {
      cpSync(parsed.sourceDir, targetDir, { recursive: true, force: true, dereference: false })
    }
    const cleanManifest: PluginManifest = {
      ...parsed.manifest,
      entry: parsed.entryRelativeName
    }
    delete cleanManifest.code

    writeFileSync(path.join(targetDir, 'relay-plugin.json'), JSON.stringify(cleanManifest, null, 2), 'utf8')
    const entryTarget = resolveSafeInside(targetDir, parsed.entryRelativeName)
    mkdirSync(path.dirname(entryTarget), { recursive: true })
    if (!existsSync(entryTarget) || parsed.sourceKind === 'bundle' || parsed.sourceKind === 'script') {
      writeFileSync(entryTarget, parsed.codePreview, 'utf8')
    }

    const meta: PersistedPluginMeta = {
      enabled: enableAfterInstall,
      installedAt: previousMeta?.installedAt ?? now,
      updatedAt: now,
      sourcePath: resolved,
      lastError: null,
      lastRunAt: previousMeta?.lastRunAt ?? null
    }
    this.writeMeta(targetDir, meta)

    await this.stopWorker(cleanManifest.id)
    if (enableAfterInstall && this.started) {
      try {
        await this.ensureWorker(cleanManifest.id)
      } catch (error) {
        this.recordError(cleanManifest.id, error instanceof Error ? error.message : String(error))
      }
    }
    const installed = this.get(cleanManifest.id)!
    this.emitChanged()
    return installed
  }

  async createPlugin(input: CreatePluginInput): Promise<InstalledPlugin> {
    const manifest = PluginManifestSchema.parse({
      ...input.manifest,
      entry: DEFAULT_ENTRY
    })
    const targetDir = this.getPluginDir(manifest.id)
    const now = Date.now()
    const previousMeta = this.readMeta(targetDir)
    mkdirSync(targetDir, { recursive: true })

    const diskManifest: PluginManifest = { ...manifest, entry: DEFAULT_ENTRY }
    delete diskManifest.code
    writeFileSync(path.join(targetDir, 'relay-plugin.json'), JSON.stringify(diskManifest, null, 2), 'utf8')
    writeFileSync(path.join(targetDir, DEFAULT_ENTRY), input.code, 'utf8')

    const enabled = input.enableAfterCreate ?? true
    this.writeMeta(targetDir, {
      enabled,
      installedAt: previousMeta?.installedAt ?? now,
      updatedAt: now,
      sourcePath: null,
      lastError: null,
      lastRunAt: previousMeta?.lastRunAt ?? null
    })

    await this.stopWorker(manifest.id)
    if (enabled && this.started) {
      try {
        await this.ensureWorker(manifest.id)
      } catch (error) {
        this.recordError(manifest.id, error instanceof Error ? error.message : String(error))
      }
    }
    const created = this.get(manifest.id)!
    this.emitChanged()
    return created
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<InstalledPlugin> {
    const plugin = this.get(pluginId)
    if (!plugin) throw new Error(`Plug-in "${pluginId}" is not installed.`)
    const dir = this.getPluginDir(pluginId)
    const meta = this.readMeta(dir) ?? {
      enabled,
      installedAt: Date.now(),
      updatedAt: Date.now(),
      sourcePath: null,
      lastError: null,
      lastRunAt: null
    }
    meta.enabled = enabled
    meta.updatedAt = Date.now()
    meta.lastError = null
    this.writeMeta(dir, meta)

    if (enabled) {
      if (this.started) {
        try {
          await this.ensureWorker(pluginId)
        } catch (error) {
          this.recordError(pluginId, error instanceof Error ? error.message : String(error))
        }
      }
    } else {
      await this.stopWorker(pluginId)
    }

    const updated = this.get(pluginId)!
    this.emitChanged()
    return updated
  }

  async delete(pluginId: string): Promise<void> {
    const dir = this.getPluginDir(pluginId)
    await this.stopWorker(pluginId)
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true })
    }
    this.emitChanged()
  }

  async executeAction(
    pluginId: string,
    actionId: string,
    params: Record<string, unknown> = {},
    context: { ruleId?: string; ruleName?: string; triggerApp?: string } = {},
    timeoutMs = WORKER_TIMEOUT_MS
  ): Promise<PluginExecutionResult> {
    return this.invoke(pluginId, 'action', actionId, params, context, timeoutMs)
  }

  async runCommand(pluginId: string, commandId: string, timeoutMs = WORKER_TIMEOUT_MS): Promise<PluginExecutionResult> {
    return this.invoke(pluginId, 'command', commandId, {}, {}, timeoutMs)
  }

  private async invoke(
    pluginId: string,
    kind: 'action' | 'command',
    targetId: string,
    params: Record<string, unknown>,
    context: Record<string, unknown>,
    timeoutMs: number
  ): Promise<PluginExecutionResult> {
    const plugin = this.get(pluginId)
    if (!plugin) return { ok: false, message: `Plug-in "${pluginId}" is not installed.` }
    if (!plugin.enabled) return { ok: false, message: `Plug-in "${plugin.manifest.name}" is disabled.` }

    let worker: ActiveWorker
    try {
      worker = await this.ensureWorker(pluginId)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      this.recordError(pluginId, msg)
      this.emitChanged()
      return { ok: false, message: msg }
    }

    const id = worker.nextInvokeId++
    const boundedTimeout = Math.max(250, Math.min(120_000, timeoutMs))
    const result = await new Promise<PluginExecutionResult>((resolve) => {
      const timer = setTimeout(() => {
        worker.pendingInvokes.delete(id)
        resolve({ ok: false, message: `Plug-in "${plugin.manifest.name}" timed out after ${boundedTimeout} ms.` })
      }, boundedTimeout)
      worker.pendingInvokes.set(id, { resolve, timer })
      try {
        worker.child.stdin?.write(JSON.stringify({ type: 'invoke', id, kind, targetId, params, context }) + '\n')
      } catch (error) {
        clearTimeout(timer)
        worker.pendingInvokes.delete(id)
        resolve({ ok: false, message: error instanceof Error ? error.message : String(error) })
      }
    })

    const dir = this.getPluginDir(pluginId)
    const meta = this.readMeta(dir)
    if (meta) {
      meta.lastRunAt = Date.now()
      meta.lastError = result.ok ? null : (result.message ?? 'Plug-in execution failed')
      this.writeMeta(dir, meta)
      this.emitChanged()
    }
    return result
  }

  private async ensureWorker(pluginId: string): Promise<ActiveWorker> {
    const existing = this.workers.get(pluginId)
    if (existing && !existing.stopping && !existing.child.killed) {
      await existing.ready
      return existing
    }

    const plugin = this.get(pluginId)
    if (!plugin) throw new Error(`Plug-in "${pluginId}" is not installed.`)
    const dir = this.getPluginDir(pluginId)
    const entryPath = resolveSafeInside(dir, plugin.manifest.entry || DEFAULT_ENTRY)
    if (!existsSync(entryPath)) throw new Error(`Plug-in entry file "${plugin.manifest.entry || DEFAULT_ENTRY}" was not found.`)

    const child = spawn(process.execPath, ['--input-type=commonjs', '-e', PLUGIN_WORKER_SCRIPT], {
      cwd: dir,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })

    let resolveReady!: () => void
    let rejectReady!: (err: Error) => void
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve
      rejectReady = reject
    })

    const worker: ActiveWorker = {
      pluginId,
      child,
      ready,
      pendingInvokes: new Map(),
      nextInvokeId: 1,
      stopping: false
    }
    this.workers.set(pluginId, worker)

    let settled = false
    const initTimer = setTimeout(() => {
      if (!settled) {
        settled = true
        rejectReady(new Error(`Plug-in "${plugin.manifest.name}" failed to initialize in time.`))
        void this.stopWorker(pluginId)
      }
    }, 10_000)

    const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity })
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>
      } catch {
        return
      }
      if (msg.type === 'initResult') {
        clearTimeout(initTimer)
        if (!settled) {
          settled = true
          if (msg.ok) resolveReady()
          else rejectReady(new Error(typeof msg.error === 'string' ? msg.error : 'Plug-in failed to initialize'))
        }
        return
      }
      if (msg.type === 'invokeResult' && typeof msg.id === 'number') {
        const pending = worker.pendingInvokes.get(msg.id)
        if (!pending) return
        worker.pendingInvokes.delete(msg.id)
        clearTimeout(pending.timer)
        const res = (msg.result ?? { ok: false, message: 'No result' }) as PluginExecutionResult
        pending.resolve(res)
        return
      }
      if (msg.type === 'event' && msg.event === 'log') {
        this.host.log({
          pluginId,
          level: String(msg.level ?? 'info'),
          message: String(msg.message ?? '')
        })
        return
      }
      if (msg.type === 'rpc' && typeof msg.id === 'number') {
        void this.handleWorkerRpc(worker, msg.id, String(msg.method ?? ''), (msg.params ?? {}) as Record<string, unknown>)
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim()
      if (text) this.host.log({ pluginId, level: 'error', message: text.slice(0, 1000) })
    })

    child.once('exit', (code) => {
      clearTimeout(initTimer)
      rl.close()
      if (this.workers.get(pluginId) === worker) this.workers.delete(pluginId)
      for (const [invokeId, pending] of worker.pendingInvokes) {
        clearTimeout(pending.timer)
        pending.resolve({ ok: false, message: `Plug-in process exited unexpectedly (code ${code ?? 'unknown'}).` })
        worker.pendingInvokes.delete(invokeId)
      }
      if (!settled) {
        settled = true
        rejectReady(new Error(`Plug-in exited during startup (code ${code ?? 'unknown'}).`))
      } else if (!worker.stopping && code !== 0 && code !== null) {
        this.recordError(pluginId, `Plug-in worker exited unexpectedly (code ${code}).`)
        this.emitChanged()
      }
    })

    child.stdin?.write(JSON.stringify({
      type: 'init',
      pluginId,
      entryPath,
      permissions: plugin.manifest.permissions
    }) + '\n')

    await ready
    return worker
  }

  private async handleWorkerRpc(worker: ActiveWorker, id: number, method: string, params: Record<string, unknown>): Promise<void> {
    const plugin = this.get(worker.pluginId)
    if (!plugin) {
      this.sendRpcResult(worker, id, undefined, 'Plug-in is no longer installed')
      return
    }
    const perms = new Set(plugin.manifest.permissions)
    try {
      let result: unknown = null
      if (method === 'notify') {
        if (!perms.has('notifications')) throw new Error('Missing "notifications" permission')
        await this.host.notify(plugin, String(params.title ?? plugin.manifest.name), String(params.message ?? ''))
        result = true
      } else if (method === 'emitTrigger') {
        if (!perms.has('triggers')) throw new Error('Missing "triggers" permission')
        await this.host.emitTrigger(worker.pluginId, String(params.triggerId ?? ''), (params.payload ?? {}) as Record<string, unknown>)
        result = true
      } else if (method === 'runRule') {
        if (!perms.has('rules')) throw new Error('Missing "rules" permission')
        result = await this.host.runRule(worker.pluginId, String(params.ruleIdOrName ?? ''))
      } else if (method === 'storageGet') {
        if (!perms.has('storage')) throw new Error('Missing "storage" permission')
        const store = this.readStorage(worker.pluginId)
        result = Object.hasOwn(store, String(params.key ?? '')) ? store[String(params.key ?? '')] : null
      } else if (method === 'storageSet') {
        if (!perms.has('storage')) throw new Error('Missing "storage" permission')
        const store = this.readStorage(worker.pluginId)
        store[String(params.key ?? '')] = params.value
        this.writeStorage(worker.pluginId, store)
        result = true
      } else if (method === 'storageDelete') {
        if (!perms.has('storage')) throw new Error('Missing "storage" permission')
        const store = this.readStorage(worker.pluginId)
        delete store[String(params.key ?? '')]
        this.writeStorage(worker.pluginId, store)
        result = true
      } else {
        throw new Error(`Unknown host RPC method: ${method}`)
      }
      this.sendRpcResult(worker, id, result)
    } catch (error) {
      this.sendRpcResult(worker, id, undefined, error instanceof Error ? error.message : String(error))
    }
  }

  private sendRpcResult(worker: ActiveWorker, id: number, result: unknown, error?: string): void {
    try {
      worker.child.stdin?.write(JSON.stringify({ type: 'rpcResult', id, result, error }) + '\n')
    } catch {
      // Worker closed
    }
  }

  private async stopWorker(pluginId: string): Promise<void> {
    const worker = this.workers.get(pluginId)
    if (!worker) return
    worker.stopping = true
    this.workers.delete(pluginId)
    for (const [id, pending] of worker.pendingInvokes) {
      clearTimeout(pending.timer)
      pending.resolve({ ok: false, message: 'Plug-in was stopped.' })
      worker.pendingInvokes.delete(id)
    }
    await new Promise<void>((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        clearTimeout(killTimer)
        resolve()
      }
      const killTimer = setTimeout(() => {
        try { worker.child.kill() } catch { /* already exited */ }
        finish()
      }, 1500)
      worker.child.once('exit', finish)
      try {
        worker.child.stdin?.write(JSON.stringify({ type: 'shutdown' }) + '\n')
        worker.child.stdin?.end()
      } catch {
        try { worker.child.kill() } catch { /* already exited */ }
        finish()
      }
    })
  }

  private parseExternalSource(resolvedPath: string): {
    manifest: PluginManifest
    codePreview: string
    sourceKind: PluginReview['sourceKind']
    sourceDir: string | null
    entryRelativeName: string
  } {
    const stats = statSync(resolvedPath)
    if (stats.isDirectory()) {
      const manifestPath = path.join(resolvedPath, 'relay-plugin.json')
      if (!existsSync(manifestPath)) throw new Error('The selected folder does not contain a relay-plugin.json file.')
      const rawManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
      const manifest = PluginManifestSchema.parse(rawManifest)
      const entryRelativeName = manifest.entry || DEFAULT_ENTRY
      const entryPath = resolveSafeInside(resolvedPath, entryRelativeName)
      if (!existsSync(entryPath)) throw new Error(`Entry script "${entryRelativeName}" was not found in the plug-in folder.`)
      return {
        manifest,
        codePreview: readFileSync(entryPath, 'utf8'),
        sourceKind: 'folder',
        sourceDir: resolvedPath,
        entryRelativeName
      }
    }

    const ext = path.extname(resolvedPath).toLowerCase()
    if (ext === '.json' || ext === '.relayplugin') {
      const rawManifest = JSON.parse(readFileSync(resolvedPath, 'utf8')) as unknown
      const manifest = PluginManifestSchema.parse(rawManifest)
      if (typeof manifest.code === 'string' && manifest.code.trim().length > 0) {
        return {
          manifest,
          codePreview: manifest.code,
          sourceKind: 'bundle',
          sourceDir: null,
          entryRelativeName: DEFAULT_ENTRY
        }
      }
      const parentDir = path.dirname(resolvedPath)
      const entryRelativeName = manifest.entry || DEFAULT_ENTRY
      const entryPath = resolveSafeInside(parentDir, entryRelativeName)
      if (!existsSync(entryPath)) throw new Error(`Manifest references "${entryRelativeName}", which was not found beside ${path.basename(resolvedPath)}.`)
      return {
        manifest,
        codePreview: readFileSync(entryPath, 'utf8'),
        sourceKind: 'manifest',
        sourceDir: parentDir,
        entryRelativeName
      }
    }

    if (ext === '.js' || ext === '.cjs' || ext === '.mjs') {
      const codePreview = readFileSync(resolvedPath, 'utf8')
      const headerMatch = /@relay-plugin\s+(\{[\s\S]*?\})\s*\*\//.exec(codePreview)
      if (!headerMatch) {
        throw new Error('JavaScript plug-in files require a /* @relay-plugin { ... } */ manifest header or a relay-plugin.json file.')
      }
      const manifest = PluginManifestSchema.parse(JSON.parse(headerMatch[1]))
      return {
        manifest,
        codePreview,
        sourceKind: 'script',
        sourceDir: null,
        entryRelativeName: DEFAULT_ENTRY
      }
    }

    throw new Error('Unsupported plug-in file. Choose a folder, relay-plugin.json, .relayplugin, or .js file.')
  }

  private readPluginFromDir(dir: string): InstalledPlugin | null {
    const manifestPath = path.join(dir, 'relay-plugin.json')
    if (!existsSync(manifestPath)) return null
    try {
      const manifest = PluginManifestSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')))
      const meta = this.readMeta(dir) ?? {
        enabled: false,
        installedAt: statSync(manifestPath).birthtimeMs || Date.now(),
        updatedAt: statSync(manifestPath).mtimeMs || Date.now(),
        sourcePath: null,
        lastError: null,
        lastRunAt: null
      }
      const status: InstalledPlugin['status'] = !meta.enabled
        ? 'disabled'
        : meta.lastError
          ? 'error'
          : 'active'
      return {
        manifest,
        enabled: meta.enabled,
        installedAt: meta.installedAt,
        updatedAt: meta.updatedAt,
        directory: dir,
        sourcePath: meta.sourcePath,
        status,
        lastError: meta.lastError,
        lastRunAt: meta.lastRunAt
      }
    } catch {
      return null
    }
  }

  private readMeta(dir: string): PersistedPluginMeta | null {
    const metaPath = path.join(dir, '.relay-meta.json')
    if (!existsSync(metaPath)) return null
    try {
      return JSON.parse(readFileSync(metaPath, 'utf8')) as PersistedPluginMeta
    } catch {
      return null
    }
  }

  private writeMeta(dir: string, meta: PersistedPluginMeta): void {
    writeFileSync(path.join(dir, '.relay-meta.json'), JSON.stringify(meta, null, 2), 'utf8')
  }

  private readStorage(pluginId: string): Record<string, unknown> {
    const storagePath = path.join(this.getPluginDir(pluginId), 'storage.json')
    if (!existsSync(storagePath)) return {}
    try {
      const parsed = JSON.parse(readFileSync(storagePath, 'utf8')) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
    } catch {
      return {}
    }
  }

  private writeStorage(pluginId: string, data: Record<string, unknown>): void {
    const storagePath = path.join(this.getPluginDir(pluginId), 'storage.json')
    writeFileSync(storagePath, JSON.stringify(data, null, 2), 'utf8')
  }

  private recordError(pluginId: string, message: string): void {
    const dir = this.getPluginDir(pluginId)
    const meta = this.readMeta(dir)
    if (!meta) return
    meta.lastError = message
    this.writeMeta(dir, meta)
  }

  private emitChanged(): void {
    this.host.onPluginsChanged?.(this.list())
  }
}

function assertValidPluginId(pluginId: string): string {
  const trimmed = pluginId.trim()
  if (!/^[a-z0-9][a-z0-9-_]{0,63}$/.test(trimmed)) {
    throw new Error(`Invalid plug-in ID "${pluginId}"`)
  }
  return trimmed
}

function resolveSafeInside(rootDir: string, relativePath: string): string {
  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = path.resolve(resolvedRoot, relativePath)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Entry path "${relativePath}" must stay inside the plug-in folder.`)
  }
  return resolvedTarget
}

function buildReviewWarnings(manifest: PluginManifest): string[] {
  const warnings = [
    'Third-party plug-in: not maintained or managed by Relay’s official developers. Review the code and permissions before enabling.'
  ]
  const permissionDescriptions: Record<PluginPermission, string> = {
    notifications: 'Can show desktop and in-app notifications through Relay.',
    network: 'Can make network requests (HTTP/HTTPS) using relay.http or fetch.',
    rules: 'Can trigger and run enabled Relay rules.',
    triggers: 'Can emit custom plug-in events to start Relay rules.',
    storage: 'Can store persistent plug-in data in its local folder.',
    shell: 'Can execute external programs or commands via relay.exec.'
  }
  for (const permission of manifest.permissions) {
    warnings.push(permissionDescriptions[permission])
  }
  return warnings
}
