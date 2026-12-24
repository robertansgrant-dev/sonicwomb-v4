# Relative Tracks

Find tracks that go with the ones you play, from Deezer and from your own collection, with BPM, key (Camelot), energy (1–10) and a rough chord loop for each.
Runs on your PC and opens in your browser. Free: no accounts or keys.

## Start it

Double-click **Relative Tracks** on the desktop. A small window opens (keep it open while you use the app; close it to stop) and the page opens in your browser at <http://localhost:8765/>.

No shortcut yet? Make it once:

```powershell
powershell -ExecutionPolicy Bypass -File tools\relative-tracks\make-shortcut.ps1
```

Or run it from a terminal: `python tools/relative-tracks/relative_tracks.py`

Needs Python 3.9+, `numpy` (`pip install numpy`) and ffmpeg (`winget install ffmpeg`), all already on Robbie's PC for Identify tracks.

## Using it

- **One track:** type `Artist - Title` (or just some words) and press Enter. If it picked the wrong version, click one under **Not this one?**
- **A whole tracklist:** paste it (Identify tracks output works as it is) and press **Find**. Tracks that go with several of yours are listed first, with which ones they go with.
- **▶** plays Deezer's 30-second preview. **Dig ▸** shows what goes with that track instead (the trail at the top takes you back).
- **♡ Want** adds a track to the want list (bottom right); **Copy list** copies it as `Artist - Title` lines. The list is kept in this browser.
- **Compare with** (tracklists) picks which of your tracks the mix verdicts are against; it starts on the last one, the one you'd mix out of.

## My collection

The **My collection** tab analyses your own music folder (set to `Z:\__DJ Library`; change it in the box and press **Analyse**). Each file is analysed once (3 minutes from a quarter of the way in, about 1.5 s per track, three at a time: ~45 min for 3,400 tracks) and remembered in `collection.json`; pressing Analyse later only does new or changed files. Files over 20 minutes are marked as whole mixes and left out of suggestions.

- **Match ▸** on any track shows what in your collection goes next: in key and within 8% tempo, best first. **Energy within ±1** keeps to one step up or down.
- Searching a track in **Discover** also shows the best matches from your collection above Deezer's suggestions.
- **More on Deezer ▸** finds tracks like it that you don't have yet.
- The filter box matches artist, title, album, genre, key (`8A`, `Am`) or BPM (`124`).
- ▶ plays the whole file, with a progress bar you can drag.

## What the labels mean

- **BPM:** Deezer's figure (measured on the full track) where it has one, otherwise worked out from the preview. Halved / doubled into 85–175. When Deezer and the preview disagree, both are shown, e.g. `126 BPM (or 95)` — common with swung or triplet grooves, where either can be right.
- **Key:** Camelot code and key name. For your own files the key in the file's tag is used (rekordbox / Mixed In Key analyse the whole track; hover to see "from the tag"). Otherwise it's worked out from the audio, and that's only a rough guide: compared with the tags on 97 of your tracks it was exactly the same 38% of the time and the same or compatible 67%. Use **🎹 Key** (a soft chord in that key) to check by ear. *(unsure)* means the match was weak.
- **Energy E1–E10:** how driving a track is — 1 no beat, 2–4 chillout, 5 deep, 6 house/techno, 7 peak time, 8–9 anthems. Worked out from loudness, tempo, brightness and kick punch, tuned on 24 tracks with agreed levels; within one level of the expected value about 80% of the time. Move about one step at a time.
- **Chords (rough):** one chord per bar, matched to major/minor triads. Good on melodic tracks; dance tracks often show one chord.
- **Progress bar:** the playing track's panel shows a bar you can drag to jump through it.
- **mixes easily:** compatible key (same Camelot number, ±1, or A↔B) and within 3% tempo (half/double time counts).
  **in key · nudge tempo:** compatible key, within 8%. **key clash:** keys clash, whatever the tempo.

## Where suggestions come from

Deezer's free public API: the track's **artist radio** plus the **top tracks of related artists**. (Shazam's related-tracks list would have been nicer, but it now needs Apple's authorisation.) Deezer allows about 50 requests per 5 seconds; the app paces itself and waits if it gets close.

Analysis results are saved in `cache.json` next to the script, so each track is only analysed once (delete the file to start again).

## Cloud tab (3D)

Your analysed collection as a 3D cloud: key round the circle (Camelot order), BPM out from the centre, energy up
(and colour). Drag to spin, scroll to zoom, right-drag to move, click a dot to select it (cyan lines to tracks that
mix easily, amber to ones needing a tempo nudge), double-click to play. Whole mixes are left out.

`cloud.js` is built from the website's code (`client/src/utils/trackCloud.ts`, the same cloud as sonicwomb.com/cloud):
after changing that file, run `npm run build:cloud` in `client/`.

## Where BPM, key, genre and stars come from

- **BPM and key:** rekordbox's own analysis first (read from a copy of its library, so rekordbox can stay open),
  then the file's tag, then the app's own measurement. A small letter shows which: **R** rekordbox, **T** tag,
  **M** measured; hover it to see every reading. Needs `pip install pyrekordbox`; without it the app uses tags and
  its own measurements.
- **Stars:** your rekordbox ratings, with a Stars filter in My collection and Cloud.
- **Genres:** from the file's tag, split where a tag lists several (`IDM;Downtempo;Trip-Hop`). Files with no genre
  tag are looked up once on Deezer in the background (marked **D**); results are kept in `deezer_genres.json`.
- **Energy:** always the app's own (rekordbox doesn't have one).

## Want lists

Several named want lists, one per set you're building: pick one in the ♥ tab and ☆ Want anywhere adds to it.
They're kept in `wantlists.json` beside the app (not in the browser), so unfinished lists are there next time.
