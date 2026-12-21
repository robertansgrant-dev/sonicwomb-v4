# Claude Code Brief: Local Track Identifier Script (Pyzam)

## Goal

Create a standalone Python script `tools/identify.py` that identifies tracks in a DJ mix MP3 using Pyzam (free, Shazam-backed) and outputs a plain-text tracklist that can be pasted directly into the Sonicwomb admin panel's tracklist paste box.

**No website changes. No server changes. This is a local-only tool.**

## Context

- The Sonicwomb admin panel has a tracklist paste box that accepts lines in the format `01. Artist - Track` (one track per line). See `client/src/utils/tracklist.ts` → `parseTracklist()` for the exact accepted formats.
- The vast majority of tracks in the mixes are commercial releases, so Shazam recognition accuracy should be high.
- Unrecognised tracks should be output as blank artist (e.g. `07. Unknown` or just the title if known) so Robbie can fill them in manually later.

## Prerequisites (document in script output / README)

1. Python 3.9+ installed
2. ffmpeg on PATH (on Windows: `winget install ffmpeg` or download from ffmpeg.org and add to PATH)
3. `pip install pyzam`

## Deliverable

### `tools/identify.py`

A single-file Python script. Behaviour:

1. **Input:** takes the path to an audio file as a CLI argument, or prompts for it if none given. Accepts mp3, m4a, wav, flac, ogg (anything ffmpeg can read).
2. **Runs Pyzam** in mixtape mode against the file. Pyzam's `--mixtape` option samples the audio every few seconds and writes results to a CSV.
3. **Parses the Pyzam CSV output** and reformats it into the paste-box format:
   ```
   01. Artist - Track
   02. Artist - Track
   03. Unknown
   ```
4. **Deduplicates consecutive identical tracks** (the same track recognised across multiple sample windows should appear once).
5. **Writes the result** to `<inputfilename>_tracklist.txt` next to the input file, and prints the same content to stdout.
6. **Handles failures gracefully:**
   - ffmpeg not on PATH → clear error message with install instructions
   - pyzam not installed → clear error message with `pip install pyzam`
   - No tracks recognised → tell the user and still write an empty file with a note

### Important: verify Pyzam's actual CSV format

Do not guess Pyzam's CSV column layout. After installing pyzam, run it once against a short test audio file and inspect the actual CSV output, then write the parsing code to match. Pyzam's CSV typically includes columns like timestamp, artist, track, and possibly confidence — adapt the script to whatever the installed version actually produces.

### `tools/README.md`

Short usage notes:
- One-time setup: `pip install pyzam`, ensure ffmpeg is on PATH
- Usage: `python tools/identify.py path\to\mix.mp3`
- Output: `mix_tracklist.txt` — open it, copy the contents, paste into the admin panel's tracklist paste box
- Review the output before pasting: Shazam can misidentify versions/remixes; fix anything wrong in the paste box before saving

## Constraints

- Do NOT modify any files in `client/` or `server/`
- Do NOT add any dependencies to `package.json` or any server config
- The script must work on Windows (paths, encoding — write output as UTF-8)
- Keep it a single file; no package structure, no venv required beyond the pyzam install
- Add `tools/` to `.gitignore` only if the generated `*_tracklist.txt` files shouldn't be committed — ask Robbie rather than assuming

## Acceptance criteria

1. `python tools/identify.py somefile.mp3` produces `somefile_tracklist.txt` with numbered `Artist - Track` lines
2. The output pastes cleanly into the admin tracklist paste box (verify against `parseTracklist()` in `client/src/utils/tracklist.ts`)
3. Unrecognised segments appear as blank/Unknown rows rather than being silently dropped
4. Clear error messages for missing ffmpeg / missing pyzam