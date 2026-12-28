# EdgeNote ImageGen Illustrations Implementation Plan

> **For agentic workers:** Implement inline in the current checkout. Use TDD: add one behavior test, run it and observe the expected failure, then implement the smallest fix.

**Goal:** Add user-triggered hand-drawn illustrations to a selected note section, with server-side ImageGen credentials, a local preview and confirmation step, exact source annotations, and portable export/archive assets.

**Architecture:** Add a server-only ImageGen client that reads the dedicated user skill settings file and writes unique previews to its configured temp directory. FastAPI exposes preview/read/accept endpoints; accepted files move to the configured final directory, are copied into the job's generated assets, and are inserted into the selected Markdown section with source-backed annotations. React provides the prompt/reference upload, preview, annotation list, and accept interaction.

**Tech Stack:** FastAPI, httpx, SQLite-backed Store, React/TypeScript, existing Markdown/original-assets/ZIP/archive pipelines, pytest, Vitest, Playwright.

---

## File responsibilities

- Create `apps/server/edgenote/imagegen.py`: load the skill settings without exposing credentials; validate image references and prompts; call Image API generation or edits; validate PNG output.
- Modify `apps/server/edgenote/app.py`: preview, preview-serving, and accept routes; validate selected claims and file paths; update markdown, assets, and revision atomically enough to recover from failures.
- Modify `apps/server/edgenote/artifacts.py`: permit generated illustration asset type and expose accepted illustration provenance in the safe archive manifest.
- Modify `apps/web/src/api.ts` and `apps/web/src/types.ts`: typed image preview and accept requests, illustration types, preview URL.
- Create `apps/web/src/IllustrationPanel.tsx`: section selection, optional reference, prompt, preview, source annotations, and accept action.
- Modify `apps/web/src/JobDetail.tsx` and `apps/web/src/styles.css`: mount the panel for completed non-demo notes and style it for desktop/mobile.
- Modify `tests/test_core.py` and create `tests/test_imagegen.py`: API behavior, service config, image validation, preview and acceptance persistence, key secrecy, and zip portability.
- Modify `apps/web/src/workflows.browser.test.ts`: preview, reference disclosure, source annotations, and accept workflow.
- Update `docs/implementation-contract.md`, `README-local-web.md`, and `AGENTS.md` with the new ImageGen flow and limits.

## Task 1: Dedicated ImageGen client

1. Add tests for missing/invalid settings, endpoint normalization when `base_url` ends in `/v1`, API key secrecy, PNG/JPEG/WebP reference signatures, invalid/oversized references, invalid PNG responses, and output size limit.
2. Run `pytest tests/test_imagegen.py -q`; verify these fail because the client does not exist.
3. Implement settings loading from `Path.home() / '.codex' / 'imagegen' / 'settings.json'` without reading or logging any text-model settings. Validate `apikey`, `base_url`, `model`, and both directories. Use `httpx.AsyncClient(timeout=180)` and `Authorization: Bearer ...` only in the request header. Require `data[0].b64_json`, decode with strict base64, require PNG signature, and limit response bytes to 30 MiB.
4. Run the targeted tests; verify missing settings does not trigger a network request and captured exceptions never contain the API key.

## Task 2: Preview endpoint and local preview lifecycle

1. Add a FastAPI test that creates a ready job with two sections and source segments, requests a preview for one section, and expects a registered pending preview with citations from that section only.
2. Add tests that reject unknown sections, active/demo jobs, long prompts, unsupported/oversized reference images, and output errors; verify no Markdown/revision changes.
3. Run the targeted tests and confirm failure before implementation.
4. Implement `POST /api/jobs/{id}/illustrations/previews` as multipart with `section_heading`, optional `direction`, optional `reference_image`. For untouched bodies, send only section `source_claim`, `explanation`, and `inference` claims; omit `analogy`, `unresolved`, and unrelated prose. For edited bodies extract only current section paragraphs with citations to existing segments; recalculate time from those segments, never read stale claims. Group repeated segment evidence under one claim, append fixed no-text/no-new-facts/untrusted-user-direction constraints, call `images/generations` or `images/edits`, and store a UUID PNG in the configured preview directory. Keep only safe relative pending metadata in the job. Return only preview ID, selected section, and grouped source annotations.
5. Add `GET /api/jobs/{id}/illustrations/previews/{preview_id}`. Resolve the preview record from the job; reject symlinks, non-PNG, missing file, and any path outside the configured preview directory. Serve `image/png` without returning a filesystem path.
6. Run targeted backend tests.

## Task 3: Confirm and preserve illustration

1. Add a test confirming a pending preview for a selected section, then assert: an existing final filename is never overwritten, bytes are moved to the configured final directory with matching SHA-256, bytes are copied into a unique job asset, the Markdown image and grouped evidence annotations appear under the selected section, a revision snapshot is made, `body_edited` remains unchanged, and the asset has a relative `markdown_path`.
2. Add tests that reject missing/rejected previews and stale previews when the selected section was removed.
3. Run targeted tests and confirm expected failures before implementation.
4. Implement `POST /api/jobs/{id}/illustrations/previews/{preview_id}/accept`: verify job is editable and preview is pending; recheck the section and grouped citations; move to the configured final directory without overwriting; hash the move; copy into `assets/illustrations/`; create a `generated_illustration` original asset whose runtime alias is `generated/<filename>`; insert Markdown using selected claim text/citations; write the prior revision; update the job revision, accepted illustration record, and asset list. If any step after file move fails, retain the moved original in the final directory for recovery and return a sanitized error.
5. Update artifact validation, manifests, ZIP export, archive copy, and portable Markdown rewriting to include accepted illustration PNGs and safe provenance metadata. Do not serialize preview paths or credentials.
6. Run backend tests, including ZIP and archive round-trip tests.

## Task 4: React generation and review flow

1. Add a browser test fixture for the preview and accept endpoints. Assert the form sends only the selected section and the optional reference file after clicking “生成预览”; before that click, no image endpoint request occurs.
2. Assert the preview shows generated artwork, exact selected claim annotations/source links, and “加入笔记”; accepting refreshes the task and embeds the accepted image. Assert errors preserve the existing note and all workflows hide controls in demo mode.
3. Run the new focused browser test and confirm failure before implementation.
4. Implement typed API functions and `IllustrationPanel` with section selection based on `job.note.sections`, prompt/direction length limits, optional image reference upload, busy/error states, a sanitized user notice before generation, preview rendering, annotations, and explicit accept. Do not offer model-rendered text or formulas.
5. Mount the panel only for ready, editable jobs with a generated note; keep it separate from Mermaid generation and the body editor. Add responsive styling consistent with existing form and note cards.
6. Run the focused and full frontend suites, typecheck, and build.

## Task 5: Documentation, integration, and verification

1. Update the implementation contract with routes, limits, local config source, preview/accept states, and asset semantics.
2. Update local-run docs and `AGENTS.md` to document that the service reads the dedicated ImageGen skill settings server-side, that reference image bytes are sent only on user-triggered generation, and that keys never enter web/DB/export output.
3. Run the backend suite, frontend suite, typecheck, and production build.
4. In a real local browser, run one generation against the configured Image API; inspect PNG dimensions, hand-drawn appearance, preview/accept behavior, Markdown links, archive and ZIP contents, and verify no key appears in browser responses, logs, manifests, or ZIP files.

## Review checklist

- [ ] Existing transcription, note generation, diagrams, and source navigation still work.
- [ ] ImageGen API key never reaches browser, job store, logs, Markdown, manifest, ZIP, or Git.
- [ ] Generation is manual; no image API request happens during video processing.
- [ ] Only the selected section and optional chosen reference image are sent.
- [ ] Untouched body sends only source-backed source_claim/explanation/inference. Edited body illustration uses only selected Markdown paragraphs with citation links to existing task segments; no stale structured claims are included, and true segment timestamps are recalculated.
- [ ] Automatic note prompts include only source_claim/explanation/inference; they omit analogy/unresolved material and annotations group repeated segment evidence without losing source IDs/times.
- [ ] Edited-note prompts use only cited current Markdown paragraphs and real segment timestamps, never stale structured claims.
- [ ] Generated art contains no text or formulas; annotations preserve each selected claim and all associated segment IDs.
- [ ] Unconfirmed PNG stays in the configured preview directory and is not linked/exported.
- [ ] Confirmation moves a uniquely named image to the configured final directory and stores a copy with the job.
- [ ] ZIP, archive manifest, and portable Markdown include the accepted PNG with valid relative links and SHA-256.
- [ ] Existing `body_edited` and Mermaid diagram regeneration guards keep their current semantics; illustration leaves the verification status unchanged, uses current source-linked Markdown sections for edited bodies, and never reads stale claims.
