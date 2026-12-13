# Natural voices, pictures and definitions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Free on-device AI voices (Piper, Kokoro), inline pictures/figures from EPUB and PDF, and press-and-hold word definitions.

**Architecture:** Neural speech runs in a Web Worker (onnxruntime-web, single-threaded WASM) and feeds an `<audio>` element through a speech "backend" interface the existing `Player` drives sentence by sentence. Pictures are referenced from paragraphs (`Paragraph.img`) and loaded lazily from the stored original file. Definitions come from dictionaryapi.dev.

**Tech Stack:** React 19, TypeScript, Vite 8, pdf.js 6, JSZip, Dexie, onnxruntime-web (via kokoro-js's `@huggingface/transformers`), `phonemizer` (espeak-ng WASM), `kokoro-js` 1.2.1.

**Spec:** `docs/superpowers/specs/2026-12-13-voices-images-definitions-design.md`

## Global Constraints

- Free only: no paid APIs, no keys, no accounts.
- Book text never leaves the device for speech; only single looked-up words go to `https://api.dictionaryapi.dev/api/v2/entries/en/<word>`.
- No cross-origin isolation (GitHub Pages): WASM `numThreads = 1`.
- Device voices stay available; any neural load failure falls back to them with a notice.
- Playback rate range stays 0.75×–3×.
- Models: Piper from `https://huggingface.co/rhasspy/piper-voices/resolve/main/en/...` (`.onnx` + `.onnx.json`); Kokoro `onnx-community/Kokoro-82M-v1.0-ONNX`, `dtype: 'q8'`, `device: 'wasm'`.
- ONNX runtime WASM files are served from the app itself (never a CDN), excluded from the PWA precache and runtime-cached.

## Review Focus

- Offline on first AI-voice use → notice + device voice plays (Task 5 test: backend load failure falls back).
- Seeking/skipping rapidly while neural audio is generating → no stale audio plays (Task 5 test: token invalidates late results).
- Image whose file is missing in the EPUB / PDF figure region tiny or full-page → no broken image; tiny/full-page dropped (Task 1, Task 3 tests).
- Long-press on whitespace or punctuation → no card; on a word with trailing punctuation "dog," → looks up "dog" (Task 4 test).
- Old library books → re-processed once on open, position kept when chapter count unchanged (Task 2 test).

---

### Task 1: PDF figure regions

**Files:** Create `src/parse/pdfFigures.ts`; Modify `src/parse/types.ts`, `src/parse/pdf.ts`, `src/core/pdfClean.ts`, `src/core/chapters.ts`; Test `tests/pdfFigures.test.ts`

**Interfaces:**
- Produces: `type Box = [x0: number, y0: number, x1: number, y1: number]` (PDF points, origin bottom-left); `figureBoxes(fnArray: number[], argsArray: unknown[][], pageW: number, pageH: number): Box[]`; `PdfPage.figures?: Box[]`; `PdfPara.kind` gains `'figure'` with `box: Box`; `Paragraph.img?: ImageRef` where `type ImageRef = { kind: 'pdf'; page: number; box: Box } | { kind: 'epub'; href: string }` (in `src/core/types.ts`).

- [ ] Test `figureBoxes`: an image painted under `transform(200,0,0,100,50,300)` → `[[50,300,250,400]]`; two overlapping path boxes merge into one; a box < 3% of page area dropped; a box ≥ 90% of page area dropped; `save/restore` restores the matrix.
- [ ] Implement: walk ops tracking CTM (`save`, `restore`, `transform`, `paintFormXObjectBegin/End` with its matrix), collect boxes from `paintImageXObject`, `paintInlineImageXObject`, `paintImageMaskXObject` (unit square) and `constructPath` (`args[2]` minMax transformed by the CTM; ignore boxes thinner than 2pt in either direction, which are rules and underlines), merge boxes within 6pt of each other repeatedly, filter by area.
- [ ] In `parsePdf`, call `page.getOperatorList()` per page and store `figures`. In `cleanPdf`, insert one `figure` para per box at its y among the page's paras (top to bottom). In `pdfChapters`, map to `makeParagraph('image', '', undefined, { img: { kind: 'pdf', page, box } })`; `makeParagraph('image', '')` yields sentence `"Figure."` when `img` is set.
- [ ] Test (pdf-lib fixture): a page with text + a drawn rectangle 200×150 → content has an image paragraph with `img.kind === 'pdf'` between the surrounding paragraphs.
- [ ] `npm test`, commit.

### Task 2: EPUB image paths and re-processing old books

**Files:** Modify `src/parse/types.ts` (`Block.src?: string`), `src/parse/xhtml.ts`, `src/parse/epub.ts`, `src/core/chapters.ts`, `src/core/types.ts` (`BookContent.version?: number`, `CONTENT_VERSION = 2`), `src/ui/Reader.tsx`; Test `tests/epub.test.ts`, `tests/storage.test.ts`

- [ ] Test: EPUB fixture with `<img src="../images/a.png" alt="A chart">` in `text/ch1.xhtml` → paragraph `img = { kind: 'epub', href: 'images/a.png' }`, sentence `"Image: A chart."`; `<svg><image xlink:href=…>` resolved the same way.
- [ ] Implement: xhtml records raw `src`/`href`/`xlink:href`; epub resolves against the doc's directory with `resolvePath`; chapters copy it to `img`. `buildContent` sets `version: CONTENT_VERSION`.
- [ ] Test: `saveParsed` then reprocess keeps `position` when chapter count is unchanged (existing behaviour, pinned).
- [ ] Reader: when an opened book's content `version !== CONTENT_VERSION` and the original is stored, call `reprocessBook` once before rendering (show "Updating book…").
- [ ] `npm test`, commit.

### Task 3: Showing pictures

**Files:** Create `src/library/images.ts`, `src/ui/Figure.tsx`, `src/ui/Lightbox.tsx`; Modify `src/ui/ReadingView.tsx`, `src/styles.css`; Test `tests/images.test.ts`

**Interfaces:** `loadImage(bookId: string, ref: ImageRef, scale?: number): Promise<string | undefined>` (object URL, cached per book+ref; `undefined` when missing).

- [ ] Test: EPUB ref to an existing zip file → returns a URL; missing file → `undefined` (no throw).
- [ ] Implement: EPUB via JSZip on the stored original (zip opened once per book, cached); PDF via pdf.js `page.render` of the box at scale 2 into a canvas → blob.
- [ ] `Figure` renders lazily (IntersectionObserver), shows alt/"Figure" caption, a placeholder while loading, nothing if missing; tap opens `Lightbox` (full screen, fit ↔ 2.5× zoom on tap, scrollable, close button and Escape). Image paragraphs render even when they have no sentences. Clicking a figure must not seek playback.
- [ ] Browser check (Playwright) with a sample PDF containing a chart and an EPUB with an image; commit.

### Task 4: Definitions

**Files:** Create `src/dictionary/lookup.ts`, `src/ui/DefinitionCard.tsx`; Modify `src/ui/ReadingView.tsx`, `src/styles.css`; Test `tests/lookup.test.ts`

**Interfaces:** `cleanWord(raw: string): string | undefined`; `candidates(word: string): string[]`; `lookup(word: string, fetcher?: typeof fetch): Promise<Definition | null>`; `interface Definition { word: string; phonetic?: string; audio?: string; meanings: { partOfSpeech: string; definitions: string[] }[] }`.

- [ ] Tests: `cleanWord('“Dog,”') === 'dog'`, `cleanWord('—') === undefined`, `cleanWord("don't") === "don't"`; `candidates('running')` includes `'running','run','runn'`-style stems ending with `'run'`; `lookup` with a fake fetcher returning 404 for `cats` and data for `cat` → word `'cat'`; at most 3 definitions per part of speech; total failure → `null`; results cached.
- [ ] Implement; word at point via `document.caretPositionFromPoint ?? caretRangeFromPoint`, expanded to word boundaries with `Intl.Segmenter('en', {granularity:'word'})`.
- [ ] ReadingView: long-press (450 ms, < 10 px movement) or `dblclick` opens the card; the following click is suppressed so playback doesn't seek; `-webkit-touch-callout: none` + `user-select` on reading text so iOS doesn't open its own menu. Card: word, phonetic, ▶ pronunciation, meanings, "Look up on Wiktionary" link (`https://en.wiktionary.org/wiki/<word>`), loading and "not found / offline" states, closes on outside tap or Escape.
- [ ] `npm test`, browser check, commit.

### Task 5: Neural voices

**Files:** Create `src/tts/piper.ts`, `src/tts/voices.ts`, `src/tts/worker.ts`, `src/tts/neural.ts`, `src/player/backends.ts`; Modify `src/player/Player.ts`, `src/prefs.ts`, `src/ui/Settings.tsx`, `src/ui/Reader.tsx`, `src/ui/PlayerBar.tsx`, `vite.config.ts`, `package.json`; Test `tests/piper.test.ts`, `tests/player.test.ts`

**Interfaces:**
- `phonemeIds(phonemes: string, map: Record<string, number[]>): number[]` — `^` ids, then each code point's ids followed by `_` ids (unknown code points skipped), then `$` ids.
- `VOICES: NeuralVoice[]`, `interface NeuralVoice { id: string; engine: 'piper' | 'kokoro'; name: string; accent: 'US' | 'UK'; gender: 'F' | 'M'; sizeMB: number; url?: string }` — Piper: lessac (US F), amy (US F), ryan (US M), joe (US M), alba (UK F), northern_english_male (UK M), all `medium`; Kokoro (one shared ~90 MB model): af_heart, af_bella, am_michael, am_fenrir, bf_emma, bm_george.
- Worker messages: in `{type:'load', voice}` / `{type:'speak', id, text, voice}`; out `{type:'progress', loaded, total}` / `{type:'ready'}` / `{type:'audio', id, wav: ArrayBuffer}` / `{type:'error', id?, message}`.
- `interface SpeechBackend { speak(text: string, rate: number, next: string[]): Promise<'ended' | 'cancelled'>; pause(): void; resume(): boolean; cancel(): void; }` — `DeviceBackend` (current speechSynthesis logic moved out of `Player`), `NeuralBackend` (prefetches `next` up to 4 sentences, LRU of 12 clips, `preservesPitch` playback rate).
- `Prefs.voiceType: 'device' | 'piper' | 'kokoro'` (default `'device'`), `Prefs.neuralVoice?: string`.

- [ ] Test `phonemeIds` with a tiny map: `'ab'` → `[^,a,_,b,_,$]` ids.
- [ ] Test (fake backend): `Player` advances on `'ended'`, ignores results after seek (token), pause/resume keeps position; backend failure → falls back to `DeviceBackend` and sets `state.notice`.
- [ ] Implement worker: Piper = fetch `.onnx`/`.onnx.json` with progress into Cache Storage `voices-v1`, `phonemize(text,'en-us')`, `InferenceSession.run` with `scales [noise_scale, length_scale, noise_w]`, float32 → 16-bit WAV; Kokoro = `KokoroTTS.from_pretrained(..., { progress_callback })`, `generate(text, { voice })`. Set `env.backends.onnx.wasm.wasmPaths` to the app's bundled `ort-wasm-simd-threaded.jsep.{mjs,wasm}` and `numThreads = 1`. Track real-time factor; when it exceeds `1 / rate` for 3 sentences in a row, post `{type:'slow'}` → notice "This voice can't keep up on this device at this speed. Try the Natural voice or a lower speed."
- [ ] Settings: Voice type radio, speaker list for the chosen engine, Preview, download progress bar with size, "Remove downloaded voices" (clears `voices-v1` and transformers cache), tip about Apple Premium voices for Device voices.
- [ ] PlayerBar shows "Preparing voice…" while waiting for the first clip.
- [ ] Copy ORT wasm into the build (vite plugin `copy` of `node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.*` to `ort/`); PWA `globIgnores: ['ort/**']` + runtime CacheFirst for `/ort/` and huggingface.co.
- [ ] Browser check: choose Natural voice → model downloads → audio plays and highlight advances; switch back to Device. Commit.

### Task 6: Docs, review, ship

- [ ] README: voices, pictures, definitions; known limits (Kokoro speed, screen lock).
- [ ] Run `code-review` and `simplify` skills over the branch including the earlier text-import commit; fix findings.
- [ ] `npm test`, `npm run build`, push to `main`, watch the Pages deploy.
