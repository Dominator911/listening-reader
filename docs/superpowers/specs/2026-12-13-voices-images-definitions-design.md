# Natural voices, pictures and definitions — design

## Intent

The owner listens to books on an iPhone (home-screen app) and sometimes on a laptop. Three
complaints: the device voices sound robotic; pictures, graphs and charts are missing, which makes
technical books hard to follow; and there's no way to look up a word without leaving the app.
Everything must stay **free**: no paid APIs, no accounts.

## Goals

1. Free AI voices that sound clearly more natural than the device voices, playing live on a phone.
2. Pictures from EPUBs and images and charts from PDFs show in the text where they belong, and
   can be opened full screen.
3. Press and hold a word (double-click on desktop) to see its definition, while audio keeps playing.

## Non-goals

- Paid or account-based voices (OpenAI, ElevenLabs, Azure).
- Describing charts aloud (no image understanding); a figure is announced, not explained.
- Offline definitions (needs a bundled dictionary; online is fine for now).
- A persistent store of generated audio or a "prepare whole book" export.

## Anti-goals

- The app must never become unusable on a slow device: the device voices stay available, and
  playback falls back to them if the AI voice can't load.
- The book's text never leaves the device for speech. (Definition lookups send only the single
  word to a public dictionary.)

## Constraints and measurements (this session)

- Hosting is GitHub Pages: no custom headers, so no cross-origin isolation and therefore
  **single-threaded** WebAssembly in the browser.
- Measured in headless Chromium on a 4-core cloud machine, single-threaded WASM, real-time
  factor (generation time ÷ audio length; must be < 1/playback-rate to play live):
  - Kokoro 82M (q8, ~90 MB): **2.5** (1.7 with threads). Too slow to play live here.
  - Piper `lessac` medium (~63 MB): **0.25**. Plays live up to ~3×.
  - Piper `lessac` high (~114 MB): 1.9. Too slow.
- A recent iPhone's cores are faster than this machine; Kokoro may or may not keep up there.
  Untested on a real phone.
- Model files come from huggingface.co (free, public); the dictionary from dictionaryapi.dev (free).

## Approaches considered

**Voice**
- A. Paid cloud TTS (best quality, enables screen-off): rejected, owner wants free.
- B. Kokoro only, on device: best free quality, but measured too slow to play live on modest
  hardware.
- C. **Piper (fast) + Kokoro (best quality, opt-in), on device, with the device voices kept.**
  Chosen: Piper works everywhere; Kokoro is there for devices fast enough; the app measures speed
  and tells you if a voice can't keep up.
- D. Just tell the owner to download Apple's Premium voices: free and zero work but still the
  "robotic" family they dislike. Mentioned in the UI as a tip, not the solution.

**PDF figures**
- A. Render whole pages that contain graphics: simple but shows a lot of text twice.
- B. **Find image and vector-drawing regions on each page from pdf.js's drawing commands, and
  render just that region on demand.** Chosen: shows the chart, not the page.

**Definitions**: one sensible way — a free online dictionary with a simple card. Wiktionary link as
fallback.

## Design

### Voices
- Settings → Voice gets a **Voice type**: *Device voices* (current), *Natural (Piper)*,
  *Best quality (Kokoro)*; then a speaker list for the chosen type and a **Preview** button.
- First use of a type downloads its model once, with a progress bar and size; it's cached by the
  browser and works offline afterwards. A "Remove downloaded voices" button frees the space.
- Speech is generated in a Web Worker, one sentence at a time, a few sentences ahead of what's
  playing, and played through an `<audio>` element. Speed uses `playbackRate` with pitch preserved
  (0.75×–3× as today). Pause is a true pause.
- If the next sentence isn't ready, the player shows "Preparing voice…" and waits. If the voice
  keeps falling behind, a notice suggests the Natural voice or a lower speed.
- If the model can't load (offline first time, error), playback falls back to the device voice
  with a notice.
- Highlighting, skipping, chapters, sleep timer and position saving work exactly as now.

### Pictures
- EPUB: image blocks keep the image's path inside the book. PDF: each page's image and drawing
  regions (bounding boxes, small ones and full-page backgrounds dropped, overlapping ones merged)
  become figure paragraphs placed by their position among the page's text.
- The reader shows each picture inline, loaded on demand from the stored original file (EPUB:
  from the zip; PDF: that page region rendered with pdf.js). Tap opens a full-screen viewer
  (fit / zoom, close).
- Speech: pictures with alt text say "Image: …" as now; PDF figures say "Figure." Both obey the
  existing "mention or skip tables and images" setting.
- Books imported before this change are re-processed automatically once when opened (the stored
  original is used), so their pictures appear.

### Definitions
- Press and hold a word in the reader (≈450 ms, without moving) or double-click it: a card
  appears near the bottom with the word, pronunciation (with a play button when audio exists),
  and up to three meanings per part of speech. Audio keeps playing. Close by tapping outside.
- If the word isn't found, simple endings (-s, -es, -ed, -ing, -ly) are tried; then the card
  offers "Look up on Wiktionary".
- Holding a word does not also jump playback to that sentence (the tap-to-seek click is
  suppressed after a hold).

## Left to the builder
- Exact speaker lists, model file locations, worker message format, caching details.
- How figure regions are extracted from the pdf.js operator list in this version.
- Styling details consistent with the existing look.
