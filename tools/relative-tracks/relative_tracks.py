"""
Relative Tracks: find tracks that go with the ones you play, with BPM, key and chords.

Runs a small server on this PC and opens the page in your browser:
    python tools/relative-tracks/relative_tracks.py
or double-click the "Relative Tracks" desktop shortcut (make it with make-shortcut.ps1).

Suggestions come from Deezer's free public API (artist radio + related artists; no account
needed). Shazam's own related-tracks list now needs Apple's authorisation, so it can't be used.
BPM, key and chords are worked out here from each track's 30 s preview clip; where Deezer
knows a track's BPM (measured on the full track) that is used instead.
Needs: Python 3.9+, numpy, ffmpeg on PATH. See README.md.
"""

import asyncio
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

PORT = int(os.environ.get("RT_PORT", 8765))  # RT_PORT / RT_PROFILE: for running a test copy beside the real one
HERE = Path(__file__).resolve().parent
CACHE_FILE = HERE / "cache.json"  # analysis results, so each track is only analysed once
DEEZER = "https://api.deezer.com"
RATE = 22050  # samples per second the previews are decoded at


def stop_with_message(message: str) -> None:
    """Shows a problem and quits; in a message box, since the shortcut runs without a console window."""
    if sys.stdout is None or not sys.stdout.isatty():
        try:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, "Relative Tracks", 0x10)
        except Exception:
            pass
    else:
        print(message, file=sys.stderr)
        input("Press Enter to close...")
    sys.exit(1)


# Under pythonw there's no console: anything printed goes to a log file next to this script
if sys.stdout is None:
    sys.stdout = sys.stderr = open(Path(__file__).resolve().parent / "relative-tracks.log", "a", encoding="utf-8", buffering=1)

# One maths thread per process: the scan runs many processes at once, and numpy's own threads would
# otherwise all fight over the same cores
# The app runs without a console (pythonw), so every ffmpeg / ffprobe / tasklist it starts would get its own
# console window, popping up and taking the focus (several a second while analysing). Start them all hidden.
# (Scan workers import this module too, so it covers theirs.)
if os.name == "nt":
    _popen_init = subprocess.Popen.__init__

    def _hidden_popen_init(self, *args, **kwargs):
        kwargs["creationflags"] = kwargs.get("creationflags", 0) | 0x08000000  # CREATE_NO_WINDOW
        _popen_init(self, *args, **kwargs)

    subprocess.Popen.__init__ = _hidden_popen_init

for _v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(_v, "1")

try:
    import numpy as np
except ImportError:
    stop_with_message("numpy is missing. Install it with:   pip install numpy")


# ---------------------------------------------------------------- Deezer

deezer_lock = threading.Lock()
last_deezer = [0.0]


def deezer(path: str, **params):
    """Deezer allows about 50 requests per 5 seconds: space them out, and wait and retry when over."""
    url = f"{DEEZER}/{path}" + (f"?{urllib.parse.urlencode(params)}" if params else "")
    request = urllib.request.Request(url, headers={"User-Agent": "relative-tracks"})
    for attempt in range(6):
        with deezer_lock:
            wait = last_deezer[0] + 0.12 - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            last_deezer[0] = time.monotonic()
        with urllib.request.urlopen(request, timeout=20) as response:
            data = json.load(response)
        error = data.get("error") if isinstance(data, dict) else None
        if not error:
            return data
        if "quota" in str(error.get("message", "")).lower() and attempt < 5:
            time.sleep(2 + attempt * 2)
            continue
        raise RuntimeError(f"Deezer: {error.get('message', error)}")


def track_info(t) -> dict:
    """The parts of a Deezer track the page needs."""
    return {
        "id": t["id"],
        "artist": t["artist"]["name"],
        "artist_id": t["artist"]["id"],
        "title": t["title"],
        "cover": (t.get("album") or {}).get("cover_medium") or "",
        "album": (t.get("album") or {}).get("title") or "",
        "preview": t.get("preview") or "",
        "link": t.get("link") or f"https://www.deezer.com/track/{t['id']}",
    }


def search(query: str, limit: int = 8):
    return [track_info(t) for t in deezer("search", q=query, limit=limit).get("data", [])]


def suggestions(seed: dict, limit: int = 30):
    """Tracks that go with seed: Deezer's artist radio, then top tracks of related artists."""
    found, seen = [], {seed["id"]}
    seen_titles = {(seed["artist"].lower(), seed["title"].lower())}

    def add(t):
        info = track_info(t)
        name = (info["artist"].lower(), info["title"].lower())
        if info["id"] in seen or name in seen_titles:
            return
        seen.add(info["id"])
        seen_titles.add(name)
        found.append(info)

    for t in deezer(f"artist/{seed['artist_id']}/radio", limit=25).get("data", []):
        add(t)
    # Mostly other artists: the radio leans on the seed's own artist
    for artist in deezer(f"artist/{seed['artist_id']}/related", limit=10).get("data", []):
        for t in deezer(f"artist/{artist['id']}/top", limit=2).get("data", []):
            add(t)
    others = [t for t in found if t["artist_id"] != seed["artist_id"]]
    same = [t for t in found if t["artist_id"] == seed["artist_id"]]
    return (others + same[:5])[:limit]


def mix_suggestions(lines):
    """For a whole tracklist: find each track, then rank suggestions by how many tracks they relate to."""
    seeds, missing, votes = [], [], {}
    for line in lines:
        hits = search(line, limit=1)
        if not hits:
            missing.append(line)
            continue
        seed = hits[0]
        if any(s["id"] == seed["id"] for s in seeds):
            continue
        seeds.append(seed)
        for t in suggestions(seed, limit=40):
            entry = votes.setdefault(t["id"], {**t, "related_to": []})
            entry["related_to"].append(f"{seed['artist']} - {seed['title']}")
    seed_ids = {s["id"] for s in seeds}
    ranked = sorted((v for v in votes.values() if v["id"] not in seed_ids),
                    key=lambda v: -len(v["related_to"]))
    return {"seeds": seeds, "missing": missing, "suggestions": ranked[:40]}


# ---------------------------------------------------------------- Analysis

NOTES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
# Temperley-Kostka-Payne key profiles. On 15 songs with known keys these got 7 exactly right
# and 12 right or one Camelot step away (Krumhansl-Kessler: 4 exact); fine for harmonic mixing.
MAJOR = np.array([5.0, 2.0, 3.5, 2.0, 4.5, 4.0, 2.0, 4.5, 2.0, 3.5, 1.5, 4.0])
MINOR = np.array([5.0, 2.0, 3.5, 4.5, 2.0, 4.0, 2.0, 4.5, 3.5, 2.0, 1.5, 4.0])


def camelot(pitch: int, minor: bool) -> str:
    # Am = 8A, C = 8B; each step round the wheel is a fifth (7 semitones)
    return f"{(7 * pitch + (4 if minor else 7)) % 12 + 1}{'A' if minor else 'B'}"


def decode(source: str, start: float = 0, length: float = 0):
    """Audio (a preview link or a file) as mono float samples at RATE; optionally just a part of it."""
    cut = (["-ss", f"{start:.1f}"] if start else []) + (["-t", f"{length:.1f}"] if length else [])
    out = subprocess.run(
        ["ffmpeg", "-v", "error", *cut, "-i", source, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        capture_output=True, timeout=120, check=True,
    ).stdout
    return np.frombuffer(out, dtype=np.float32)


def spectrogram(x, size: int, hop: int):
    frames = 1 + (len(x) - size) // hop
    idx = np.arange(size)[None, :] + hop * np.arange(frames)[:, None]
    return np.abs(np.fft.rfft(x[idx] * np.hanning(size), axis=1))


def find_bpm(x):
    """Tempo from the autocorrelation of the onset strength (spectral flux). Returns (bpm, sure)."""
    bpm, sure, _ = find_bpm_detail(x)
    return bpm, sure


def find_bpm_detail(x):
    """(bpm, sure, beat strength 0-1)."""
    hop = 512
    fps = RATE / hop
    spec = np.log1p(spectrogram(x, 2048, hop) * 10)
    flux = np.maximum(np.diff(spec, axis=0), 0).sum(axis=1)
    flux -= np.convolve(flux, np.ones(16) / 16, mode="same")  # remove slow loudness changes
    flux = np.maximum(flux, 0)
    if flux.std() == 0:
        return None, False, 0.0
    ac = np.correlate(flux, flux, mode="full")[len(flux) - 1:]
    ac /= ac[0]

    def strength(bpm):
        # A real beat also lines up at 2x and 4x the period
        lag = 60 * fps / bpm
        total = 0.0
        for k, w in ((1, 1.0), (2, 0.5), (4, 0.25)):
            i = lag * k
            lo = int(i)
            if lo + 1 >= len(ac):
                break
            total += w * (ac[lo] + (ac[lo + 1] - ac[lo]) * (i - lo))
        return total

    candidates = np.arange(60.0, 200.0, 0.1)
    scores = np.array([strength(b) for b in candidates])
    # Beats at 3/4 or 2/3 of the true tempo also line up; when it's close, prefer tempos near 125
    prior = np.exp(-0.5 * (np.log2(candidates / 125) / 0.9) ** 2)
    bpm = float(candidates[(scores * prior).argmax()])
    # Dance music sits between ~85 and ~175; fold half / double tempo into that range
    while bpm < 85:
        bpm *= 2
    while bpm > 175:
        bpm /= 2
    # Fine-tune around the folded value
    fine = np.arange(bpm - 1.5, bpm + 1.5, 0.02)
    bpm = float(fine[np.argmax([strength(b) for b in fine])])
    sure = scores.max() > 0.25
    return round(bpm, 1), bool(sure), float(scores.max())


def fold_bpm(bpm: float) -> float:
    """Into the 85-175 range DJs count in (Deezer gives some downtempo tracks as 180+)."""
    if bpm <= 0:
        return 0
    while bpm < 85:
        bpm *= 2
    while bpm > 175:
        bpm /= 2
    return bpm


def same_tempo(a: float, b: float) -> bool:
    return min(abs(a * f / b - 1) for f in (1, 2, 0.5)) < 0.03


def chroma_frames(x, size=8192, hop=4096, low=55.0, high=2000.0):
    """12 pitch-class energies per frame."""
    spec = spectrogram(x, size, hop)
    freqs = np.fft.rfftfreq(size, 1 / RATE)
    keep = (freqs >= low) & (freqs <= high)
    pitch = np.round(12 * np.log2(freqs[keep] / 440.0) + 9).astype(int) % 12  # 0 = C
    chroma = np.zeros((spec.shape[0], 12))
    for pc in range(12):
        chroma[:, pc] = spec[:, keep][:, pitch == pc].sum(axis=1)
    return np.sqrt(chroma)


def find_key(chroma):
    """Best-matching major/minor key. Returns (name, camelot, confidence 'high'/'medium'/'low')."""
    profile = chroma.sum(axis=0)
    if profile.sum() == 0:
        return None, None, "low"
    scores = []
    for pc in range(12):
        for minor, shape in ((False, MAJOR), (True, MINOR)):
            scores.append((np.corrcoef(profile, np.roll(shape, pc))[0, 1], pc, minor))
    scores.sort(reverse=True)
    best, second = scores[0], scores[1]
    gap = best[0] - second[0]
    confidence = "high" if best[0] > 0.75 and gap > 0.08 else "medium" if best[0] > 0.6 and gap > 0.03 else "low"
    name = NOTES[best[1]] + ("m" if best[2] else "")
    return name, camelot(best[1], best[2]), confidence


def find_chords(x, bpm):
    """Rough chord loop: one chord per bar (4 beats), matched against major and minor triads."""
    bar = 4 * 60 / bpm if bpm else 2.0
    size = int(bar * RATE)
    templates = []
    for pc in range(12):
        for minor in (False, True):
            t = np.zeros(12)
            t[[pc, (pc + (3 if minor else 4)) % 12, (pc + 7) % 12]] = 1
            templates.append((t / np.linalg.norm(t), NOTES[pc] + ("m" if minor else "")))
    chords = []
    for start in range(0, len(x) - size + 1, size):
        c = chroma_frames(x[start:start + size], size=4096, hop=2048, low=80.0, high=1000.0).sum(axis=0)
        if c.sum() == 0:
            continue
        c = c / np.linalg.norm(c)
        score, name = max((float(c @ t), n) for t, n in templates)
        chords.append(name if score > 0.6 else None)
    # Collapse repeats; drop unclear bars
    loop = []
    for c in chords:
        if c and (not loop or loop[-1] != c):
            loop.append(c)
    if not loop:
        return ""
    if len(set(loop)) == 1:
        return f"{loop[0]} (one chord)"
    return " - ".join(loop[:8])


cache_lock = threading.Lock()
try:
    cache = json.loads(CACHE_FILE.read_text(encoding="utf-8"))
except (OSError, ValueError):
    cache = {}


def analyse(track_id: int):
    key = str(track_id)
    with cache_lock:
        if key in cache and "energy" in cache[key]:  # older results have no energy: redo them
            return cache[key]
    t = deezer(f"track/{track_id}")
    result = {"bpm": None, "bpm_alt": None, "bpm_from": None, "bpm_sure": False, "key": None, "camelot": None,
              "key_confidence": "low", "chords": "", "energy": None}
    deezer_bpm = fold_bpm(t.get("bpm") or 0)
    if t.get("preview"):
        x = decode(t["preview"])
        if len(x) > RATE * 5:
            bpm, sure = find_bpm(x)
            result.update(bpm=bpm, bpm_from="preview", bpm_sure=sure, energy=find_energy(x, bpm))
            result["key"], result["camelot"], result["key_confidence"] = find_key(chroma_frames(x))
            result["chords"] = find_chords(x, deezer_bpm or bpm)
    if deezer_bpm > 0:
        # Deezer measures the full track, but for swung / triplet grooves it and the preview
        # can disagree by 2:3 or 3:4 (and either can be wrong), so then show both, marked unsure
        mine = result["bpm"]
        agree = not mine or same_tempo(mine, deezer_bpm)
        result.update(bpm=round(deezer_bpm, 1), bpm_from="deezer", bpm_sure=agree,
                      bpm_alt=None if agree else mine)
    with cache_lock:
        cache[key] = result
        CACHE_FILE.write_text(json.dumps(cache), encoding="utf-8")
    return result


# ---------------------------------------------------------------- Energy

# Energy 1-10 (1 = no beat, 2-4 chillout, 5 deep house, 6 house/techno, 7 peak time, 8-9 anthems):
# a straight-line fit of loudness, tempo, brightness and kick punch to 24 reference tracks with
# agreed levels. Tested on tracks left out of the fit: within one level 79% of the time. A guide.
ENERGY_MEAN = np.array([-12.04, 127.95, 6.291, 0.0635])
ENERGY_SD = np.array([5.494, 19.49, 0.590, 0.0197])
ENERGY_W = np.array([1.7395, 1.0054, 0.6959, 0.7384])
ENERGY_BASE = 5.2917


def find_energy(x, bpm):
    rms = 20 * np.log10(np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-9)
    spec = spectrogram(x, 2048, 512)
    freqs = np.fft.rfftfreq(2048, 1 / RATE)
    power = spec ** 2
    centroid = float(np.mean((power * freqs).sum(axis=1) / (power.sum(axis=1) + 1e-12)))
    low = np.log1p(spec[:, (freqs >= 40) & (freqs < 150)] * 10)
    kick = float(np.mean(np.maximum(np.diff(low, axis=0), 0).sum(axis=1)) / (np.mean(low.sum(axis=1)) + 1e-9))
    features = np.array([rms, min(max(bpm or 0, 80), 180), np.log(max(centroid, 1)), kick])
    level = ENERGY_BASE + ((features - ENERGY_MEAN) / ENERGY_SD) @ ENERGY_W
    return int(np.clip(round(level), 1, 10))


# ---------------------------------------------------------------- Your collection

AUDIO_TYPES = {".flac", ".mp3", ".wav", ".aiff", ".aif", ".m4a", ".ogg"}
AUDIO_MIME = {".flac": "audio/flac", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".aiff": "audio/aiff",
              ".aif": "audio/aiff", ".m4a": "audio/mp4", ".ogg": "audio/ogg"}
COLLECTION_FILE = Path(os.environ.get("RT_COLLECTION") or HERE / "collection.json")  # analysis of your own files (RT_COLLECTION: a test copy)
SETTINGS_FILE = Path(os.environ.get("RT_SETTINGS") or HERE / "settings.json")  # RT_SETTINGS: a test file instead
DEFAULT_FOLDER = r"Z:\__DJ Library"
SCAN_THREADS = max(3, min(12, (os.cpu_count() or 4) // 2))  # about one per real core (hyperthreads add little)
MIX_LENGTH = 20 * 60  # files longer than this are mixes, not tracks
WINDOW = 180  # seconds analysed per track, from a quarter of the way in (past the intro)

collection_lock = threading.Lock()
try:
    collection = json.loads(COLLECTION_FILE.read_text(encoding="utf-8"))
except (OSError, ValueError):
    collection = {"next_id": 1, "tracks": {}}  # tracks: file path -> analysis
scan = {"running": False, "stop": False, "done": 0, "total": 0, "errors": 0, "started": 0.0, "message": "", "folder": ""}


def settings():
    """folder: the one in the box; folders: every folder in the collection (all shown together)."""
    try:
        s = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        s = {"folder": DEFAULT_FOLDER}
    s.setdefault("folder", DEFAULT_FOLDER)
    if not s.get("folders"):
        s["folders"] = [s["folder"]]
    return s


def save_settings(s: dict):
    SETTINGS_FILE.write_text(json.dumps(s), encoding="utf-8")


def in_folder(path: str, folder: str) -> bool:
    f = os.path.normcase(os.path.normpath(folder))
    p = os.path.normcase(os.path.normpath(path))
    return p == f or p.startswith(f.rstrip(os.sep) + os.sep)


def folder_off(folder: str, s: dict) -> bool:
    """A folder whose tick box is off: its tracks stay analysed but are left out everywhere."""
    return any(os.path.normcase(f) == os.path.normcase(folder) for f in s.get("off", []))


def shown_folders(s: dict | None = None) -> list:
    s = s or settings()
    return [f for f in s["folders"] if not folder_off(f, s)]


def set_folder_on(folder: str, on: bool):
    """The tick box beside a folder: off leaves its tracks out of the collection, cloud and suggestions (nothing is deleted)."""
    s = settings()
    if not any(os.path.normcase(f) == os.path.normcase(folder) for f in s["folders"]):
        raise ValueError("That folder isn't in the collection")
    off = [f for f in s.get("off", []) if os.path.normcase(f) != os.path.normcase(folder)]
    if not on:
        off.append(folder)
    if all(any(os.path.normcase(f) == os.path.normcase(o) for o in off) for f in s["folders"]):
        raise ValueError("Keep at least one folder ticked")
    s["off"] = off
    save_settings(s)
    return collection_list()


def browse_folder(title="Choose a music folder for Relative Tracks", start=None):
    """The Windows "Select folder" dialog, in front of the app window; "" if cancelled."""
    import tkinter
    from tkinter import filedialog
    root = tkinter.Tk()
    try:
        root.withdraw()
        root.attributes("-topmost", True)
        start = start or settings()["folder"]
        chosen = filedialog.askdirectory(parent=root, title=title,
                                         initialdir=start if os.path.isdir(start) else os.path.expanduser("~"), mustexist=True)
    finally:
        root.destroy()
    return {"folder": os.path.normpath(chosen) if chosen else ""}


def remove_folder(folder: str):
    """Stops showing a folder's tracks (their analysis is kept, so adding it again brings them back)."""
    s = settings()
    s["folders"] = [f for f in s["folders"] if os.path.normcase(f) != os.path.normcase(folder)]
    if not s["folders"]:
        raise ValueError("Keep at least one folder")
    s["off"] = [f for f in s.get("off", []) if os.path.normcase(f) != os.path.normcase(folder)]
    if not shown_folders(s):
        s["off"] = []
    if os.path.normcase(s["folder"]) == os.path.normcase(folder):
        s["folder"] = s["folders"][0]
    save_settings(s)
    return collection_list()


def key_from_tag(text: str):
    """'Abm', 'F#m', 'E', '8A', '08A', 'A minor'... -> (name, camelot), or (None, None)."""
    text = (text or "").strip()
    m = re.match(r"^0?(\d{1,2})\s*([AB])$", text, re.I)
    if m and 1 <= int(m.group(1)) <= 12:
        code = f"{int(m.group(1))}{m.group(2).upper()}"
        minor = code.endswith("A")
        pitch = next(p for p in range(12) if camelot(p, minor) == code)
        return NOTES[pitch] + ("m" if minor else ""), code
    m = re.match(r"^([A-G])\s*([#b]?)\s*(m|min|minor|maj|major)?$", text, re.I)
    if not m:
        return None, None
    pitch = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[m.group(1).upper()]
    pitch = (pitch + {"#": 1, "b": -1}.get(m.group(2), 0)) % 12
    minor = (m.group(3) or "").lower() in ("m", "min", "minor")
    return NOTES[pitch] + ("m" if minor else ""), camelot(pitch, minor)


def probe(path: str):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration:format_tags", "-of", "json", path],
        capture_output=True, timeout=60, check=True, encoding="utf-8", errors="replace",
    ).stdout
    fmt = json.loads(out).get("format", {})
    return float(fmt.get("duration") or 0), {k.lower(): v for k, v in (fmt.get("tags") or {}).items()}


def tag_number(text) -> float:
    try:
        return float(str(text).strip())
    except ValueError:
        return 0.0


def analyse_file(path: str) -> dict:
    duration, tags = probe(path)
    name = Path(path).stem
    artist, _, title = name.partition(" - ")
    record = {
        "artist": tags.get("artist") or (artist if title else ""),
        "title": tags.get("title") or (title or name),
        "album": tags.get("album", ""),
        "genre": tags.get("genre", ""),
        "duration": round(duration),
        "is_mix": duration > MIX_LENGTH,
        "bpm": None, "bpm_alt": None, "bpm_sure": False, "bpm_from": "audio",
        "key": None, "camelot": None, "key_confidence": "low", "key_from": None,
        "audio_key": None, "audio_camelot": None, "chords": "", "energy": None,
    }
    tag_key, tag_camelot = key_from_tag(tags.get("initialkey") or tags.get("key") or "")
    if not record["is_mix"]:
        start = duration * 0.25 if duration > WINDOW + 60 else 0
        x = decode(path, start, WINDOW)
        if len(x) > RATE * 5:
            bpm, sure, _ = find_bpm_detail(x)
            tag_bpm = fold_bpm(tag_number(tags.get("bpm") or tags.get("tbpm") or 0))
            if tag_bpm:
                record.update(bpm=round(tag_bpm, 1), bpm_sure=True, bpm_from="tag")
            else:
                record.update(bpm=bpm, bpm_sure=sure)
            record["audio_key"], record["audio_camelot"], record["key_confidence"] = find_key(chroma_frames(x))
            record.update(key=record["audio_key"], camelot=record["audio_camelot"], key_from="audio")
            record["chords"] = find_chords(x[: RATE * 60], record["bpm"])
            record["energy"] = find_energy(x, bpm)
    if tag_key:
        # Your tags come from a full-track analysis (rekordbox / Mixed In Key): trust them over ours
        record.update(key=tag_key, camelot=tag_camelot, key_from="tag", key_confidence="high")
    return record


def lower_priority():
    """Scan workers run below normal priority (and their ffmpeg with them), so the PC stays responsive."""
    try:
        import ctypes
        from ctypes import wintypes
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = wintypes.HANDLE  # a full 64-bit handle, not a C int
        k32.SetPriorityClass.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        k32.SetPriorityClass(k32.GetCurrentProcess(), 0x4000)  # BELOW_NORMAL_PRIORITY_CLASS
    except Exception:
        pass


def analyse_file_safe(path: str) -> dict:
    """analyse_file in a worker process; an unreadable file comes back as a record with an error
    (remembered, so it isn't retried every scan)."""
    try:
        return analyse_file(path)
    except Exception as e:
        return {"artist": "", "title": Path(path).stem, "error": (str(e).splitlines() or ["failed"])[0][:120]}


def save_collection():
    with collection_lock:
        text = json.dumps(collection)
    tmp = COLLECTION_FILE.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, COLLECTION_FILE)


def run_scan(folder: str):
    """Analyses new or changed files in folder (and its subfolders), three at a time."""
    try:
        scan.update(message=f"Looking for music in {folder}…", done=0, total=0, errors=0, started=time.time())
        files = {}
        # scandir: on Windows each entry's size and date come with the folder listing, so there's no
        # separate request per file (much faster on a network drive); Stop is checked after every file
        stack = [folder]
        while stack and not scan["stop"]:
            try:
                entries = os.scandir(stack.pop())
            except OSError:
                continue
            with entries:
                for e in entries:
                    if scan["stop"]:
                        break
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if e.name != BIN_NAME:  # deleted tracks wait there: not part of the collection
                                stack.append(e.path)
                        elif Path(e.name).suffix.lower() in AUDIO_TYPES:
                            st = e.stat()
                            files[e.path] = (st.st_size, int(st.st_mtime))
                            if len(files) % 250 == 0:  # a big folder takes a while to list: show it's getting on
                                scan["message"] = f"Looking for music in {folder}… {len(files):,} files found so far"
                    except OSError:
                        continue
        if scan["stop"]:
            # Stopped while listing: the list is incomplete, so nothing may be counted as deleted
            scan["message"] = "Stopped before analysing anything (nothing removed)."
            return
        scan["message"] = f"Found {len(files):,} music files; working out which are new or changed…"
        with collection_lock:
            tracks = collection["tracks"]
            for p in [p for p in tracks if p.startswith(folder) and p not in files]:
                del tracks[p]  # deleted or moved
            todo = [p for p, (size, mtime) in files.items()
                    if p not in tracks or (tracks[p].get("size"), tracks[p].get("mtime")) != (size, mtime)]
        scan.update(total=len(todo), message="", started=time.time())

        def store(p, record):
            if record.get("error"):
                scan["errors"] += 1
            with collection_lock:
                old = collection["tracks"].get(p)
                record["id"] = old["id"] if old else collection["next_id"]
                if not old:
                    collection["next_id"] += 1
                record["size"], record["mtime"] = files[p]
                collection["tracks"][p] = record
                scan["done"] += 1
                save_now = scan["done"] % 25 == 0
            if save_now:
                save_collection()

        # Separate processes, so the analysis really runs in parallel (threads take turns in Python), leaving
        # some cores free. Each finished track is stored as it comes in; Stop drops the ones not started yet
        from concurrent.futures import ProcessPoolExecutor, as_completed
        pool = ProcessPoolExecutor(SCAN_THREADS, initializer=lower_priority)
        try:
            pending = {pool.submit(analyse_file_safe, p): p for p in todo}
            for fut in as_completed(pending):
                try:
                    record = fut.result()
                except Exception as e:  # a worker that died: counted as unreadable this time
                    record = {"artist": "", "title": Path(pending[fut]).stem, "error": (str(e).splitlines() or ["failed"])[0][:120]}
                store(pending[fut], record)
                if scan["stop"]:
                    break
        finally:
            pool.shutdown(wait=False, cancel_futures=True)
        save_collection()
        scan["message"] = ("Stopped. " if scan["stop"] else "Done. ") + f"{len(collection['tracks'])} files analysed."
        start_background_jobs()
    except Exception as e:
        scan["message"] = f"Scan failed: {e}"
    finally:
        scan.update(running=False, stop=False)


def start_scan(folder: str, refresh: bool = False):
    """Analyses new or changed files in a folder (and drops deleted ones). refresh: a folder already in
    the collection, from its ↻ button: its tick box and the folder box are left as they are."""
    folder = os.path.normpath(folder.strip().strip('"'))
    if not os.path.isdir(folder):
        raise RuntimeError(f"Folder not found: {folder}")
    if scan["running"] and refresh:
        raise RuntimeError(f"Already analysing {scan['folder']}: try again when it has finished (or Stop it).")
    if not scan["running"]:
        s = settings()
        if not refresh:
            s["folder"] = folder
            s["off"] = [f for f in s.get("off", []) if os.path.normcase(f) != os.path.normcase(folder)]  # analysing it ticks it
        if not any(os.path.normcase(f) == os.path.normcase(folder) for f in s["folders"]):
            s["folders"].append(folder)
        save_settings(s)
        scan.update(running=True, stop=False, done=0, total=0, folder=folder)
        threading.Thread(target=run_scan, args=(folder,), daemon=True).start()
    return scan_status()


def scan_status():
    left = None
    if scan["running"] and scan["done"] >= 3:
        left = round((time.time() - scan["started"]) / scan["done"] * (scan["total"] - scan["done"]))
    return {k: scan[k] for k in ("running", "done", "total", "errors", "message", "folder")} | {"seconds_left": left}


# ---------------------------------------------------------------- rekordbox and other sources

# rekordbox's own analysis of your library (BPM and key from the whole track, your star ratings), read from a
# copy of its database (so rekordbox's files are never opened by this, and it may be running)
REKORDBOX_DIR = Path(os.environ.get("APPDATA", "")) / "Pioneer" / "rekordbox"
rekordbox = {"state": "loading", "tracks": {}, "message": "", "mytag_groups": {}}


def path_key(path: str) -> str:
    return os.path.normcase(os.path.normpath((path or "").replace("/", os.sep)))


def load_rekordbox():
    import tempfile
    if not (rekordbox_db_dir() / "master.db").is_file():
        rekordbox.update(state="missing", message="rekordbox's library wasn't found")
        return
    temp = tempfile.mkdtemp(prefix="rt_rekordbox_")
    try:
        import logging
        import warnings
        warnings.filterwarnings("ignore")
        logging.getLogger("pyrekordbox").setLevel(logging.ERROR)
        try:
            from pyrekordbox import MasterDatabase
        except ImportError:
            try:
                from pyrekordbox import Rekordbox6Database as MasterDatabase
            except ImportError:
                rekordbox.update(state="missing", message="pip install pyrekordbox to use rekordbox's BPM, keys and ratings")
                return
        for name in ("master.db", "master.db-wal", "master.db-shm"):
            if (rekordbox_db_dir() / name).is_file():
                shutil.copy2(rekordbox_db_dir() / name, temp)
        db = MasterDatabase(path=os.path.join(temp, "master.db"))
        found = {}
        groups = {}
        try:
            by_id = {}
            for c in db.get_content().all():
                key = c.Key.ScaleName if c.Key else None
                k = path_key(c.FolderPath)
                by_id[str(c.ID)] = k
                found[k] = {
                    "bpm": round(c.BPM / 100, 2) if c.BPM else None,
                    "key": key, "rating": int(c.Rating or 0), "mytags": [],
                    "anlz": c.AnalysisDataPath or "", "rb_title": c.Title or "", "rb_artist": c.ArtistName or "",
                }
            groups = read_my_tags(db, by_id, found)
            read_cues(db, by_id, found)
        finally:
            engine = db.session.get_bind() if db.session is not None else None
            db.close()
            if engine is not None:
                engine.dispose()
        tagged = sum(1 for r in found.values() if r["mytags"])
        rekordbox.update(state="ready", tracks=found, mytag_groups=groups,
                         message=f"{len(found)} tracks" + (f", {tagged} with My Tags" if tagged else ""))
    except Exception as e:
        rekordbox.update(state="error", message=(str(e).splitlines() or [type(e).__name__])[0][:150])
    finally:
        shutil.rmtree(temp, ignore_errors=True)


def read_cues(db, by_id: dict, found: dict):
    """rekordbox's memory cues and hot cues onto each track's "cues": {id, ms, kind (0 = memory cue), name}."""
    try:
        from pyrekordbox.masterdb import DjmdCue
        rows = db.query(DjmdCue).all()
    except Exception:
        return
    for c in rows:
        k = by_id.get(str(c.ContentID))
        if k is None or c.InMsec is None or (c.OutMsec or -1) > 0:  # loops left out
            continue
        found[k].setdefault("cues", []).append({"id": str(c.ID), "ms": int(c.InMsec), "kind": int(c.Kind or 0), "name": c.Comment or ""})
    for r in found.values():
        r.setdefault("cues", []).sort(key=lambda q: q["ms"])


def read_my_tags(db, by_id: dict, found: dict) -> dict:
    """Your rekordbox My Tags (Timing / Genre / Components …) onto each track's "mytags" (names, in rekordbox's
    order, no repeats). Returns {tag name: group name}. Nothing if this pyrekordbox can't read them."""
    try:
        try:
            from pyrekordbox.masterdb import DjmdMyTag, DjmdSongMyTag
        except ImportError:
            from pyrekordbox.db6.tables import DjmdMyTag, DjmdSongMyTag
        tags = db.query(DjmdMyTag).all()
        links = db.query(DjmdSongMyTag).all()
    except Exception:
        return {}
    by_tag = {str(t.ID): t for t in tags}
    group_seq = {str(t.ID): (t.Seq or 0) for t in tags if t.Attribute == 1}
    groups, order = {}, {}
    for t in tags:
        if t.Attribute == 1 or not t.Name:
            continue
        parent = by_tag.get(str(t.ParentID))
        groups[t.Name.strip()] = parent.Name.strip() if parent and parent.Name else ""
        order[str(t.ID)] = (group_seq.get(str(t.ParentID), 99), t.Seq or 0)
    per = {}
    for link in links:
        t = by_tag.get(str(link.MyTagID))
        k = by_id.get(str(link.ContentID))
        if t is None or k is None or t.Attribute == 1 or not t.Name:
            continue
        per.setdefault(k, set()).add(str(t.ID))
    for k, ids in per.items():
        names = []
        for i in sorted(ids, key=lambda i: order.get(i, (99, 0))):
            n = by_tag[i].Name.strip()
            if n not in names:
                names.append(n)
        found[k]["mytags"] = names
    return groups


# rekordbox's phrase analysis (Intro / Up / Chorus / Down / Outro, or Verse / Bridge for Mid and Low moods),
# its beat grid and its waveform overview, read from the track's ANLZ files (only read, never written)
PHRASES = {
    1: ("High", {1: "Intro", 2: "Up", 3: "Down", 5: "Chorus", 6: "Outro"}),
    2: ("Mid", {1: "Intro", 2: "Verse 1", 3: "Verse 2", 4: "Verse 3", 5: "Verse 4", 6: "Verse 5", 7: "Verse 6", 8: "Bridge", 9: "Chorus", 10: "Outro"}),
    3: ("Low", {1: "Intro", 2: "Verse 1", 3: "Verse 1", 4: "Verse 1", 5: "Verse 2", 6: "Verse 2", 7: "Verse 2", 8: "Bridge", 9: "Chorus", 10: "Outro"}),
}


def track_structure(track_id: int) -> dict:
    path = collection_path(track_id)
    if not path:
        raise ValueError("That track isn't in your collection.")
    rb = rekordbox["tracks"].get(path_key(path))
    if rekordbox["state"] == "loading":
        raise ValueError("Still reading rekordbox's library: try again in a moment.")
    if not rb:
        raise ValueError("This track isn't in rekordbox, so there's no rekordbox analysis for it.")
    if not rb.get("anlz"):
        raise ValueError("rekordbox hasn't analysed this track yet.")
    from pyrekordbox.anlz import AnlzFile
    base = REKORDBOX_DIR / "share" / Path(rb["anlz"].lstrip("/\\"))
    dat_file, ext_file = base.with_suffix(".DAT"), base.with_suffix(".EXT")
    if not dat_file.is_file():
        raise ValueError("rekordbox's analysis file for this track is missing.")
    dat = AnlzFile.parse_file(str(dat_file))
    beat_nums, bpms, times = dat.get_tag("PQTZ").get()
    times = [float(t) for t in times]
    bpm = float(bpms[-1]) if len(bpms) else (rb.get("bpm") or 120)

    def at(beat: int) -> float:  # time (s) of beat n (1 = the first), past the grid's end at its last tempo
        if not times:
            return (beat - 1) * 60 / bpm
        if beat - 1 < len(times):
            return times[max(0, beat - 1)]
        return times[-1] + (beat - len(times)) * 60 / bpm
    try:
        heights, whiteness = dat.get_tag("PWAV").get()
        wave = [int(h) for h in heights]
        white = [int(w) for w in whiteness]
    except Exception:
        wave, white = [], []
    with collection_lock:
        rec = collection["tracks"].get(path) or {}
    duration = rec.get("duration") or (times[-1] if times else 0)
    out = {"bpm": round(bpm, 2), "duration": duration, "wave": wave, "white": white, "mood": None, "phrases": [],
           # every beat's time, and which beat of its bar it is (1 = the downbeat), for bar lines when zoomed in
           "beats": [round(t, 3) for t in times], "beat_in_bar": [int(n) for n in beat_nums],
           "detail": "", "detail_rate": 150,
           "artist": rec.get("artist") or rb.get("rb_artist", ""), "title": rec.get("title") or rb.get("rb_title", ""),
           "cues": rb.get("cues", [])}  # rekordbox's memory cues + hot cues
    pssi = None
    if ext_file.is_file():
        try:
            ext = AnlzFile.parse_file(str(ext_file))
            pssi = next((t for t in ext.tags if t.type == "PSSI"), None)
            # the detailed waveform (150 columns a second), heights 0–1 -> one character each (0–63), for zooming in
            try:
                heights = ext.get_tag("PWV5").get()[0]
                top = max(float(max(heights)), 1e-6) if len(heights) else 1
                chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
                out["detail"] = "".join(chars[min(63, int(float(h) / top * 63 + 0.5))] for h in heights)
            except Exception:
                pass
        except Exception:
            pssi = None
    if pssi is not None:
        c = pssi.struct.content
        mood, names = PHRASES.get(int(c.mood), ("?", {}))
        out["mood"] = mood
        entries = list(c.entries)
        for i, e in enumerate(entries):
            end_beat = entries[i + 1].beat if i + 1 < len(entries) else c.end_beat
            out["phrases"].append({"name": names.get(int(e.kind), f"Phrase {int(e.kind)}"), "beat": int(e.beat),
                                   "bars": round((end_beat - e.beat) / 4), "start": round(at(int(e.beat)), 2),
                                   "end": round(at(int(end_beat)), 2)})
    return out


# Genres from Deezer for files with no genre tag: looked up once each (album genre), kept in deezer_genres.json
DEEZER_GENRES_FILE = Path(os.environ.get("RT_DEEZER_GENRES") or HERE / "deezer_genres.json")
try:
    deezer_genres = json.loads(DEEZER_GENRES_FILE.read_text(encoding="utf-8"))  # path -> genre ("" = not found)
except (OSError, ValueError):
    deezer_genres = {}
genre_job = {"running": False, "done": 0, "total": 0}


def split_genres(text: str) -> list:
    """'IDM;Downtempo;Trip-Hop' -> ['IDM', 'Downtempo', 'Trip-Hop'] (also , / |); duplicates dropped."""
    out = []
    for g in re.split(r"\s*[;,/|]\s*", text or ""):
        g = g.strip()
        if g and g.lower() not in (x.lower() for x in out):
            out.append(g)
    return out


def deezer_genre(artist: str, title: str, albums: dict) -> str:
    q = f"{artist} {title}".strip()
    hits = (deezer("search", q=q, limit=5).get("data") or []) if q else []
    norm = lambda x: re.sub(r"[^a-z0-9]+", " ", (x or "").lower()).strip()
    want = set(w for w in norm(artist).split() if len(w) > 1)
    hit = next((h for h in hits if not want or want & set(norm(h["artist"]["name"]).split())), None)
    album = (hit or {}).get("album", {}).get("id")
    if not album:
        return ""
    if album not in albums:
        data = deezer(f"album/{album}")
        albums[album] = " / ".join(g["name"] for g in (data.get("genres") or {}).get("data") or [])
    return albums[album]


def run_genre_job():
    with collection_lock:
        todo = [(p, r.get("artist", ""), r.get("title", "")) for p, r in collection["tracks"].items()
                if not r.get("is_mix") and not split_genres(r.get("genre", "")) and p not in deezer_genres]
    if not todo:
        return
    genre_job.update(running=True, done=0, total=len(todo))
    albums = {}
    try:
        for i, (p, artist, title) in enumerate(todo, 1):
            try:
                deezer_genres[p] = deezer_genre(artist, title, albums)
            except Exception:
                pass  # Deezer busy or unreachable: tried again next time the app starts
            genre_job["done"] = i
            if i % 25 == 0:
                DEEZER_GENRES_FILE.write_text(json.dumps(deezer_genres), encoding="utf-8")
        DEEZER_GENRES_FILE.write_text(json.dumps(deezer_genres), encoding="utf-8")
    finally:
        genre_job["running"] = False


def start_background_jobs():
    def work():
        load_rekordbox()
        run_genre_job()
    threading.Thread(target=work, daemon=True).start()


def with_sources(path: str, r: dict) -> dict:
    """A track as the page sees it: BPM and key from rekordbox, then the file's tag, then the app's own
    measurement; every reading kept (bpm_sources / key_sources) so the page can show where each came from.
    Also the rekordbox star rating, and genres split from the tag (or Deezer's, when the file has none)."""
    rb = rekordbox["tracks"].get(path_key(path)) or {}
    out = dict(r)
    bpms = []
    if rb.get("bpm"):
        bpms.append({"from": "rekordbox", "bpm": rb["bpm"]})
    if r.get("bpm"):
        bpms.append({"from": r.get("bpm_from") or "audio", "bpm": r["bpm"]})
    if r.get("bpm_alt"):
        bpms.append({"from": "audio", "bpm": r["bpm_alt"]})
    if bpms:
        best = bpms[0]
        out.update(bpm=round(best["bpm"], 1), bpm_from=best["from"], bpm_sure=best["from"] != "audio" or r.get("bpm_sure", False))
        # A second reading that isn't the same tempo (or half / double) still counts for matching
        other = next((b["bpm"] for b in bpms[1:] if not same_tempo(fold_bpm(b["bpm"]), fold_bpm(out["bpm"]))), None)
        out["bpm_alt"] = round(other, 1) if other and best["from"] == "audio" else None
    out["bpm_sources"] = bpms
    keys = []
    rb_name, rb_camelot = key_from_tag(rb.get("key") or "")
    if rb_camelot:
        keys.append({"from": "rekordbox", "key": rb_name, "camelot": rb_camelot})
    if r.get("key_from") == "tag" and r.get("camelot"):
        keys.append({"from": "tag", "key": r["key"], "camelot": r["camelot"]})
    if r.get("audio_camelot"):
        keys.append({"from": "audio", "key": r["audio_key"], "camelot": r["audio_camelot"]})
    if keys:
        out.update(key=keys[0]["key"], camelot=keys[0]["camelot"], key_from=keys[0]["from"],
                   key_confidence="high" if keys[0]["from"] != "audio" else r.get("key_confidence", "low"))
    out["key_sources"] = keys
    out["rating"] = rb.get("rating", 0)
    out["mytags"] = rb.get("mytags") or []
    tag_genres = split_genres(r.get("genre", ""))
    deezer_one = deezer_genres.get(path) or ""
    out["genres"] = tag_genres or split_genres(deezer_one)
    out["genre_from"] = "tag" if tag_genres else ("deezer" if deezer_one else "")
    return out


def collection_list():
    s = settings()
    folders = s["folders"]
    counts = {f: 0 for f in folders}
    tracks = []
    with collection_lock:
        for p, r in collection["tracks"].items():
            home = next((f for f in folders if in_folder(p, f)), None)
            if home is None:
                continue
            if not r.get("is_mix"):
                counts[home] += 1
            if folder_off(home, s):  # counted, but left out
                continue
            tracks.append({k: v for k, v in with_sources(p, r).items() if k not in ("size", "mtime")}
                          | {"file": os.path.relpath(p, home), "added": r.get("mtime")})  # file date, for 'New tracks glow'
    return {"folder": s["folder"], "folders": [{"folder": f, "tracks": counts[f], "on": not folder_off(f, s)} for f in folders],
            "scan": scan_status(), "tracks": tracks, "sources": sources_status(),
            "mytag_groups": rekordbox.get("mytag_groups") or {}}


def sources_status():
    return {"rekordbox": {k: rekordbox[k] for k in ("state", "message")},
            "genres": dict(genre_job)}


def collection_path(track_id: int):
    with collection_lock:
        return next((p for p, r in collection["tracks"].items() if r.get("id") == track_id), None)


# ---------------------------------------------------------------- Deleting tracks you never want

# A deleted file goes into "__Deleted tracks" at the top of its own drive (on the NAS that's a rename, not a copy),
# keeping its folder layout, and is deleted for good after BIN_DAYS. Until then it can be restored.
# RT_BIN_DIR / RT_DELETED: a test bin folder and list instead
BIN_NAME = "__Deleted tracks"
BIN_DAYS = 30
BIN_DIR = os.environ.get("RT_BIN_DIR")
DELETED_FILE = Path(os.environ.get("RT_DELETED") or HERE / "deleted.json")
deleted_lock = threading.Lock()


def load_deleted() -> dict:
    try:
        return json.loads(DELETED_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_deleted(book: dict):
    tmp = DELETED_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(book, indent=1), encoding="utf-8")
    os.replace(tmp, DELETED_FILE)


def bin_place(path: str) -> str:
    """Where a file goes in the bin: Z:\\__FLAC Library\\A\\b.flac -> Z:\\__Deleted tracks\\__FLAC Library\\A\\b.flac"""
    drive, rest = os.path.splitdrive(os.path.normpath(path))
    root = BIN_DIR or os.path.join(drive + os.sep, BIN_NAME)
    return os.path.join(root, rest.lstrip("\\/"))


def move_file(src: str, dest: str):
    """Moves a file, retrying a few times (a file being streamed to the player is locked for a moment)."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    for attempt in range(4):
        try:
            try:
                os.replace(src, dest)  # same drive: just a rename
            except OSError as e:
                if getattr(e, "winerror", None) != 17:  # 17: a different drive (only when RT_BIN_DIR points elsewhere)
                    raise
                shutil.move(src, dest)
            return
        except PermissionError:
            if attempt == 3:
                raise RuntimeError(f"{Path(src).name} is in use (playing?): stop it and try again")
            time.sleep(0.6)


def delete_tracks(ids: list) -> dict:
    folders = settings()["folders"]
    done, failed = [], []
    book_changes = {}
    for tid in ids:
        try:
            tid = int(str(tid).lstrip("c"))
        except ValueError:
            continue
        p = collection_path(tid)
        if not p:
            failed.append({"id": tid, "error": "not in the collection"})
            continue
        if not any(in_folder(p, f) for f in folders):  # only ever files in your chosen folders
            failed.append({"id": tid, "error": "not in one of your collection folders"})
            continue
        if not os.path.isfile(p):
            failed.append({"id": tid, "error": "file not found"})
            continue
        dest = bin_place(p)
        n = 2
        while os.path.exists(dest):
            base, ext = os.path.splitext(bin_place(p))
            dest = f"{base} ({n}){ext}"
            n += 1
        try:
            move_file(p, dest)
        except Exception as e:
            failed.append({"id": tid, "error": str(e)[:160]})
            continue
        with collection_lock:
            record = collection["tracks"].pop(p, None) or {}
        book_changes[str(tid)] = {"orig": p, "bin": dest, "deleted": time.time(), "record": record}
        done.append(tid)
    if done:
        save_collection()
        with deleted_lock:
            book = load_deleted()
            book.update(book_changes)
            save_deleted(book)
    return {"deleted": done, "failed": failed, "days": BIN_DAYS}


def restore_track(tid) -> dict:
    tid = str(tid).lstrip("c")
    with deleted_lock:
        book = load_deleted()
        e = book.get(tid)
        if not e:
            raise RuntimeError("Not in the deleted tracks")
        if os.path.exists(e["orig"]):
            raise RuntimeError(f"There's already a file at {e['orig']}")
        if not os.path.isfile(e["bin"]):
            raise RuntimeError("The file isn't in the bin any more")
        move_file(e["bin"], e["orig"])
        with collection_lock:
            collection["tracks"][e["orig"]] = e["record"]  # back as it was: no need to analyse it again
        del book[tid]
        save_deleted(book)
    save_collection()
    tidy_bin_folders(e["bin"])
    return {"restored": int(tid), "path": e["orig"]}


def tidy_bin_folders(path: str):
    """Removes folders in the bin left empty."""
    d = os.path.dirname(path)
    while os.path.basename(d) != BIN_NAME and (not BIN_DIR or os.path.normcase(d) != os.path.normcase(BIN_DIR)) and len(d) > 3:
        try:
            os.rmdir(d)  # only if empty
        except OSError:
            break
        d = os.path.dirname(d)


def deleted_list() -> dict:
    now = time.time()
    items = [{"id": int(k), "artist": e["record"].get("artist", ""), "title": e["record"].get("title", Path(e["orig"]).stem),
              "path": e["orig"], "days_left": max(0, math.ceil(BIN_DAYS - (now - e["deleted"]) / 86400))}
             for k, e in load_deleted().items()]
    return {"items": sorted(items, key=lambda x: x["days_left"]), "days": BIN_DAYS}


def empty_old_bin():
    """Deletes for good what has been in the bin longer than BIN_DAYS (at start and every hour)."""
    with deleted_lock:
        book = load_deleted()
        cutoff = time.time() - BIN_DAYS * 86400
        changed = False
        for k, e in list(book.items()):
            if e["deleted"] > cutoff:
                continue
            try:
                if os.path.isfile(e["bin"]):
                    os.remove(e["bin"])
                tidy_bin_folders(e["bin"])
                del book[k]
                changed = True
            except OSError as err:  # e.g. the NAS is offline: try again later
                print(f"Couldn't empty {e['bin']} from the bin: {err}")
        if changed:
            save_deleted(book)


def bin_keeper():
    while True:
        try:
            empty_old_bin()
        except Exception as err:
            print(f"Bin: {err}")
        time.sleep(3600)


# ---------------------------------------------------------------- Copy a playlist's files to a folder

# Only ever copies: the originals aren't touched, and nothing already in the folder is overwritten
copy_job = {"running": False, "stop": False, "done": 0, "total": 0, "bytes": 0, "total_bytes": 0,
            "copied": 0, "skipped": 0, "missing": [], "folder": "", "message": ""}
copy_lock = threading.Lock()


def copy_status():
    return {k: v for k, v in copy_job.items() if k != "stop"}


def copy_files(folder: str, paths: list, ids: list, numbered: bool, name: str):
    """Starts copying the playlist's original files (in order) into `folder`, with an .m3u8 playlist beside them."""
    if not folder or not os.path.isdir(folder):
        raise ValueError("Choose a folder that exists")
    files = [p for p in (paths or []) if p] + [p for p in (collection_path(int(i)) for i in (ids or [])) if p]
    if not files:
        raise ValueError("No files to copy (only tracks with a file on this PC can be copied)")
    with copy_lock:
        if copy_job["running"]:
            raise ValueError("Already copying: wait for it to finish, or Stop it")
        sizes = [os.path.getsize(p) if os.path.isfile(p) else 0 for p in files]
        copy_job.update(running=True, stop=False, done=0, total=len(files), bytes=0, total_bytes=sum(sizes),
                        copied=0, skipped=0, missing=[], folder=folder, message="Starting…")
    threading.Thread(target=run_copy, args=(folder, files, numbered, name), daemon=True).start()
    return copy_status()


def run_copy(folder, files, numbered, name):
    width = max(2, len(str(len(files))))
    names = []
    try:
        for n, src in enumerate(files, 1):
            if copy_job["stop"]:
                copy_job["message"] = f"Stopped: {copy_job['copied']} copied."
                return
            if not os.path.isfile(src):
                copy_job["missing"].append(src)
                copy_job["done"] = n
                continue
            base = Path(src).name
            if numbered:
                base = f"{n:0{width}d} - {base}"
            dest = os.path.join(folder, base)
            same = os.path.normcase(os.path.abspath(dest)) == os.path.normcase(os.path.abspath(src))
            size = os.path.getsize(src)
            if same or (os.path.isfile(dest) and os.path.getsize(dest) == size):
                copy_job["skipped"] += 1  # already there
            else:
                stem, ext = os.path.splitext(dest)
                k = 2
                while os.path.exists(dest):  # a different file with that name: keep both
                    dest = f"{stem} ({k}){ext}"
                    k += 1
                copy_job["message"] = f"Copying {Path(src).name}"
                part = dest + ".part"
                shutil.copy2(src, part)  # into .part first, so a stopped copy never leaves half a file under the real name
                os.replace(part, dest)
                copy_job["copied"] += 1
            names.append(os.path.basename(dest))
            copy_job["bytes"] += size
            copy_job["done"] = n
        if names:
            safe = re.sub(r'[\\/:*?"<>|]+', " ", name or "Playlist").strip() or "Playlist"
            with open(os.path.join(folder, f"{safe}.m3u8"), "w", encoding="utf-8") as f:
                f.write("#EXTM3U\n" + "".join(f"{x}\n" for x in names))
        gone = len(copy_job["missing"])
        copy_job["message"] = (f"Done: {copy_job['copied']} copied" + (f", {copy_job['skipped']} already there" if copy_job["skipped"] else "")
                               + (f", {gone} not found" if gone else "") + f" · {folder}")
    except Exception as e:
        copy_job["message"] = "Copy failed: " + (str(e).splitlines() or ["error"])[0][:160]
    finally:
        copy_job["running"] = False


# ---------------------------------------------------------------- Server

class Handler(BaseHTTPRequestHandler):
    def send(self, code: int, body: bytes, kind: str):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")  # a reload always gets the newest page / cloud.js
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, data, code: int = 200):
        self.send(code, json.dumps(data).encode("utf-8"), "application/json; charset=utf-8")

    def handle_api(self, path: str, params: dict, body):
        if path == "/api/search":
            return search(params["q"])
        if path == "/api/related":
            seed = track_info(deezer(f"track/{int(params['id'])}"))
            return {"seed": seed, "suggestions": suggestions(seed)}
        if path == "/api/analyse":
            return analyse(int(params["id"]))
        if path == "/api/collection":
            return collection_list()
        if path == "/api/structure":
            return track_structure(int(str(params["id"]).lstrip("c")))
        if path == "/api/files/browse":
            return browse_folder("Save the playlist's files to…", (body or {}).get("start") or os.path.join(os.path.expanduser("~"), "Music"))
        if path == "/api/files/copy":
            b = body or {}
            return copy_files(b.get("folder", ""), b.get("paths", []), b.get("ids", []), bool(b.get("numbered")), b.get("name", ""))
        if path == "/api/files/status":
            return copy_status()
        if path == "/api/files/stop":
            copy_job["stop"] = True
            return copy_status()
        if path == "/api/collection/browse":
            return browse_folder()
        if path == "/api/collection/folder_on":
            return set_folder_on((body or {}).get("folder", ""), bool((body or {}).get("on")))
        if path == "/api/delete":
            return delete_tracks((body or {}).get("ids") or [])
        if path == "/api/deleted/restore":
            return restore_track((body or {}).get("id"))
        if path == "/api/deleted":
            return deleted_list()
        if path == "/api/collection/remove_folder":
            return remove_folder((body or {}).get("folder", ""))
        if path == "/api/collection/scan":
            return start_scan((body or {}).get("folder") or settings()["folder"], bool((body or {}).get("refresh")))
        if path == "/api/collection/stop":
            scan["stop"] = True
            return scan_status()
        if path == "/api/collection/status":
            return scan_status() | {"sources": sources_status()}
        if path == "/api/identify/start":
            return start_identify((body or {}).get("source", ""))
        if path == "/api/identify/stop":
            return stop_identify()
        if path == "/api/identify/status":
            return identify_status(int(params.get("since", 0)))
        if path == "/api/identify/mixes":
            return mix_files()
        if path == "/api/rekordbox/sessions":
            return rekordbox_sessions()
        if path == "/api/rekordbox/analyse":
            return analyse_session((body or {}).get("id", ""))
        if path == "/api/analyse_ids":
            return analyse_ids((body or {}).get("ids", []))
        if path == "/api/rekordbox/playlists":
            return rekordbox_playlists()
        if path == "/api/rekordbox/cues":
            return save_cues((body or {}).get("changes", []))
        if path == "/api/rekordbox/save_playlist":
            return save_playlist((body or {}).get("name", ""), (body or {}).get("ids", []), (body or {}).get("folder"))
        if path == "/api/wantlists":
            return load_wantlists()
        if path == "/api/wantlists/save":
            return save_wantlists(body or {})
        if path == "/api/rekordbox/folders":
            return rekordbox_folders()
        if path == "/api/rekordbox/save":
            return save_session((body or {}).get("date", ""), (body or {}).get("lines", []))
        if path == "/api/window":
            return window_action((body or {}).get("action", ""))
        if path == "/api/mix":
            lines = [l.strip() for l in (body or {}).get("lines", []) if l.strip()][:40]
            return mix_suggestions(lines)
        return None

    def route(self, body=None):
        url = urllib.parse.urlparse(self.path)
        params = {k: v[0] for k, v in urllib.parse.parse_qs(url.query).items()}
        if url.path in ("/", "/index.html"):
            return self.send(200, (HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
        if url.path == "/cloud.js":  # the 3D cloud, built from the website's code (npm run build:cloud in client/)
            return self.send(200, (HERE / "cloud.js").read_bytes(), "text/javascript; charset=utf-8")
        if url.path == "/api/file":
            return self.send_file(collection_path(int(params.get("id", 0))))
        try:
            data = self.handle_api(url.path, params, body)
        except Exception as e:  # shown on the page
            return self.send_json({"error": str(e).splitlines()[0][:200] if str(e) else type(e).__name__}, 500)
        if data is None:
            return self.send(404, b"Not found", "text/plain")
        self.send_json(data)

    def send_file(self, path):
        """One of your own files, for the ▶ button; supports seeking (Range requests)."""
        if not path or not os.path.isfile(path):
            return self.send(404, b"Not found", "text/plain")
        size = os.path.getsize(path)
        start, end = 0, size - 1
        m = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range") or "")
        if m and not (m.group(1) or m.group(2)):
            m = None
        if m:
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(size - int(m.group(2)), 0)
        self.send_response(206 if m else 200)
        self.send_header("Content-Type", AUDIO_MIME.get(Path(path).suffix.lower(), "application/octet-stream"))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if m:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0:
                    chunk = f.read(min(65536, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except OSError:
            pass  # the browser stopped listening (seek or pause)

    def do_GET(self):
        self.route()

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except ValueError:
            body = {}
        self.route(body)

    def log_message(self, *args):
        pass  # keep the window quiet


def add_winget_ffmpeg_to_path() -> None:
    # A shortcut started from Explorer can miss a PATH change made since you logged in
    packages = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
    for bin_dir in sorted(packages.glob("Gyan.FFmpeg*/ffmpeg-*/bin"), reverse=True):
        os.environ["PATH"] = f"{bin_dir}{os.pathsep}{os.environ['PATH']}"
        return


# ---------------------------------------------------------------- Identify tracks (Shazam) and rekordbox History

# identify.py (the "Identify tracks" tool, one folder up) does the work; its messages come here instead of a console
MY_MIXES = r"Z:\__My Mixes"
identify_job = {"running": False, "stopping": False, "log": [], "status": "", "done": 0, "total": 0,
                "lines": [], "out": "", "error": "", "name": ""}
identify_ctl = {"loop": None, "task": None}


def identify_module():
    tools = str(HERE.parent)
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import identify
    return identify


def job_log(message) -> None:
    for line in str(message).split("\n"):
        identify_job["log"].append(line)
        m = re.match(r"\s*\[(\d+)/(\d+)\]", line)
        if m:  # "[12/202] …" (and "[3/15]" while re-checking doubtful samples)
            identify_job["done"], identify_job["total"] = int(m.group(1)), int(m.group(2))
    del identify_job["log"][:-3000]


def run_identify(text: str, every: int = 30, clip: int = 12):
    idf = identify_module()

    def fail(message):
        raise RuntimeError(str(message).strip())

    idf.log, idf.fail = job_log, fail
    idf.status_line = lambda t: identify_job.update(status=t.strip())
    idf.stopped_early = False
    source = None
    try:
        idf.check_prerequisites()
        source = idf.resolve(text)
        identify_job["name"] = source.name
        if identify_job["stopping"]:
            raise RuntimeError("Stopped before it started.")
        loop = asyncio.new_event_loop()
        identify_ctl["loop"] = loop
        task = loop.create_task(idf.identify(source.audio, source.name, every, clip))
        identify_ctl["task"] = task
        try:
            samples = loop.run_until_complete(task)
        finally:
            identify_ctl.update(loop=None, task=None)
            loop.close()
        rows = idf.build_tracklist(samples, every)
        if not any(found for _, found in rows):
            identify_job["error"] = "No tracks were recognised."
            return
        lines = [idf.format_line(n, found) for n, (_, found) in enumerate(rows, 1)]
        source.out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        identify_job.update(lines=lines, out=str(source.out_path))
        job_log(f"\nSaved to {source.out_path}")
    except BaseException as e:  # fail() above, Deezer / network trouble, or SystemExit from deep inside
        identify_job["error"] = (str(e).strip() or type(e).__name__)[:400]
    finally:
        if source is not None and source.temp_dir:
            shutil.rmtree(source.temp_dir, ignore_errors=True)
        identify_job.update(running=False, stopping=False, status="")


def start_identify(text: str):
    text = (text or "").strip().strip('"')
    if not text:
        raise ValueError("Paste a file path or a link first")
    if not identify_job["running"]:
        identify_job.update(running=True, stopping=False, log=[], status="", done=0, total=0, lines=[], out="", error="", name="")
        threading.Thread(target=run_identify, args=(text,), daemon=True).start()
    return identify_status(0)


def stop_identify():
    """Like Ctrl+C in the window: stops asking Shazam and writes the tracklist found so far."""
    if identify_job["running"]:
        identify_job["stopping"] = True
        loop, task = identify_ctl["loop"], identify_ctl["task"]
        if loop and task:
            loop.call_soon_threadsafe(task.cancel)
    return identify_status(0)


def identify_status(since: int):
    j = identify_job
    return {k: j[k] for k in ("running", "stopping", "status", "done", "total", "lines", "out", "error", "name")} | {
        "log": j["log"][since:], "log_end": len(j["log"])}


def mix_files():
    """Whole mixes to identify: your own mixes folder, and the long files in the analysed collection."""
    out, seen = [], set()
    if os.path.isdir(MY_MIXES):
        for root, _, names in os.walk(MY_MIXES):
            for n in names:
                p = os.path.join(root, n)
                if Path(n).suffix.lower() in AUDIO_TYPES and os.path.getsize(p) > 20 * 1048576:
                    seen.add(path_key(p))
                    # Folder and file: CD rips are just "01 Track 01", but their folder is the mix's name
                    folder = os.path.relpath(root, MY_MIXES)
                    name = Path(n).stem if folder == "." else f"{folder} › {Path(n).stem}"
                    out.append({"path": p, "name": name, "where": "My Mixes",
                                "done": Path(p).with_name(f"{Path(p).stem}_tracklist.txt").is_file()})
    with collection_lock:
        for p, r in collection["tracks"].items():
            if r.get("is_mix") and path_key(p) not in seen:
                out.append({"path": p, "name": Path(p).stem, "where": "DJ Library", "minutes": round((r.get("duration") or 0) / 60),
                            "done": Path(p).with_name(f"{Path(p).stem}_tracklist.txt").is_file()})
    return sorted(out, key=lambda m: (m["where"] != "My Mixes", m["name"].lower()))


def rekordbox_sessions():
    """Every rekordbox History session with tracks, newest first, as paste-ready lines."""
    import tempfile
    tools = str(HERE.parent)
    if tools not in sys.path:
        sys.path.insert(0, tools)
    import rekordbox_tracklist as rt
    temp = tempfile.mkdtemp(prefix="rt_history_")
    try:
        for name in ("master.db", "master.db-wal", "master.db-shm"):
            if (REKORDBOX_DIR / name).is_file():
                shutil.copy2(REKORDBOX_DIR / name, temp)
        sessions = rt.read_sessions(temp, with_paths=True)
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    session_cache.clear()
    out = []
    for sid, name, date, tracks in sessions:
        session_cache[str(sid)] = tracks
        out.append({"id": str(sid), "name": name, "date": str(date)[:16],
                    "lines": [f"{n:02d}. {f'{a} - {t}' if a else t}" for n, (a, t, _) in enumerate(tracks, 1)]})
    return out


session_cache = {}  # session id -> [(artist, title, path)], from the last read


# ---- How well one track goes into the next: key (Camelot steps), tempo (counting half / double time), energy

def camelot_parts(c):
    m = re.match(r"^(\d{1,2})([AB])$", c or "")
    return (int(m.group(1)), m.group(2)) if m else None


def key_fit(a, b):
    x, y = camelot_parts(a), camelot_parts(b)
    if not x or not y:
        return None, ""
    d = abs(x[0] - y[0])
    d = min(d, 12 - d)
    if x[1] == y[1]:
        if d == 0:
            return 100, "same key"
        if d == 1:
            return 90, "next key round the wheel"
        if d == 2:
            return 55, "two steps round the wheel (an energy lift at best)"
        return 15, "key clash"
    if d == 0:
        return 85, "relative major / minor"
    if d == 1:
        return 60, "diagonal step (works sometimes)"
    return 15, "key clash"


def tempo_gap(a, b):
    xs = [v for v in (a.get("bpm"), a.get("bpm_alt")) if v]
    ys = [v for v in (b.get("bpm"), b.get("bpm_alt")) if v]
    if not xs or not ys:
        return None
    return min(abs(x * f / y - 1) for x in xs for y in ys for f in (1, 2, 0.5)) * 100


def tempo_fit(gap):
    if gap is None:
        return None
    if gap <= 2:
        return 100
    if gap <= 4:
        return 85
    if gap <= 6:
        return 65
    if gap <= 8:
        return 45
    return max(0, 45 - (gap - 8) * 5)


def energy_fit(a, b):
    if not a.get("energy") or not b.get("energy"):
        return None
    d = abs(a["energy"] - b["energy"])
    return 100 if d <= 1 else 75 if d == 2 else 50 if d == 3 else 25


def transition(a, b):
    """Fit of mixing a into b, 0-100, from key (45 %), tempo (40 %) and energy (15 %), and what each part says."""
    k, why = key_fit(a.get("camelot"), b.get("camelot"))
    gap = tempo_gap(a, b)
    t = tempo_fit(gap)
    e = energy_fit(a, b)
    parts = [(w, v) for w, v in ((0.45, k), (0.40, t), (0.15, e)) if v is not None]
    score = round(sum(w * v for w, v in parts) / sum(w for w, _ in parts)) if parts else None
    return {"score": score, "key": k, "key_note": why, "tempo": t, "gap": None if gap is None else round(gap, 1),
            "energy": e, "energy_change": (b["energy"] - a["energy"]) if a.get("energy") and b.get("energy") else None}


def track_facts(path, artist, title, merged):
    r = merged.get(path_key(path))
    if r:
        return {"artist": r.get("artist") or artist, "title": r.get("title") or title, "bpm": r.get("bpm"), "bpm_alt": r.get("bpm_alt"),
                "camelot": r.get("camelot"), "key": r.get("key"), "energy": r.get("energy"), "id": r.get("id"), "known": True}
    # Not in the analysed collection: rekordbox's own BPM / key if it has them
    rb = rekordbox["tracks"].get(path_key(path)) or {}
    name, code = key_from_tag(rb.get("key") or "")
    return {"artist": artist, "title": title, "bpm": rb.get("bpm"), "bpm_alt": None, "camelot": code, "key": name,
            "energy": None, "id": None, "known": False}


def analyse_session(sid: str):
    tracks = session_cache.get(str(sid))
    if tracks is None:
        rekordbox_sessions()
        tracks = session_cache.get(str(sid))
    if not tracks:
        raise ValueError("That session wasn't found; press Read again")
    return analyse_tracks(tracks)


def analyse_ids(ids):
    """Analysis of tracks from the collection, by id (the playlist being built)."""
    tracks = []
    for i in ids:
        p = collection_path(int(i))
        if p:
            r = collection["tracks"].get(p, {})
            tracks.append((r.get("artist", ""), r.get("title", ""), p))
    if len(tracks) < 2:
        raise ValueError("Add at least two tracks first")
    return analyse_tracks(tracks)


def analyse_tracks(tracks):
    """tracks: [(artist, title, path)] in playing order."""
    with collection_lock:
        merged = {path_key(p): with_sources(p, r) for p, r in collection["tracks"].items() if not r.get("is_mix") and not r.get("error")}
        # Fillers and swaps only from the ticked folders
        shown = shown_folders()
        offered = {path_key(p) for p in collection["tracks"] if any(in_folder(p, f) for f in shown)}
    items = [track_facts(p, a, t, merged) for a, t, p in tracks]
    used = {path_key(p) for _, _, p in tracks}
    pool = [r for k, r in merged.items() if k not in used and k in offered and r.get("bpm") and r.get("camelot")]

    def brief(r, score=None):
        return {"id": r.get("id"), "artist": r.get("artist"), "title": r.get("title"), "bpm": r.get("bpm"),
                "camelot": r.get("camelot"), "key": r.get("key"), "energy": r.get("energy"), "score": score}

    def best_between(a, b, n=3):
        """Tracks that fit well after a and before b (or just after a / before b at the ends)."""
        ranked = []
        for r in pool:
            s1 = transition(a, r)["score"] if a else 100
            s2 = transition(r, b)["score"] if b else 100
            if s1 is None or s2 is None:
                continue
            ranked.append((min(s1, s2) + (s1 + s2) / 200, min(s1, s2), r))
        ranked.sort(key=lambda x: -x[0])
        return [brief(r, low) for _, low, r in ranked[:n]]

    steps = [transition(items[i], items[i + 1]) for i in range(len(items) - 1)]
    for i, st in enumerate(steps):
        if st["score"] is not None and st["score"] < 60:
            st["fillers"] = best_between(items[i], items[i + 1])
    for i, it in enumerate(items):
        around = [x["score"] for x in (steps[i - 1] if i > 0 else None, steps[i] if i < len(steps) else None) if x and x["score"] is not None]
        it["fit"] = round(sum(around) / len(around)) if around else None
        # A track that sits badly both coming in and going out (or at an end, its one transition)
        it["bad"] = bool(around) and max(around) < 60
        if it["bad"]:
            it["swaps"] = best_between(items[i - 1] if i > 0 else None, items[i + 1] if i + 1 < len(items) else None)
    scored = [x["score"] for x in steps if x["score"] is not None]
    return {"tracks": items, "steps": steps, "overall": round(sum(scored) / len(scored)) if scored else None,
            "rough": sum(1 for x in scored if x < 60), "unknown": sum(1 for it in items if not it["bpm"] or not it["camelot"])}


# ---- rekordbox playlists: read them, and save new ones into rekordbox (in a "Relative Tracks" folder)

PLAYLIST_FOLDER = "Relative Tracks"
# A dated copy of rekordbox's database before every save (beside the test copy when RT_REKORDBOX_DIR is set)
BACKUP_DIR = Path(os.environ["RT_REKORDBOX_DIR"]) / "backups" if os.environ.get("RT_REKORDBOX_DIR") else HERE / "rekordbox-backups"


def rekordbox_db_dir() -> Path:
    # RT_REKORDBOX_DIR: a copy to test saving against, instead of the real library
    return Path(os.environ.get("RT_REKORDBOX_DIR") or REKORDBOX_DIR)


def open_master(folder):
    import logging
    import warnings
    warnings.filterwarnings("ignore")
    logging.getLogger("pyrekordbox").setLevel(logging.ERROR)
    try:
        from pyrekordbox import MasterDatabase
    except ImportError:
        from pyrekordbox import Rekordbox6Database as MasterDatabase
    if os.environ.get("RT_REKORDBOX_DIR"):
        # testing against a copy: rekordbox being open doesn't matter (pyrekordbox would refuse to save otherwise)
        try:
            import pyrekordbox.masterdb.database as pdb
            pdb.get_rekordbox_pid = lambda *a, **k: 0
        except Exception:
            pass
    return MasterDatabase(path=os.path.join(str(folder), "master.db"))


def close_master(db):
    engine = db.session.get_bind() if db.session is not None else None
    db.close()
    if engine is not None:
        engine.dispose()


def collection_ids_by_path():
    with collection_lock:
        return {path_key(p): r.get("id") for p, r in collection["tracks"].items()}


def rekordbox_playlists():
    """Your normal rekordbox playlists (not smart ones or folders), in rekordbox's order, with their tracks."""
    import tempfile
    temp = tempfile.mkdtemp(prefix="rt_playlists_")
    try:
        for name in ("master.db", "master.db-wal", "master.db-shm"):
            if (rekordbox_db_dir() / name).is_file():
                shutil.copy2(rekordbox_db_dir() / name, temp)
        db = open_master(temp)
        try:
            ids = collection_ids_by_path()
            all_pl = db.get_playlist().all()
            names = {str(p.ID): p.Name for p in all_pl}
            out = []
            for p in sorted(all_pl, key=lambda p: (str(p.ParentID), p.Seq or 0)):
                if p.Attribute != 0:  # 1 = folder, 4 = smart playlist
                    continue
                songs = sorted(p.Songs, key=lambda s: s.TrackNo or 0)
                tracks = []
                for sp in songs:
                    c = sp.Content
                    if not c:
                        continue
                    tracks.append({"artist": c.ArtistName or "", "title": c.Title or "", "path": c.FolderPath or "",
                                   "id": ids.get(path_key(c.FolderPath or ""))})
                out.append({"id": str(p.ID), "name": p.Name, "folder": names.get(str(p.ParentID), ""), "tracks": tracks})
        finally:
            close_master(db)
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    return out


def rekordbox_running() -> bool:
    out = subprocess.run(["tasklist", "/FI", "IMAGENAME eq rekordbox.exe", "/NH"], capture_output=True, text=True).stdout
    return "rekordbox.exe" in out.lower()


# ---- Named want lists (sets built over time), kept in a file so they don't depend on the browser's storage

WANTLISTS_FILE = Path(os.environ.get("RT_WANTLISTS") or HERE / "wantlists.json")  # RT_WANTLISTS: a test file instead


def load_wantlists():
    try:
        return json.loads(WANTLISTS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_wantlists(book: dict):
    lists = book.get("lists")
    if not isinstance(lists, dict) or not lists:
        raise ValueError("Nothing to save")
    clean = {"current": str(book.get("current") or next(iter(lists))), "lists": {}}
    for name, lst in lists.items():
        items = [{"uid": str(i.get("uid", "")), "artist": str(i.get("artist", "")), "title": str(i.get("title", ""))}
                 for i in (lst or {}).get("items", []) if isinstance(i, dict)]
        clean["lists"][str(name)[:120]] = {"items": items, "changed": (lst or {}).get("changed") or time.strftime("%Y-%m-%d %H:%M")}
    tmp = WANTLISTS_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(clean, indent=1), encoding="utf-8")
    os.replace(tmp, WANTLISTS_FILE)
    return {"ok": True}


def rekordbox_folders():
    """rekordbox's playlist folders ("A / B" for one inside another), for Save as."""
    import tempfile
    temp = tempfile.mkdtemp(prefix="rt_folders_")
    try:
        for name in ("master.db", "master.db-wal", "master.db-shm"):
            if (rekordbox_db_dir() / name).is_file():
                shutil.copy2(rekordbox_db_dir() / name, temp)
        db = open_master(temp)
        try:
            all_pl = {str(p.ID): p for p in db.get_playlist().all()}
            def full(p):
                parts, seen = [], set()
                while p is not None and str(p.ID) not in seen:
                    seen.add(str(p.ID))
                    parts.append(p.Name)
                    p = all_pl.get(str(p.ParentID))
                return " / ".join(reversed(parts))
            folders = sorted(({"id": str(p.ID), "name": full(p)} for p in all_pl.values() if p.Attribute == 1), key=lambda f: f["name"].lower())
        finally:
            close_master(db)
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    return folders


def save_playlist(name: str, ids: list, folder_id=None):
    """folder_id: None = the Relative Tracks folder (made if missing), "root" = top level, else a folder's id."""
    """Writes a new playlist into rekordbox's database. Only with rekordbox closed; backs the database up first;
    only adds (a new playlist in the Relative Tracks folder); reads it back to check."""
    name = re.sub(r"\s+", " ", (name or "")).strip()[:120]
    if not name:
        raise ValueError("Give the playlist a name first")
    folder = rekordbox_db_dir()
    if not (folder / "master.db").is_file():
        raise ValueError("rekordbox's library wasn't found")
    if not os.environ.get("RT_REKORDBOX_DIR") and rekordbox_running():
        raise ValueError("Close rekordbox first, then press Save again (rekordbox would overwrite the new playlist)")
    paths = [collection_path(int(i)) for i in ids]
    paths = [p for p in paths if p]
    if not paths:
        raise ValueError("The playlist is empty")
    # Backup: a dated copy of the database files
    stamp = time.strftime("%Y-%m-%d %H-%M-%S")
    backup = BACKUP_DIR / stamp
    backup.mkdir(parents=True, exist_ok=True)
    for n in ("master.db", "master.db-wal", "master.db-shm"):
        if (folder / n).is_file():
            shutil.copy2(folder / n, backup / n)
    db = open_master(folder)
    missing = []
    try:
        contents = {path_key(c.FolderPath or ""): c for c in db.get_content().all()}
        found = []
        for p in paths:
            c = contents.get(path_key(p))
            if c is None:
                missing.append(Path(p).name)
            else:
                found.append(c)
        if not found:
            raise ValueError("None of these tracks are in rekordbox's collection yet")
        if folder_id == "root":
            parent = None
        elif folder_id:
            parent = next((pl for pl in db.get_playlist().all() if pl.Attribute == 1 and str(pl.ID) == str(folder_id)), None)
            if parent is None:
                raise ValueError("That rekordbox folder wasn't found; press Read again")
        else:
            parent = next((pl for pl in db.get_playlist().all() if pl.Attribute == 1 and pl.Name == PLAYLIST_FOLDER), None)
            if parent is None:
                parent = db.create_playlist_folder(PLAYLIST_FOLDER)
        parent_id = str(parent.ID) if parent is not None else "root"
        taken = {pl.Name for pl in db.get_playlist().all() if (str(pl.ParentID) == parent_id) or (parent is None and str(pl.ParentID) in ("root", "0", "None", ""))}
        final = name
        n = 2
        while final in taken:
            final = f"{name} ({n})"
            n += 1
        parent_name = parent.Name if parent is not None else "top level"
        playlist = db.create_playlist(final, parent=parent)
        for c in found:
            db.add_to_playlist(playlist, c)
        db.commit()
        new_id = str(playlist.ID)
    finally:
        close_master(db)
    # Check: read it back from the database on disk
    check = open_master(folder)
    try:
        q = check.get_playlist(ID=new_id)  # the playlist itself, or a query for it, depending on the version
        pl = q.one_or_none() if hasattr(q, "one_or_none") else q
        saved = len(pl.Songs) if pl is not None else 0
    finally:
        close_master(check)
    if saved != len(found):
        raise ValueError(f"Saved, but reading it back found {saved} of {len(found)} tracks. The backup is in {backup}")
    # Keep the last 20 backups
    for old in sorted(BACKUP_DIR.iterdir())[:-20]:
        shutil.rmtree(old, ignore_errors=True)
    return {"name": final, "folder": parent_name, "tracks": saved, "missing": missing, "backup": str(backup)}


def save_cues(changes: list):
    """Markers -> rekordbox memory cues. changes: [{id: collection id, add: [{ms, name}], remove: [cue id],
    rename: {cue id: name}}]. Only with rekordbox closed; backs the database up first; only touches memory cues
    (Kind 0) of these tracks; reads them back to check; then re-reads the library."""
    folder = rekordbox_db_dir()
    if not (folder / "master.db").is_file():
        raise ValueError("rekordbox's library wasn't found")
    if not os.environ.get("RT_REKORDBOX_DIR") and rekordbox_running():
        raise ValueError("Close rekordbox first, then press Save again (rekordbox would overwrite the markers)")
    jobs = []
    for ch in changes or []:
        path = collection_path(int(str(ch.get("id", "0")).lstrip("c") or 0))
        if path:
            jobs.append((path, ch))
    if not jobs:
        raise ValueError("Nothing to save")
    stamp = time.strftime("%Y-%m-%d %H-%M-%S")
    backup = BACKUP_DIR / stamp
    backup.mkdir(parents=True, exist_ok=True)
    for n in ("master.db", "master.db-wal", "master.db-shm"):
        if (folder / n).is_file():
            shutil.copy2(folder / n, backup / n)
    import datetime
    import uuid
    from pyrekordbox.masterdb import DjmdCue
    db = open_master(folder)
    expect, missing, added, removed, renamed = {}, [], 0, 0, 0
    try:
        contents = {path_key(c.FolderPath or ""): c for c in db.get_content().all()}
        now = datetime.datetime.now()
        for path, ch in jobs:
            c = contents.get(path_key(path))
            if c is None:
                missing.append(Path(path).name)
                continue
            mine = {str(q.ID): q for q in db.query(DjmdCue).filter(DjmdCue.ContentID == str(c.ID)).all()}
            for cid in ch.get("remove") or []:
                q = mine.get(str(cid))
                if q is not None and int(q.Kind or 0) == 0:
                    db.delete(q)
                    mine.pop(str(cid))
                    removed += 1
            for cid, name in (ch.get("rename") or {}).items():
                q = mine.get(str(cid))
                if q is not None and int(q.Kind or 0) == 0:
                    q.Comment = str(name)[:255] or None
                    q.updated_at = now
                    renamed += 1
            for m in ch.get("add") or []:
                ms = max(0, int(round(float(m.get("ms", 0)))))
                q = DjmdCue(ID=str(db.generate_unused_id(DjmdCue, is_28_bit=False)), ContentID=str(c.ID),
                            InMsec=ms, InFrame=int(ms * 150 // 1000), InMpegFrame=0, InMpegAbs=0,
                            OutMsec=-1, OutFrame=0, OutMpegFrame=0, OutMpegAbs=0, Kind=0, Color=-1,
                            Comment=(str(m.get("name") or "")[:255] or None),
                            ContentUUID=c.UUID, UUID=str(uuid.uuid4()),
                            rb_data_status=0, rb_local_data_status=0, rb_local_deleted=0, rb_local_synced=0,
                            created_at=now, updated_at=now)
                db.add(q)
                mine[q.ID] = q
                added += 1
            expect[str(c.ID)] = sorted((int(q.InMsec), q.Comment or "") for q in mine.values() if int(q.Kind or 0) == 0)
        db.commit()
    finally:
        close_master(db)
    # Check: read the memory cues back from the database on disk
    check = open_master(folder)
    try:
        for cid, want in expect.items():
            got = sorted((int(q.InMsec), q.Comment or "") for q in check.query(DjmdCue).filter(DjmdCue.ContentID == cid).all() if int(q.Kind or 0) == 0)
            if got != want:
                raise ValueError(f"Saved, but reading the markers back didn't match. The backup is in {backup}")
    finally:
        close_master(check)
    for old in sorted(BACKUP_DIR.iterdir())[:-20]:
        shutil.rmtree(old, ignore_errors=True)
    load_rekordbox()  # so the page shows what rekordbox now has
    return {"added": added, "removed": removed, "renamed": renamed, "tracks": len(expect), "missing": missing, "backup": str(backup)}


def save_session(date: str, lines: list):
    """A session's tracklist to Downloads, named like the Rekordbox tracklist shortcut does."""
    folder = Path.home() / "Downloads"
    folder = folder if folder.is_dir() else Path.home()
    safe = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", str(date)[:10]).strip(" .") or "rekordbox"
    path = folder / f"rekordbox {safe} ({len(lines)} tracks)_tracklist.txt"
    path.write_text("\n".join(str(l) for l in lines) + "\n", encoding="utf-8")
    return {"path": str(path)}


# ---------------------------------------------------------------- The app window

def app_window_handle():
    """The browser window showing this page: a Chrome-style window titled Relative Tracks (the one in front
    if there are several, since a button in it was just clicked)."""
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            title = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, title, 256)
            cls = ctypes.create_unicode_buffer(64)
            user32.GetClassNameW(hwnd, cls, 64)
            if title.value == "Relative Tracks" and cls.value.startswith("Chrome_WidgetWin"):
                found.append(hwnd)
        return True

    user32.EnumWindows(each, 0)
    front = user32.GetForegroundWindow()
    return front if front in found else (found[0] if found else None)


def window_action(action: str):
    """Minimise, close, or switch full screen on and off, for the page's own window buttons
    (a page can't do these itself)."""
    import ctypes
    user32 = ctypes.windll.user32
    hwnd = app_window_handle()
    if not hwnd:
        raise ValueError("The Relative Tracks window wasn't found")
    if action == "minimise":
        user32.ShowWindow(hwnd, 6)  # SW_MINIMIZE
    elif action == "close":
        user32.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE: closing the window stops the app
    elif action == "fullscreen":
        # The browser's own full screen (F11): press F11 in that window
        user32.SetForegroundWindow(hwnd)
        user32.keybd_event(0x7A, 0, 0, 0)
        user32.keybd_event(0x7A, 0, 2, 0)
    else:
        raise ValueError(f"Unknown window action: {action}")
    return {"ok": True}


def find_browser() -> str | None:
    """Brave, Chrome or Edge: they can open a page as its own app window."""
    roots = [os.environ.get(v, "") for v in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
    for rel in (r"BraveSoftware\Brave-Browser\Application\brave.exe", r"Google\Chrome\Application\chrome.exe",
                r"Microsoft\Edge\Application\msedge.exe"):
        for root in roots:
            if root and os.path.isfile(os.path.join(root, rel)):
                return os.path.join(root, rel)
    return None


def open_app_window(address: str):
    """Opens the page as an app window in full screen (like F11), with no tabs, address bar or title bar; the page
    draws its own minimise / full screen / close buttons. Leaving full screen gives a maximised window. Returns the browser process, or None if it fell back to a normal tab.
    It gets a profile of its own, so its process ends exactly when this window is closed."""
    browser = find_browser()
    if not browser:
        webbrowser.open(address)
        return None
    profile = Path(os.environ.get("LOCALAPPDATA", str(HERE))) / "RelativeTracks" / os.environ.get("RT_PROFILE", "browser")
    return subprocess.Popen([
        browser, f"--app={address}", "--start-maximized", "--start-fullscreen", f"--user-data-dir={profile}",
        "--no-first-run", "--no-default-browser-check", "--disable-features=Translate",
    ])


def main() -> None:
    if not shutil.which("ffmpeg"):
        add_winget_ffmpeg_to_path()
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        stop_with_message("ffmpeg was not found. Install it with:   winget install ffmpeg")
    address = f"http://localhost:{PORT}/"
    # The standard queue holds 5 waiting connections, and Windows refuses the rest outright ("Failed to fetch"
    # on the page) while analysis keeps the server busy
    ThreadingHTTPServer.request_queue_size = 128
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError:
        # Already running (e.g. the shortcut was double-clicked twice): just open another window on it
        open_app_window(address)
        return
    print(f"Relative Tracks is running at {address}")
    start_background_jobs()
    threading.Thread(target=bin_keeper, daemon=True).start()
    if "--no-browser" in sys.argv:
        print("Press Ctrl+C to stop.")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        return
    # Serve in the background; closing the app window stops everything
    threading.Thread(target=server.serve_forever, daemon=True).start()
    window = open_app_window(address)
    try:
        if window:
            window.wait()
        else:  # a normal browser tab: there's no window to wait for, so run until stopped
            print("Keep this window open while you use it; close it to stop.")
            threading.Event().wait()
    except KeyboardInterrupt:
        pass
    # Identifying: stop and write the tracklist found so far (up to 20 s)
    if identify_job["running"]:
        stop_identify()
        for _ in range(40):
            if not identify_job["running"]:
                break
            time.sleep(0.5)
    # A scan still running: let the tracks in progress finish and save (up to half a minute)
    if scan.get("running"):
        scan["stop"] = True
        for _ in range(60):
            if not scan.get("running"):
                break
            time.sleep(0.5)
    server.shutdown()


if __name__ == "__main__":
    main()
