# CLAUDE.md

## Codebase Structure Rules

### Folder Layout

```
src/
  main/           # Electron main process
    index.ts      # Entry point, bootstrap
    services/     # Long-lived services (.service.ts)
    ipc/          # IPC handlers (.ipc.ts), one per domain
    utils/        # Pure helpers, no Electron deps
  preload/        # contextBridge only (index.ts + index.d.ts)
  renderer/       # React app
    app/          # Root, routing, providers
    features/     # Feature folders (self-contained)
    components/   # Shared UI (ui/ = shadcn primitives)
    hooks/        # React hooks (use-*.ts)
    stores/       # Zustand stores (*.store.ts)
    lib/          # Utilities
    styles/       # Global CSS
  shared/         # Used by both main & renderer
    ipc/          # Channel names, WindowApi, Zod schemas
    types/        # Domain types (domain.ts)
    constants/    # App identity (app.ts)
```

### Placement Rules

1. **Process boundaries**: Renderer never imports from `main/` or `preload/`. Main/renderer communicate only via `preload/` + `shared/ipc/`. `shared/` imports from neither.

2. **Feature isolation**: Features under `renderer/features/<name>/` import other features only through their main export.

3. **Naming**: kebab-case for files/folders. Suffixes: `.service.ts`, `.ipc.ts`, `.store.ts`, `.test.ts`. Hooks: `use-*.ts`. No vague names (`utils2`, `temp`, `misc`, `common`).

4. **File size**: Split files over ~300 to 400 lines. One responsibility per file.

5. **Exports**: Named exports only. Default exports only for React components.

6. **Root files**: Config files only. No stray files (`.tgz`, `yarn.lock`, `PRD.MD`).

7. **Imports**: Use path aliases (`@/`, `@shared/`, `@renderer/`, `@components/`, `@ui/`, `@lib/`, `@hooks/`).

8. **Shared types**: Domain types in `shared/types/domain.ts`. IPC contracts in `shared/ipc/`. Zod schemas in `shared/ipc/schemas.ts`.

9. **IPC pattern**: One `.ipc.ts` per domain. `index.ts` registers all. Preload exposes typed `WindowApi` only.

10. **Components**: `components/ui/` = shadcn primitives (untouched). `components/` = app-specific composed components.

### Verification Commands

```bash
npm typecheck  # TypeScript strict check
npm lint       # ESLint
npm test       # Vitest unit tests
npm build      # electron-vite production build
npm dev        # Dev server smoke test
```
