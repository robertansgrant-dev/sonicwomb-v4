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

import json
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
COLLECTION_FILE = HERE / "collection.json"  # analysis of your own files
SETTINGS_FILE = HERE / "settings.json"
DEFAULT_FOLDER = r"Z:\__DJ Library"
MIX_LENGTH = 20 * 60  # files longer than this are mixes, not tracks
WINDOW = 180  # seconds analysed per track, from a quarter of the way in (past the intro)

collection_lock = threading.Lock()
try:
    collection = json.loads(COLLECTION_FILE.read_text(encoding="utf-8"))
except (OSError, ValueError):
    collection = {"next_id": 1, "tracks": {}}  # tracks: file path -> analysis
scan = {"running": False, "stop": False, "done": 0, "total": 0, "errors": 0, "started": 0.0, "message": ""}


def settings():
    try:
        return json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"folder": DEFAULT_FOLDER}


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


def save_collection():
    with collection_lock:
        text = json.dumps(collection)
    tmp = COLLECTION_FILE.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, COLLECTION_FILE)


def run_scan(folder: str):
    """Analyses new or changed files in folder (and its subfolders), three at a time."""
    from concurrent.futures import ThreadPoolExecutor
    try:
        scan.update(message=f"Looking for music in {folder}…", done=0, total=0, errors=0, started=time.time())
        files = {}
        for root, _, names in os.walk(folder):
            for n in names:
                if Path(n).suffix.lower() in AUDIO_TYPES:
                    p = os.path.join(root, n)
                    try:
                        st = os.stat(p)
                    except OSError:
                        continue
                    files[p] = (st.st_size, int(st.st_mtime))
        with collection_lock:
            tracks = collection["tracks"]
            for p in [p for p in tracks if p.startswith(folder) and p not in files]:
                del tracks[p]  # deleted or moved
            todo = [p for p, (size, mtime) in files.items()
                    if p not in tracks or (tracks[p].get("size"), tracks[p].get("mtime")) != (size, mtime)]
        scan.update(total=len(todo), message="", started=time.time())

        def work(p):
            if scan["stop"]:
                return
            try:
                record = analyse_file(p)
            except Exception as e:  # unreadable file: remembered, so it isn't retried every scan
                record = {"artist": "", "title": Path(p).stem, "error": (str(e).splitlines() or ["failed"])[0][:120]}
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

        with ThreadPoolExecutor(3) as pool:
            list(pool.map(work, todo))
        save_collection()
        scan["message"] = ("Stopped. " if scan["stop"] else "Done. ") + f"{len(collection['tracks'])} files analysed."
    except Exception as e:
        scan["message"] = f"Scan failed: {e}"
    finally:
        scan.update(running=False, stop=False)


def start_scan(folder: str):
    folder = os.path.normpath(folder.strip().strip('"'))
    if not os.path.isdir(folder):
        raise RuntimeError(f"Folder not found: {folder}")
    if not scan["running"]:
        SETTINGS_FILE.write_text(json.dumps({"folder": folder}), encoding="utf-8")
        scan.update(running=True, stop=False, done=0, total=0)
        threading.Thread(target=run_scan, args=(folder,), daemon=True).start()
    return scan_status()


def scan_status():
    left = None
    if scan["running"] and scan["done"] >= 3:
        left = round((time.time() - scan["started"]) / scan["done"] * (scan["total"] - scan["done"]))
    return {k: scan[k] for k in ("running", "done", "total", "errors", "message")} | {"seconds_left": left}


def collection_list():
    folder = settings()["folder"]
    with collection_lock:
        tracks = [{k: v for k, v in r.items() if k not in ("size", "mtime")} | {"file": os.path.relpath(p, folder)}
                  for p, r in collection["tracks"].items() if p.startswith(folder)]
    return {"folder": folder, "scan": scan_status(), "tracks": tracks}


def collection_path(track_id: int):
    with collection_lock:
        return next((p for p, r in collection["tracks"].items() if r.get("id") == track_id), None)


# ---------------------------------------------------------------- Server

class Handler(BaseHTTPRequestHandler):
    def send(self, code: int, body: bytes, kind: str):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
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
        if path == "/api/collection/scan":
            return start_scan((body or {}).get("folder") or settings()["folder"])
        if path == "/api/collection/stop":
            scan["stop"] = True
            return scan_status()
        if path == "/api/collection/status":
            return scan_status()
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
