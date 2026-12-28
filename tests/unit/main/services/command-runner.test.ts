import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_COMMAND_OUTPUT_BYTES, prepareProgramInvocation, runProgram } from '../../../../src/main/services/command-runner.service'

const temporaryDirectories: string[] = []
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('program and script runner', () => {
  it('uses direct argv for executables and isolates spaces and shell metacharacters', async () => {
    const argument = 'folder name & literal %PATH%'
    const result = await runProgram({
      programPath: process.execPath,
      args: ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', argument],
      windowMode: 'normal'
    })

    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.output)).toEqual([argument])
  })

  it('keeps only the last 64 KB of stdout and stderr', async () => {
    const result = await runProgram({
      programPath: process.execPath,
      args: ['-e', "process.stdout.write('x'.repeat(100000))"],
      windowMode: 'normal'
    })

    expect(result.exitCode).toBe(0)
    expect(Buffer.byteLength(result.output)).toBe(MAX_COMMAND_OUTPUT_BYTES)
    expect(result.output).toBe('x'.repeat(MAX_COMMAND_OUTPUT_BYTES))
  })

  it('stops a hung process tree at the selected timeout', async () => {
    const startedAt = Date.now()
    const directory = mkdtempSync(path.join(os.tmpdir(), 'relay-process-tree-'))
    temporaryDirectories.push(directory)
    const childPidPath = path.join(directory, 'child.pid')
    const childScript = [
      "const { spawn } = require('node:child_process')",
      "const fs = require('node:fs')",
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true })",
      `fs.writeFileSync(${JSON.stringify(childPidPath)}, String(child.pid))`,
      'setInterval(() => {}, 1000)'
    ].join(';')
    const result = await runProgram({
      programPath: process.execPath,
      args: ['-e', childScript],
      windowMode: 'normal',
      timeoutMs: 500
    })

    expect(result.timedOut).toBe(true)
    expect(Date.now() - startedAt).toBeLessThan(5_000)
    const childPid = Number((await import('node:fs')).readFileSync(childPidPath, 'utf8'))
    const exitedBy = Date.now() + 3_000
    while (Date.now() < exitedBy) {
      try { process.kill(childPid, 0) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') break
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect(() => process.kill(childPid, 0)).toThrow()
  })

  it('selects the supported Windows interpreters and reports a missing Python runtime', () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'relay-interpreter-'))
    temporaryDirectories.push(directory)
    const python = path.join(directory, 'python.exe')
    writeFileSync(python, '')
    const invocation = prepareProgramInvocation('C:\\Scripts\\daily job.py', ['--mode', 'night'], { PATH: directory, PATHEXT: '.EXE;.CMD' }, 'win32')

    expect(invocation.command).toBe(python)
    expect(invocation.args).toEqual(['C:\\Scripts\\daily job.py', '--mode', 'night'])
    expect(prepareProgramInvocation('C:\\Scripts\\task.ps1', [], {}, 'win32').args).toEqual(['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\Scripts\\task.ps1'])
    expect(prepareProgramInvocation('C:\\Scripts\\task.vbs', [], {}, 'win32').args).toEqual(['//NoLogo', 'C:\\Scripts\\task.vbs'])
    expect(() => prepareProgramInvocation('C:\\Scripts\\task.py', [], { PATH: '' }, 'win32')).toThrow(/Python was not found/)
  })

  it('quotes batch argv as separate safe tokens and rejects cmd expansion values', () => {
    const invocation = prepareProgramInvocation('C:\\Scripts\\build.cmd', ['output folder', 'a & b'], { ComSpec: 'C:\\Windows\\System32\\cmd.exe' }, 'win32')
    expect(invocation.command).toBe('C:\\Windows\\System32\\cmd.exe')
    expect(invocation.windowsVerbatimArguments).toBe(true)
    expect(invocation.args[3]).toBe('""C:\\Scripts\\build.cmd" "output folder" "a & b""')
    expect(() => prepareProgramInvocation('C:\\Scripts\\build.cmd', ['100%'], {}, 'win32')).toThrow(/cannot safely receive/)
    expect(() => prepareProgramInvocation('C:\\Scripts\\build.cmd', ['embedded"quote'], {}, 'win32')).toThrow(/cannot safely receive/)
  })

  it.runIf(process.platform === 'win32')('passes quoted batch arguments containing spaces and metacharacters as data', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'relay-batch-'))
    temporaryDirectories.push(directory)
    const script = path.join(directory, 'echo.cmd')
    writeFileSync(script, '@echo off\r\necho "%~1|%~2"\r\n', 'utf8')
    const result = await runProgram({ programPath: script, args: ['two words', 'a & b'], windowMode: 'hidden', timeoutMs: 10_000 })

    expect(result.exitCode).toBe(0)
    expect(result.output).toContain('two words|a & b')
  })

  it.runIf(process.platform === 'win32')('runs a PowerShell script with execution-policy bypass scoped to that process', async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), 'relay-ps1-'))
    temporaryDirectories.push(directory)
    const script = path.join(directory, 'echo.ps1')
    writeFileSync(script, "Write-Output ($args -join '|')\n", 'utf8')
    const result = await runProgram({ programPath: script, args: ['one', 'two words'], windowMode: 'hidden', timeoutMs: 10_000 })

    expect(result.exitCode).toBe(0)
    expect(result.output.trim()).toBe('one|two words')
  })
})
