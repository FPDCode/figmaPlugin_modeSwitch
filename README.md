# Mode Switcher (Override-Safe)

A Figma plugin that switches a variable mode on a selected frame or page while preserving instance overrides on nested components.

## Why

Figma has a longstanding bug where mode-driven variant changes on deeply nested instances (3+ levels) reset text, fill, visibility, and other overrides. This plugin works around it by snapshotting overrides, performing the mode switch, and re-applying them.

## Install

```bash
npm install
npm run build
```

`npm run build` runs `tsc --watch` and emits `code.js` in the project root.

To compile once without watching, run `npm run build:once`.

## Load in Figma

1. In the Figma desktop app, go to **Plugins → Development → Import plugin from manifest…**
2. Select this project's `manifest.json`.
3. Run from **Plugins → Development → Mode Switcher (Override-Safe)**.

## Usage

1. Select a frame, or choose "Current page" scope.
2. Pick a variable collection and target mode.
3. Click **Switch mode**.

The plugin will:
1. Walk all nested instances under the scope.
2. Snapshot every override (text, fills, strokes, effects, visibility, opacity, corner radii, component properties, swapped main components).
3. Call `setExplicitVariableModeForCollection` on each scope target.
4. Restore every snapshot in the right order (fonts → swap → properties → text → scalars → arrays).

## Project layout

```
mode-switcher-plugin/
├── manifest.json
├── code.ts          → compiles to code.js
├── ui.html
├── package.json
├── tsconfig.json
└── README.md
```

## Out of scope (v1)

- Bound variable preservation on individual paints
- Mixed-style text via `getStyledTextSegments`
- Undo/redo integration
- Batch mode switching across multiple pages
- Preview of changes before switching
