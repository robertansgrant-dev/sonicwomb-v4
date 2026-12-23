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
Consecutive samples of the same track become one row. A stretch with no match lasting
at least two samples becomes an "Unknown" row; a single miss (usually a blend
between two tracks) is ignored, as is a one-sample match in the middle of another track.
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


def cut_clip(path, start: float, length: int, clip_file: str) -> None:
    # Mono 16 kHz is all Shazam needs; -ss before -i seeks quickly
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-ss", str(start), "-t", str(length),
         "-i", str(path), "-ac", "1", "-ar", "16000", clip_file],
        check=True,
    )


async def recognise(shazam, clip_file: str):
    """Returns (artist, title), or None when Shazam finds no match."""
    for attempt in range(len(RETRY_WAITS) + 1):
        try:
            out = await shazam.recognize(clip_file)
            break
        except Exception as e:  # network errors, rate limiting
            if attempt == len(RETRY_WAITS):
                log(f"    Shazam didn't answer ({short_error(e)}); counting this sample as no match")
                return None
            log(f"    Shazam didn't answer ({short_error(e)}); trying again in {RETRY_WAITS[attempt]}s")
            await asyncio.sleep(RETRY_WAITS[attempt])
    track = out.get("track")
    if not track or not track.get("title"):
        return None
    return (track.get("subtitle") or "").strip(), track["title"].strip()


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
    log(f"{name}: {clock(length)} long, {len(starts)} samples (at least {minutes:.0f} min). Ctrl+C stops early and keeps what's found.")

    clip_file = os.path.join(tempfile.gettempdir(), f"sw_identify_{os.getpid()}.wav")
    samples = []
    last_request = 0.0
    gap = MIN_GAP_BETWEEN_REQUESTS
    try:
        async with Shazam() as shazam:
            for i, start in enumerate(starts, 1):
                cut_clip(path, start, clip, clip_file)
                wait = gap - (time.monotonic() - last_request)
                if wait > 0:
                    await asyncio.sleep(wait)
                last_request = time.monotonic()
                found = await recognise(shazam, clip_file)
                samples.append((start, found))
                log(f"  [{i}/{len(starts)}] {clock(start)}  " + (f"{found[0]} - {found[1]}" if found else "no match"))
                # Shazam rate-limits by refusing requests, which shazamio retries quietly; back off when that happens
                if time.monotonic() - last_request > SLOW_REQUEST:
                    if gap < MAX_GAP_BETWEEN_REQUESTS:
                        gap = min(gap * 1.25, MAX_GAP_BETWEEN_REQUESTS)
                        log(f"    Shazam is slowing us down; now waiting {gap:.0f}s between samples")
                else:
                    gap = max(gap * 0.98, MIN_GAP_BETWEEN_REQUESTS)
    except (KeyboardInterrupt, asyncio.CancelledError):
        global stopped_early
        stopped_early = True
        log("\nStopped early; writing the tracks found so far.")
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
            sys.stderr.write(f"\r  Downloading: {pct}%  ({done / 1048576:.0f} MB)   ")
            sys.stderr.flush()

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
    sys.stderr.write("\r  Downloaded.                              \n")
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


def same(a, b) -> bool:
    return a is not None and b is not None and (a[0].lower(), a[1].lower()) == (b[0].lower(), b[1].lower())


def build_tracklist(samples):
    """Collapses samples into rows: [(start time, (artist, title) or None)]."""
    # Runs of consecutive samples with the same result: [start, result, sample count]
    runs = []
    for start, found in samples:
        if runs and (same(runs[-1][1], found) or (runs[-1][1] is None and found is None)):
            runs[-1][2] += 1
        else:
            runs.append([start, found, 1])

    # Drop no-match runs that are a single sample (a blend) or sit inside one track (a breakdown),
    # and single-sample matches inside one track (a mistaken match)
    kept = []
    for i, run in enumerate(runs):
        before = runs[i - 1][1] if i > 0 else None
        after = runs[i + 1][1] if i + 1 < len(runs) else None
        inside_one_track = same(before, after)
        if run[1] is None and (run[2] < 2 or inside_one_track):
            continue
        if run[2] < 2 and inside_one_track:
            continue
        kept.append(run)

    # Dropping gaps can leave the same track twice in a row; merge those
    rows = []
    for start, found, _ in kept:
        if rows and same(rows[-1][1], found):
            continue
        rows.append((start, found))
    return rows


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
    rows = build_tracklist(samples)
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
