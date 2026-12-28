import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptPath = fileURLToPath(new URL('../../scripts/test-harness/build-fake-app.ps1', import.meta.url))
const sourcePath = fileURLToPath(new URL('../../tests/fixtures/fake-app/FakeApp.cs', import.meta.url))

export async function buildFakeApp(directory: string, executableName: string): Promise<string> {
  if (process.platform !== 'win32') throw new Error('The sleeping fake .exe fixture can only be built on Windows')
  if (!/^[A-Za-z0-9_-]+$/.test(executableName)) throw new Error('Fake app names may contain only letters, numbers, underscores, and hyphens')
  mkdirSync(directory, { recursive: true })
  const outputPath = join(directory, `${executableName}.exe`)
  await new Promise<void>((resolve, reject) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-SourcePath',
      sourcePath,
      '-OutputPath',
      outputPath
    ], { stdio: 'inherit', windowsHide: true })
    child.once('error', reject)
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`Fake app compilation failed with exit code ${code}`)))
  })
  return outputPath
}
