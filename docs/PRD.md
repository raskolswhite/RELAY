# Relay — Product Requirements (v0.1)

> Note: The PRD file as delivered (`PRD.MD` in the repository root) was empty.
> The feature descriptions F1–F14 referenced by the implementation specification
> are defined by that PRD. Because the source document is empty, this file
> records only the in-scope feature list from the implementation specification
> (Section 3) so the docs stay consistent with what is actually built.

## In-scope features (per implementation specification)

| ID | Name | Scope |
| --- | --- | --- |
| F1 | Rules list, test run | Implement (P0). Run-now-if-open default off. |
| F2 | Rule builder with live sentence preview and auto-naming | Implement (P0). |
| F3 | App-opens/app-closes triggers; run-if-already-open (default off); time trigger (limited) | Implement. Windows-login and network-change triggers: not implemented. |
| F4 | Trigger matching by executable name, all instances | Implement (P0). |
| F5 | Actions: startApp, closeApp, runCommand, wait, notify | Implement (P0). |
| F6 | App picker (Running / Installed / Browse) | Implement (P0). |
| F7 | Reverse behavior (undo on close, owned processes) | Implement (P0). |
| F8 | Failure handling, pausing, loop protection | Implement (P0). |
| F9 | Activity log | Implement (P0). |
| F10 | Templates (one: Run a VPN only while a browser is open) | Implement. |
| F11 | Settings | Implement. |
| F12 | Onboarding (skippable, three steps) | Implement. |
| F13 | Tray, autostart, pause-all | Implement (P0). |
| F14 | Task Scheduler XML import; Relay rule export/import | Implement. |

## Non-goals (per implementation specification overrides)

Cloud, accounts, sync, macOS, Linux, UI automation, macros, telemetry,
analytics, crash reporting, update checks, and any network requests.
