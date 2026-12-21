#!/usr/bin/env python3
"""
Identify the tracks in a DJ mix with Shazam (via shazamio) and write a tracklist
that pastes straight into the SonicWomb admin tracklist box ("01. Artist - Track").

Usage:  python tools/identify.py path\\to\\mix.mp3 [more mixes...] [--every 30] [--clip 12]
        or drop mixes onto the "Identify tracks" desktop shortcut (runs with --pause)

Every --every seconds a --clip second sample is cut with ffmpeg and sent to Shazam.
Consecutive samples of the same track become one row. A stretch with no match lasting
at least two samples becomes an "Unknown" row; a single miss (usually a blend
between two tracks) is ignored, as is a one-sample match in the middle of another track.
See tools/README.md.
"""

import argparse
import asyncio
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

MIN_GAP_BETWEEN_REQUESTS = 20.0  # seconds; measured Dec 2026, Shazam lets ~3 requests a minute through
MAX_GAP_BETWEEN_REQUESTS = 60.0  # slowest pace when Shazam keeps refusing
SLOW_REQUEST = 5.0  # a request taking longer than this was refused and retried by shazamio
RETRY_WAITS = [15, 30, 60]  # seconds to wait before each retry after an error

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


def audio_length(path: Path) -> float:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True,
    )
    try:
        return float(result.stdout.strip())
    except ValueError:
        fail(f"ffmpeg couldn't read '{path}'. Is it an audio file?\n{result.stderr.strip()}")


def cut_clip(path: Path, start: float, length: int, clip_file: str) -> None:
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
                log(f"    Shazam request failed ({e}); counting this sample as no match")
                return None
            log(f"    Shazam request failed ({e}); retrying in {RETRY_WAITS[attempt]}s")
            await asyncio.sleep(RETRY_WAITS[attempt])
    track = out.get("track")
    if not track or not track.get("title"):
        return None
    return (track.get("subtitle") or "").strip(), track["title"].strip()


async def identify(path: Path, every: int, clip: int):
    """Returns a list of (time in mix, (artist, title) or None), one per sample."""
    from shazamio import Shazam

    length = audio_length(path)
    starts = []
    t = every / 2  # first sample half an interval in, skipping the very start
    while t + 5 < length:
        starts.append(t)
        t += every
    minutes = len(starts) * (MIN_GAP_BETWEEN_REQUESTS + 1) / 60
    log(f"{path.name}: {clock(length)} long, {len(starts)} samples (at least {minutes:.0f} min). Ctrl+C stops early and keeps what's found.")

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


def process(path: Path, every: int, clip: int):
    """Identifies one mix and writes its tracklist file. Returns the file, or None if nothing was recognised."""
    samples = asyncio.run(identify(path, every, clip))
    rows = build_tracklist(samples)
    out_path = path.with_name(f"{path.stem}_tracklist.txt")

    if not any(found for _, found in rows):
        out_path.write_text("", encoding="utf-8")
        log(f"\nNo tracks were recognised. Wrote an empty {out_path}")
        return None

    lines = [format_line(n, found) for n, (_, found) in enumerate(rows, 1)]
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    log("\nWhere each track was first heard:")
    for line, (start, _) in zip(lines, rows):
        log(f"  {clock(start)}  {line}")
    log(f"\nSaved to {out_path}\n")
    print("\n".join(lines))
    return out_path


def run(args) -> None:
    check_prerequisites()
    if args.every < 5 or args.clip < 5:
        fail("--every and --clip must be at least 5 seconds")

    names = args.files or [input("Path to the mix: ").strip().strip('"')]
    paths = [Path(name).expanduser() for name in names]
    for path in paths:
        if not path.is_file():
            fail(f"File not found: {path}")

    saved = []
    for i, path in enumerate(paths, 1):
        if len(paths) > 1:
            log(f"\n=== Mix {i} of {len(paths)} ===")
        out_path = process(path, args.every, args.clip)
        if out_path:
            saved.append(out_path)
        if stopped_early:
            break

    if saved and copy_to_clipboard(saved[-1]):
        log(f"\nCopied the tracklist for {saved[-1].name.removesuffix('_tracklist.txt')} to the clipboard.")
        log("In Admin, edit the mix, click Paste from Mixcloud and press Ctrl+V.")
    if len(saved) > 1:
        log("The other tracklists are saved as *_tracklist.txt next to each mix.")


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Identify the tracks in a DJ mix with Shazam.")
    parser.add_argument("files", nargs="*", help="audio files (mp3, m4a, wav, flac, ogg, ...)")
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
