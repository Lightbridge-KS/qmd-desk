---
summary: "QMD Desk milestones, Desktop evidence, public MIT distribution and outstanding installed checks."
read_when:
  - "Starting or resuming QMD Desk implementation."
  - "Checking what is proven before a desktop trial or public release."
---

# QMD Desk progress

[Surface architecture](../design/01-surface-architecture.md) · [Codebase blueprint](../structure/01-codebase-blueprint.md) · [Test procedure](../tests/m0-desktop.md) · [MIT license](../../LICENSE)

## Now

**29 December 2026 · M0–M5 implemented.** [QMD Desk](https://github.com/Lightbridge-KS/qmd-desk) is public under MIT. [Build and install](../../README.md#build-and-install) version 0.2.0 from source. The [signed-in Desktop trial](#m0-installed-file-tab) used 0.1.0. Both CLI installations and all 131 automated checks passed from a public clone.

## Next

Complete the [remaining installed checks](#scope-changes-and-remaining-desktop-checks) in a fresh Desktop conversation. Keep host observations separate from automated results.

## Milestones

- [x] **Design baseline** · Surface, blueprint, approved behavior, local MIT license and repository exclusions.
- [x] **M0 · Prove the installed file tab** — `648e80c` on 29 December 2026. [Acceptance evidence](#m0-installed-file-tab).
- [x] **M1 · Source editing** — `74af243` · [Compact layout and Focus mode](#m1-compact-layout-and-focus-mode), syntax highlighting, folding, conflict handling and draft recovery. Installed layout check pending.
- [x] **M2 · Agent review** — `4840242` · [Scope previews, reference navigation and protected proposals](#m2-scoped-agent-review). Installed checks for added scopes pending.
- [x] **M3 · Render and preview** — `447c4fb` · [Output choices, cancellation, preview and diagnostics](#m3-render-and-preview). Installed checks for the new controls pending.
- [x] **M4 · Visual editing** — `6b3e200` · [Formatting, math, protected spans and simple cells](#m4-visual-editing). Installed input and layout check pending.
- [x] **M5 · Public distribution** — `75b68a4` · [Clean install, accessibility checks, public documentation and publication](#m5-public-distribution). Installed checks pending.

## M0 installed file tab

Use synthetic files only. Prefer a disposable profile. The test inputs include a path with spaces and Thai characters, two identical sentences, a no-code article and an article with a harmless execution counter.

| Environment | Tested versions |
| --- | --- |
| Native file tab | macOS 27.2.1, Desktop 26.1218.51550 (48034), QMD Desk 0.1.0, Node 26.13.0. Editor SHA-256 prefixes by trial are `7a43d83e9021`, `9bcee0b3614c` and `d2d747dbacb4`. |
| Isolated installation | Standalone CLI 0.167.0 and bundled CLI 0.180.0-alpha.5.1 |
| Build and output | pnpm 10.18.2, Quarto 1.11.10, R 4.3.2. Core, browser and bundled CLI checks also passed on Node 22.18.0. |

### Dry checks

- [x] Scaffold one TypeScript package with pnpm. Pin dependencies, type checks and Biome. Add the [import check](../structure/01-codebase-blueprint.md#import-matrix) to the dry suite with a failing example.
- [x] Package the dotted `.qmd` entrypoint, app-only tools and bundled UI. Test from a relocated install without the development checkout. Keep all runtime file access bound to the host.
- [x] Simulate missing capabilities, write conflicts, oversized drafts, lost acknowledgements and typing during Save. Check export failure, manual copy and draft-only messaging.
- [x] Verify that open, read, selection, save and mode changes cannot execute the article. Deny an unbound output request. Reject an old proposal after edit and undo.

Both Codex CLI versions installed 0.1.0 under temporary homes outside the checkout. After removing the relocated source bundle, each fresh thread still discovered the dotted file entrypoint, listed four app-only tools, opened a synthetic input and returned byte-identical HTML from the installed copy. The import guard rejects negative fixtures.

The session and review tests cover conditional-write ordering, a lost acknowledgement, oversized content, deletion, stale targets, value permissions and byte layout. Chromium exercises the built editor with a simulated host. It checks the second occurrence, isolated undo, cross-tab rejection, unsaved Thai text, draft-only messaging, copy recovery, export, missing ETags, width changes and denied execution. Typing while **Save & Render** waits keeps the new text dirty and starts no job.

**Clean build · 28 December 2026.** The frozen lockfile produced byte-identical bundles in a clean copy. All 33 tests passed (16 core and package, 10 Chromium, five live and two format tests). Both CLI installations passed separately. Biome, TypeScript, import checks, hooks, a secret scan and the dependency audit passed.

### Live Quarto evidence

The packaged stdio server ran with a synthetic file binding. A relocated article produced HTML and Word output. A real R preview executed once, kept the previous page after an edit and HTTP fetch, and rejected an overlapping second process and a different owner's Stop request. Graceful Stop, killing the stdio server and losing the tab's 60-second lease each released the listener and lock. The isolated home needs an explicit R library path.

Chromium also exercised the built editor with a simulated Desktop bridge and the real packaged server. Trust cancellation started no job. Choosing HTML created the expected article. Cancelling a save kept the preview alive. A refresh followed by host teardown with an active preview browser released the listener and lock. The separate format suite verified PDF text, a custom Word target with a table of contents, plain Word without one and renamed HTML under the project output directory.

### Live desktop checks

After isolated installation tests, a temporary signed-in installation was authorized for the native viewer trial. Desktop offered **Always allow**, **Allow once** and **Open in ChatGPT viewer** for the synthetic article. No R counter file existed at that prompt. **Allow once** led to an error before the UI was loaded. Desktop reported an unknown MCP server on both the file tool and resource. A separate experiment with the bundled app server reproduced the failure on a thread started before installation, including after a configuration reload. A fresh thread in the same isolated process could call the tool and read the complete HTML. No model invocation was needed for that comparison.

- [x] Open in a fresh conversation through the native file panel with **Allow once**. The path included Thai and a space. Desktop exposed a writable blob, ETag, active subscription, message and download capabilities. Three WebMCP tools were discoverable. Status was clean at revision 1 and selection returned `NO_SELECTION`. Opening left the article byte-identical and created no R counter.
- [x] In the follow-up trial, a conversation link and a project file-tree selection opened two different synthetic articles in QMD Desk. The file-tree copy opened directly in the plugin. Both files still matched their fixtures and the execution counter was absent.
- [x] Read the second occurrence in a dirty buffer across two turns. Reveal it, reject an unauthorized change from 10 to 20, stage a wording edit and retry. The second trial preserved the same target and revision. The earlier handle expired when the cursor moved to line 8.
- [x] A single acceptance changed only line 10 at revision 7. Undo restored both sentences at revision 8 and preserved the earlier unsaved heading. The previous handle returned `STALE_REVISION`. No proposal remained.
- [x] Verify isolation in two simultaneous Desktop tabs. A shared target from the file-tree article worked in its own tab. The conversation-link article rejected that same handle and revision with `STALE_REVISION` and returned `NO_SELECTION`. The original tab still revealed the passage. Both stayed at revision 1.
- [x] With **Allow value changes** enabled, the diff showed `10 events → 20 events`. Moving to line 8 removed it and expired the target. Switching Visual → Source preserved revision 8, both sentences and the dirty state.
- [x] A competing disk edit delivered notifications. The tab returned `CONFLICT` and disabled Save. Compare retained the original, external and local headings. After preserving copies, **Keep my draft** and an explicit Save produced the exact expected bytes. The counter remained absent. Direct ETag mismatch, absent ETag and copy fallback are simulated cases.
- [x] Desktop supplied the correct path to the app-only tool. The trust prompt identified the expected file and folder before any execution.
- [x] Explicit trust and Render created HTML with the saved heading and R result. The counter showed one execution. Web Preview added exactly one. Fetching the page added none. A separate packaged server returned `BUSY`. Stop removed the owner, process group, listener and input lock.
- [x] The saved tab later reported **Stopped**. A second preview ran before the temporary conversation was archived. Archiving released the subscription, stdio server, worker, Quarto process group, listener and lock. The counter ended at three for one render and two previews. Killing a separate isolated stdio server also released its preview.
- [x] Check preview handoff. **Open preview** produced no observable in-app tab or external browser window. In the revised build, **Show URL** exposed the running preview. Opening that URL in the Codex browser and reloading showed the expected heading and R result of 50. The counter stayed at one.
- [x] Check manual draft recovery before closing. An edit to the last sentence changed the file-tree tab to **Unsaved**, revision 5. The footer showed **Save or export before closing**. **Copy draft** matched all 302 characters, including the final newline. The disk file was unchanged. Sharing ended and the earlier target returned `STALE_REVISION`.
- [x] Cleanup completed. The temporary thread was archived. The temporary plugin, marketplace, cache and lock directory were removed. Desktop retained a preferred viewer after uninstall. Removing that test-only preference restored the exact pre-test profile checksum.

**Fixed after the first native trial.** The first build displayed a false external-change warning before any resource notification. A CSS display rule overrode the hidden state. The revised editor (SHA-256 prefix `9bcee0b3614c`) passes the Chromium regression for hidden conflict, job and suggestion panels. It keeps the reviewed line visible, warns about unsaved closure, offers manual draft copying, and rejects edits that join a value outside the selection. An isolated reinstall confirmed that a running thread can retain its old editor.

### Native follow-up

- [x] Rebuild the revised editor and install it for a fresh conversation. The build and installed editor have the same SHA-256 prefix `9bcee0b3614c`. All 33 automated tests, both isolated CLI installation checks and the dependency audit passed again.
- [x] Confirm clean open from the conversation and file tree. Both native file tabs reported **Saved** at revision 1, with no external-change warning. Both exposed **Copy draft** and three live tools with distinct instance IDs. Neither shared a selection on open.
- [x] Verify manual preview handoff in the installed editor. Both an HTTP fetch and an in-app browser reload reused the same execution.
- [x] Verify cleanup after the preview tab disappeared. Only the second article remained mounted. The worker, process group, listener and lock were gone, both inputs still matched their fixtures and the counter remained at one. The timing also matches the Quarto idle timeout. This observation alone does not identify the shutdown trigger.
- [x] Check remount isolation. Reopening the same file created a new tab session at revision 1. Selection returned `NO_SELECTION`. The previous revision 1 handle returned `STALE_REVISION`.
- **Failure reproduced and fixed below** · Native **×** closed the unsaved tab without prompting. The reopened file matched the disk copy and lacked the final edit. No recovery prompt appeared. Removing the embedded editor in Chromium reproduced the loss. The visible footer hint and a browser `beforeunload` handler did not protect the draft.
- [x] Archive the follow-up conversation and remove its installation, marketplace, cache and empty lock directory. The configuration matched the original checksum. Both source copies still matched their fixtures.

### Recovery retest

- [x] Agree on conversation-only recovery. The local plugin may keep unsaved text in memory until its process exits. Recovery must leave the source file untouched and grant no access to chat.
- [x] Add explicit Restore and Discard, isolate conversations, guard against changes on disk and test removal of the embedded editor without a teardown event. A stale copy ID cannot overwrite a newer one. Overlapping edits, a missing recovery service, reversion to the saved bytes and a disk conflict all passed in Chromium.
- [x] Verify the revised build (editor SHA-256 prefix `d2d747dbacb4`) in two isolated CLI profiles. Each found five app-only tools. With the same synthetic path, a recovery copy in one conversation remained invisible to a second conversation. All 38 tests passed (17 core and package, 14 Chromium, five live and two format tests).
- [x] Repeat the frozen install and dry suite from a clean copy. Both bundles, the license and third-party notices matched byte for byte. The 17 core and package tests, 14 Chromium tests and bundled CLI installation also passed on Node 22.18.0. The secret scan and dependency audit passed.
- [x] Close with **×** after **In memory** and reopen in the same Desktop conversation. Desktop requested viewer permission again. **Discard draft… → Cancel** kept the copy available. **Restore draft** returned the exact 302 characters and final LF. It reported revision 2, dirty, unshared, no proposal and **In memory**. The disk file still matched the original. Selection returned `NO_SELECTION` and the previous handle returned `STALE_REVISION`.
- [x] Check for external changes, then click **Save** once. The saved bytes matched the expected recovered text. The footer changed to **Saved** and the hint disappeared. Revision 2 stayed unshared and clean. Confirmed discard and recovery against changed disk bytes were tested separately in Chromium.
- [x] Archive the retest conversation and remove the temporary plugin, marketplace and cache. The profile returned to its original checksum. Both canonical fixtures remained unchanged. No plugin server, worker, listener or input lock remained.

**Exit decision · Passed.** The native trial recovered the acknowledged edit without a silent manuscript write. **Show URL** provided the working browser handoff when **Open preview** had no visible effect. The [recovery limits](../structure/01-codebase-blueprint.md#d4-host-capabilities) exclude unacknowledged edits and process restarts. Save or export important work before ending a conversation.

### M0 regression checks after Desktop acceptance

- [x] Preserve a blank line between CR and LF when saving and reopening. Keep Redo and all three comparison versions if Undo occurs during a rejected Save.
- [x] Recognize leading decimal separators. Refuse proposals that alter neighboring units outside a granted selection. Check passage boundaries inside the tested equations, metadata, code and raw blocks. Adjacent HTML comments, a matrix inside an equation and a comment inside a code span stay protected. A currency amount in a callout does not block later prose. These checks cover a limited Markdown grammar.
- [x] Cancel a pending Render or format menu even when inspection has already finished on the server. Check that a background helper exits before the worker releases the input lock.
- [x] Clear an acknowledged copy after reverting an oversized edit. Test interrupted writes before and after storage. Never remove a copy claimed by another tab.
- [x] **Review deviation** · Additional review rounds beyond the planned three addressed currency and TeX quotation regressions. A dollar sign before a comment could mask a later code span or block ordinary prose when the next paragraph contained math. Bound inline math and backtick pairs to their paragraphs. For a possible price, check both interpretations. Reject a passage protected by either one. Test quoted TeX next to Thai text, currency beside raw blocks, adjacent equations and following prose. Pandoc can interpret an apparent closing backtick as the next code opener in the same paragraph.
- [x] Verify the corrected editor (`4693b9920c78`) in Chromium and both isolated CLI installations. All 49 automated tests passed (22 core and package, 20 Chromium, five live and two format tests). The frozen clean build matched the bundles and notices. Node 22.18.0 passed the core, browser and bundled CLI checks. The CLI checks covered restoration, stale removal, conversation isolation and executable paths. Chromium also restored all 302 characters through the bundled app server with a simulated Desktop file host. This build did not repeat the signed-in Desktop trial.

## M1 compact layout and Focus mode

- [x] Adopt the [single-row layout](../design/01-surface-architecture.md#compact-layout) and [Focus and scroll behavior](../design/01-surface-architecture.md#focus-mode-and-scroll-behavior) as the design baseline on 28 December 2026.
- [x] Verify syntax highlighting in Markdown, YAML, R and Python. Add source folding and navigation to the original document settings.
- [x] Replace the two header rows in the packaged editor. Keep the primary actions on one row, move secondary actions into **More actions** and offer **Ask Codex** at the selection. Keep save and sharing status visible.
- [x] Implement manual Focus, the centered pull tab and scroll hiding enabled by default in both views. Verify hover and menu dismissal, keyboard and touch restoration, reduced motion and narrow panels.
- [x] Add packaged editor tests with an unsaved edit. Check the reading position, selection, revision and undo across toolbar changes. Verify that conflicts, suggestions and running jobs remain actionable.
- [ ] Repeat in an installed Desktop tab at sidebar and full width. Check the top edge, keyboard routing and overlap with host controls.

**Packaged editor · 29 December 2026.** Chromium checked both views at 26 widths from 300 to 1,600 CSS px. At 1,163 × 636 the editing area was 566 px high with the toolbar and 610 px in Focus. The 26 px footer stayed visible. The checks covered an unsaved shared passage, keyboard selection actions, touch, reduced motion, an automatic reveal across both menus and manual restoration. The editor kept the same scroll position during temporary reveal. The Source fixture retained its UTF-8 BOM and CRLFs through folding, mode changes and export. All 22 core and package tests and 29 editor tests passed. Both CLI installations verified the same bundle. An isolated run against the bundled app server restored all 302 characters.

**Safety adjustment after review.** The pull tab’s width is exempt from the 14 px hover strip. At 336 px wide a temporary reveal could put **Save** under a pointer aimed at the tab. The tab stays above a narrow drawer and retains keyboard focus. A delayed inspection must leave an intervening task active. Format results take focus on the group so Enter cannot run a target until the author selects it.

**Prototype evidence · 28 December 2026.** Chromium 161 kept one row in Source and Visual at 49 widths from 300 to 1600 CSS px. At 1163 × 636, the Visual editing area measured 566 px high with the toolbar pinned and 610 px in Focus. Both retained the 26 px footer. Hovering across a menu and moving away preserved the caret, text position and unsaved edit. Keyboard, emulated touch, light and dark themes and reduced motion also passed. The trial used an in-memory manuscript without a Desktop file binding.

## M2 scoped agent review

- [x] Index headings and labeled chunks in the live buffer. Show a local match or an unverified reference without rendering.
- [x] Let the author inspect and authorize one selection, current block, outline or job summary. Limit each result and keep logs local.
- [x] Give only the approved prose a proposal target. Verify changed values, stale grants, competing proposals, retry behavior and isolated undo. Reveal current locations without moving the selection.
- [x] Check the packaged editor, isolated installs, real output jobs and the manual fallback when live tools are unavailable. All 85 tests passed (39 core and package, 39 Chromium, five live and two additional format tests). Both CLI versions installed the same editor.
- [ ] Repeat the new scopes across two turns in an installed tab. Check revocation, reference navigation and keyboard control.

**Packaged editor · 29 December 2026.** Chromium verified that a selected reference reveals a folded chunk label without returning its code. The author can share a current unsaved block, reject a competing suggestion, accept one edit and undo it while keeping earlier Thai text. Changing the selection, stopping sharing and reloading the file invalidated stale handles and pending previews. A simulated failed job returned its error code without a path or log. The single-line proposal guard also protects table captions, common unit ratios and units separated by emphasis.

**Review checks.** Current blocks stop at Setext headings, thematic breaks, indented code and table rows. Inline examples, partial identifiers, email addresses and nested caption text produced no false reference target in the regression cases. A refused second start preserved the previous job summary. A running job required a new grant after its phase changed.

A second review covered blank-separated table cells, indented fences, balanced link destinations, inline probability and statistical comparisons. A lost job status is distinct from a refused start. A clean-build test caught an intermittent Chromium caret reset to line 1 after the sharing dialog. The editor now reconciles that focus change with the original passage. Two sets of 60 keyboard and pointer trials kept the expected caret. The regression test checks typed text on return and after a deliberate first-line click.

**Review deviation.** Eight correction rounds exceeded the planned three. New Pandoc examples exposed gaps in reference matching, table containment and passage permissions. An inline tag can span a pipe, blank line or indented row. A backtick, dollar sign, comment or fence inside a quoted attribute can look like a new block. The scanner now uses the complete tag in its original context, excludes code examples, checks standalone reference tokens and ignores apparent headings and labels inside an attribute. Current block rejects a paragraph split inside a tag at either end. Regression tests keep real references after complete tags and comparisons like `p<q.` visible. The grammar covers a conservative subset of Pandoc Markdown.

## M3 render and preview

- [x] Resolve the exact configured and plain targets. Explain unavailable choices. Test default selection after a change in configuration.
- [x] Keep local diagnostic details separate from the summary for Codex. Map a failure to source only with matching evidence.
- [x] Run HTML, custom and plain Word, PDF and Web Preview through the packaged server. Check stale inputs, cancellation, ownership and cleanup.
- [x] Check the packaged UI and clean install. Verify keyboard access and explicit trust.
- [ ] Repeat target selection, diagnostics and the browser handoff in an installed Desktop tab.

**Automated checks · 29 December 2026.** All 102 tests passed (46 core and package, 44 Chromium, seven live and five format tests). Both isolated CLI versions loaded identical UI bytes. A frozen clean build matched the bundles and notices. The bundled app server restored a synthetic draft in Chromium.

**Outputs.** Quarto produced a PDF with searchable title text, custom Word with a table of contents, plain Word without one and renamed HTML in a project output folder. A document-wide or project-wide `output-file` can carry over to an extra writer. Tests cover the appended extension and a rejected destination. Chromium exercised keyboard choice, missing targets, the last successful format and manual fallback. Web Preview used the configured HTML extension. Cancellation ended a live R process before it wrote the completion marker, released the input lock and allowed the next inspection.

**Diagnostics.** A real R failure linked to the matching chunk in the same revision. A stale revision excluded the location. A simulated summary exposed a diagnostic code without the trace or paths. A bare log line, changed input or mismatched file cannot prove a new result.

**Review checks.** Tests interrupted destination discovery and Word verification. An intervening disk edit now prevents launch or withholds the new link. Cancel suppresses a result already in transit. The format menu keeps unavailable extra writers under **Other formats**. A clipped log cannot supply a source target. The [installed output procedure](../tests/m0-desktop.md#installed-output-checks) uses a retained copy of the same journal project as the automatic checks.

## M4 Visual editing

- [x] Use source spans to style headings, lists, emphasis and links. Preserve heading IDs, metadata and code options. Provide a visible Source escape for uncertain syntax.
- [x] Typeset equations locally. Provide exact source access for math, citations and references.
- [x] Edit plain pipe-table cells in place. Preserve alignment, neighboring cells and separators.
- [x] Add **Aa** and the three selection actions. Check undo, paste, protected boundaries, review and input composition.
- [x] Verify the packaged Visual and Source views at sidebar and full width, both themes and Focus. Repeat the automated checks and clean install.
- [ ] In an installed tab, check real Thai input, keyboard routing, tables, source navigation and Focus beside Desktop controls.

**Safety adjustment.** A suggestion can span emphasis or a citation that Visual protects. **Review in Source** reveals the original markup and keeps the proposal pending. Only a second action, **Accept**, applies the change. A plain passage can still be accepted directly in Visual.

**Automated checks · 29 December 2026.** All 127 tests passed (54 core and package, 61 Chromium, seven live and five format tests). Both isolated CLI versions loaded the same editor. A frozen clean build matched the bundles and notices. Node 22.18.0 passed 115 core and Chromium checks and the bundled CLI installation. The bundled app server restored a 302-character draft with a simulated Desktop binding. Quarto and R rendered the [sample](../../tests/fixtures/visual.qmd) to HTML with the expected result of 200.

**Review checks.** The pending proposal keeps its review requirement even when Codex reveals a different chunk. A view switch restores the original position inside YAML or a heading ID until the author moves, edits or shares. Sharing and stopping before the switch leaves typing on the visible side of a heading ID. A slash and other internal punctuation in a citation stay protected. Ambiguous address suffixes stay literal. A closing HTML tag in a comment, inline code, script or equation cannot expose the tested container body for direct Visual editing. An indented closer can be a code example or an actual closing tag. Both interpretations protect the paragraph. The regression cases include an indented example followed by a real indented closer, overlapping ranges and the first ordinary paragraph after the container. A rejected Thai composition in Chromium returned to Source without changing the revision.

**Visual checks.** The approved sample kept a 44 px toolbar and a 26 px footer at widths of 300, 417 and 1,163 CSS px in both themes. Focus recovered 44 px. A long equation scrolls within its own area. Tests kept the exact source across mode changes, folded code, table edits, stale cell dialogs, protected pastes and history replay. The browser input protocol simulated Thai composition. Real keyboard and Desktop checks remain in the [installed editing procedure](../tests/m0-desktop.md#installed-editing-checks).

## M5 Public distribution

- [x] Verify the plugin identity, bundled licenses and exact installed bytes. Check removal of the cache and profile entries in isolated homes.
- [x] Check keyboard operation, accessible names and narrow controls in the packaged editor. Capture synthetic light and dark examples.
- [x] Document public setup, update, first edit, recovery limits and removal. Rebuild and run the automated checks from a clean source tree.
- [x] Check the Git history for private material, generated output and secrets before publication.
- [x] Publish the MIT source, verify the default branch and repeat installation from a public clone.
- [ ] Repeat the [installed editing](../tests/m0-desktop.md#installed-editing-checks) and [output](../tests/m0-desktop.md#installed-output-checks) checks in the public build. Record desktop keyboard routing and assistive technology behavior separately.

**Publication · 29 December 2026.** GitHub reports public visibility, the MIT license and `main` as the default branch. An unauthenticated HTTPS clone of [`75b68a4`](https://github.com/Lightbridge-KS/qmd-desk/commit/75b68a49b11eada7d4f24a71630d168ccd949edb) matched all 87 tracked files. The frozen install reproduced the bundles, notices, license and both README screenshots. Both Codex CLI versions installed and removed the plugin in isolated profiles. All four test suites below passed again from the clone, including real Quarto output, cancellation and preview cleanup. The dependency audit reported no known vulnerabilities.

**First-use check.** In a simulated Desktop host, the README example shared a sentence, applied a suggestion and saved the change. Undo and Save restored the original bytes in both Source and Visual. The Chromium accessibility tree contained distinct math subtrees for two equations with the same edit action.

**Pre-publication checks · 29 December 2026.** All 131 tests passed (56 core and package, 63 Chromium, seven live and five format tests). An isolated frozen install reproduced both bundles and both license files. Node 22.18.0 passed the 119 core and Chromium checks and the bundled CLI install. The cached app server restored the 302-character draft through a simulated file host. The advisory audit and secret scans passed. The history and staged source excluded locally supplied screenshots, scratch work, generated bundles and profile data.

**Packaging.** Version 0.2.0 distinguishes this source build from the 0.1.0 native trial. Both CLI versions installed and removed it in disposable profiles. All seven cached files matched the checkout. The installed server supplied the editor after removal of the relocated source bundle. A separate upgrade test from 0.1.0 also matched all seven files. Uninstall left neither cached editor nor plugin settings. The build includes the MIT license and notices for 35 bundled dependencies.

**Accessibility.** Chromium scanned seven editor states in each theme. Axe reported no violations. Its incomplete rules covered contrast and accessible names. A separate check inspected the accessibility tree and computed colors for the fold gutter, headings, cells and formatting control. The lowest sampled contrast ratio was 5.81 to 1. The check excludes Desktop controls and does not establish VoiceOver behavior. The [test procedure](../tests/m0-desktop.md#accessibility-and-screenshots) records how to repeat the checks.

## Evidence before M0

These observations informed the design on 28 December 2026. The final column records gaps at that time. See [M0 evidence](#m0-installed-file-tab) for subsequent results.

| Scope | Verified | Still open |
| --- | --- | --- |
| Isolated Codex CLI 0.167.0 | Discovered a test package with file and thread entrypoints and read its HTML resource. | Desktop file selection and installed behavior |
| OpenAI MCP Extensions 0.3.0, simulated host | Accepted `.qmd`, rejected `qmd`. Tested Unicode bytes, updates, conditional success, conflict, size limit and draft-only messaging. | Real host ETags, path injection, export and shutdown |
| In-app browser WebMCP | Called context, reveal and propose on the unsaved second copy. Retrying kept one proposal. Changing a number failed. Acceptance, undo and moving the selection invalidated prior targets. | File tab, cross-turn routing and the new value-change permission |
| CodeMirror and Chrome | Ten mode switches preserved sample bytes. Tested 13 widths, table edits, undo, Thai and emoji. A separate state-field trial restored mixed CRLF, LF and CR endings and a BOM after grouped edits and undo/redo. | Real input composition, arbitrary manuscripts and larger files |
| Quarto 1.11.10 with R | Generated HTML, DOCX and PDF. `journal-docx` produced `for-review.docx` with a table of contents. `docx` produced `methods.docx` without one. | Project variants, missing engines and uncertain output |
| Quarto preview | An R counter remained at one after source save and a repeat HTTP request. Stop closed the listener. | Active browser clients and abrupt ownership loss |
| Import rules | Allowed paths passed. The `err` reporter blocked 14 errors in one graph, including type-only and dynamic imports. It blocked eight forbidden imports of Node modules and npm packages in a separate graph. | Run against product source and CI |

## Confirmed contracts

- Desktop owns manuscript writes. The tab owns the live text. Follow [D1 and D2](../structure/01-codebase-blueprint.md#d1-file-ownership).
- The author controls passage sharing, value changes, acceptance and execution. Follow [D3 through D5](../structure/01-codebase-blueprint.md#d3-passage-permission).
- Installation is local. The public repository distributes source under MIT. Follow [D6](../structure/01-codebase-blueprint.md#d6-installable-package).

## Scope changes and remaining Desktop checks

- **29 December 2026** · The scope expanded from M0 to M5 and publication on the personal GitHub account. The first push included six reviewed commits. Publication covers source only. No tag, GitHub release or directory submission was made.
- **Verification boundary** · The public clone checks used disposable profiles. The [installed editing procedure](../tests/m0-desktop.md#installed-editing-checks) covers M1, M2 and M4, including the compact layout, Focus, Thai input, keyboard access, VoiceOver and two-turn sharing. The [installed output procedure](../tests/m0-desktop.md#installed-output-checks) covers M3. Repeat both with 0.2.0 for M5. These checks need a person in Desktop.

## Deferred

- Directory submission, a permanent global sidebar app, collaboration, kernels, publishing manuscripts and project-wide rendering are outside this milestone sequence.
