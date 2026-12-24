#!/usr/bin/env python3
"""
Identify the tracks in a DJ mix with Shazam (via shazamio) and write a tracklist
that pastes straight into the SonicWomb admin tracklist box ("01. Artist - Track").

Usage:  python tools/identify.py path\\to\\mix.mp3 [more mixes or links...] [--every 30] [--clip 12]
        or drop mixes onto the "Identify tracks" desktop shortcut (runs with --pause)

A link works too: a sonicwomb.com share link (/mix/12) is read straight from the site;
Mixcloud, SoundCloud, YouTube and other links are downloaded with yt-dlp to a temp folder
first (deleted afterwards). Their tracklists are saved in your Downloads folder.
With nothing given it asks, and offers a link you've just copied.

Every --every seconds a --clip second sample is cut with ffmpeg and sent to Shazam.
A track only gets a row when Shazam names it in at least two samples (one-off names are
usually wrong guesses during blends); versions of one track (remix names, "!", feat.) count
as the same track, and a short run inside another track is ignored. A stretch of 1.5 minutes
or more with no kept track becomes an "Unknown" row.
After the main pass, any match that disagrees with the samples around it is asked again
8 s either side; those answers count as extra samples, so repeated guesses are confirmed
and one-off ones are outvoted (about 20-30% more requests).
See tools/README.md.
"""

import argparse
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

MIN_GAP_BETWEEN_REQUESTS = 20.0  # seconds; measured Dec 2026, Shazam lets ~3 requests a minute through
MAX_GAP_BETWEEN_REQUESTS = 60.0  # slowest pace when Shazam keeps refusing
SLOW_REQUEST = 5.0  # a request taking longer than this was refused and retried by shazamio
RETRY_WAITS = [15, 30, 60]  # seconds to wait before each retry after an error
# Longest one request may take (shazamio's own quiet retries included). Without a limit, a connection
# Shazam dropped left the run waiting for ever (Dec 2026: stuck overnight at sample 136 of 202)
SHAZAM_TIMEOUT = 120
RECHECK_RUN = 2  # a match heard this many samples in a row or fewer, unlike its neighbours, is asked again
RECHECK_OFFSETS = [-8, 8]  # seconds either side of a doubtful sample to ask Shazam again

SONICWOMB_API = "https://sonicwomb-api.fly.dev/api"

stopped_early = False  # set by Ctrl+C; skips any remaining mixes

FFMPEG_HELP = """ffmpeg was not found on your PATH.
Install it with:   winget install ffmpeg
(or download it from https://ffmpeg.org and add its bin folder to PATH),
then open a new terminal and run this again."""


def fail(message: str) -> None:
    print(message, file=sys.stderr)
    sys.exit(1)


def log(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def status_line(text: str) -> None:
    """A line rewritten in place (download progress). The Relative Tracks app replaces this and log()."""
    sys.stderr.write(f"\r{text}")
    sys.stderr.flush()


def add_winget_ffmpeg_to_path() -> None:
    # A shortcut started from Explorer can miss a PATH change made since you logged in
    packages = Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft" / "WinGet" / "Packages"
    for bin_dir in sorted(packages.glob("Gyan.FFmpeg*/ffmpeg-*/bin"), reverse=True):
        os.environ["PATH"] = f"{bin_dir}{os.pathsep}{os.environ['PATH']}"
        return


def check_prerequisites() -> None:
    if not shutil.which("ffmpeg"):
        add_winget_ffmpeg_to_path()
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        fail(FFMPEG_HELP)
    try:
        import shazamio  # noqa: F401
    except ImportError:
        fail("shazamio is not installed. Install it with:   pip install shazamio")


def clock(seconds: float) -> str:
    s = int(seconds)
    return f"{s // 3600}:{s % 3600 // 60:02d}:{s % 60:02d}"


def audio_length(path) -> float:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True,
    )
    try:
        return float(result.stdout.strip())
    except ValueError:
        fail(f"ffmpeg couldn't read '{path}'. Is it an audio file?\n{result.stderr.strip()}")


def cut_clip(path, start: float, length: int, clip_file: str) -> bool:
    """Cuts one clip; False if the audio couldn't be read (after a few tries: links and network drives hiccup)."""
    # Mono 16 kHz is all Shazam needs; -ss before -i seeks quickly
    command = ["ffmpeg", "-v", "error", "-y", "-ss", str(start), "-t", str(length),
               "-i", str(path), "-ac", "1", "-ar", "16000", clip_file]
    for wait in [5, 15, 30, None]:
        try:
            subprocess.run(command, check=True, timeout=180, capture_output=True)
            return True
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
            if isinstance(e, subprocess.TimeoutExpired):
                reason = "took too long"
            else:
                lines = (e.stderr or b"").decode("utf-8", "replace").strip().splitlines()
                reason = lines[-1][:120] if lines else "ffmpeg error"
            if wait is None:
                log(f"    Couldn't read the audio at {clock(start)} ({reason}); counting this sample as no match")
                return False
            log(f"    Couldn't read the audio at {clock(start)} ({reason}); trying again in {wait}s")
            time.sleep(wait)


async def recognise(shazam, clip_file: str):
    """Returns (artist, title), or None when Shazam finds no match."""
    for attempt in range(len(RETRY_WAITS) + 1):
        try:
            out = await asyncio.wait_for(shazam.recognize(clip_file), SHAZAM_TIMEOUT)
            break
        except Exception as e:  # network errors, rate limiting, no answer in time
            if isinstance(e, asyncio.TimeoutError):
                e = Exception(f"no answer in {SHAZAM_TIMEOUT}s")
            if attempt == len(RETRY_WAITS):
                log(f"    Shazam didn't answer ({short_error(e)}); counting this sample as no match")
                return None
            log(f"    Shazam didn't answer ({short_error(e)}); trying again in {RETRY_WAITS[attempt]}s")
            await asyncio.sleep(RETRY_WAITS[attempt])
    track = out.get("track")
    if not track or not track.get("title"):
        return None
    return (track.get("subtitle") or "").strip(), track["title"].strip()


class Asker:
    """Sends clips to Shazam at a pace it accepts, slowing down when it starts refusing."""
    def __init__(self, shazam, path, clip: int, clip_file: str):
        self.shazam, self.path, self.clip, self.clip_file = shazam, path, clip, clip_file
        self.gap = MIN_GAP_BETWEEN_REQUESTS
        self.last_request = 0.0

    async def ask(self, start: float):
        if not cut_clip(self.path, start, self.clip, self.clip_file):
            return None
        wait = self.gap - (time.monotonic() - self.last_request)
        if wait > 0:
            await asyncio.sleep(wait)
        self.last_request = time.monotonic()
        found = await recognise(self.shazam, self.clip_file)
        # Shazam rate-limits by refusing requests, which shazamio retries quietly; back off when that happens
        if time.monotonic() - self.last_request > SLOW_REQUEST:
            if self.gap < MAX_GAP_BETWEEN_REQUESTS:
                self.gap = min(self.gap * 1.25, MAX_GAP_BETWEEN_REQUESTS)
                log(f"    Shazam is slowing us down; now waiting {self.gap:.0f}s between samples")
        else:
            self.gap = max(self.gap * 0.98, MIN_GAP_BETWEEN_REQUESTS)
        return found


def describe(found) -> str:
    return f"{found[0]} - {found[1]}" if found else "no match"


def doubtful(samples):
    """Indexes of matches that disagree with the samples either side of them: a one- or
    two-sample run of a track that isn't heard just before or after. These get asked again."""
    keys = [track_key(f) if f else None for _, f in samples]
    out = []
    i = 0
    while i < len(keys):
        j = i
        while j + 1 < len(keys) and keys[j + 1] == keys[i]:
            j += 1
        if keys[i] and j - i < RECHECK_RUN:
            # Neighbours, skipping misses (a match next to a miss isn't in doubt on its own)
            before = next((k for k in reversed(keys[:i]) if k), None)
            after = next((k for k in keys[j + 1:] if k), None)
            if keys[i] != before and keys[i] != after and (before or after):
                out.extend(range(i, j + 1))
        i = j + 1
    return out


async def recheck(asker: Asker, samples, length: float):
    """Asks Shazam again a little either side of each doubtful sample. Every answer is added
    as an extra sample, so a guess Shazam repeats gains hits and a one-off guess is outvoted
    by the track around it."""
    todo = doubtful(samples)
    if not todo:
        return
    log(f"\nChecking {len(todo)} doubtful samples again ({len(todo) * len(RECHECK_OFFSETS)} more requests)...")
    extra = []
    for n, i in enumerate(todo, 1):
        start, first = samples[i]
        answers = []
        for offset in RECHECK_OFFSETS:
            if 0 <= start + offset and start + offset + 5 < length:
                found = await asker.ask(start + offset)
                extra.append((start + offset, found))
                answers.append(describe(found))
        log(f"  [{n}/{len(todo)}] {clock(start)}  {describe(first)}  ->  again: {', '.join(answers)}")
    samples.extend(extra)
    samples.sort(key=lambda s: s[0])


async def identify(path, name: str, every: int, clip: int):
    """Returns a list of (time in mix, (artist, title) or None), one per sample.
    path is a local file or a direct link to an audio file."""
    from shazamio import Shazam

    length = audio_length(path)
    starts = []
    t = every / 2  # first sample half an interval in, skipping the very start
    while t + 5 < length:
        starts.append(t)
        t += every
    minutes = len(starts) * (MIN_GAP_BETWEEN_REQUESTS + 1) / 60
    log(f"{name}: {clock(length)} long, {len(starts)} samples (at least {minutes:.0f} min, plus a few re-checks). "
        "Ctrl+C stops early and keeps what's found.")

    clip_file = os.path.join(tempfile.gettempdir(), f"sw_identify_{os.getpid()}.wav")
    samples = []
    try:
        async with Shazam() as shazam:
            asker = Asker(shazam, path, clip, clip_file)
            for i, start in enumerate(starts, 1):
                found = await asker.ask(start)
                samples.append((start, found))
                log(f"  [{i}/{len(starts)}] {clock(start)}  {describe(found)}")
            await recheck(asker, samples, length)
    except (KeyboardInterrupt, asyncio.CancelledError):
        global stopped_early
        stopped_early = True
        log("\nStopped early; writing the tracks found so far.")
    except Exception as e:  # anything unexpected: keep what's been found rather than lose it all
        stopped_early = True
        log(f"\nSomething went wrong ({short_error(e)}); writing the tracks found so far.")
    finally:
        if os.path.exists(clip_file):
            os.remove(clip_file)
    return samples


@dataclass
class Source:
    """Something to identify: where ffmpeg reads the audio, and where the tracklist goes."""
    audio: object  # Path, or a direct link ffmpeg can read
    name: str  # shown in the log
    out_path: Path
    temp_dir: str | None = None  # downloaded audio, deleted when done


def is_link(text: str) -> bool:
    return bool(re.match(r"https?://", text.strip().strip('"'), re.I))


def downloads_folder() -> Path:
    folder = Path.home() / "Downloads"
    return folder if folder.is_dir() else Path.home()


def safe_name(title: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", title).strip(" .")
    return name[:120] or "mix"


def link_from_url_file(path: Path) -> str | None:
    # A link dragged from the browser onto the desktop becomes a .url file
    if path.suffix.lower() != ".url":
        return None
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if line.lower().startswith("url="):
            return line[4:].strip()
    return None


def fetch_json(url: str):
    request = urllib.request.Request(url, headers={"User-Agent": "sonicwomb-identify"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.load(response)


def sonicwomb_source(url: str):
    """A sonicwomb.com share link: a Source reading the audio file straight from the site,
    or a YouTube link for video items. None if it isn't a sonicwomb item link."""
    m = re.match(r"https?://(?:www\.)?sonicwomb\.com/(?:mix|track|field|video)/(\d+)", url.strip(), re.I)
    if not m:
        return None
    item_id = int(m.group(1))
    try:
        items = fetch_json(f"{SONICWOMB_API}/mixes")
    except Exception as e:
        fail(f"Couldn't reach sonicwomb.com to look up {url}\n{e}")
    item = next((i for i in items if i.get("id") == item_id), None)
    if not item:
        fail(f"No item {item_id} on sonicwomb.com ({url})")
    title = item.get("title") or f"item {item_id}"
    if item.get("filename"):
        audio = f"{SONICWOMB_API}/audio/{urllib.parse.quote(item['filename'])}"
        return Source(audio, title, downloads_folder() / f"{safe_name(title)}_tracklist.txt")
    if item.get("youtube_id"):
        return f"https://www.youtube.com/watch?v={item['youtube_id']}"
    fail(f"'{title}' on sonicwomb.com has no audio file")


class QuietLogger:
    """Keeps yt-dlp's own messages out of the window; failures still arrive as exceptions."""
    def debug(self, msg):
        pass

    def info(self, msg):
        pass

    def warning(self, msg):
        pass

    def error(self, msg):
        pass


def short_error(e: Exception) -> str:
    """First line of an error, without yt-dlp's 'ERROR: [site] id:' prefix, kept short."""
    text = str(e).strip().splitlines()[0] if str(e).strip() else type(e).__name__
    text = re.sub(r"^ERROR:\s*", "", text)
    text = re.sub(r"^\[[^\]]+\]\s*([\w-]+:\s+)?", "", text)  # yt-dlp's "[site] id: " prefix
    return text[:200]


def download_source(url: str) -> Source:
    """Mixcloud, SoundCloud, YouTube and the like: download the audio with yt-dlp."""
    try:
        import yt_dlp
    except ImportError:
        fail("To identify a link from Mixcloud, SoundCloud or YouTube, install yt-dlp with:   pip install yt-dlp")
    temp_dir = tempfile.mkdtemp(prefix="sw_identify_")
    log(f"Downloading the audio from {url} (deleted again when done)...")
    shown = [-1]

    def progress(d):
        # One short line, rewritten in place, and only when the whole percentage goes up
        # (yt-dlp's own progress line is too long for the window and wraps on every update)
        if d.get("status") != "downloading":
            return
        total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
        done = d.get("downloaded_bytes") or 0
        pct = min(int(done * 100 / total), 99) if total else 0
        if pct > shown[0]:  # yt-dlp revises its size estimate, so never step backwards
            shown[0] = pct
            status_line(f"  Downloading: {pct}%  ({done / 1048576:.0f} MB)   ")

    options = {
        "format": "bestaudio/best",
        "outtmpl": os.path.join(temp_dir, "audio.%(ext)s"),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "progress_hooks": [progress],
        "logger": QuietLogger(),
    }
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=True)
    except Exception as e:
        shutil.rmtree(temp_dir, ignore_errors=True)
        fail(f"\nCouldn't download {url}\n{short_error(e)}")
    status_line("  Downloaded.                              \n")
    files =[f for f in Path(temp_dir).iterdir() if f.is_file()]
    if not files:
        shutil.rmtree(temp_dir, ignore_errors=True)
        fail(f"Nothing was downloaded from {url}")
    title = (info or {}).get("title") or "mix"
    return Source(max(files, key=lambda f: f.stat().st_size), title,
                  downloads_folder() / f"{safe_name(title)}_tracklist.txt", temp_dir)


def resolve(text: str) -> Source:
    """Turns a file path, a .url shortcut or a link into a Source."""
    text = text.strip().strip('"')
    if not is_link(text):
        path = Path(text).expanduser()
        if not path.is_file():
            fail(f"File not found: {path}")
        link = link_from_url_file(path)
        if not link:
            return Source(path, path.name, path.with_name(f"{path.stem}_tracklist.txt"))
        text = link
    found = sonicwomb_source(text)
    if isinstance(found, Source):
        log(f"Reading '{found.name}' straight from sonicwomb.com")
        return found
    return download_source(found or text)


def clipboard_link() -> str | None:
    result = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Clipboard -Raw"],
                            capture_output=True, text=True, encoding="utf-8", errors="ignore")
    text = (result.stdout or "").strip()
    return text if is_link(text) and "\n" not in text else None


def ask_for_mix() -> str:
    link = clipboard_link()
    print("Drag a mix file into this window, or paste a link (right-click or Ctrl+V), then press Enter.")
    if link:
        print(f"Or just press Enter to use the link you copied:\n  {link}")
    answer = input("> ").strip().strip('"')
    return answer or link or ""


MIN_HITS = 2  # a track Shazam names only once is almost always a wrong guess, so it's left out
SPLIT_AFTER = 120  # seconds: hits of one track further apart than this are counted apart
UNKNOWN_AFTER = 90  # seconds with no kept track before an Unknown row is added


def track_key(found):
    """Loose identity for a track, so versions and spellings of one track count as the same:
    'Schmoov! - Destination (Beachtowel remix)' and 'Schmoov - Destination' match."""
    artist, title = found
    title = re.sub(r"[(\[].*?[)\]]", "", title.lower())  # (Remix), [feat. x], (Extended Mix)
    title = re.split(r"\s+-\s+|\s+feat\.?\s|\s+ft\.?\s", title)[0]  # ' - Single', ' - Radio Edit'
    artist = re.split(r",|&|\s+feat\.?\s|\s+ft\.?\s|\s+x\s|\s+and\s", artist.lower())[0]
    clean = lambda s: re.sub(r"[^\w]", "", s)
    return clean(artist), clean(title) or clean(found[1].lower())


def build_tracklist(samples, every: int = 30):
    """Turns samples into rows: [(start time, (artist, title) or None)].

    Shazam often names a wrong track for one sample (in a blend, a breakdown, or a loop that
    sounds like something else), so a track only counts when it's heard at least MIN_HITS
    times; a short run that sits inside another track is left out too. Long stretches with
    no kept track become Unknown rows."""
    # Each track's hits (sample indexes), split into separate plays when far apart
    hits = {}
    for i, (_, found) in enumerate(samples):
        if found:
            hits.setdefault(track_key(found), []).append(i)
    spans = []  # [first, last, hit count, key]
    for key, idx in hits.items():
        group = [idx[0]]
        for i in idx[1:]:
            if samples[i][0] - samples[group[-1]][0] > SPLIT_AFTER:
                spans.append([group[0], group[-1], len(group), key])
                group = []
            group.append(i)
        spans.append([group[0], group[-1], len(group), key])

    spans = [s for s in spans if s[2] >= MIN_HITS]
    # A short run inside a longer track (heard before and after it) is Shazam flipping, not a track
    spans = [s for s in spans
             if not any(o is not s and o[0] < s[0] and o[1] > s[1] and o[2] > s[2] and s[2] <= 3
                        for o in spans)]
    spans.sort()

    # The name shown is the one Shazam gave most often for that play
    rows = []
    for first, last, _, key in spans:
        names = [samples[i][1] for i in range(first, last + 1)
                 if samples[i][1] and track_key(samples[i][1]) == key]
        rows.append((first, max(set(names), key=names.count)))

    # Unknown rows for long stretches that no kept track covers
    covered = [False] * len(samples)
    for first, last, _, _ in spans:
        for i in range(first, last + 1):
            covered[i] = True
    i = 0
    while i < len(samples):
        if covered[i]:
            i += 1
            continue
        j = i
        while j < len(samples) and not covered[j]:
            j += 1
        # Re-checks add samples closer together than `every`, so measure time, not samples
        end = samples[j][0] if j < len(samples) else samples[-1][0] + every
        if end - samples[i][0] >= UNKNOWN_AFTER:
            rows.append((i, None))
        i = j
    rows.sort(key=lambda r: r[0])

    # One track split by a breakdown (or by a gap that became Unknown) is one row
    merged = []
    for row in rows:
        if merged and row[1] and merged[-1][1] and track_key(merged[-1][1]) == track_key(row[1]):
            continue
        if (len(merged) >= 2 and row[1] and merged[-1][1] is None and merged[-2][1]
                and track_key(merged[-2][1]) == track_key(row[1])):
            merged.pop()
            continue
        merged.append(row)
    return [(samples[i][0], found) for i, found in merged]


def format_line(number: int, found) -> str:
    if found is None:
        return f"{number:02d}. Unknown"
    artist, title = found
    return f"{number:02d}. {artist} - {title}" if artist else f"{number:02d}. {title}"


def copy_to_clipboard(path: Path) -> bool:
    # Set-Clipboard keeps accented and non-Latin characters intact (clip.exe doesn't)
    result = subprocess.run(
        ["powershell", "-NoProfile", "-Command",
         "Get-Content -LiteralPath $env:SW_TRACKLIST -Raw -Encoding UTF8 | Set-Clipboard"],
        env={**os.environ, "SW_TRACKLIST": str(path)}, capture_output=True,
    )
    return result.returncode == 0


def process(source: Source, every: int, clip: int):
    """Identifies one mix and writes its tracklist file. Returns the file, or None if nothing was recognised."""
    try:
        samples = asyncio.run(identify(source.audio, source.name, every, clip))
    finally:
        if source.temp_dir:
            shutil.rmtree(source.temp_dir, ignore_errors=True)
    rows = build_tracklist(samples, every)
    out_path = source.out_path

    if not any(found for _, found in rows):
        out_path.write_text("", encoding="utf-8")
        log(f"\nNo tracks were recognised. Wrote an empty {out_path}")
        return None

    lines = [format_line(n, found) for n, (_, found) in enumerate(rows, 1)]
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    log("\nTracklist (with where each track was first heard):")
    for line, (start, _) in zip(lines, rows):
        log(f"  {clock(start)}  {line}")
    log(f"\nSaved to {out_path}")
    if not sys.stdout.isatty():
        print("\n".join(lines))
    return out_path


def run(args) -> None:
    check_prerequisites()
    if args.every < 5 or args.clip < 5:
        fail("--every and --clip must be at least 5 seconds")

    names = args.files or [ask_for_mix()]
    if not names[0]:
        fail("No mix given.")
    # Check files exist before starting; links are looked up (or downloaded) one at a time
    for name in names:
        if not is_link(name) and not Path(name.strip('"')).expanduser().is_file():
            fail(f"File not found: {name}")

    saved = []
    for i, name in enumerate(names, 1):
        if len(names) > 1:
            log(f"\n=== Mix {i} of {len(names)} ===")
        out_path = process(resolve(name), args.every, args.clip)
        if out_path:
            saved.append(out_path)
        if stopped_early:
            break

    if saved and copy_to_clipboard(saved[-1]):
        log(f"\nCopied the tracklist for {saved[-1].name.removesuffix('_tracklist.txt')} to the clipboard.")
        log("In Admin, edit the mix, click Paste from Mixcloud and press Ctrl+V.")
    if len(saved) > 1:
        log("The other tracklists are saved as *_tracklist.txt next to each mix (for links: in Downloads).")


def main() -> None:
    import warnings
    warnings.filterwarnings("ignore")
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Identify the tracks in a DJ mix with Shazam.")
    parser.add_argument("files", nargs="*", help="audio files (mp3, m4a, wav, flac, ogg, ...) or links")
    parser.add_argument("--every", type=int, default=30, help="seconds between samples (default 30)")
    parser.add_argument("--clip", type=int, default=12, help="length of each sample in seconds (default 12)")
    parser.add_argument("--pause", action="store_true", help="wait for Enter before closing (used by the desktop shortcut)")
    args = parser.parse_args()

    try:
        run(args)
    finally:
        if args.pause:
            try:
                input("\nPress Enter to close this window...")
            except (KeyboardInterrupt, EOFError):
                pass


if __name__ == "__main__":
    main()
