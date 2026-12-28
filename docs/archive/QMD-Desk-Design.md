# QMD Desk — A Quarto editor for Codex

**Design draft 0.1 · 2026-12-28 · Local Codex on macOS · Proposed implementation**

Open a research manuscript beside a Codex conversation, switch between Source and Visual, ask Codex to revise a selected paragraph, and render the saved file to HTML or Word. The author keeps control of the file and when its code runs.

**Name recommendation.** Use **QMD Desk** as the display name, `qmd-desk` for the plugin and repository, and *Quarto editor for Codex* as the subtitle. A suitable personal repository would be `Lightbridge-KS/qmd-desk`. The name identifies the file type and leaves room for other hosts. **Quarto Desk** is easier to search by product name. **QMD Studio** suggests a broader IDE. These are working names. No repository or package name has been reserved.

**Where to start.** Test the browser connection before building the editor. The main implementation risks are losing unsaved edits and changing Quarto syntax when switching modes.

[Editor controls](#2-what-the-author-sees) · [Rendering](#4-render-and-web-preview) · [Agent tools](#5-what-codex-can-do-inside-the-editor) · [Repository](#7-proposed-repository) · [Mac handoff](#handoff-prompt-for-codex-on-the-mac)

## 1. The first user journey

1. In a local Codex thread, ask “Open `ss-icc.qmd` in QMD Desk.” The plugin returns a local editor link. Open it in a browser tab beside the chat.
2. Read the highlighted source. Switch to **Visual** at the same heading. Edit text directly, change a value in a small table, and inspect a typeset equation.
3. Select a sentence and ask “Make this more concise. Keep the citation and all numbers.” Review a diff against the current, still unsaved text. Accept it, undo it, or reject it.
4. Choose **Render ▾ → Render MS Word**. If the file has changed, choose **Save & Render**. Open the resulting DOCX from the result bar.
5. Choose **Web Preview** to check the HTML layout, computed output and references in a separate tab. Return to the same editing position.

**Scope for v0.1.** One existing UTF-8 `.qmd` document per session, one human editor, local files, explicit saves. Support standalone documents and individual articles in ordinary Quarto projects. Prioritize R/knitr manuscripts with YAML, citations, LaTeX, pipe tables and executable chunks. Highlight Python chunks too. Opening the document should put the cursor in Source by default, then remember the author’s last mode for that file.

**Leave out** simultaneous human editing, accounts, cloud sync, publishing, a notebook kernel, running individual cells, cache management, notebook conversion, site/book-wide builds and a custom file explorer. A site or book chapter can still open for editing. Explain when project-wide output is unsupported.

## 2. What the author sees

Follow RStudio’s two editing modes, right-hand outline and format menu. Borrow the compact overflow menu from the Quarto extension for VS Code. Keep the primary actions visible even when the chat takes half the screen.

| Location | Controls and behavior |
| --- | --- |
| Top bar, left | Filename, unsaved dot, **Source / Visual** switch and **Save**. Show a text status such as *Saved* or *Changed on disk*. |
| Top bar, right | **Render** with a separate dropdown arrow, **Web Preview**, and **⋯**. The main button repeats the last successful format for this file. Show its name in the tooltip. |
| Visual toolbar | Paragraph or heading level, bold, italic, inline code, link and list. Show equation and table controls only when relevant. |
| Document | A centered column with left-aligned text in Visual, line numbers and soft wrapping in Source. Follow system light/dark appearance. Allow horizontal scrolling inside wide tables and code blocks. |
| Right edge | Collapsible outline of headings with the active section marked. On narrow screens use a drawer. |
| Bottom bar | Saved state, current section or line, render progress, **Cancel**, **Open output**, **Show log**, or **Stop preview**, as applicable. |
| Overflow | Toggle outline, **Insert Code Cell** with R or Python, **Switch to Source/Visual**, **Show last render**, **Close document**. |

Use keyboard-accessible menus, labels and visible focus. Try ⌘S for Save, ⌥⇧V for changing mode and ⇧⌘K for Web Preview. Check for host shortcuts on macOS. Every command must work by clicking even if the browser intercepts a key.

### Three different ways to read a file

| Surface | What the author can do | Does it execute document code? |
| --- | --- | --- |
| **Source** | Edit the exact Quarto text, including front matter, labels, chunk options and fences. | No |
| **Visual** | Edit formatted prose in place, inspect math and change simple tables. | No |
| **Web Preview** | Read Quarto's rendered HTML with its theme, references, plots and computed results. | It can. Start only on request. |

## 3. Editing without damaging the manuscript

**Keep one source buffer and one undo history.** The browser owns the current text, including all unsaved changes. The disk file holds the last saved version. Visual mode projects editable regions from the current buffer. Switching modes never writes the file, runs Quarto or reserializes the entire document.

| Construct | Source | Visual |
| --- | --- | --- |
| YAML and chunk options | Highlight keys, strings and values. | Collapsible source blocks. Preserve comments and ordering. |
| Headings, paragraphs, emphasis, links and simple lists | Highlight Markdown and attributes. | Direct rich-text editing. Keep explicit heading IDs intact. |
| Citations and cross-references | Distinguish `[@demo]` from `@fig-model`. | Keep exact tokens as selectable inline elements. Edit their source on demand. |
| Inline and display math | Highlight delimiters and TeX. | Typeset locally. Click to edit the TeX and show a recoverable error for invalid input. |
| Simple pipe tables | Edit pipes and alignment markers. | Edit plain-text cells directly. Keep the separator row and column alignment. |
| R and Python chunks | Highlight the language inside the correct fence, including chunk labels. | Show a highlighted code block with an edit action. Preserve the fence, engine and options. |
| Raw HTML, nested divs, shortcodes, complex tables or ambiguous syntax | Keep available as text. | Show a labeled, escaped source block with **Edit in Source**. Never drop unknown content. |

**Proposed implementation.** Start with TypeScript, a small React/Vite client and CodeMirror 6 for Source. Maintain a source-range index for recognized blocks. Give Visual its own adapter. Try the upstream Quarto visual editor on the test manuscript in section 8 first. Check its browser dependencies, required Pandoc services, package license and ability to preserve untouched source. Time-box this experiment to one prototype.

If upstream integration requires an IDE host or rewrites unrelated content, use a small ProseMirror schema for supported prose and isolated widgets for math, tables and code. Translate each committed edit into a replacement of the smallest safe source span. Reparse affected blocks. Keep unsupported spans verbatim. An editable heading and paragraph with hidden delimiters are the minimum Visual milestone. A read-only HTML pane does not meet it.

**Why test round trips early?** Quarto documents that its [visual editor can normalize Markdown](https://quarto.org/docs/visual-editor/markdown.html). The [repository license table](https://github.com/quarto-dev/quarto#licenses) and [Quarto license page](https://quarto.org/license.html) also differ on the visual editor. Verify the precise package and version before redistributing it.

### Save, undo and external edits

- Give each open session an opaque ID, a monotonically increasing buffer revision and a saved-file fingerprint. Increment the revision on edits, undo, redo and reload. Keep mode switches outside history.
- Track selection and scroll by source position, falling back to the closest heading. Preserve UTF-8 BOM if present, line endings and final newline. Test Thai combining marks and emoji.
- Before saving, compare the current disk fingerprint with the base again. On a mismatch, preserve the local buffer and offer **Compare**, **Reload from disk** or **Save a copy**. Never silently overwrite an external edit. Use a same-directory temporary file and atomic rename, preserving file permissions. Report write failures and keep the buffer dirty.
- Watch for external saves by RStudio or Codex. Reload a clean buffer with a notice. Invalidate pending suggestions and flag a conflict for a dirty buffer. Treat delete and rename as conflicts. Warn before closing with unsaved edits.
- When the bridge disconnects, keep the tab editable in memory, disable disk actions and offer **Download draft**. Warn that closing the tab can lose unsaved changes.

## 4. Render and Web Preview

**Render** produces a file. **Web Preview** starts a local HTML reading session. Both operate on a saved version. With unsaved changes, show **Save & Render** or **Save & Preview** and **Cancel**. Never silently use an older saved version.

### Format menu

For an article declaring `html` and `docx`, show **Render HTML** and **Render MS Word** first, matching RStudio. Put **PDF** under **Other formats**. For v0.1, offer HTML, DOCX and PDF. Keep other configured targets visible but disabled with an explanation. Preserve the YAML when choosing a one-off target.

Read local metadata provisionally. For a trusted project, use [`quarto inspect`](https://quarto.org/docs/advanced/inspect/index.html) on the saved input to resolve project settings and formats. Prefer the last successful supported choice, then the first supported configured format, then HTML. If inspection fails, keep editing available and explain which settings remain unresolved.

### Job behavior

| Action | Expected behavior |
| --- | --- |
| Render | Spawn the installed Quarto executable with an argument array, for example `["render", "ss-icc.qmd", "--to", "docx"]`. Use the document directory as the working directory. Test project-relative paths. |
| Success | Record the saved revision, format, elapsed time and verified output path. Respect `output-file` and `output-dir`. If the path cannot be verified, show the log instead of guessing a link. |
| Failure | Keep the editor open. Show a concise error, expandable log and source jump when the location is known. Distinguish missing Quarto, R packages, Python environments and PDF engines when the log supports it. |
| Web Preview | Try `quarto preview ss-icc.qmd --to html --no-browser --no-watch-inputs --host 127.0.0.1`. Verify these flags against the installed CLI. Use the actual URL reported by Quarto. Open a separate tab or show a clickable link. |
| Refresh | Reuse a current preview. After a change, mark it *Out of date* and offer **Refresh preview**. If the CLI cannot suppress automatic execution, use an explicit HTML render and a separate local static preview serving only the output and required assets. |
| Cancel or close | On cancel, close or MCP shutdown, stop owned child processes and wait for exit. Release ports on shutdown. Stop a running preview before a conflicting build and offer to restart it afterward. |

Allow one output job per document. A user may continue typing while it runs. Label results with the version used. If the input on disk changed during execution, mark the result uncertain. Avoid silently starting another build.

**Execution boundary.** Opening a file and editing it must work even with Quarto absent. Before inspecting, rendering or previewing an unfamiliar project, explain that chunks, filters and [project scripts](https://quarto.org/docs/projects/scripts.html) can run local programs. Require an explicit trust decision for the session. Never auto-install packages, run on save, or treat a file's contents as permission to execute it.

## 5. What Codex can do inside the editor

The most useful question for the plugin is *“What is the author looking at right now?”* The editor can expose the current selection, attach a suggestion to unsaved text, and take the author back to the chunk behind a failed render. The Quarto CLI already handles rendering.

Expose five small tools through the Model Context Protocol (MCP). The names and data contracts below are proposals for this plugin.

| Tool | Inputs | Result and side effects |
| --- | --- | --- |
| `qmd_open` | Workspace-relative `path` | Create or resume a session. Return `session`, an editor link and connection state. Do not execute the document. |
| `qmd_context` | `session`, `scope` | Read the live `selection`, `block`, `outline` or `status`. Return revision, dirty state and mode. For text, include a revision-bound target, exact source, heading path and protected tokens. Status includes proposal and output states. |
| `qmd_propose` | `session`, `revision`, `target`, `replacement`, `reason` | Stage one inline diff for the author. Return a proposal ID and any changed numbers, citations, labels or math. The tool cannot accept, save or execute it. |
| `qmd_diagnose` | `session`, `scope` set to `buffer` or `last_job` | Check the live text for duplicate labels, malformed fences or unresolved local references, or map a prior job's errors to headings and chunk labels. Return severity, evidence, revision and location. Never start a render. |
| `qmd_reveal` | `session`, `revision`, `target` | Scroll to and briefly highlight a selection, heading, chunk or diagnostic. Leave the buffer unchanged. Reject stale targets. |

**Contract rules**

- Preserve the selection when focus moves to Codex chat. Highlight it subtly while the tab is inactive. An explicit new selection invalidates the prior selection target. Return `NO_SELECTION` if the author clears it.
- Ask the browser for a current snapshot. If a composition or edit is still in progress, return `BUSY` and retry after it settles. If the editor is unavailable, return `EDITOR_OFFLINE`. Never substitute disk text or the whole file for an empty selection.
- Targets are opaque references to exact source spans within one revision. Use UTF-16 offsets internally for browser ranges, one-based lines for display and separate disk fingerprints. Never ask the model to count byte offsets.
- Recheck the revision and target text both when staging and when accepting a proposal. On `STALE_REVISION`, discard the outdated target and request fresh context. Never fuzzy-apply to similar paragraphs. Show **Accept** and **Reject** next to the diff, flag any altered protected tokens, and make acceptance one undoable edit. Reject without any text change.
- Cap responses to the requested scope. For large sections, return an outline and smaller targets. Label references that may resolve through includes or computed content as *unverified*. Report source locations only when supported by evidence.
- The plugin's skill should prefer these tools for an open file. Direct filesystem edits by other tools remain possible. Handle them as external changes. Keep arbitrary command execution, universal CLI passthrough and automatic acceptance out of MCP.

### Example interaction

The author highlights the sentence in the test manuscript and asks for a shorter version. The following is an illustrative `qmd_context` response.

```json
{
  "session": "s1",
  "revision": 12,
  "mode": "visual",
  "dirty": true,
  "headingPath": ["Methods", "Sample size"],
  "target": "sel_4",
  "source": "We used a value of 10 events per predictor [@demo].",
  "protectedTokens": ["10", "[@demo]"]
}
```

Codex calls `qmd_propose` with the following arguments.

```json
{
  "session": "s1",
  "revision": 12,
  "target": "sel_4",
  "replacement": "We used 10 events per predictor [@demo].",
  "reason": "Remove redundant wording while preserving the number and citation."
}
```

The author sees the deletion of *a value of* in context. Accepting changes the buffer to revision 13 and leaves it unsaved. If the author typed while Codex was thinking, the proposal expires. Codex can read the updated selection and try again.

## 6. How the local plugin fits together

**Host assumption to validate first.** OpenAI documents [desktop plugins with local stdio MCP servers](https://developers.openai.com/plugins/deploy/desktop-only) and [opening a local route in the built-in browser](https://learn.chatgpt.com/docs/browser?surface=app). I found no documented API for a plugin to register a native `.qmd` editor tab. Start with a browser tab inside the desktop app. Keep a normal browser link as fallback. Do not depend on intercepting clicks in the Codex file tree.

```mermaid
flowchart TB
    A["Codex and plugin skill"] <-->|"MCP over stdio"| B["Local Node.js service"]
    C["Editor in browser tab"] <-->|"Authenticated loopback connection"| B
    B <-->|"Open, save and watch"| D["Local .qmd file"]
    B -->|"Explicit output action"| E["Quarto CLI"]
    E --> F["HTML, DOCX or PDF"]
    E --> G["Separate web preview"]
    E -->|"Read saved input"| D
```

Use one Node.js process for the MCP server, editor assets, browser connection, filesystem access and Quarto job management. No database or separate background daemon. Start the loopback listener lazily. Use a WebSocket for browser requests, selection snapshots on demand, proposal delivery and job updates. Reserve stdout for MCP messages and send redacted diagnostics to stderr.

**Local boundaries**

- Resolve the workspace from a verified local [MCP root](https://modelcontextprotocol.io/specification/2025-11-25/client/roots) if available. Otherwise use an explicitly configured project folder. The installed plugin's working directory is unrelated to the author's project. Reject absolute input paths, traversal and symlink escapes. Validate destinations again before writes.
- Bind to `127.0.0.1` on an available port. Exchange a short-lived, one-use launch ticket from the URL fragment for an in-memory session credential. Clear the fragment. Verify Host, Origin and the credential on editor requests. Serve bundled assets only. Keep preview HTML on a separate origin without the editor credential.
- Treat document content and render logs as untrusted text. Disable raw HTML and remote resources in Visual. Send only requested excerpts to Codex. Excerpts shared with Codex may leave the Mac.
- Permit one writable tab per session. A second tab offers to focus the first or open read-only. If the service restarts, invalidate old IDs. Reconnect only after checking the saved fingerprint and retaining the local draft.

## 7. Proposed repository

Start with one TypeScript project and one lockfile. Keep the installable plugin self-contained. The table lists paths relative to `qmd-desk/`.

| Path | Responsibility |
| --- | --- |
| `README.md`, `AGENTS.md`, `docs/design.md` | Setup, development rules and this design. |
| `package.json`, `package-lock.json`, `tsconfig.json` | Shared build, test and type-check commands. |
| `.agents/plugins/marketplace.json` | Local marketplace entry pointing to `./plugins/qmd-desk` from the repo root. |
| `plugins/qmd-desk/plugin.json` | Portable plugin identity and version. |
| `plugins/qmd-desk/mcp.json` | Local service launch configuration. |
| `plugins/qmd-desk/skills/quarto-edit/SKILL.md` | When to open, inspect, propose, diagnose and reveal. Include stale-selection recovery. |
| `src/editor/` | Shell, Source, Visual, outline, diff and job bar. |
| `src/document/` | Block ranges, syntax rules, protected spans, revisions and change mapping. No browser or filesystem dependencies. |
| `src/service/` | MCP handlers, browser bridge, session lifecycle, file access and Quarto adapter. |
| `src/contracts/` | Shared schemas for tools, errors and browser messages. |
| `tests/fixtures/`, `tests/unit/`, `tests/e2e/` | Example manuscripts, source preservation tests and browser workflows. |
| `scripts/package.mjs` | Bundle the service and editor, check manifests and verify installation assets. |
| `plugins/qmd-desk/dist/` | Generated `server.mjs` and `web/` with runtime dependencies included. Build before installing. |

### Minimal packaging examples

Use the [portable plugin layout](https://developers.openai.com/plugins/build/plugins) and [stdio configuration](https://agent-plugins.org/plugin-authors/mcp-servers). Start with a local marketplace for personal testing. Public distribution is a separate decision.

**`plugins/qmd-desk/plugin.json`**

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "qmd-desk",
  "version": "0.1.0",
  "description": "Edit Quarto documents and review Codex suggestions in a local browser tab."
}
```

**`plugins/qmd-desk/mcp.json`**

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": {
    "qmd-desk": {
      "type": "stdio",
      "command": "node",
      "args": ["${PLUGIN_ROOT}/dist/server.mjs"],
      "cwd": "${PLUGIN_ROOT}"
    }
  }
}
```

**`.agents/plugins/marketplace.json`**

```json
{
  "name": "local-authoring",
  "plugins": [
    {
      "name": "qmd-desk",
      "source": { "source": "local", "path": "./plugins/qmd-desk" },
      "policy": { "installation": "AVAILABLE", "authentication": "ON_INSTALL" },
      "category": "Productivity"
    }
  ]
}
```

Verify that the desktop process can find Node.js, Quarto and the selected execution engine without depending on interactive Zsh setup. Test from the installed plugin cache, with a different project open. Rebuild and refresh the installed copy after changes. Avoid references to `../../src` or the checkout's `node_modules` at runtime.

## 8. Implementation sequence and acceptance tests

| Step | Build | Evidence to collect |
| --- | --- | --- |
| 0. Prove the host integration | Install a minimal plugin from the local marketplace. Open a test page from `qmd_open` and return a selected phrase via `qmd_context`. | Record the actual Mac app version, process lifetime across turns, workspace root behavior, browser tab behavior and fallback. If stdio restarts each turn, test a session-scoped editor process with a reconnecting MCP adapter before building Visual. |
| 1. Source | Open, highlight, edit, save, reopen and handle external edits. | Test a manuscript path with spaces and Thai characters. Confirm edits still work without Quarto. |
| 2. Visual | Edit paragraphs, then math, citations, simple tables and protected source blocks. | Toggle modes ten times and save with zero byte changes. Edit one sentence and verify the Git diff is limited to that sentence. Undo across modes. |
| 3. Suggestions | Implement proposal, diagnosis and reveal. | Test accept, reject, undo, changed selection, stale revision, external save and disconnected editor. An obsolete suggestion cannot overwrite newer text. |
| 4. Output | Add render dropdown, HTML preview, job controls and error mapping. | Render HTML and DOCX from a real fixture, test PDF with and without a PDF engine, stop a preview, and verify no owned processes remain. Confirm plain editing never runs code. |
| 5. Package | Reinstall a clean build with no access to the development checkout. | Test dark mode, narrow split view, rejected paths, invalid session ticket and recovery after bridge restart. |

### First test manuscript

Save as `tests/fixtures/ตัวอย่าง study/ss-icc.qmd`. This small synthetic example exercises both format choices, an inline citation, Thai text, math, a table and a labeled R chunk. Keep a pristine copy for byte comparisons.

````markdown
---
title: "Methods — ตัวอย่าง"
format:
  html: default
  docx: default
references:
  - id: demo
    type: article-journal
    title: "Example study"
    author:
      - family: Example
    issued:
      date-parts: [[2026]]
---

## Sample size {#sec-size}

We used a value of 10 events per predictor [@demo].

$$
N = \frac{E \times P}{f}
$$

| Symbol | Meaning | Value |
|:-------|:--------|------:|
| E      | Events per predictor | 10 |
| P      | Predictors | 5 |

```{r}
#| label: example-count
#| echo: false
10 * 5
```
````

For edge cases, make separate copies with a duplicate ID, an unclosed fence, a complex nested div, a missing reference, a failing chunk and a custom output directory. Include a noncomputational fixture so the first smoke test works without R.

### Handoff prompt for Codex on the Mac

> Read this draft and inspect the installed Codex, Node.js and Quarto versions. Treat the architecture as a proposal. Begin with step 0 using a disposable fixture. Prove that the locally installed plugin can open a browser editor beside chat and read an unsaved selection across two turns. Record what actually worked in `docs/host-check.md`, including the fallback if needed. Then implement Source and one editable Visual paragraph, with no-op round-trip and stale-edit tests. Keep the remaining steps as small, independently testable changes. Use synthetic files and leave real manuscripts untouched.

### Implementation references

- [OpenAI plugin capabilities](https://learn.chatgpt.com/docs/plugins) and [plugin packaging and local marketplaces](https://developers.openai.com/plugins/build/plugins)
- [Quarto in RStudio](https://quarto.org/docs/visual-editor/) and [Visual editing in VS Code](https://quarto.org/docs/tools/vscode/visual-editor.html)
- [Quarto render](https://quarto.org/docs/cli/render.html), [preview](https://quarto.org/docs/cli/preview.html) and [inspect](https://quarto.org/docs/cli/inspect.html)
- [MCP tool definitions](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) and [stdio transport](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
