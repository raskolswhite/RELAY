const { existsSync, readdirSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')

function winCodeSignCacheDir() {
  if (process.env.ELECTRON_BUILDER_CACHE) {
    return path.join(process.env.ELECTRON_BUILDER_CACHE, 'winCodeSign')
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  return path.join(localAppData, 'electron-builder', 'Cache', 'winCodeSign')
}

function findRcedit(rootDir) {
  const cacheDir = winCodeSignCacheDir()
  if (existsSync(cacheDir)) {
    const entries = readdirSync(cacheDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const candidate = path.join(cacheDir, entry.name, 'rcedit-x64.exe')
      if (existsSync(candidate)) return candidate
    }

    // Extract ONLY rcedit-x64.exe from a cached winCodeSign archive to avoid
    // Windows symlink privilege errors caused by unused darwin/*.dylib entries.
    const sevenZip = path.join(rootDir, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe')
    if (existsSync(sevenZip)) {
      const archive = entries.find((entry) => entry.isFile() && entry.name.endsWith('.7z'))
      if (archive) {
        const outDir = path.join(cacheDir, 'rcedit-only')
        const candidate = path.join(outDir, 'rcedit-x64.exe')
        if (!existsSync(candidate)) {
          execFileSync(sevenZip, ['e', '-y', path.join(cacheDir, archive.name), `-o${outDir}`, 'rcedit-x64.exe'], {
            stdio: 'ignore',
            windowsHide: true
          })
        }
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return null
}

/**
 * Ensures the packaged Windows executable carries the Relay icon and metadata
 * even when electron-builder's signAndEditExecutable is disabled to avoid
 * winCodeSign darwin symlink extraction failures on standard Windows accounts.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  const rootDir = path.resolve(__dirname, '..')
  const appInfo = context.packager.appInfo
  const exePath = path.join(context.appOutDir, `${appInfo.productFilename}.exe`)
  const iconPath = path.join(rootDir, 'resources', 'app.ico')

  if (!existsSync(exePath) || !existsSync(iconPath)) {
    throw new Error(`afterPack could not locate exe (${exePath}) or icon (${iconPath}).`)
  }

  const rcedit = findRcedit(rootDir)
  if (!rcedit) {
    console.warn('Warning: rcedit-x64.exe not found in electron-builder winCodeSign cache; skipping manual exe branding.')
    return
  }

  const version = String(appInfo.version || '1.0.0').replace(/-.*$/, '')
  const productName = appInfo.productName || 'Relay'
  const companyName = appInfo.companyName || productName
  const description = appInfo.description || productName

  execFileSync(rcedit, [
    exePath,
    '--set-icon', iconPath,
    '--set-file-version', version,
    '--set-product-version', version,
    '--set-version-string', 'ProductName', productName,
    '--set-version-string', 'FileDescription', description,
    '--set-version-string', 'CompanyName', companyName,
    '--set-version-string', 'InternalName', productName,
    '--set-version-string', 'OriginalFilename', `${appInfo.productFilename}.exe`
  ], {
    stdio: 'inherit',
    windowsHide: true
  })

  console.log(`Embedded Relay icon and version metadata into ${exePath}`)
}
