import { describe, expect, it } from 'vitest'
import { appIdFromShortcutArguments, matchesAppSelector, matchesAppTrigger, wildcardMatch } from '../../../../src/shared/utils/app-matching'
import { AppTriggerSchema } from '../../../../src/shared/ipc/schemas'

describe('app matching', () => {
  it('matches executable names case-insensitively and supports * and ? wildcards', () => {
    expect(wildcardMatch('EDITOR*.EXE', 'editor-preview.exe')).toBe(true)
    expect(wildcardMatch('edit?r.exe', 'editor.exe')).toBe(true)
    expect(wildcardMatch('edit?r.exe', 'editorial.exe')).toBe(false)
    expect(wildcardMatch('foo.exe', 'fooXexe')).toBe(false)
  })

  it('normalizes Windows path separators before matching full paths', () => {
    expect(matchesAppSelector(
      { mode: 'path', pattern: 'C:\\Tools\\Editor\\*.exe' },
      { name: 'editor.exe', path: 'c:/tools/editor/editor.exe' }
    )).toBe(true)
    expect(matchesAppSelector(
      { mode: 'path', pattern: '\\\\server\\share\\Apps\\*.exe' },
      { name: 'editor.exe', path: '//server/share/apps/editor.exe' }
    )).toBe(true)
  })

  it('matches a window title or command line only when that metadata is available', () => {
    expect(matchesAppSelector({ mode: 'windowTitle', pattern: '*Visual Studio Code*' }, {
      name: 'code.exe', windowTitle: 'project — Visual Studio Code'
    })).toBe(true)
    expect(matchesAppSelector({ mode: 'commandLine', pattern: '*--profile work*' }, {
      name: 'code.exe', commandLine: '"C:\\Tools\\code.exe" --profile work'
    })).toBe(true)
    expect(matchesAppSelector({ mode: 'windowTitle', pattern: '*' }, { name: 'code.exe' })).toBe(false)
  })

  it('matches a Store app by AUMID and a named group by any member selector', () => {
    const candidate = { name: 'GameHost.exe', path: 'C:\\Games\\GameHost.exe', appId: 'Publisher.Game_123!Main' }
    expect(matchesAppSelector({ mode: 'appId', pattern: 'Publisher.Game_123!Main' }, candidate)).toBe(true)
    const groups = [{ id: 'games', name: 'Games', selectors: [{ mode: 'name' as const, pattern: 'game*.exe' }, { mode: 'appId' as const, pattern: 'Publisher.Game_123!Main' }] }]
    expect(matchesAppSelector({ mode: 'group', pattern: 'games' }, candidate, groups)).toBe(true)
    expect(matchesAppSelector({ mode: 'group', pattern: 'missing' }, candidate, groups)).toBe(false)
  })

  it('extracts AUMIDs from Windows AppsFolder shortcut arguments', () => {
    expect(appIdFromShortcutArguments('shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'))
      .toBe('Microsoft.WindowsCalculator_8wekyb3d8bbwe!App')
    expect(appIdFromShortcutArguments('--not-an-app')).toBeNull()
  })

  it('preserves legacy executable-name matching when no selector was saved', () => {
    expect(matchesAppTrigger({ type: 'appOpens', exeName: 'EDITOR.EXE' }, { name: 'editor.exe' })).toBe(true)
    expect(matchesAppTrigger({ type: 'appOpens', exeName: 'editor.exe', match: { mode: 'name', pattern: 'browser*.exe' } }, { name: 'editor.exe' })).toBe(false)
  })

  it('validates selector modes while keeping the legacy trigger shape valid', () => {
    expect(AppTriggerSchema.safeParse({ type: 'appOpens', exeName: 'editor.exe' }).success).toBe(true)
    expect(AppTriggerSchema.safeParse({
      type: 'appCloses', exeName: 'editor.exe', match: { mode: 'commandLine', pattern: '* --profile work' }
    }).success).toBe(true)
    expect(AppTriggerSchema.safeParse({
      type: 'appOpens', exeName: 'editor.exe', minimumOpenSeconds: 20, cooldownSeconds: 60
    }).success).toBe(true)
    expect(AppTriggerSchema.safeParse({ type: 'appOpens', exeName: 'editor.exe', cooldownSeconds: -1 }).success).toBe(false)
    expect(AppTriggerSchema.safeParse({
      type: 'appOpens', exeName: 'editor.exe', match: { mode: 'windowTitle', pattern: ' ' }
    }).success).toBe(false)
  })
})
