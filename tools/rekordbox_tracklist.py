"""Tracklist for one of your mixes from rekordbox's History, ready to paste into the admin panel.

rekordbox keeps a History of every track played in a session, which is exact (Shazam only guesses).
This lists your sessions, you pick one, and its tracklist is saved to Downloads and copied to the
clipboard as "01. Artist - Title" lines.

Your rekordbox library is never changed: the database is copied to a temporary folder and read
from there, so it's safe while rekordbox is open.

Needs:  pip install pyrekordbox
Usage:  python rekordbox_tracklist.py [--pause]     (the desktop shortcut adds --pause)
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

LIBRARY = Path(os.environ.get("APPDATA", "")) / "Pioneer" / "rekordbox"
SHOW = 25  # sessions listed at first; "more" shows the rest


def fail(message: str) -> None:
    print(f"\n{message}", file=sys.stderr)
    sys.exit(1)


def downloads_folder() -> Path:
    folder = Path.home() / "Downloads"
    return folder if folder.is_dir() else Path.home()


def safe_name(text: str) -> str:
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", text).strip(" .")[:120] or "rekordbox"


def copy_to_clipboard(path: Path) -> bool:
    # Set-Clipboard keeps accented and non-Latin characters intact (clip.exe doesn't)
    result = subprocess.run(
        ["powershell", "-NoProfile", "-Command",
         "Get-Content -LiteralPath $env:SW_TRACKLIST -Raw -Encoding UTF8 | Set-Clipboard"],
        env={**os.environ, "SW_TRACKLIST": str(path)}, capture_output=True,
    )
    return result.returncode == 0


def line_for(content) -> tuple[str, str]:
    """(artist, title) for one track; "Steffi - Steffi - Arms" (artist repeated in the title) becomes "Steffi - Arms"."""
    artist = (content.ArtistName or "").strip() if content else ""
    title = (content.Title or "").strip() if content else ""
    if artist and title.lower().startswith(artist.lower() + " - "):
        title = title[len(artist) + 3:].strip()
    return artist, title or "Unknown"


def read_sessions(folder: str, with_paths: bool = False):
    """[(name, date, [(artist, title), ...])] newest first, sessions with no tracks left out.
    with_paths: (artist, title, file path) instead, and the session id first: (id, name, date, tracks)."""
    import logging
    import warnings
    # pyrekordbox warns that rekordbox is running (fine: this reads a copy) and about renamed classes
    warnings.filterwarnings("ignore")
    logging.getLogger("pyrekordbox").setLevel(logging.ERROR)
    try:
        from pyrekordbox import MasterDatabase  # the newer name
    except ImportError:
        from pyrekordbox import Rekordbox6Database as MasterDatabase
    db = MasterDatabase(path=os.path.join(folder, "master.db"))
    try:
        sessions = []
        for h in db.get_history().all():
            songs = sorted(h.Songs, key=lambda s: s.TrackNo or 0)
            if songs and with_paths:
                sessions.append((h.ID, h.Name, h.DateCreated, [(*line_for(s.Content), (s.Content.FolderPath if s.Content else "") or "") for s in songs]))
            elif songs:
                sessions.append((h.Name, h.DateCreated, [line_for(s.Content) for s in songs]))
    finally:
        engine = db.session.get_bind() if db.session is not None else None
        db.close()
        if engine is not None:
            engine.dispose()  # lets go of the copied file, so it can be deleted
    sessions.sort(key=lambda s: str(s[2 if with_paths else 1]), reverse=True)
    return sessions


def describe(n: int, session) -> str:
    name, date, tracks = session
    first, last = tracks[0], tracks[-1]
    short = lambda t: (f"{t[0]} - {t[1]}" if t[0] else t[1])[:38]
    return f"{n:3d}. {str(date)[:16]}  {len(tracks):2d} tracks   {short(first)}  …  {short(last)}"


def pick(sessions) -> int:
    shown = min(SHOW, len(sessions))
    while True:
        print("\nYour rekordbox sessions (newest first):\n")
        for i in range(shown):
            print(describe(i + 1, sessions[i]))
        more = " , 'more' to see older ones" if shown < len(sessions) else ""
        answer = input(f"\nType the number of the session (Enter for 1{more}): ").strip().lower()
        if answer in ("more", "m") and shown < len(sessions):
            shown = len(sessions)
            continue
        if not answer:
            return 0
        if answer.isdigit() and 1 <= int(answer) <= len(sessions):
            return int(answer) - 1
        print("That's not one of the numbers in the list.")


def run() -> None:
    try:
        import pyrekordbox  # noqa: F401
    except ImportError:
        fail("The pyrekordbox library is missing. Install it with:   pip install pyrekordbox")
    if not (LIBRARY / "master.db").is_file():
        fail(f"rekordbox's library wasn't found in {LIBRARY}")

    # Read a copy, so rekordbox's own files are never opened by this
    temp = tempfile.mkdtemp(prefix="sw_rekordbox_")
    try:
        for name in ("master.db", "master.db-wal", "master.db-shm"):
            if (LIBRARY / name).is_file():
                shutil.copy2(LIBRARY / name, temp)
        print("Reading your rekordbox history...")
        sessions = read_sessions(temp)
    except Exception as e:
        fail(f"Couldn't read rekordbox's history ({str(e).splitlines()[0][:150] if str(e) else type(e).__name__})")
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    if not sessions:
        fail("rekordbox has no history with tracks in it yet.")

    name, date, tracks = sessions[pick(sessions)]
    lines = [f"{n:02d}. {f'{a} - {t}' if a else t}" for n, (a, t) in enumerate(tracks, 1)]
    out_path = downloads_folder() / f"rekordbox {safe_name(str(date)[:10])} ({len(tracks)} tracks)_tracklist.txt"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(f"\n{name} ({str(date)[:16]}):\n")
    print("\n".join(f"  {l}" for l in lines))
    print(f"\nSaved to {out_path}")
    if copy_to_clipboard(out_path):
        print("Copied to the clipboard. In Admin, edit the mix, click Paste from Mixcloud and press Ctrl+V.")


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Tracklist from a rekordbox History session.")
    parser.add_argument("--pause", action="store_true", help="wait for Enter before closing (used by the desktop shortcut)")
    args = parser.parse_args()
    try:
        run()
    except KeyboardInterrupt:
        pass
    finally:
        if args.pause:
            try:
                input("\nPress Enter to close this window...")
            except (KeyboardInterrupt, EOFError):
                pass


if __name__ == "__main__":
    main()
