# QMD Desk

QMD Desk edits local Quarto articles in Codex Desktop on macOS. Edit this file for shared agent instructions. `CLAUDE.md` links here.

## Making changes

- Check the [progress tracker](docs/progress/overview-qmd-desk.md) for open work. Use the [code map](docs/structure/01-codebase-blueprint.md#where-a-change-lands) to locate the relevant module.
- Keep Source and Visual on one buffer and undo history. Preserve untouched source bytes. Desktop owns file writes.
- Expose manuscript text through live tools only when the author shares it. The author accepts suggestions and controls Quarto execution.
- Use synthetic copies from `tests/fixtures/` for trials. Keep generated files in `plugins/qmd-desk/dist/` out of Git.

## Verification

From the repository root, use the Node and pnpm versions in [package.json](package.json). Run `pnpm install --frozen-lockfile` on a fresh checkout.

Run `pnpm dry` after code changes to check and rebuild the plugin. Then run `pnpm test:ui` for editor changes or `pnpm test:install` for packaging changes. See the [test guide](docs/tests/m0-desktop.md#automated-checks) for prerequisites and live Quarto tests.
