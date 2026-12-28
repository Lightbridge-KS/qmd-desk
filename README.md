---
summary: "Build, try and remove the local QMD Desk editor for Codex Desktop."
read_when:
  - "Installing QMD Desk or checking the current feature boundary."
---

# QMD Desk

Edit a local Quarto article in the file panel beside a Codex conversation. Share a passage, outline or output summary with Codex. Choose when to run Quarto and which output to produce.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/visual-dark.png">
  <img src="docs/assets/visual-light.png" alt="QMD Desk in Visual mode with one compact toolbar, an editable table, a typeset equation and an R chunk.">
</picture>

*The [sample article](tests/fixtures/visual.qmd) in the packaged editor. Chromium simulates the Desktop file host.*

**Experimental local build for macOS.** Start with a copy of a synthetic article. Save or export important edits. Desktop can close the tab without a warning. The [progress tracker](docs/progress/overview-qmd-desk.md) separates native Desktop results from automated tests.

## Build and install

Use a local macOS checkout, Node.js 22.18 or later, pnpm 10.18.2, a Codex CLI with `plugin` commands, and Codex Desktop with file entrypoints enabled. The local plugin starts `node` on Desktop's `PATH`. Quarto, R and TeX are optional for editing. Output requires Quarto and the engines used by the article.

Clone the source, build the plugin and verify it in a disposable CLI profile. The check installs and removes a temporary copy without sending a model turn.

```sh
git clone https://github.com/Lightbridge-KS/qmd-desk.git
cd qmd-desk
pnpm install --frozen-lockfile
pnpm dry
pnpm test:install
```

The next commands register the checkout as a local marketplace and enable the plugin in the current Codex profile. The generated `plugins/qmd-desk/dist/` files must exist **before** installation.

```sh
codex plugin marketplace add "$PWD"
codex plugin add qmd-desk@qmd-desk-local
```

Try a local copy of the example. The command prints its path inside the checkout.

```sh
mkdir -p _playground
sample=$(mktemp -d "_playground/$(date +%F)_sample.XXXXXX")
mkdir -p "$sample/outputs"
cp tests/fixtures/visual.qmd "$sample/outputs/"
printf '%s\n' "$sample/outputs/visual.qmd"
```

Start a **new local conversation** in this checkout. Ask Codex to open the printed path in the side panel. A file tree that hides ignored folders can omit this example. Choose **QMD Desk** and **Allow once** if prompted. A thread started before installation can show *Couldn't display QMD Desk* even after a reload. Check a fresh thread before diagnosing the file.

For a local update, save drafts, stop previews and close the plugin tabs. Update the checkout. Repeat `pnpm install --frozen-lockfile`, `pnpm dry`, `pnpm test:install` and `codex plugin add qmd-desk@qmd-desk-local`. Start a new conversation. An existing server can keep the previous UI in memory.

## Try the editor

- **Source** highlights Markdown, YAML and R or Python chunks. **Visual** edits the same text with heading, list, link and emphasis styling. Switch views without converting the document. Try a copy of the [sample article](tests/fixtures/visual.qmd).
- In Visual, use **Aa** for paragraph and heading styles. In a narrow panel choose **More actions → Text formatting**. Select words to toggle **Bold**, **Italic** or **Inline code**. Click a plain table cell to edit its text. Click an equation, citation or cross-reference to select its source.
- Use **Source** to change a link address, edit a chunk, restructure a table or work with complex Markdown. An edit across protected syntax leaves the text unchanged and reveals the source. Retry there. Visual is a writing view. Use **Web Preview** for the actual Quarto layout.
- **Focus** hides the single toolbar. Restore it with the curved tab at the top or Esc. Enable **More actions → Hide toolbar on scroll** to see the controls when hovering at the top beside the center tab. Move away to hide them again. Scroll up to restore the row. The footer shows the save, sharing and recovery state.
- **More actions** also holds Undo, Redo and Document settings. The settings action returns to the original YAML in Source. Fold the front matter, headings or a fenced chunk with its gutter control.
- **Save** uses Desktop's file version. Without write access or a version the editor opens read-only. For a conflict, compare the draft and disk versions. Export the draft before discarding work. If a download fails, **More actions → Copy draft** keeps the current text available. Manual copying may change line endings.

## Render and preview

Save the article first. Quarto can run local scripts, filters and executable chunks. Approve execution only for familiar projects.

- **Render ▾** lists configured HTML, Word and PDF targets by exact key. A custom `journal-docx` and plain `docx` can produce different files. **Render** rechecks the choices and uses the last successful target if still available, then the first supported document target. Choose any extra writer explicitly under **Other formats**.
- **Web Preview** starts a local HTML preview. Choose **Open preview** to view it or **Show URL** to copy the address into a browser. Use **Refresh** to rebuild and **Stop** to release it. A preview can serve local content to other processes on the same computer.

**Show log** keeps the last part of the Quarto log local. Check it before sharing. A recognized failure can suggest a missing engine or, with a complete log, show a jump to a matching R chunk. **Ask Codex → Last job** can share the diagnostic code and, while the revision matches, the confirmed label and line. If the editor cannot verify the new output it withholds the link. Check the log and the project output directory.

## Review a passage with Codex

Select the sentence under **Assumptions** in the example and choose **Ask Codex** beside it or in **More actions**. Check the excerpt, heading and any reference locations. Choose **Share selection**, then ask Codex to suggest a shorter version without changing the file. Other scopes include the current block, outline and last job.

**Prepare chat draft** also grants access when live tools are present. Review the draft before sending it. Shared text can leave the device. Use **Shared → Stop sharing** to end access. If live tools are unavailable, use the draft or copy the excerpt for manual review.

The [plugin skill](plugins/qmd-desk/skills/quarto-edit/SKILL.md) describes the three live tools, `qmd_context`, `qmd_reveal` and `qmd_propose`. These tools work with the open tab, including unsaved text. Their sharing rules apply to the plugin. Codex can still have separate workspace access.

Codex can reveal an occurrence or a locally matched reference without rendering. Only single-line prose can receive a replacement. Selections and blocks are limited to 1,200 UTF-16 units. Multiline blocks, code, outlines and job summaries are read-only context. The agent sees no raw job log through these tools. An edit or selection change ends the grant.

Keep **Allow value changes** off for wording edits. Review the proposed source and any changed values before accepting. The token check covers a limited vocabulary and cannot verify scientific meaning. If a suggestion spans protected markup, choose **Review in Source** and inspect the delimiters before **Accept**. Acceptance is one undoable edit. Saving and execution remain in the panel.

## Recover an unsaved edit

**In memory** means the local plugin has acknowledged the latest draft and its saved base. Reopen the same file in the **same conversation** while that plugin process is running. **Restore draft** brings back the unsaved text. Review any disk changes in **Compare** before saving. **Discard draft…** asks for confirmation and removes only the recovery copy. Neither choice restores a selection or sharing permission.

The recovery copy stays in the local plugin process. QMD Desk does not write it to disk or send it to chat. Ending that process loses the copy. Closing while the footer says **Updating recovery copy…** can lose the latest edits. If the footer says **Save or export before closing**, use one of those actions. **Recovery cleanup unconfirmed** means an older copy might still appear after Save. Use **Restore draft** to inspect it and review any conflict before saving again. [Recovery limits](docs/structure/01-codebase-blueprint.md#d4-host-capabilities) apply.

## Remove the local installation

Save or export drafts, stop previews and close the plugin tabs. In the same profile, remove the installation and the local marketplace.

```sh
codex plugin remove qmd-desk@qmd-desk-local
codex plugin marketplace remove qmd-desk-local
```

## Development

- [Checks and Desktop trial](docs/tests/m0-desktop.md)
- [Surface design](docs/design/01-surface-architecture.md) and [codebase blueprint](docs/structure/01-codebase-blueprint.md)
- [Milestones and evidence](docs/progress/overview-qmd-desk.md)

[MIT](LICENSE). The build collects bundled dependency licenses and notices in `plugins/qmd-desk/dist/THIRD_PARTY.txt`. The editor and screenshots use [Lucide icons](docs/assets/lucide-license.txt).
