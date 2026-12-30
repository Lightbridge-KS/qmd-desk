---
summary: "Repeatable checks for the packaged QMD Desk editor, native file tab, shared passages, conflict handling and Quarto process cleanup."
read_when:
  - "Running QMD Desk tests or reproducing an M0 Desktop result."
  - "Investigating a viewer that fails after installation."
---

# M0 file-tab trial

[Setup and removal](../../README.md) · [Results and open checks](../progress/overview-qmd-desk.md) · [Ownership rules](../structure/01-codebase-blueprint.md#decision-register)

Use synthetic copies only. Record macOS, Desktop, Codex CLI, plugin, Node and Quarto versions. Keep real documents, local paths, full logs, personal screenshots and generated manuscript output out of the repository. The README uses only purpose-made images of the synthetic editor.

## Automated checks

Run from the repository root after `pnpm install --frozen-lockfile`. Run `pnpm dry` again after changing source. The other tests read the last build.

| Command | Scope |
| --- | --- |
| `pnpm dry` | Biome, TypeScript, import boundaries, portable build, core tests and a relocated stdio server with synthetic host metadata |
| `pnpm exec playwright install chromium` | Install the browser for the editor, screenshot and live tests. This step can download a browser. |
| `pnpm test:ui` | Real Chromium and the built editor. Simulated Desktop resource, WebMCP registration, writes, messages and downloads. Remount tests remove the iframe without teardown and call the packaged recovery service. Includes keyboard checks and an axe scan in both themes. |
| `pnpm screenshots` | Capture the packaged Visual editor with a synthetic host. Writes light and dark PNGs to `test-results/`. |
| `pnpm test:live` | Real Quarto, R, Chromium and packaged server on macOS. The host binding is simulated. Check a failing knitr label, interrupt a running R render and verify process cleanup. The abandoned preview check waits just over one minute. |
| `pnpm test:formats` | Additional real-PDF and project tests using an installed TeX distribution, `pdftotext` and `unzip`. Compare plain Word with a custom Word target, verify renamed HTML, reject unsupported formats and preview an HTML extension. |
| `pnpm test:install` | An isolated CLI home, relocated checkout and cached plugin. Compares all seven plugin files. Checks recovery isolation and restoration across two ephemeral conversations in the same app server. Removes the plugin and marketplace and checks the version cache and profile. Supply an optional executable name or path relative to the invocation directory. No model turn is sent. |
| `pnpm audit` | Registry advisory check. Requires network access. |
| `prek validate-config .pre-commit-config.yaml` | Validate the optional pre-commit checks. Local execution also needs `gitleaks`. |

For live output, make `quarto`, `Rscript`, knitr, rmarkdown and the standard macOS `/usr/sbin/lsof` and `/usr/bin/unzip` available. The test discovers the installed R libraries before isolating the writable home. The ordinary HTML and Word tests need no TeX. No test installs packages in the article or modifies a real Codex profile.

## Accessibility and screenshots

The [browser checks](../../tests/accessibility.mjs) use the built editor in Chromium. They scan Source, Visual, a narrow panel, the cell dialog, More actions, the sharing dialog and Focus. Each scan must have zero reported violations. Review rules marked incomplete separately. In particular, inspect the gutter icons, the heading contrast after scrolling and the accessible names for the **Aa** button and short cell values. An automated result cannot establish accessibility in Desktop.

To refresh the README examples, run `pnpm dry`, install Chromium as above and run `pnpm screenshots`. Inspect `test-results/visual-light.png` and `test-results/visual-dark.png` before copying just those two files to `docs/assets/`. Use only the [synthetic fixture](../../tests/fixtures/visual.qmd). Font rendering depends on the operating system.

## Installed editing checks

Use the [native trial](#native-trial) installation and a fresh conversation. Make a copy of the [Visual sample](../../tests/fixtures/visual.qmd) from the repository root. Keep the original as the expected byte sequence.

```sh
mkdir -p _playground
visual=$(mktemp -d "_playground/$(date +%F)_visual.XXXXXX")
mkdir -p "$visual/outputs"
cp tests/fixtures/visual.qmd "$visual/outputs/"
printf '%s\n' "$visual/outputs/visual.qmd"
```

1. Open the printed copy and switch to Visual. Check both themes, a narrow sidebar and full view. Expect one toolbar, a footer, a formatted heading, a three-column table, an equation and a foldable R chunk. No output should appear.
2. Hide the toolbar. Restore it with the center tab and repeat with Esc. Open **More actions** and check that **Hide toolbar on scroll** is already on. Click in a paragraph to close the menu and focus the editor. Scroll down at least 56 px with the trackpad or mouse wheel. Once the toolbar hides, hover at the top to one side of the tab and open **More actions**. The toolbar should stay visible while the pointer is over the menu and retract when the pointer returns to the text. Check that the text stays in place. Turn off **Hide toolbar on scroll** and verify that scrolling down keeps the toolbar visible. Turn the setting back on.
3. Type Thai with a real input method under Notes. Check the caret and undo. Select plain words and apply **Bold**. Edit the cell containing 10. Undo both changes in Source. Check the heading IDs, table alignment, YAML comment and chunk options. Undo any remaining typing before proceeding.
4. Click the equation and citation separately in Visual. Each should open Source with the precise token selected. Check **Document settings**, keyboard focus after dialogs and any overlap with Desktop controls. No change should require a save.
5. Repeat with keyboard navigation and VoiceOver. Check the spoken names for the mode switch, formatting control, cell coordinates and value, equation and toolbar tab. Verify visible focus, menu dismissal with Esc, and an unobstructed footer in both themes.

```sh
cmp tests/fixtures/visual.qmd "$visual/outputs/visual.qmd"
```

Also check **Ask Codex** across two turns per scope. Share the current block under Notes. Verify that Codex can reveal the Assumptions heading without receiving its body. Share the outline, check that a prior target expires, then stop sharing. Use the [output checks](#installed-output-checks) for the last job scope. Record host behavior separately from Chromium results.

## Installed output checks

Use the same installation as the [native trial](#native-trial), before cleanup. From the repository root make a fresh copy of the [journal project](../../tests/fixtures/journal/study/article.qmd). The [automated format tests](../../tests/live/formats.ts) use separate copies and delete them on exit.

```sh
mkdir -p _playground
outputs=$(mktemp -d "_playground/$(date +%F)_outputs.XXXXXX")
mkdir -p "$outputs/outputs"
cp -R tests/fixtures/journal "$outputs/outputs/journal"
cp tests/fixtures/counter.qmd "$outputs/outputs/failure.qmd"
cp tests/fixtures/counter.qmd "$outputs/outputs/counter.qmd"
printf '%s\n' "$outputs/outputs/journal/study/article.qmd" "$outputs/outputs/failure.qmd" "$outputs/outputs/counter.qmd"
```

1. Open the printed journal article in a fresh conversation. Check **Render formats** before trusting the project. Cancel. Confirm that no output appears. Trust this synthetic project and compare **Word · journal-docx** with **Word · docx**. Expect `out/study/for-review.docx` with a table of contents and `out/study/article.docx` without one. Remove the `journal-docx` entry and its nested `output-file` from the copy in Source. Save and reopen the format menu. The old choice should disappear.
2. In `failure.qmd`, keep `#| label: counter` and replace both R statements with `stop("test failure")`. Render, then use **Show log**. When knitr supplies a complete matching range, check **Go to** and the **Last job** sharing preview. The shared preview must omit the log and path. Edit the article and confirm the old location is unavailable.
3. In the fresh `counter.qmd`, check **Web Preview**, **Open preview** and **Show URL**. Record where the page opens. Edit, refresh and stop. Confirm one execution on preview and one more on refresh. Reloading the page should add none. Check listener cleanup as in the native trial.

## Native trial

1. Build and install in a disposable local profile with Desktop access. Use the [installation commands](../../README.md#build-and-install) only in the intended profile. A separate CLI `CODEX_HOME` does not redirect an already running Desktop.
2. Create fresh copies in the workspace. The command prints the directory for the file links and a temporary file for the project tree. The tree can hide ignored files, so keep its copy outside `_playground/`. Keep the shell open for the comparison and cleanup steps.

```sh
mkdir -p _playground
trial=$(mktemp -d "_playground/$(date +%F)_m0.XXXXXX")
study="$trial/outputs/ตัวอย่าง study"
mkdir -p "$study"
cp tests/fixtures/article.qmd tests/fixtures/counter.qmd "$study/"
tree_file="tests/fixtures/$(basename "$trial").qmd"
cp -n tests/fixtures/article.qmd "$tree_file"
printf '%s\n' "$study" "$tree_file"
```

3. Start a **new** local conversation in this project. Open `counter.qmd` from a file link in chat and the second article from the project tree. Choose **Allow once** if prompted. Record each route separately and keep both tabs open. Confirm each file name inside QMD Desk. If Desktop reports an unknown MCP server in an old conversation, compare with a new conversation before changing the plugin.
4. Open **More actions → Connection details**. Record access, ETag presence, subscription, notification count, live tools, drafts and download support. A capability flag alone does not prove an operation. Expect **Saved**, no conflict bar and no counter file.

```sh
cmp "$study/counter.qmd" tests/fixtures/counter.qmd
cmp "$tree_file" tests/fixtures/article.qmd
test ! -e "$study/counter.txt"
```

### Live editing

1. Append ` test` to the line 6 heading without saving. Select the second sentence on line 10 through the period. Select **Ask Codex → Share selection**. Keep value changes off.
2. Ask Codex to read the shared selection and reveal it. In another turn, ask for the same context. Expect the same opaque target and revision, a dirty buffer and `10 events` protected. The WebMCP adapter can return JSON text. Parse it before extracting arguments.
3. Try changing 10 to 20. Expect `PROTECTED_CHANGE`. Propose removing only *a value of*. Repeat the same request and reason. Expect one pending ID. Accept once. Verify only line 10 changed. Undo once. Both sentences and the unsaved heading must remain. The old target must return `STALE_REVISION`.
4. Re-share line 10 with **Allow value changes** enabled. Propose 20. Verify both values in the panel. Move to line 8 before acceptance. Verify no pending edit, an expired handle and unchanged text. Switch Visual and Source. The revision must stay constant.
5. When testing a second mounted tab, pass the first tab's handle to its `qmd_reveal`. Expect `STALE_REVISION`. The second tab must never acquire the first selection. Use only the two synthetic articles.

### External edit

Keep the heading edit unsaved. Back up the external version and replace the test input from the same shell.

```sh
sed 's/^## Methods$/## Methods from disk/' tests/fixtures/counter.qmd > "$trial/outputs/external.qmd"
cp "$trial/outputs/external.qmd" "$study/counter.qmd"
```

Check the notification count before a manual refresh. A notification can disable Save before a stale write. If Save remains enabled, try it once. The external file must survive. In **Compare**, verify the distinct headings in the draft, disk copy and common base. Preserve both copies. Select **Keep my draft for a later Save**, then **Save** explicitly on this test copy. Verify the saved bytes and check that no code ran.

```sh
sed 's/^## Methods$/## Methods test/' tests/fixtures/counter.qmd | cmp - "$study/counter.qmd"
test ! -e "$study/counter.txt"
```

### Output and shutdown

- Choose **Render**. Verify the trust prompt names the correct test file and directory. If the binding is missing, no process should start. Never substitute a path in chat.
- Confirm trust for this synthetic article only. Expect HTML output and one line in `counter.txt`. Choose **Web Preview**. Confirm one more line. Open the preview in a separate browser, reload it and check that the count remains two. Check **Stop** and confirm the listener and input lock are gone.
- Start another preview and close the editor tab with its **×** while a browser still displays the page. Leave **Stop** alone. Check for remaining processes, listener and lock. Keep the browser connected to distinguish close cleanup from Quarto’s idle timeout. If **Open preview** has no visible effect, use **Show URL**. Record the two outcomes separately.
- In the file-tree article, share the second occurrence on line 17 and record the target. Append ` M0-RECOVER` to the last sentence on line 21. Verify **Unsaved**, **In memory** and an expired target. Preserve the test text with **More actions → Copy draft** and check that the disk file is unchanged. Close the native file tab. Record any prompt and verify that cancelling keeps the draft if offered.
- Reopen the same file in the same conversation. Record the viewer choice. Choose **Discard draft… → Cancel**, then **Restore draft**. Compare the result with the preserved text, including the final newline. Check that the old target still fails and the selection is unshared. Confirm the file remains unchanged until explicit Save. Click **Save** once. Check **Saved**, a cleared recovery hint and the bytes below. The Chromium suite separately tests confirmed discard.
- Save or export any required test copy. Close tabs and remove the temporary plugin and marketplace from that profile. Verify the plugin is absent and the configuration contains no test registration. Check the preferred viewer separately. Desktop can retain a file-viewer choice after **Allow once** and plugin removal. Archive temporary test conversations.

Move the temporary tree copy out of the repository’s source directories after closing it. The comparison preserves any unexpected change for inspection.

```sh
mv -n "$tree_file" "$trial/outputs/tree-after-test.qmd"
sed 's/^A separate observation belongs here\.$/A separate observation belongs here. M0-RECOVER/' tests/fixtures/article.qmd | cmp - "$trial/outputs/tree-after-test.qmd"
```

The CLI test and Chromium suites cannot establish that Desktop sent a real ETag, file path, subscription update or teardown call. Record missing observations as open in the [tracker](../progress/overview-qmd-desk.md#m0-installed-file-tab).
