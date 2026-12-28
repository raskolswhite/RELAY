# Phase H release validation handoff

The Phase H implementation, repeatable local build, package verification, regression suites, and one-machine smoke checks are complete. The app is **not release-ready**: the 24-hour soak, Windows machine matrix, pending-undo dialog, assistive-technology review, signing, and published-update checks still need their named environments or inputs.

## Current Windows host and installer

The evidence below comes from one standard-user session on the HP Laptop 15-fd0xxx (Intel Core i5-1334U, 12 logical processors, one display). The host registry reports `Windows 10 Home Single Language`, DisplayVersion `26H2`, build `26300.9711`; record the OS edition/build as shown by the release owner’s supported Windows 10 and Windows 11 test machines rather than generalizing this host’s result.

The current unsigned artifact is `release/1.0.0/Relay Setup 1.0.0.exe` (119,664,230 bytes; SHA-256 `84C73B581909E249E76F25F36AECD22363846731A9C41CD8546D424CE256AE65`). `Get-AuthenticodeSignature` reports `NotSigned`. The installer was rebuilt from the watcher optimization and then installed as a per-user app on 2026-10-18. Its registry uninstall entry and Start menu/Desktop shortcuts pointed to the isolated test install.

The installed `Relay.exe --relay-uninstall-restore` preflight exited 0 and initialized an isolated SQLite profile. The registered `QuietUninstallString` then exited 0. The uninstaller removed the app files, uninstall entry, shortcuts, and a test-only `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Relay` value; no Relay process remained. It preserved the app-data profile as configured. The NSIS run left the selected install directory empty; the test harness removed that empty directory afterward. No undo snapshot or active mode existed in the test profile, so the restore/keep/cancel dialog was not exercised.

The Electron shell smoke suite passed **9/9** in the normal Windows process environment on 2026-10-18. The same command in the restricted command sandbox exits before Electron starts with `0x80000003`; that sandbox result is not the desktop verification. A standard-user `Register-WmiEvent` probe for the process start/stop provider returned `Access denied`; on this host the watcher must use its polling fallback. This records the host’s provider limitation, not a claim that Windows generally lacks the event source.

## H1 — Idle CPU and soak evidence

The first five-minute sample measured **1.4146% average CPU**, above the guide’s `<1%` target. It was collected on 2026-10-16 from the pre-optimization package with no enabled app-trigger rules while the process watcher still polled every second. That result led to pausing recurring process watching when no enabled app-trigger rules need it.

After that change, a five-minute run of the newly installed package completed on 2026-10-18 with an empty rule set and the app in its tray-only state. The reusable measurement tools are `scripts/measure-windows-idle.mjs` and `scripts/sample-windows-process.ps1`; the raw 20-sample CSV is `docs/release-evidence/relay-idle-postfix-standard-user-2026-10-18.csv`.

| Measure | Observed |
| --- | ---: |
| Duration and sampling | 301.11 seconds; 20 samples at 15-second intervals |
| Logical processors | 12 |
| Matching Relay processes at end | 3 |
| Average CPU across Relay processes / logical host | 0.2802% |
| Highest 15-second CPU sample | 5.0367% |
| Average aggregate working set | 19.91 MB |
| Highest aggregate working set | 28.00 MB |

The short sample meets the average idle-CPU target on this machine. The peak is a sample-window maximum, not the target metric. It does **not** establish a stable 24-hour memory trend or a 24-hour CPU result. Retention enforcement is implemented at startup and on the daily timer and has deterministic tests; expiry under a live long-running Windows session remains unmeasured.

## H2 — Remaining platform regression

The production build, typecheck, unit suite, A4 harness, and Electron shell suite cover the deterministic recovery, resume catch-up, DST scheduling, battery thresholds, elevation boundaries, conflict locks, import review, panic restore, update opt-in, and uninstall preflight paths. These checks do not replace the machine matrix.

Release validation still needs Windows 10 and Windows 11 test machines, standard-user checks on both, multiple monitors, a battery-powered device, and real sleep/resume. Run the guide’s crash-mid-run, DST transition, low-battery, elevated-target, conflicting-rule, import-review, and Stop Everything scenarios there. Also exercise the installer’s pending-undo choices with actual valid undo records and confirm the launch-at-login setting in a real user session. The current uninstall smoke had no pending undo state; it seeded only a test Run value to verify cleanup.

Live screen-reader and assistive-technology review also remains outstanding. Deterministic accessibility checks and keyboard-operable UI are documented in the Phase G review; they are not a substitute for a live review.

## H3 — Signing, feed, and updates

The unsigned NSIS artifact and checksum are reproducible locally, but it has no feed or signing metadata. `npm run package` delegates to `scripts/package-windows.mjs`. A signed feed build requires `RELAY_UPDATE_URL` (HTTPS, without embedded credentials/query/fragment), `RELAY_WINDOWS_PUBLISHER`, and signing credentials through `CSC_LINK`/`WIN_CSC_LINK` or an installed EV certificate named by `RELAY_WINDOWS_CERTIFICATE_SUBJECT`. The script uses a temporary builder config and redacts private values from output.

This workspace has no configured Git remote or publish provider, update feed, publisher identity, signing certificate, or release credentials. Automatic updates are off by default and inactive when a packaged build lacks `app-update.yml`. No signature or published update has been validated. The release owner must supply authorized inputs in a protected build environment, verify the signature and installed executable metadata, publish a test-channel build, then verify opt-in discovery/download/install and signed upgrade/uninstall behavior. Do not commit certificates, passwords, tokens, or private feed URLs.

## H4 — Documentation

First-run onboarding explains rules, preview/confirmation, modes, templates, tray behavior, and Stop Everything. Every action card has operation-specific help. `CHANGELOG.md`, `docs/PRD.md`, `docs/progress.md`, `docs/structure.md`, and this handoff describe the implemented behavior and remaining release evidence.

## Release owner checklist

- Run the 24-hour idle CPU/memory soak with an empty and representative rule set; retain the raw samples and verify memory stability and log retention.
- Run the specified regression on supported Windows 10 and Windows 11 hardware, including multiple displays, sleep/resume, battery, elevation, conflicts, import review, and Stop Everything.
- Exercise pending-undo restore, keep-current-state, and cancel choices from an installed per-user build; verify sign-in cleanup and upgrade/reinstall behavior.
- Complete a live screen-reader/assistive-technology review.
- Supply protected signing and update-feed inputs; verify the signed artifact, publisher metadata, update test channel, and signed upgrade.
- Record each machine’s Windows edition/build, hardware/display setup, Relay version and installer checksum, enabled-rule count, start/end timestamps, raw measurements, and observed results.
