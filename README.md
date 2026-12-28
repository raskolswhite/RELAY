# Relay

**You have a routine. Your PC should know it by heart.**

Open-source Windows automation. No AI. No account. No tracking.

> **Beta:** Relay is still growing, and new features are coming.

## What is Relay?

Relay is a desktop app that turns repeated PC chores into rules. Pick a trigger, choose what happens next, and tell it once.

## What it does

Open your editor, and the rest of your workspace follows. Close it, and Relay tidies up behind you.

- **Catches the cue:** apps opening or closing, schedules, sunrise and sunset, battery, Wi-Fi, USB, idle time, file changes and more.
- **Makes the move:** launches or closes apps, mutes your mic, switches power plans, backs up folders and runs PowerShell or Python scripts.
- **Switches your whole setup:** build a Work, Study or Movie Night **Mode** from reversible settings and bind it to a hotkey.
- **Gets you started:** 20 built-in templates. Try stopping at one.

Some controls depend on what your PC supports.

## Who it's for

Anyone tired of repeating the same clicks: developers, students, creators, gamers and everyday Windows users. If you've ever thought, “My PC should just do this,” Relay is for you.

## Power with restraint

- **Preview** a rule before it does anything.
- **Undo** reversible changes.
- **Stop Everything** when you need it all to halt.
- Imported rules stay disabled until you enable them.
- Your rules and history stay on your PC. No analytics or telemetry.
- Network features stay off until you switch them on.

## Get started

1. Download the installer from this repository's **Releases** page.
2. Install Relay on Windows 10 or 11.
3. Pick a template, preview it, then enable it.

The beta installer isn't signed yet, so Windows may show a warning.

## What's next

New features, a signed installer, published updates and wider hardware testing. Follow along in the [changelog](CHANGELOG.md).

## Developers, come build with us

Contributions are openly welcome. Report a bug, suggest a feature or send a pull request. We'd especially love help with:

- Testing on Windows 10/11, multiple monitors and sleep/resume
- Accessibility reviews
- Finishing the Spanish translation

Relay is built with TypeScript, Electron, React and SQLite. Start with the [code structure](docs/structure.md).

```bash
npm install
npm run test:e2e    # automation tests
npm run test:shell  # window smoke tests
```

## Thank you

To everyone who tests Relay, reports a bug, shares an idea, writes code or simply gives it a try: **thank you**. You help make it better.

## License

APACHE 
