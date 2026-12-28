# Codebase Structure

## Folder Map

```
CHANGELOG.md                    # Unreleased product changes and validation status
src/
├── main/                      # Electron main process
│   ├── index.ts               # App entry point, bootstrap, window/tray lifecycle
│   ├── services/              # Long-lived services (one file per responsibility)
│   │   ├── database.service.ts        # SQLite migrations and persisted-row schema versions
│   │   ├── repositories.service.ts    # Data access (rules, activity, settings, imports, templates)
│   │   ├── engine.service.ts          # Core engine: watcher, runner, scheduler
│   │   ├── modes.service.ts           # Persisted mode stack, preview, activation and undo
│   │   ├── template-requirements.service.ts # Feature/requirement checks for built-in templates
│   │   ├── runner.service.ts          # Action execution, failure handling, reverse
│   │   ├── actions.service.ts         # Registry, flow, and legacy action implementations
│   │   ├── platform-actions.service.ts # Feature-detected Windows settings, window/process/file/prompt actions
│   │   ├── command-runner.service.ts  # argv-isolated program/script execution and timeouts
│   │   ├── battery.service.ts         # Windows power-status provider
│   │   ├── conditions.service.ts      # Registered fire-time conditions and cached network provider
│   │   ├── external-triggers.service.ts # Wi-Fi/device/session polling and file-event watching
│   │   ├── hotkeys.service.ts          # Global hotkey registration and conflict logging
│   │   ├── rule-shortcuts.service.ts   # Stable-ID desktop and Start menu shortcut creation
│   │   ├── variables.service.ts       # Placeholder validation and runtime resolution
│   │   ├── elevation-helper.service.ts # Fixed administrator-operation contract
│   │   ├── safety.service.ts          # Protected targets and rule permission summaries
│   │   ├── action-locks.service.ts    # Per-target action serialization
│   │   ├── notification.service.ts    # Native/in-app notification routing and actions
│   │   ├── recovery.service.ts        # Boot identity and saved process-state recovery
│   │   ├── watcher.service.ts         # Windows process events, snapshot reconciliation, polling fallback, window titles
│   │   ├── import-export.service.ts   # Reviewed XML/Relay JSON/.relaypack import and export
│   │   ├── backup.service.ts          # Rolling SQLite backups before risky changes
│   │   ├── local-api.service.ts       # Opt-in bearer-authenticated IPv4 loopback API
│   │   ├── app-discovery.service.ts   # Running/installed app enumeration, file dialog
│   │   ├── tray.service.ts            # System tray icon, menu, state
│   │   └── updater.service.ts         # Opt-in electron-updater checks for signed packaged builds
│   ├── ipc/                   # IPC handlers (one file per domain)
│   │   ├── index.ts            # Registers all domain handlers
│   │   ├── window.ipc.ts       # Custom title bar controls (min/max/close)
│   │   ├── handlers.util.ts    # Shared helpers (validate, ok, fail, send)
│   │   ├── rules.ipc.ts        # Rule CRUD, enable/disable, test
│   │   ├── activity.ipc.ts     # Activity filters, health, safe CSV export, counts
│   │   ├── files.ipc.ts        # Import/export files
│   │   ├── settings.ipc.ts     # Settings, safe portable export/import, onboarding
│   │   ├── programs.ipc.ts     # Program/script file picker
│   │   ├── engine.ipc.ts       # Engine state
│   │   ├── apps.ipc.ts         # App picker (running/installed/browse)
│   │   ├── templates.ipc.ts    # User template CRUD
│   │   ├── modes.ipc.ts        # Mode CRUD, preview, stack and active-state controls
│   │   └── actions.ipc.ts      # Supported platform-action capabilities
│   └── utils/                 # Pure helpers, no Electron deps
│       ├── loop-guard.ts       # Cycle detection for rule loops
│       ├── time-scheduler.ts   # Time zones, calendar/solar schedules, DST and catch-up
│       ├── task-scheduler.ts   # Task Scheduler XML parsing
│       └── external-trigger.ts # CLI, shortcut UUID, and relay://run dispatch parsing
├── preload/                   # Preload script (contextBridge only)
│   ├── index.ts               # Exposes typed `window.api`
│   └── index.d.ts             # TypeScript declarations for window.api
├── renderer/                  # React renderer process
│   ├── app/                   # App root, routing, providers
│   │   ├── App.tsx            # Routes, layout, onboarding gate
│   │   └── main.tsx           # ReactDOM entry, HashRouter, Sonner AppToaster
│   ├── features/              # Feature folders (self-contained)
│   │   ├── dashboard/         # Dashboard screen
│   │   ├── rules/             # Rules list + filter
│   │   ├── builder/           # Rule builder (create/edit)
│   │   │   ├── action-list-editor.tsx # Full trigger/on-close action editors and platform capability controls
│   │   │   ├── battery-trigger-editor.tsx # Battery thresholds and alert options
│   │   │   ├── additional-triggers-editor.tsx # Any/all app, time, and battery trigger groups
│   │   │   ├── conditions-editor.tsx # Fire-time conditions, app selectors, and group references
│   │   ├── templates/         # Built-in gallery, mode manager, and preserved browser/VPN template
│   │   │   ├── builtin-template-gallery.tsx # Search, typed slots, requirements, preview and activation
│   │   │   ├── modes-panel.tsx # Mode creation, hotkeys and active controls
│   │   ├── activity/          # Activity log with filters/pagination
│   │   ├── files/             # Imported files list + uploader
│   │   ├── settings/          # Appearance, accessibility, language, network consent, variables, notifications, and app groups
│   │   └── onboarding/        # 3-step onboarding dialog
│   ├── components/            # Shared UI components
│   │   ├── ui/                # shadcn/ui primitives (untouched)
│   │   ├── app-layout.tsx     # Title bar + collapsible sidebar, nav spring
│   │   ├── window-titlebar.tsx # Frameless-window drag region + min/max/close
│   │   ├── shuffle-pinned-item.tsx # Rules list: pinned hero, reorder, pin
│   │   ├── aurora.tsx          # Dashboard visual backdrop
│   │   ├── aurora.css          # Dashboard backdrop styling
│   │   ├── app-toaster.tsx    # Sonner host wired to the app theme
│   │   ├── page-header.tsx    # Shared screen header (title + actions)
│   │   ├── empty-state.tsx    # Shared empty-state block
│   │   ├── breadcrumbs.tsx    # Breadcrumb wrapper
│   │   ├── breadcrumb.tsx     # Breadcrumb component (shadcn wrapper)
│   │   ├── alert-info.tsx     # Success/info alert
│   │   ├── alert-error.tsx    # Error alert
│   │   ├── filter-button-group.tsx # Rules filter tabs
│   │   ├── builder-footer.tsx # Builder save/cancel buttons
│   │   ├── notification-panel.tsx  # In-app notifications (material panel)
│   │   ├── file-uploader.tsx  # Drag-drop file uploader
│   │   └── schedule-date.tsx  # Once, calendar, interval and solar schedule editor
│   ├── hooks/                 # Shared React hooks
│   │   └── use-mobile.ts      # Mobile breakpoint detection
│   ├── stores/                # Zustand stores
│   │   └── app.store.ts       # Theme, onboarding, engine state, counts
│   ├── lib/                   # Utilities
│   │   ├── utils.ts           # cn() helper (clsx + tailwind-merge)
│   │   ├── motion.ts          # Apple-derived spring/reduced-motion tokens
│   │   ├── i18n.ts            # English/Spanish translation catalog (partial coverage)
│   │   ├── command-search.ts  # Command palette query and shortcut matching
│   │   └── ipc.ts             # unwrap() helper for { ok, data } IPC envelopes
│   └── styles/
│       └── index.css          # Tailwind tokens, materials, stagger, Sonner theme
├── shared/                    # Code used by both main & renderer
│   ├── ipc/                   # IPC contracts
│   │   ├── contract.ts        # Channel names + WindowApi + envelope protocol
│   │   ├── input-schemas.ts   # Zod input schemas for IPC payloads
│   │   └── schemas.ts         # Zod schemas (Rule, Settings, Export, etc.)
│   ├── registries/            # Shared action, trigger, and condition contracts
│   │   ├── contracts.ts       # Versioned automation plug-in types
│   │   └── registry.ts        # Definition registries and dispatch
│   ├── types/
│   │   └── domain.ts          # Domain and persisted-record types, including schema versions
│   ├── utils/
│   │   ├── arguments.ts       # Legacy argument-string normalization
│   │   └── app-matching.ts    # Case-insensitive wildcard app selectors
│   └── constants/
│       └── app.ts             # App identity constants (APP_NAME, APP_ID, etc.)
tests/
├── unit/                      # Unit tests mirroring src/ paths
│   └── main/services/        # Engine, runner, modes, templates, platform actions, scripts, battery, app matching, events, hotkeys, and migration tests
├── harness/                   # Fake providers and the SQLite-backed A4 automation harness
├── test-harness/               # Configurable sleeping Windows executable used by A4
└── e2e/                       # Playwright/Electron e2e tests
    ├── smoke.spec.ts          # Shell, onboarding, routing, Sonner smoke
    ├── vitest.config.ts       # e2e-only Vitest config
    └── tsconfig.json          # DOM lib for page.evaluate callbacks

`npm run test:e2e` runs the A4 harness with deterministic engine and platform-action fakes. Phase G's checkpoint passed 146 unit tests and 25 A4 cases. `npm run test:shell` runs the separate Electron window smoke suite; it passes 9/9 in the normal Windows process environment. A restricted command sandbox may reject Electron with `2147483651` (`0x80000003`) before launch. Phase H release validation remains open; see [progress.md](progress.md), [release-handoff.md](release-handoff.md), and [CHANGELOG.md](../CHANGELOG.md).
scripts/
├── license-audit.mjs          # Dependency license check
├── run-tests.mjs              # Runs Vitest under the Electron ABI (better-sqlite3)
├── prepare-app-icon.mjs       # Adds high-resolution entries to the Windows app icon
├── generate-icons.mjs         # Generates app and tray icon assets
├── verify-h-package.mjs       # Verifies the Phase H installer size and checksum
├── reverify-h-leaf.mjs        # Rechecks Phase H leaf gates and expected external blockers
├── measure-windows-idle.mjs   # Launches the packaged app and records an idle sample
├── sample-windows-process.ps1 # Samples Relay process CPU and working set to CSV
└── package-windows.mjs        # Builds NSIS with protected, per-command signing/feed settings
resources/
└── installer.nsh              # NSIS pending-undo and startup-entry uninstall handoff
docs/
├── PRD.md                     # Product requirements
├── progress.md                # Milestone tracking
├── structure.md               # This file
├── release-handoff.md         # Open Phase H machine and release-owner inputs
└── design-references/         # Design system and library references
    ├── apple-design.md        # Motion/material/typography design system
    └── pick-ui-library.md     # Curated UI library picks
```

## Placement Rules

1. **Process boundaries**: Renderer never imports from `main/` or `preload/`. Main and renderer communicate only through `preload/` + `shared/ipc/` contracts. `shared/` imports from neither side.

2. **Feature isolation**: Features under `renderer/features/<name>/` import other features only through their `index.ts` (or directly from the feature's main export). No cross-feature deep imports.

3. **Naming**:
   - Files/folders: kebab-case (`rule-builder.tsx`, `filter-button-group.tsx`)
   - Suffixes: `.service.ts` (main services), `.ipc.ts` (IPC handlers), `.store.ts` (Zustand), `.test.ts` (unit tests)
   - Hooks start with `use-` (`use-toast.ts`)
   - No vague names: no `utils2`, `temp`, `new`, `final`, `misc`, `common`, `helpers`

4. **File size**: Split files over ~300 lines. One main responsibility per file.

5. **Exports**: Named exports only. No default exports except for React components.

6. **Root files**: Only config files at root (`package.json`, `tsconfig*.json`, `electron.vite.config.ts`, `electron-builder.json5`, `tailwind.config.js`, `components.json`, `.eslintrc.cjs`, `.gitignore`, `.npmrc`). Stray files (`.tgz`, `yarn.lock`, `PRD.MD`) removed.

7. **Imports**: Use path aliases (`@/`, `@shared/`, `@renderer/`, `@components/`, `@ui/`, `@lib/`, `@hooks/`) configured in `tsconfig.json` and `electron.vite.config.ts`.

8. **Shared types**: All domain types in `shared/types/domain.ts`. IPC contracts in `shared/ipc/`. Zod schemas in `shared/ipc/schemas.ts`.

9. **IPC pattern**: One `.ipc.ts` file per domain. `index.ts` registers all. Preload exposes typed `WindowApi` only.

10. **Components**: `components/ui/` = shadcn primitives (untouched). `components/` = app-specific composed components.
