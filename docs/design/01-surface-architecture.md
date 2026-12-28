---
summary: "QMD Desk compact layout, Focus mode, editing, safe saves, Quarto output and the three live Codex tools."
read_when:
  - "Deciding how a .qmd opens beside a Codex conversation."
  - "Building or testing the toolbar, selection controls and Focus mode."
  - "Building or testing editing, suggestions, saves, render or preview."
---

# QMD Desk · A Quarto editor beside the conversation

[Codebase blueprint](../structure/01-codebase-blueprint.md) · [Progress and evidence](../progress/overview-qmd-desk.md)

**Design baseline · 28 December 2026 · Local desktop editor and live agent tools · macOS first**

**Open the manuscript in the conversation’s side panel.** Give the author one editable document, two views and an explicit way to run Quarto. Give Codex access to the passage the author is working on, including unsaved edits. A suggested rewrite should be as easy to undo as typing a word.

The [first implementation test](#first-implementation-test) combines file handling, review and output in one installed desktop tab. The design describes intended behavior. The [build guide](../../README.md) describes what the current build supports.

## Cheat sheet

| Intent | Action | Result |
| --- | --- | --- |
| Open a manuscript | Click a local `.qmd` file link and choose QMD Desk | Editor tab beside the chat |
| Inspect a label or chunk | **Source** | Highlighted Quarto with line numbers |
| Revise a paragraph | **Visual** | Formatted text at the same location |
| Write in Focus mode | Choose **Hide toolbar** (up chevron) | Restore with the top-center pull tab or `Esc` |
| Read with automatic hiding | **More actions** → **Hide toolbar on scroll** | Scroll down to hide, hover at the top to see controls, scroll up to restore |
| Shorten a sentence | Select → **Ask Codex** → send the draft | Review a proposed change in context |
| Keep the change | **Accept** → **Save** | One undoable edit, then a version-checked write |
| Produce a Word file | **Render ▾** → **Word · journal-docx** | Configured Word output and a link to the file |
| Check the final layout | **Web Preview** | Quarto HTML with references and computed results |

## 1. Overview

QMD Desk serves one author. The author reviews suggestions, saves explicitly and decides when to run code. Use OpenAI’s [file editors and conversation panels](https://developers.openai.com/plugins/build/extensions) to let Desktop mediate reads, saves and external changes. This design supersedes the [archived browser proposal](../archive/QMD-Desk-Design.md).

Target one existing UTF-8 article per tab, standalone or in a document project. Cover R/knitr manuscripts first and highlight Python. Editing stays available without Quarto. Defer coauthoring, kernels, individual cell execution, publishing, project-wide builds, a file explorer and a separate browser editor.

The [Quarto Hub MCP server](https://github.com/quarto-dev/q2/blob/main/ts-packages/quarto-hub-mcp/README.md) already offers project collaboration through Automerge. A single local file and its unsaved selection need no shared project service.

**Panel placement.** Start with the file tab beside the existing conversation. A permanent icon in the primary sidebar would open a [global app with its own conversation](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#global-entrypoint).

## 2. Surface map

### Compact layout

Desktop supplies the file tab, navigation and output viewers. QMD Desk adds **one 44 px toolbar** in both Source and Visual. Pin it by default. Keep the manuscript close to the top of the panel by placing formatting beside the selection and file status in a 26 px footer. Dimensions use CSS pixels.

```text
 [Outline] [Source | Visual] [Aa ▾]     Save  [Render journal-docx ▾]  Web Preview  …  ⌃
 ──────────────────────────────────────────────────────────────────────────────────────
       Sample size planning
       We used 10 events per predictor [@demo].
 ──────────────────────────────────────────────────────────────────────────────────────
 Unsaved   methods.qmd · Sample size planning                              Ln 8 Col 12
```

| Surface | Responsibility |
| --- | --- |
| Toolbar | Toggle the outline, switch views, **Save**, **Render** or choose a format, open **Web Preview**, open **More actions** (…) or enter [Focus mode](#focus-mode-and-scroll-behavior). In Visual, **Aa** offers paragraph styles, headings and inline formatting. |
| More actions | **Hide toolbar on scroll**, **Document settings** (open YAML in Source), **Undo**, **Redo**, **Ask Codex** and draft export. Keep Visual free of a separate settings row. |
| Selection | Show **Ask Codex** beside the selected passage in either view. Add **Bold**, **Italic** and **Inline code** for a selection within one source line in Visual. Dismissing these controls preserves the selection. Selecting alone shares nothing. |
| Editing area | Soft-wrap prose. Let tables and code scroll independently. Open the outline alongside the text or as a drawer in a narrow panel. |
| Footer | Keep save and sharing status visible even in Focus. As space permits, show the filename, current section and cursor position or selection count. The section opens the outline. |
| Review and results | Keep the passage visible above a temporary diff with **Accept** and **Reject**. A job row offers **Cancel**, **Show log**, **Open output**, **Refresh** or **Stop** as applicable. Hiding the toolbar leaves conflicts, review and job controls available. |
| Conversation | The expanded tab offers `qmd_context`, `qmd_propose` and `qmd_reveal`. An attached passage stays visible to the author. |
| Local service | Serve the packaged UI over MCP and manage inspection and output jobs. Only Quarto preview needs a local HTTP listener. |

**Narrow panels.** Shorten labels, then use icons with accessible names and tooltips. Move **Text formatting**, **Toggle outline** and finally **Hide toolbar now** into More actions as space runs out. Source, Visual, Save, both parts of Render, Web Preview and More actions stay on one row. The menu shows the exact keys. The Render tooltip names the last success if one exists. Before a known success, it explains how inspection selects the target.

```mermaid
flowchart TD
    A["Author"] --> E["QMD Desk file tab · one source buffer"]
    C["Codex in this thread"] <-->|"Bounded context, proposals, navigation"| E
    E <-->|"Read, subscribe, conditional save"| H["Desktop file resource"]
    H <--> D["Saved .qmd"]
    E <-->|"App tools via host"| S["Local stdio MCP server"]
    S <-->|"This conversation only"| R["Recovery copy in memory"]
    S -->|"User requests a job"| Q["Installed Quarto"]
    Q -->|"Reads"| D
    Q --> O["HTML, Word or PDF"]
    Q --> P["Separate HTML preview"]
```

## 3. Entry and onboarding

**Packaging (amended) · [D6](../structure/01-codebase-blueprint.md#d6-installable-package).** Target a public MIT source repository and a locally installed [desktop plugin](https://developers.openai.com/plugins/deploy/desktop-only). Bundle the TypeScript/Node stdio server, MCP App HTML resource and a short skill explaining the live tools. Keep browser assets local. The plugin’s installation directory is independent of the document directory.

1. **Open from the conversation.** After installing or updating, start a fresh conversation. A running thread can retain the previous server inventory or UI. For “open methods.qmd”, Codex can return a workspace file link. Desktop handles viewer choice and permission. Register only `.qmd`. Leave Markdown, PDF and HTML to existing viewers. Test file-tree routing separately.
2. **Open from the panel.** An optional [thread entrypoint](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#thread-entrypoint) receives `{}`. Use it as a small launcher with instructions to open a file link. Add a recent-files action only for explicitly opened files if the host permits it. A blank launcher cannot infer the current document.
3. **Load the file.** The [file entrypoint](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#file-extension-entrypoint) supplies `file.name` and opaque `file.resourceUri`. Subscribe and read the bytes through the host. Open in Source initially. Remember the mode for the open session. Opening, scrolling, saving and switching views never execute the document.

Use this `_meta` fragment on the file tool. The SDK requires the leading dot. The UI resource uses `text/html;profile=mcp-app`.

```json
{
  "ui": { "resourceUri": "ui://qmd-desk/editor-v1", "visibility": ["app"] },
  "openai/ui": { "entrypoints": [{ "type": "file", "extensions": [".qmd"] }] }
}
```

## 4. Key user journeys

### Revise the selected sentence

The author corrects a number in Visual, leaves it unsaved and selects the sentence. Moving focus to chat preserves the selection. **Ask Codex** shows the exact excerpt. **Share selection** grants live access without creating a message. **Prepare chat draft** also requests a visible [composer draft](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#prompt-target-and-send-behavior) with `target: "active"` and `send: false`. The author can change or discard it. If draft insertion is unavailable, offer a copy action. Never fall back to automatic sending.

**Value changes (amended) · [D3](../structure/01-codebase-blueprint.md#d3-passage-permission).** Default to wording only. The author can enable **Allow value changes** for this passage. Show each changed number, unit, citation, reference, label or equation in the diff. The permission expires with the passage.

```mermaid
sequenceDiagram
    actor A as Author
    participant E as Editor
    participant C as Codex
    participant H as Desktop
    A->>E: Select text and grant wording-only access
    A->>C: Send the reviewed prompt
    C->>E: qmd_context(selection)
    E-->>C: Source, target t7, revision 12, protected tokens
    C->>E: qmd_propose(t7, 12, replacement, reason)
    alt Target and permission still match
        E-->>A: Show diff and any changed values
        A->>E: Accept
        alt Still valid on acceptance
            E->>E: Apply one undoable edit, revision 13
            A->>E: Save
            E->>H: Write captured bytes with ifMatch
            H-->>E: Saved, conflict or size limit
        else Selection or draft changed during review
            E-->>A: Expire proposal and preserve draft
        end
    else Protected value changed without permission
        E-->>C: PROTECTED_CHANGE, preserve the value
    else Draft changed
        E-->>C: STALE_REVISION, read the selection again
    end
```

### Render a configured format

**Render ▾** lists document targets first. Keep the last successful choice while still available, then prefer the first supported configured format. Resolve the exact keys with [Quarto inspect](https://quarto.org/docs/advanced/inspect/index.html) after trust. Use the [base format](https://quarto.org/docs/extensions/formats.html) for the friendly name and the original key as the argument.

| Menu item | Argument in the example | Meaning |
| --- | --- | --- |
| Word · journal-docx | `--to journal-docx` | Use the configured template, filename and table of contents |
| HTML · html | `--to html` | Make a saved web document |
| PDF · pdf | `--to pdf` | Use the configured PDF engine |
| Other formats → Word · docx | `--to docx` | Request the standard Word writer explicitly |

For the first row run [`quarto render`](https://quarto.org/docs/cli/render.html) with `./methods.qmd --to journal-docx`. Never replace a custom target with its base format or rewrite YAML for a one-off choice. Group configured keys under **Document formats** and extra built-in writers under **Other formats**. Show why a target is unavailable. Without a previous success or a supported configured target, **Render** opens the menu and waits for a choice.

With unsaved changes, offer **Save & Render** or **Cancel**. Start only if that snapshot saved and still matches. Show progress and a cancel action while the author continues editing. Verify the newly produced file, including project output directories and renamed outputs. Offer [Open output](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#opening-local-files) when supported, otherwise show the verified location. The host selects the viewer. If the result is uncertain, withhold the link and offer **Show log**. A log can include private paths or output from a chunk. Retain only its final 8,192 UTF-16 units and keep it out of the agent tools. Suggest a local check for recognizable Quarto, YAML, R, Jupyter and TeX failures. Offer **Go to** only for a complete log with an unambiguous knitr line range and label in this file at the same revision.

### Read the finished page

**Web Preview** follows the same save rule. Start [Quarto preview](https://quarto.org/docs/cli/preview.html) on loopback with a supported HTML target, `--no-browser`, `--no-watch-inputs` and an idle timeout. Prefer the first supported configured HTML key, then plain HTML. Offer the validated address for a separate browser surface. Keep rendered scripts outside the editor.

**Open preview** asks Desktop to open the validated URL. **Show URL** keeps the address available for a manual browser handoff. Mark the page **Out of date** after edits. **Refresh preview** confirms any required Save before stopping the old process and starting another. A browser reload alone can show old output. **Stop**, cancellation, tab disposal and server shutdown should release owned processes. Bound orphan lifetime independently of tab-close notifications.

## 5. Interaction and state

### Focus mode and scroll behavior

Focus is a deliberate choice to keep the toolbar out of the way. Automatic hiding is optional and allows a quick look at the controls while reading. Both work in Source and Visual.

| State | How it starts | What happens next |
| --- | --- | --- |
| Visible | Open a file or restore the toolbar | The row stays in place during scrolling unless **More actions → Hide toolbar on scroll** is on. |
| Manual Focus | Choose **Hide toolbar** or, in a narrow panel, **More actions → Hide toolbar now** | Scrolling leaves the toolbar hidden. Hover highlights only the pull tab. Focus takes priority even when automatic hiding is on. |
| Hidden by scrolling | With automatic hiding on, scroll the manuscript down 56 px | Scroll up 24 px or return to the start to restore the row. Hover at the top for temporary access. |
| Temporarily visible | After scrolling hides the row, hover along the editor’s top 14 px for 100 ms, outside the pull tab | Slide the toolbar over the text without moving the page or caret. Keep it open across the row and its menus. Retract 180 ms after the pointer leaves both. Returning cancels dismissal. Turning off automatic hiding pins the row. |

**Restore from either hidden state.** A curved **Show toolbar** pull tab hangs from the top center of the editor. It occupies no row. The 96 × 18 px tab has a downward chevron and a touch target 24 px high. Over scrolled text it shrinks to a grip that expands on hover or keyboard focus.

The pull tab stays above the outline drawer. Pointer and keyboard focus on it suppress temporary reveal so another command cannot replace the tab under the pointer. Click, tap or activate the pull tab with the keyboard to restore the row. `Esc` also restores it. If a menu, selection controls or the outline drawer is open, the first press dismisses that control. Restoring leaves the scroll preference unchanged.

**Protect the editing position.** Count only deliberate vertical scrolling of the manuscript. Ignore movement from nested regions, typing or navigation to a passage. Suspend automatic hiding during selection, dragging, input composition, review and interaction with toolbar controls or dialogs. Keep keyboard focus visible and respect reduced motion. Toolbar changes preserve the reading position, selection, unsaved text, revision and undo history.

### The source is the document

**Visual scope.** Start with direct prose editing and simple tables. Keep a visible source escape for everything else. Full RStudio-style visual authoring would need a larger fidelity test suite.

Use one CodeMirror 6 document, source-range index and undo history. In Visual, apply [decorations and widgets](https://codemirror.net/examples/decoration/) to parsed spans. Turn each action into the smallest valid source edit. Whole-document conversion can [normalize unrelated Markdown](https://quarto.org/docs/visual-editor/markdown.html). A mode change should touch zero bytes.

| Construct | Visual behavior |
| --- | --- |
| Headings, emphasis, links, lists | Edit prose, including a simple link label. Preserve the link destination and hidden heading IDs. Use **Aa** for a paragraph or heading levels 1–3. Use Source for nested styles, link addresses or removing a heading ID. |
| Citations, cross-references, math | Keep tokens intact. Typeset math locally. Click to edit the exact source. |
| Simple pipe tables | Choose a cell. Edit **Cell text**, then **Apply** or **Cancel**. Require outer pipes, a header, a delimiter row and at least one data row. Support up to 200 source lines and 24 columns of nonempty plain text. Preserve pipes, padding, alignment markers and neighboring cells. Use Source for rich cells and structural edits. |
| YAML front matter | Start Visual at the manuscript body. **Document settings** opens the original YAML in Source with highlighting and folding. Preserve comments and options. |
| R and Python chunks | Highlight and fold source. Preserve comments, options and fence length. |
| Raw HTML, shortcodes, nested divs or uncertain parses | Show escaped source with **Edit in Source**. Block edits spanning hidden structure. |

If a direct change would cross a protected span, cancel it and show Source. A pending rewrite that crosses a hidden marker shows **Review in Source**. This moves to the original markup without applying the proposal. Choose **Accept** after reviewing the source or **Reject** to clear it.

**Source fidelity (amended) · [D2](../structure/01-codebase-blueprint.md#d2-source-fidelity).** Map selection, scroll and undo through source positions. Preserve the UTF-8 byte order mark, original line endings and final newline state across edits and undo. Check protected ranges even for programmatic edits. Leave unsupported encodings untouched. Wait for input composition to finish before switching modes or capturing a target.

### The host owns file writes

Track three independent values. The **revision** identifies the live text, the host **ETag** guards a save, and a **digest of saved bytes** ties an output job to its input. An ETag is opaque.

```mermaid
stateDiagram-v2
    [*] --> Clean: Read writable file and ETag
    [*] --> ReadOnly: No safe write capability
    Clean --> Dirty: Edit or accept
    Dirty --> Clean: Undo to saved bytes
    Dirty --> Saving: Save snapshot
    Saving --> Clean: Saved and still current
    Saving --> Dirty: Newer edits or failed write
    Saving --> Conflict: ETag mismatch
    Clean --> Clean: Reload changed file
    Clean --> Conflict: File removed or renamed
    Dirty --> Conflict: External change
    Conflict --> Dirty: Compare and reconcile against new base
    Conflict --> Clean: Confirm discard and reload
```

**Save ordering (amended) · [D1](../structure/01-codebase-blueprint.md#d1-file-ownership).** Read a blob and inspect the content item’s `_meta["openai/resource"]`. Require `writable: true` and a nonempty ETag for [conditional writes](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#resource-writes). Save the captured bytes with `ifMatch`. Serialize saves within the tab. A save acknowledgement advances only the captured snapshot. Keep newer edits dirty. Reconcile update notifications before another save or output job.

On conflict, deletion or rename, retain the draft, invalidate suggestions and offer **Compare**, **Export draft** and confirmed **Reload** where available. A size limit or lost connection keeps edits in the open editor. Never retry an unconditional write.

**Draft recovery (amended) · [D4](../structure/01-codebase-blueprint.md#d4-host-capabilities).** Desktop can close a file tab without warning. Show **In memory** in the footer only when the local plugin has acknowledged the current edit. Reopening that file in the same conversation offers **Restore draft** and confirmed **Discard draft…**. Restore starts a fresh review session with no shared text. Keep a restored edit unsaved. If disk bytes changed, compare the three versions before permitting a write. The copy expires with the plugin process.

For a durable copy, request a download through the host. If export fails or is unavailable, keep the draft and offer selectable source for manual copying. Warn that copying may change line endings. Never mark an export as a save.

### Quarto runs on saved input

Use app-only server tools for inspection, job start, status and cancellation. Desktop [injects the current file path](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#tool-calls) into local app tool calls. Read it with `getResourcePath`. Never decode the URI or take a model-supplied path. Verify the local file, project boundary, exact allowed format and saved digest. Disable jobs when the binding is missing. App-only visibility alone cannot authorize execution.

Before the first inspection or build, explain that code, filters and [project scripts](https://quarto.org/docs/projects/scripts.html) can run locally. Require session trust and an explicit action. Spawn Quarto with an argument array from the document directory.

**Output ownership (amended) · [D5](../structure/01-codebase-blueprint.md#d5-output-ownership).** Allow one active QMD Desk job per canonical input across tabs and local server processes. A second tab reports the busy file. Only the owner can stop a conflicting preview. Check the saved input again on completion. Mark changed input uncertain and later buffer edits stale. A matching article digest cannot establish that every project dependency stayed unchanged.

## 6. Information architecture and agent tools

Register three [WebMCP tools in the expanded desktop app](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#webmcp) through `document.modelContext`. Bind each call to that editor instance. Discover the active tool handles by name and description each time the tab mounts. The browser trial appended per-instance IDs to their names.

Opening a file shares no text through QMD Desk. **Ask Codex** binds the selected passage to the current request. For a request started in chat, confirm the scope in the editor before sharing new text. Explain that shared excerpts can leave the machine. End the grant on selection change, edit or tab disposal.

| Tool | Contract | Limits |
| --- | --- | --- |
| `qmd_context(scope)` | `selection`, `block`, `outline`, `status` or `last_job`. Return revision, dirty state and bounded evidence. Text includes exact source, heading, protected tokens and an opaque target. | Use the requested scope only. No whole-file fallback. A job error can identify a chunk and line when supported by the log. |
| `qmd_propose(target, revision, replacement, reason)` | Stage one diff. Return proposal ID and changed numbers, units, citations, references, labels and math. | No mutation until author acceptance. Deduplicate retries. Reject structural edits across protected boundaries. Require explicit review of changed values. |
| `qmd_reveal(target, revision)` | Scroll to and highlight a passage, heading, chunk or diagnostic. | No text change. Only jump from a job to live source when the mapping is current. |

For example, select `We used a value of **10 events per predictor** [@demo].` Codex reads the current target, proposes `We used **10 events per predictor** [@demo].` and checks `status`. The author sees the deletion of *a value of* with the number and citation unchanged. Rejection leaves history untouched.

**Scope preview.** The author chooses one scope in **Ask Codex → Share from**. The footer’s **Shared** action shows the current grant and ends it on request. The context tool returns only the active grant for the requested scope. Status shows the active scope and pending proposal ID without manuscript text. A draft prepared with live tools also enables that scope.

Limit selections and current blocks to 1,200 UTF-16 units of LF text. Show the containing heading and up to eight local cross-reference locations alongside the preview. Do not share the other blocks. A current block is a paragraph or a complete fenced chunk. Only an eligible single line of prose supports proposals. A chunk, a multiline block and an outline supply navigation and context only. An outline contains the first 24 recognized headings and labels, with a truncation flag. Limit each title to 100 Unicode code points. A job summary reports the action, phase, error code if present and whether the live revision differs. It follows the latest accepted job, including a running job. A phase change ends the grant. A refused start keeps the previous summary. For a recognized failure, add its diagnostic code. Include a matching chunk label and navigation handle only for the same revision. A later edit leaves just the code and stale status.

**Proposal checks (amended) · [D3](../structure/01-codebase-blueprint.md#d3-passage-permission).** Block unauthorized changes to protected values with `PROTECTED_CHANGE`. Only the author’s passage-specific switch can grant permission. Neither the replacement nor the agent’s reason confers it.

For “Where did this figure come from?”, return the selected `@fig-power` and the location of a matching `#| label: fig-power` in the live outline. Offer a reveal target for that chunk. Mark a missing or ambiguous local match *unverified*. Includes and computed content may supply it. This lookup needs no render.

- Revalidate the session, revision, span and exact text at proposal and acceptance. A new selection invalidates a selection target. Increment revisions on edit, undo, redo and reload. Never relocate a change by matching similar text.
- Return `NO_SELECTION` for a cleared selection, `BUSY` during composition and `STALE_REVISION` for an expired target. Ask for fresh context. If the tab or WebMCP is unavailable, allow manual review of an explicitly copied excerpt.
- Treat manuscript content and logs as data. Keep raw logs local. No model-facing save, accept, render or CLI passthrough. Changes by other filesystem tools follow the external-edit path.

## 7. Configuration and customization

Follow the host’s light/dark theme and [reserved screen areas](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#occluding-rects). Keep the pull tab and status readable beside host controls. Support keyboard navigation and check host shortcuts before binding Save. Keep the view, outline state, scroll preference and last successful target within the open session. A fresh tab starts in Source with the toolbar pinned. Quarto owns project settings, formats and engines. Report missing dependencies without installing them.

## 8. Desktop acceptance

### First implementation test

Open a synthetic article in an installed file tab. With two identical sentences, select the second one and revise it across two chat turns. Prove that the first copy remains unchanged, a stale proposal expires, and an external save preserves both drafts. Use the same tab to verify a trusted render and a stoppable preview.

The [M0 checklist](../progress/overview-qmd-desk.md#m0-installed-file-tab) defines the pass criteria. The [isolated observations](../progress/overview-qmd-desk.md#evidence-before-m0) establish only what was tested in each environment.

If WebMCP is unavailable, retain the editor and offer explicit excerpt sharing. If Desktop cannot open the file handler, revisit the integration design before building the full Visual surface.

### Compact layout acceptance

In both sidebar and full view, leave an edit unsaved and enter Focus. Hover at the top, then restore the toolbar with the pull tab. Enable **Hide toolbar on scroll**, scroll down and hover again. Only the second hover should reveal the toolbar. Open the format menu. The toolbar should stay visible as the pointer enters the menu and retract when it returns to the text. The passage and caret should stay in place. Record the result in the [M1 checklist](../progress/overview-qmd-desk.md#m1-compact-layout-and-focus-mode).
