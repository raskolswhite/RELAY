# Codebase Structure

## Folder Map

```
src/
├── main/                      # Electron main process
│   ├── index.ts               # App entry point, bootstrap, window/tray lifecycle
│   ├── services/              # Long-lived services (one file per responsibility)
│   │   ├── database.service.ts        # SQLite connection & migrations
│   │   ├── repositories.service.ts    # Data access (Rule, Activity, Settings, etc.)
│   │   ├── engine.service.ts          # Core engine: watcher, runner, scheduler
│   │   ├── runner.service.ts          # Action execution, failure handling, reverse
│   │   ├── actions.service.ts         # Individual action implementations
│   │   ├── watcher.service.ts         # Process watcher (ps-list, open/close events)
│   │   ├── import-export.service.ts   # Task Scheduler XML & Relay JSON import/export
│   │   ├── app-discovery.service.ts   # Running/installed app enumeration, file dialog
│   │   └── tray.service.ts            # System tray icon, menu, state
│   ├── ipc/                   # IPC handlers (one file per domain)
│   │   ├── index.ts            # Registers all domain handlers
│   │   ├── handlers.util.ts    # Shared helpers (validate, ok, fail, send)
│   │   ├── rules.ipc.ts        # Rule CRUD, enable/disable, test
│   │   ├── activity.ipc.ts     # Activity log, counts
│   │   ├── files.ipc.ts        # Import/export files
│   │   ├── settings.ipc.ts     # Settings get/update, onboarding
│   │   ├── engine.ipc.ts       # Engine state
│   │   └── apps.ipc.ts         # App picker (running/installed/browse)
│   └── utils/                 # Pure helpers, no Electron deps
│       ├── loop-guard.ts       # Cycle detection for rule loops
│       ├── time-scheduler.ts   # Time trigger evaluation (local time)
│       └── task-scheduler.ts   # Task Scheduler XML parsing
├── preload/                   # Preload script (contextBridge only)
│   ├── index.ts               # Exposes typed `window.api`
│   └── index.d.ts             # TypeScript declarations for window.api
├── renderer/                  # React renderer process
│   ├── app/                   # App root, routing, providers
│   │   ├── App.tsx            # Routes, layout, onboarding gate
│   │   └── main.tsx           # ReactDOM entry, HashRouter, Toaster
│   ├── features/              # Feature folders (self-contained)
│   │   ├── dashboard/         # Dashboard screen
│   │   ├── rules/             # Rules list + filter
│   │   ├── builder/           # Rule builder (create/edit)
│   │   ├── templates/         # Built-in templates (VPN)
│   │   ├── activity/          # Activity log with filters/pagination
│   │   ├── files/             # Imported files list + uploader
│   │   ├── settings/          # All settings sections
│   │   └── onboarding/        # 3-step onboarding dialog
│   ├── components/            # Shared UI components
│   │   ├── ui/                # shadcn/ui primitives (unchanged)
│   │   ├── app-layout.tsx     # Sidebar nav + notification popover
│   │   ├── breadcrumbs.tsx    # Breadcrumb wrapper
│   │   ├── breadcrumb.tsx     # Breadcrumb component (shadcn wrapper)
│   │   ├── alert-info.tsx     # Success/info alert
│   │   ├── alert-error.tsx    # Error alert
│   │   ├── filter-button-group.tsx # Rules filter tabs
│   │   ├── builder-footer.tsx # Builder save/cancel buttons
│   │   ├── notification-panel.tsx  # In-app notifications
│   │   ├── file-uploader.tsx  # Drag-drop file uploader
│   │   └── schedule-date.tsx  # Time trigger picker
│   ├── hooks/                 # Shared React hooks
│   │   ├── use-toast.ts       # Toast system (Sonner-like)
│   │   └── use-mobile.ts      # Mobile breakpoint detection
│   ├── stores/                # Zustand stores
│   │   └── app.store.ts       # Theme, onboarding, engine state, counts
│   ├── lib/                   # Utilities
│   │   ├── utils.ts           # cn() helper (clsx + tailwind-merge)
│   │   └── gsap.ts            # GSAP plugin registration
│   └── styles/
│       └── index.css          # Tailwind + design tokens (CSS variables)
├── shared/                    # Code used by both main & renderer
│   ├── ipc/                   # IPC contracts
│   │   ├── contract.ts        # Channel names + WindowApi + input schemas
│   │   └── schemas.ts         # Zod schemas (Rule, Settings, Export, etc.)
│   ├── types/
│   │   └── domain.ts          # Domain types (RuleRow, Action, Trigger, Settings, etc.)
│   └── constants/
│       └── app.ts             # App identity constants (APP_NAME, APP_ID, etc.)
tests/
├── unit/                      # Unit tests mirroring src/ paths
│   └── main/services/runner.service.test.ts
├── e2e/                       # Playwright e2e tests (by user flow)
└── integration/               # (empty, reserved)
scripts/
└── license-audit.mjs          # Dependency license check
docs/
├── PRD.md                     # Product requirements
├── progress.md                # Milestone tracking
└── structure.md               # This file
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