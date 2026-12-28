---
summary: "QMD Desk module ownership, editor and job lifetimes, import rules and checks for the first implementation."
read_when:
  - "Starting a milestone or choosing where an editor, host or Quarto change belongs."
  - "Reviewing data loss, sharing, concurrency or packaging risks."
---

# QMD Desk codebase blueprint

[Surface architecture](../design/01-surface-architecture.md) · [Progress and acceptance evidence](../progress/overview-qmd-desk.md)

**Design baseline · 28 December 2026 · macOS desktop first.** The [local build](../../README.md) implements the file tab, a shared source buffer, selection review and trusted output. The diagrams describe responsibilities. The full surface includes later milestones. See the [test procedure](../tests/m0-desktop.md) for executable checks.

[Decisions](#decision-register) · [File map](#where-a-change-lands) · [Object model](#object-model-and-wiring) · [Actions](#action-and-state-coverage) · [Imports](#import-matrix) · [Checks](#invariants-and-checks)

## Reconciliation findings

The [archived draft](../archive/QMD-Desk-Design.md) explains the earlier browser experiment. Only the current surface design and the amendments below govern implementation.

| Inputs checked together | What would break | Decision |
| --- | --- | --- |
| Surface §3 and §5 × OpenAI file resources | A file URI is opaque. The host can omit write permission or the ETag. A second filesystem writer would bypass conflict checks. | [D1](#d1-file-ownership) |
| Surface §5 × CodeMirror state, view and history | Default line splitting loses mixed separators. Atomic decorations guide cursor movement but cannot protect every programmatic edit. | [D2](#d2-source-fidelity) |
| Surface §4 and §6 × the proposal tool | A replacement and a reason cannot establish permission to change a number. Two identical passages also defeat text matching. | [D3](#d3-passage-permission) |
| Surface §4 and §5 × MCP Apps capabilities | Message dispatch defaults to sending. An embedded view may have no download support. Teardown cannot guarantee recovery after a crash. | [D4](#d4-host-capabilities) |
| Surface §4 and §5 × local stdio lifetime | Two tabs can have two servers. An in-memory busy flag cannot cover both. A Quarto idle timeout alone cannot stop a preview with an active client. | [D5](#d5-output-ownership) |
| Surface §3 × the public MIT goal × SDK packaging | Source visibility, desktop installation and directory submission are separate choices. Browser and server SDKs have different dependencies. | [D6](#d6-installable-package) |

### Framework evidence

The files below are relative to the installed distributions used for these checks. The [package manifest](../../package.json) pins direct dependencies.

| Distribution | Files and relevant behavior |
| --- | --- |
| `@openai/mcp-extensions` 0.3.0 | `README.md`, `package.json`, `dist/shared/{file-entrypoint,resources}.d.ts`, `dist/app/{extensions,resources,files,message}.d.ts`. File input, optional capabilities, conditional writes, path metadata and draft behavior. See the [file specification](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#file-extension-entrypoint). |
| `@modelcontextprotocol/ext-apps` 1.7.5 and `@modelcontextprotocol/server` 2.6.0 | `dist/src/{app,spec.types}.d.ts` in the app package and the server `README.md`. Host downloads, teardown and server SDK v2. [WebMCP](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#webmcp) is a separate desktop capability. |
| CodeMirror `state` 6.7.6, `view` 6.44.5, `commands` 6.11.2 | Each package’s `dist/index.d.ts`. See `lineSeparator`, `transactionFilter`, `decorations`, `atomicRanges`, `isolateHistory` and `invertedEffects` in the [reference](https://codemirror.net/docs/ref/). |
| Quarto 1.11.10 | Bundled `quarto inspect --help`, `quarto render --help` and `quarto preview --help`. The [format list](https://quarto.org/docs/advanced/inspect/index.html) and [preview flags](https://quarto.org/docs/cli/preview.html) were also exercised on synthetic inputs. |
| `dependency-cruiser` 18.9.1 | `types/{rule-set,options}.d.mts` and `src/report/{error,json}.mjs`. Type imports and the reporter exit status matter for CI. |

## Decision register

These rules amend the named surface sections. D4 includes the conversation-only recovery decision from the native close trial on 29 December 2026.

| Decision | Supersedes or clarifies | Governing rule |
| --- | --- | --- |
| [D1](#d1-file-ownership) | §3, §5 file access | Desktop is the sole manuscript writer. One conditional save per tab at a time. |
| [D2](#d2-source-fidelity) | §5 Visual editing | Preserve byte layout separately from normalized editor positions. Validate edits before dispatch. |
| [D3](#d3-passage-permission) | §4, §6 request intent | The author explicitly enables value changes for one passage. The agent cannot set that permission. |
| [D4](#d4-host-capabilities) | §4, §5 recovery, export and messaging | Keep a temporary copy in the local conversation process. Offer selectable source if a download fails. Never send a draft to chat automatically. |
| [D5](#d5-output-ownership) | §4, §5 one active job | Coordinate by canonical input across local plugin processes. Verify the output before exposing it. |
| [D6](#d6-installable-package) | §3 private packaging | Public MIT source, local desktop execution and a self-contained plugin build. |

## Modules and layout

Use one TypeScript project and one pnpm lockfile. The editor and server run separately. They share validated job and recovery messages. The editor owns the live text, selection and review rules. The server stores a recovery copy without interpreting the article.

```mermaid
flowchart TB
    subgraph Tab["Desktop file tab"]
        Start["editor/main"] --> UI["Shell + CodeMirror"]
        UI --> Tools["WebMCP adapter"]
        UI --> Session["Document session"]
        UI --> Output["Output controls"]
        UI --> Recovery["Draft recovery"]
        Recovery --> Host
        Output --> Session
        Tools --> Session
        Session --> Rules["Source + review"]
        Session --> Host["Desktop adapter"]
        Output --> Host
    end
    Host <-->|"Read, subscribe, save"| File["Desktop file resource"]
    subgraph Local["Local stdio process"]
        Main["server/main"] --> Jobs["Job coordinator"]
        Main --> Copies["Conversation memory"]
    end
    subgraph Worker["Job worker"]
        Owner["Lease and shutdown"] --> Lock["Input lock"]
        Owner --> Runner["Quarto runner"]
    end
    Jobs <-->|"IPC"| Owner
    Host <-->|"App-only jobs and recovery via Desktop"| Main
    Runner --> CLI["Installed Quarto"]
```

The arrows show collaboration. The [import matrix](#import-matrix) controls source dependencies. The protocol is compiled into both bundles. Desktop transports the messages.

### Where a change lands

Paths start at the project root. Each row gives the first file to edit for a change.

| File | Owns |
| --- | --- |
| `src/core/session.ts` | Document lifetime, save queue, dirty state, external updates and conflict resolution |
| `src/core/source.ts` | Original separators, byte order mark, source reconstruction and positions |
| `src/core/structure.ts` | Shared line classification, single-line prose checks and recognized protected spans |
| `src/core/manuscript.ts` | Live LF offsets, headings, labeled chunk options, local reference matches and bounded block selection |
| `src/core/diagnostics.ts` | Recognizable local errors and the conditions for linking a unique knitr chunk to a source range |
| `src/core/review.ts` | Scope grants, targets, permission checks, deduplication and proposal expiry |
| `src/protocol/jobs.ts` | Validated job requests, outcomes, format choices, local log limits and failure codes shared across runtimes |
| `src/protocol/recovery.ts` | Recovery request and reply shapes, including text limits |
| `src/editor/main.ts` | Mount a file tab, connect the adapters and dispose them together |
| `src/editor/shell.ts`, `controls.ts`, `index.html`, `style.css` | Document controls, review, status, conflict handling and dialogs |
| `src/editor/sharing.ts` | Preview one scope, authorize access, prepare an unsent draft and end sharing |
| `src/editor/toolbar.ts` | Compact toolbar, Focus, deliberate scrolling, keyboard navigation, menus, outline and selection controls |
| `src/editor/output.ts` | Save-before-output ordering, trust, format menu, status polling, stale results and Stop |
| `src/editor/recovery.ts` | Recovery choice on mount, ordered updates, acknowledgement and fallback in the footer |
| `src/editor/buffer.ts` | CodeMirror text, syntax highlighting, selection, composition, transaction guards and undo |
| `src/editor/visual-model.ts` | Project one revision into styled, hidden and protected spans. Plan exact local edits and check the revised structure. |
| `src/editor/visual.ts`, `visual-widget.ts`, `visual.css` | CodeMirror decorations, atomic ranges, transaction checks, local MathML, highlighted chunks and source navigation |
| `src/editor/formatting.ts` | Paragraph and selection controls and a document-bound table cell form |
| `src/editor/desktop.ts` | UTF-8 blob I/O, subscription, theme, conditional saves, draft insertion, export, links and app-only tool calls |
| `src/editor/tools.ts` | WebMCP registration, argument validation and bounded responses for the three live tools |
| `src/server/main.ts` | Register the file entrypoint, serve bundled HTML, bind app-only calls and handle shutdown |
| `src/server/recovery.ts` | One versioned recovery copy per host file in this conversation process |
| `src/server/jobs.ts`, `binding.ts` | Resolve the host file, validate the trust grant, own job IDs and route commands to workers |
| `src/server/worker.ts` | Hold the input lock, enforce the owner lease and stop the process group on IPC loss |
| `src/server/lock.ts` | Exclude a second process working on the same input and verify ownership before release |
| `src/server/quarto.ts`, `outputs.ts` | Inspect formats, verify input and output, launch Quarto, collect bounded logs, cancel and reap processes |
| `scripts/package.mjs`, `install-check.mjs` | Bundle editor and server, check manifests, collect notices and exercise a relocated Codex installation |
| `tests/distribution.test.ts` | Check package identity, version and notices against the built plugin |
| `tests/accessibility.mjs`, `scripts/screenshots.mjs` | Scan the packaged editor and capture the synthetic Visual example in both themes |
| `tests/fixtures/`, `tests/browser.mjs`, `tests/client.ts` | Synthetic articles, simulated Desktop host and client for the packaged stdio server |

### Object model and wiring

```mermaid
classDiagram
    class DocumentSession {
        revision
        base
        saving
        external
    }
    class Snapshot {
        source
        etag
        writable
    }
    class SourceBuffer {
        <<interface>>
        text
        byteLayout
        selection
        composing
    }
    class Review {
        grant
        target
        proposal
    }
    class Target {
        id
        revision
        epoch
        span
        source
        allowValueChanges
    }
    class Job {
        id
        owner
        inputDigest
        formatKey
        phase
        result
    }
    class HostFiles {
        <<interface>>
        read()
        write(source, ifMatch)
    }
    class OutputControls {
        active
        permit
        result
        stop()
    }
    class CodeMirrorBuffer {
        editorState
    }
    class DesktopAdapter {
        file
        owner
        subscribe()
        scope()
        start()
        control()
    }
    class JobCoordinator {
        grants
        jobs
    }
    class Worker {
        lease
        owner
    }
    class InputLock {
        owner
    }
    class QuartoRunner {
        processGroup
    }
    DocumentSession *-- Snapshot
    DocumentSession *-- Review
    Review o-- Target
    DocumentSession --> SourceBuffer
    DocumentSession --> HostFiles
    OutputControls --> DocumentSession
    OutputControls --> DesktopAdapter
    CodeMirrorBuffer ..|> SourceBuffer
    DesktopAdapter ..|> HostFiles
    DesktopAdapter ..> JobCoordinator : app tools
    JobCoordinator *-- Job
    JobCoordinator --> Worker : IPC
    Worker --> InputLock
    Worker --> QuartoRunner
```

The browser entry point creates a Desktop adapter. The shell assembles a CodeMirror buffer, document session and output controls for the mount. The session sequences file operations without mirroring the live text. Output controls use the same session to save before starting work. The server coordinator starts a worker for each job. The worker acquires the input lock and supervises Quarto, so it can still stop the process group when the server disappears. Tests exercise real CodeMirror transactions and separate server processes.

Expected failures are typed outcomes. A code selects the recovery action. `BUSY` leaves the edit intact, `STALE_REVISION` requires fresh context, `CONFLICT` offers comparison, `TOO_LARGE` offers export and `OUTPUT_UNVERIFIED` exposes the log. Catch unexpected SDK and process exceptions at the adapter and retain a local diagnostic. Keep raw exceptions, paths and logs out of agent responses.

## State and effects

### D1 File ownership

Bind the exact `file.resourceUri` from the host to one mount. Install handlers before connecting. Once capabilities and input are available, subscribe and read a blob. A notification means **read again**. Coalesce overlapping reads and discard results from an earlier mount. Without a writable resource and nonempty ETag, start read-only.

Keep three independent identities. The revision advances on every edit, undo, redo and reload. The host ETag identifies the disk version allowed for the next write. The digest identifies the bytes used by an output job. A clean buffer matches the saved bytes, even if its revision has advanced.

**Save while typing** follows this order.

1. `DocumentSession` captures revision, serialized bytes and base ETag. `DesktopAdapter` issues one write with `ifMatch`. A second Save queues a fresh request. Typing continues.
2. On success, advance the base to the **captured** bytes and returned ETag. Keep newer typing and its undo history. Re-read queued changes before any follow-on save or job. Never let a late reply replace the current buffer.
3. On conflict, suspend pending writes and jobs that have yet to start. Retain base, local and external snapshots for Compare. Keep undo and redo history even when Undo returned the buffer to its base while Save was waiting. An author-confirmed reconciliation adopts the reviewed external base and keeps the resolved draft for an explicit conditional save. Reload discards local changes only after confirmation.
4. On an ambiguous transport failure, re-read before retrying. A matching snapshot can establish a new base. A different external version requires comparison. A delete or rename ends the old binding. Never recreate a missing path automatically.

### D2 Source fidelity

Decode strict UTF-8. Keep BOM presence and a separator for each line break. Use UTF-16 offsets into the editor’s LF text. Encode only when comparing, saving, exporting or preparing a job. Preserve a missing final newline. Invalid input must remain untouched.

💡 **New line breaks.** Inherit the edited line’s separator, then the preceding one, then LF. Existing mixed endings survive. If an edit leaves an empty line between a lone CR and LF, encode the pair as CRLF followed by LF. This preserves two breaks on reopen. Undo retains the original layout. Review this policy against manuscripts exchanged between Windows and macOS.

Map separator changes with the text transaction. Include their inverse in undo. Use a state field for layout-changing decorations. The view’s atomic ranges help navigation. Check the actual changed ranges for typing, paste, deletion, formatting, table updates and proposals. Refuse edits intersecting hidden structure unless a dedicated command owns that exact construct. Move to Source on ambiguity. Mode switches preserve scroll and selection, create no history entry and wait for composition to finish. When Visual projects a caret in hidden syntax onto a visible boundary, keep the original offset for a return to Source until the author moves, edits or shares a new target.

**Visual projection.** The [Visual subset](../design/01-surface-architecture.md#the-source-is-the-document) uses the manuscript line index plus flat inline spans from Lezer. The editor keeps source offsets even where it hides delimiters. It displays unsupported blocks as literal text. KaTeX emits MathML with trust disabled and bounded expansion. The editor never inserts manuscript HTML into the page.

For each ordinary change, reject overlapping protected spans. Reparse the candidate and compare the new ranges with the original ranges shifted by the edit. A formatting or cell command may replace only the markers or table it owns. Check its exact edit again on dispatch. An open cell form must still refer to the same CodeMirror document. Undo and Redo replay the existing history, including changes originally made in Source. A proposed change across protected spans requires a separate review in Source. Bind the review requirement to the proposal ID. Only the author’s review action can clear it, even if a reference jump has already switched the editor to Source. Opening that review grants no new access and applies no change.

### D3 Passage permission

**Review an unsaved passage** follows this order.

1. The shell shows the exact scope. The author grants access to that passage. **Allow value changes** starts off and applies to this grant only. A chat-originated request for new text requires the same approval in the tab. No text is attached on open.
2. `qmd_context` returns an opaque handle. `Review` stores the mount, revision, scope, selection epoch, exact span and text. Focus moving to chat preserves the epoch. A deliberate new selection invalidates the old one, even if it later returns to the same words.
3. `qmd_propose` rechecks the handle and compares protected tokens. A wording-only change to a recognized number, unit, citation, reference, label or math returns `PROTECTED_CHANGE`. Authorized value changes show the exact before and after. Structural guards still apply. A replacement that changes a protected span outside the selection fails even when the author permits value changes. Repeating the same pending request returns its existing ID. A competing proposal cannot replace it silently.
4. **Accept** repeats all checks and dispatches one transaction isolated on both sides of undo history. **Reject** clears review without changing text. Invalidate on edit, conflict, reload, remount or disposal. An expired target can never regain validity through undo.

A scope preview binds to the selection epoch and revision before confirmation. A job preview also binds to its observed result. Expose a bounded projection, never the map of source positions. Only the primary passage handle can authorize a proposal. A secondary reference, an outline entry and a read-only block can authorize navigation. For limits and expiry see [agent tools](../design/01-surface-architecture.md#6-information-architecture-and-agent-tools).

`qmd_reveal` scrolls and highlights without changing text or the active selection. For local reference lookup, return one unambiguous matching target within the granted context. Request permission before disclosing another block. Never substitute a whole document, disk content or a raw log for missing evidence.

### D4 Host capabilities

Resolve capabilities after connection. Keep the editor’s file URI separate from the absolute path required for opening an output.

| Requested action | Preferred path | Missing or denied |
| --- | --- | --- |
| Ask Codex | Explicit active draft with `send: false` | Show the chosen excerpt for copying. Never retry with defaults. |
| Download draft | `ui/download-file` with the serialized bytes | Retain the draft. Offer selectable source and warn that copying can alter line endings. A cancelled download stays cancelled. |
| Open output or URL | `openai/files/open` for verified files, `ui/open-link` for the validated preview URL | Show the verified location or a selectable link. |
| Close or disconnect | Keep an acknowledged copy during editing. Unsubscribe, revoke handles and request job cleanup on teardown. | Retain unsaved text while mounted and offer export or copy. Desktop can omit the close warning. |

**Recovery boundary.** The app-only `desk_recovery` tool uses the file path supplied by the host. Its map belongs to one local stdio process. A lookup returns only the current copy ID. Restoring requires an explicit choice and rotates that ID. Each update or removal checks the previous ID, so a stale tab cannot overwrite a newer copy. No chat tool can read the map. The [isolated install test](../../scripts/install-check.mjs) checks two conversations in the same app server with the same file binding.

Keep only the saved base and draft strings, including original line endings. Limit each string to 1,048,576 UTF-16 units and each process to eight files with pending drafts. Never evict another file or truncate a copy to fit. Coalesce typing while a request is pending. Show **In memory** only after the latest update succeeds. On failure, direct the author to save or export. Process exit removes all copies. There is no restart or crash recovery.

Returning to the saved bytes clears the tab’s recovery copy. The tab retains the last acknowledged ID through size errors. Each write supplies a fresh ID. If a reply is lost, the tab checks which ID is stored before updating or clearing it. A different tab’s claim ends the old tab’s access. If the service cannot confirm removal, show **Recovery cleanup unconfirmed** separately from the file’s save status.

### D5 Output ownership

1. Check the file binding through `getResourcePath` on app-originated server calls. Malformed or missing metadata blocks execution. Resolve the local document and intended project root before granting session trust. Bind trust to that scope. Opening, editing, saving or reading agent context cannot start a process.
2. After an explicit request and any required save, verify the requested revision is still current. Under the input lock, compare disk bytes with the saved digest. Inspect the trusted article and select an exact supported format key. Do not take a path, shell snippet or arbitrary flag list from a tool argument.
3. `JobCoordinator` records the job ID, path, owner and worker. The worker receives the saved digest and requested key. `QuartoRunner` starts the command in the document directory with an argument array. Status, cancellation and stop require the matching owner and job. A late event from an earlier job cannot update the new one.
4. Verify the reported output against the expected project destination and evidence of production by this run. A pre-existing file or a line of log text alone proves nothing. Check cancellation and the input digest after destination discovery, just before launch and again after output verification. A detected change invalidates the result. These checks cannot make filesystem reads atomic with an external process. Mark an otherwise valid result out of date after later edits.

**Output checks.** Support standalone articles and default document projects. Inspect again under the input lock. Use the exact key and the project-relative article directory under the output root, including a configured output filename. For an extra built-in writer, check the document-wide name and then the project name. Append the writer extension if the configured name lacks it. Require a canonical destination inside the project with no symlink or hard-linked file. Compare file identity, byte length and modification time before and after Quarto. Require a matching `Output created:` path and an HTML header, PDF header and terminator, or a Word container with its standard content types and document entry. These checks identify a likely new result. They cannot validate every page, detect all simultaneous writers or sandbox a trusted project. Quiet output or unusual templates can leave a result unverified.

**Diagnostics.** Map the last job to a source chunk only for a single knitr range, the current file name or its recognized temporary name and one exact label with matching fence boundaries. A partial log, a bare number, a duplicate label or another filename gives no source location. The editor retains the bounded log locally. A summary grant exposes only the job fields and the verified location in [the surface contract](../design/01-surface-architecture.md#6-information-architecture-and-agent-tools).

💡 **Cross-process locking.** Start with exclusive creation of a lock in a private per-user directory keyed by canonical input path. Hold it through inspection, rendering or the preview lifetime. Release only after owned processes exit. An unverifiable owner blocks another run. Test crash recovery before adding any automatic stale-lock removal.

Preview runs on loopback. Validate the actual URL against the owned listener. Refresh stops the old preview before a new build. Use independent owner-liveness checks and a bounded shutdown path for the process group. A lost tab, killed server and surviving browser client are separate live tests. This lock covers QMD Desk jobs on the same local input. Other tools and project dependencies can still change.

### D6 Installable package

Build one portable plugin under `plugins/qmd-desk/`. Keep `plugin.json`, `mcp.json` and `skills/quarto-edit/SKILL.md` there. The local `.agents/plugins/marketplace.json` points to that folder. Resolve the bundled server and HTML from the installed plugin root. Do not assume access to the checkout, development dependencies or an interactive shell.

The source checkout and tests require Node 22.18 or later. The package version in `package.json` supplies the bundled version. The build rejects a different version in the portable manifest. Build before registering the checkout, then start a fresh conversation after installation or update.

The tested SDK requires Node 22 or later. Use the browser packages `@modelcontextprotocol/ext-apps` and SDK v1 in the editor and `@modelcontextprotocol/server` v2 on the server. Import the corresponding OpenAI `/app` and `/server` entry points. Verify the two installed bundles independently. Quarto and its engines are external prerequisites for output.

The [MIT license](../../LICENSE) covers project work. Inventory bundled dependencies and ship applicable licenses and notices, including the redistribution terms in [Apache 2.0, section 4](https://www.apache.org/licenses/LICENSE-2.0). A public source repository can support [local installation](https://developers.openai.com/plugins/build/plugins). [Desktop directory submission](https://developers.openai.com/plugins/deploy/desktop-only) has separate eligibility and review.

## Action and state coverage

The left column covers the actions promised in the [surface map](../design/01-surface-architecture.md#2-surface-map). Fields are conceptual. UI preferences last for the mount. No field implies a database.

| Action | Responsible operation | State read or changed |
| --- | --- | --- |
| Open a link, select a viewer, subscribe, reopen | Desktop binds an approved resource | `mountId`, `resourceUri`, `capabilities`, `savedBase` |
| Use the optional thread launcher | Show an empty launch view until a file opens | `entrypoint`, no file binding |
| Highlight, scroll, fold, switch mode, use outline | Buffer projects the current source | `mode`, `viewport`, `folds`, `index`, `selection` |
| Format prose, edit a cell, inspect math or source | Validate and replace one span or reveal its source | `protectedRanges`, `text`, `byteLayout`, `history` |
| Type, undo, redo, compose | Commit one buffer transaction | `revision`, `composing`, `dirty`, `selectionEpoch` |
| Ask, copy, send or discard | Review grants a scope. Desktop owns the composer. | `grant`, `scope`, `allowValueChanges`, `draftCapability` |
| Read selection, block, outline, status or last error | Context adapter limits the reply and maps references | `target`, `index`, `proposal`, `lastJob.diagnostic` |
| Propose, reveal, accept, reject | Review validates the target and stages or consumes it | `proposalId`, `tokenDiff`, `target`, `history` |
| Save, compare, reconcile, reload or export | Session snapshots and rechecks the host version | `pendingSave`, `savedBase`, `conflict`, `exportCapability` |
| Trust, inspect, pick a format, Save & Render | Coordinator validates saved input and starts a job | `trustScope`, `formats`, `lastSuccess`, `lockOwner`, `job` |
| Preview, refresh, stop, cancel or close | Runner tracks the owned process and its lifetime | `jobId`, `phase`, `previewUrl`, `ownerLease` |
| Show progress, view log, jump to source, open output | Verify provenance and map a result to its input | `job.inputDigest`, `log`, `diagnostic`, `verifiedOutput` |
| Change theme, resize, navigate by keyboard | Shell follows the host and active control | `theme`, `occludingRects`, `outlineOpen`, `focus` |

## Import matrix

Rows import columns. A check permits a direct edge. The Node column means built-in modules. The npm column means declared runtime dependencies. The protocol owns wire validation. Keep upstream SDK objects in the corresponding runtime adapter.

| From | protocol | core | editor | server | Node | npm |
| --- | --- | --- | --- | --- | --- | --- |
| protocol | ✓ | — | — | — | — | ✓ |
| core | ✓ | ✓ | — | — | — | — |
| editor | ✓ | ✓ | ✓ | — | — | ✓ |
| server | ✓ | — | — | ✓ | ✓ | ✓ |

**M0 enforcement.** The [dependency-cruiser configuration](../../.dependency-cruiser.cjs) owns the rules. Run `pnpm imports` from the project root. It checks TypeScript imports before compilation and resolves SDK subpaths using package exports. The `err` reporter fails on violations. JSON alone can exit successfully. The browser build must still reject incompatible transitive dependencies.

## Invariants and checks

Use the [test procedure](../tests/m0-desktop.md) to run these checks. The [tracker](../progress/overview-qmd-desk.md) records which checks ran on an installed Desktop and which used a simulated host.

| Invariant | First check to run |
| --- | --- |
| Imports obey the matrix, including type-only edges | [Negative imports](../../tests/architecture.test.ts) and `pnpm imports` |
| The host controls writes and late replies cannot erase typing | [Save ordering and conflicts](../../tests/session.test.ts) and the browser Save & Render race |
| A closed tab can restore only its own conversation’s draft | [Remount tests](../../tests/recovery.mjs) remove the frame without teardown. [Server tests](../../tests/recovery.test.ts) check file binding, copy IDs and process isolation. |
| Metadata survives line edits and undo | [Chromium tests](../../tests/editor.mjs) compare the saved bytes, including the BOM and mixed separators |
| Review binds to one occurrence | The same browser suite checks duplicate passages, explicit value permission, history, two mounts and revocation |
| Opening and agent reads never run Quarto or silently send messages | [Simulated bridge](../../tests/browser.mjs) records calls, messages and writes. The [server tests](../../tests/server.test.ts) reject missing bindings and trust. |
| Exact render keys and output identity matter | [Format tests](../../tests/live/formats.ts) compare file names and Word contents. Server tests reject unchanged output. |
| A single input has one output owner | [Live server tests](../../tests/live/quarto.test.ts) exercise contention, ownership, lease expiry and server termination |
| Only an explicit refresh rebuilds a preview | The live server counter tracks executions. [Live editor tests](../../tests/live/editor.test.mjs) exercise a browser client and teardown. |
| Installed artifacts are self-contained | [Installation test](../../scripts/install-check.mjs) compares all seven plugin files, removes the relocated source build before opening the cached file entrypoint, then uninstalls from a disposable profile |

## What is deliberately absent

- No second rich-text document or whole-file Markdown writer. A second representation would need independent synchronization and undo.
- No collaboration server, editor HTTP listener or draft database. Desktop owns the file. Only a temporary recovery copy survives the tab.
- No generic command tool, persistent trust switch or automatic render on save. The author chooses each execution.
- No dependency injection framework, repository abstraction or package workspace. The two entry points can assemble the handful of replaceable adapters directly.
