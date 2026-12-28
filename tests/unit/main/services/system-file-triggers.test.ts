import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AutomationHarness } from '../../../harness/automation-harness'
import {
  matchesFilePattern,
  matchesSystemTrigger,
  waitForStableFile,
  WindowsSystemEventSource,
  type SystemTriggerOccurrence
} from '../../../../src/main/services/external-triggers.service'
import type { FileEventTrigger, SystemEventTrigger } from '../../../../src/shared/types/domain'

let harness: AutomationHarness | undefined
let tempFolders: string[] = []

afterEach(async () => {
  await harness?.stop()
  harness = undefined
  await Promise.all(tempFolders.map((folder) => rm(folder, { recursive: true, force: true })))
  tempFolders = []
})

describe('system and file triggers', () => {
  it('matches trusted Wi-Fi, idle thresholds, and device name patterns', () => {
    const trusted: SystemEventTrigger = { type: 'systemEvent', event: 'wifiTrusted', trustedNetworkNames: ['Office'] }
    expect(matchesSystemTrigger(trusted, { event: 'wifiTrusted', networkName: 'Office' })).toBe(true)
    expect(matchesSystemTrigger(trusted, { event: 'wifiTrusted', networkName: 'Guest' })).toBe(false)

    const idle: SystemEventTrigger = { type: 'systemEvent', event: 'idle', idleMinutes: 10 }
    expect(matchesSystemTrigger(idle, { event: 'idle', idleMinutes: 9 })).toBe(false)
    expect(matchesSystemTrigger(idle, { event: 'idle', idleMinutes: 10 })).toBe(true)

    const usb: SystemEventTrigger = { type: 'systemEvent', event: 'usbConnected', devicePattern: '*Storage*' }
    expect(matchesSystemTrigger(usb, { event: 'usbConnected', deviceName: 'USB Mass Storage Device' })).toBe(true)
  })

  it('matches file patterns relative to a selected folder', () => {
    const folder = path.resolve(os.tmpdir(), 'relay-watched-folder')
    const recursive: FileEventTrigger = {
      type: 'fileEvent', folderPath: folder, events: ['created'], pattern: '*.pdf', recursive: true,
      stableForSeconds: 0, ignoreTemporary: true
    }
    expect(matchesFilePattern(recursive, path.join(folder, 'reports', 'invoice.pdf'))).toBe(true)
    expect(matchesFilePattern(recursive, path.join(folder, 'reports', 'invoice.tmp'))).toBe(false)
    expect(matchesFilePattern({ ...recursive, recursive: false }, path.join(folder, 'reports', 'invoice.pdf'))).toBe(false)
  })

  it('only fires a trusted Wi-Fi rule for the configured network and resolves wifi.name', async () => {
    harness = new AutomationHarness()
    harness.rules.create({
      name: 'Trusted network rule', enabled: true,
      trigger: { type: 'systemEvent', event: 'wifiTrusted', trustedNetworkNames: ['Office Wi-Fi'] },
      actions: [{ type: 'notify', text: 'Connected to {wifi.name}' }],
      undoWhenClosed: false, reverseCloseMode: 'graceful', closeEvenIfNotStarted: false,
      onCloseActions: [], runIfAlreadyOpen: false, source: 'manual'
    })
    await harness.start()

    await harness.engine.handleSystemEvent({ event: 'wifiTrusted', networkName: 'Guest' })
    await harness.engine.handleSystemEvent({ event: 'wifiTrusted', networkName: 'Office Wi-Fi' })

    expect(harness.notifications).toEqual(['Connected to Office Wi-Fi'])
  })

  it('passes the matched file path into actions and filters unrelated paths', async () => {
    harness = new AutomationHarness()
    const folder = await mkdtemp(path.join(os.tmpdir(), 'relay-file-trigger-'))
    tempFolders.push(folder)
    const matchedPath = path.join(folder, 'report.pdf')
    harness.rules.create({
      name: 'Downloaded report rule', enabled: true,
      trigger: { type: 'fileEvent', folderPath: folder, events: ['created'], pattern: '*.pdf', recursive: false, stableForSeconds: 0, ignoreTemporary: true },
      actions: [{ type: 'notify', text: 'New file: {file.path}' }],
      undoWhenClosed: false, reverseCloseMode: 'graceful', closeEvenIfNotStarted: false,
      onCloseActions: [], runIfAlreadyOpen: false, source: 'manual'
    })
    await harness.start()
    const rule = harness.rules.list()[0]

    await harness.engine.handleFileEvent({ ruleId: rule.id, triggerIndex: 0, event: 'created', path: path.join(folder, 'ignore.txt') })
    await harness.engine.handleFileEvent({ ruleId: rule.id, triggerIndex: 0, event: 'created', path: matchedPath })

    expect(harness.notifications).toEqual([`New file: ${matchedPath}`])
  })

  it('polls Wi-Fi and idle transitions only after taking an initial baseline', async () => {
    let wifi = { connected: false, name: null as string | null }
    let idleSeconds = 0
    const events: SystemTriggerOccurrence[] = []
    const source = new WindowsSystemEventSource(
      { read: () => ({ ...wifi }) },
      () => idleSeconds,
      async () => null,
      10
    )
    source.start((event) => events.push(event))
    source.configure([
      { ruleId: 'wifi', triggerIndex: 0, trigger: { type: 'systemEvent', event: 'wifiConnected' } },
      { ruleId: 'idle', triggerIndex: 0, trigger: { type: 'systemEvent', event: 'idle', idleMinutes: 5 } }
    ])
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(events).toEqual([])

    wifi = { connected: true, name: 'Office' }
    idleSeconds = 300
    await new Promise((resolve) => setTimeout(resolve, 30))
    source.stop()

    expect(events).toContainEqual({ event: 'wifiConnected', networkName: 'Office' })
    expect(events).toContainEqual({ event: 'idle', idleMinutes: 5 })
  })

  it('waits until file size and modification time stay unchanged', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'relay-stable-file-'))
    tempFolders.push(folder)
    const filePath = path.join(folder, 'growing.txt')
    await writeFile(filePath, 'one')
    const startedAt = Date.now()
    const stable = waitForStableFile(filePath, 0.08)
    await new Promise((resolve) => setTimeout(resolve, 100))
    await writeFile(filePath, 'two and now larger')

    expect(await stable).toBe(true)
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300)
  })
})
