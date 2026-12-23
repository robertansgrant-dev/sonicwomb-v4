# tools/identify.py: identify the tracks in a mix

Runs on your own PC, not the website. It listens to a mix with Shazam and writes a tracklist you can paste into the admin panel.

## One-time setup

1. **Python 3.9 or newer** (`python --version`).
2. **ffmpeg** on your PATH: `winget install ffmpeg`, then open a new terminal. Check with `ffmpeg -version`.
3. **shazamio**: `pip install shazamio`
4. **yt-dlp** (only for Mixcloud, SoundCloud or YouTube links): `pip install yt-dlp`. Update it now and then with `pip install -U yt-dlp`, as those sites change.

(The brief named Pyzam. Pyzam is a wrapper around shazamio, but it won't install on Python 3.14, and its mixtape mode loads the whole mix into memory, about 5 GB for a 2-hour mix. This script calls shazamio directly instead.)

## Easiest: the desktop shortcut

Drag a mix (or several) onto **Identify tracks** on your desktop. A window shows progress. When it's done the tracklist is **copied to the clipboard**: in Admin, edit the mix, click **Paste from Mixcloud**, press **Ctrl+V**, check the preview and add. With several mixes, the last one goes to the clipboard and the others are saved as `*_tracklist.txt` next to each mix.

The window stays open at the end (and after any error) until you press Enter. Closing it or pressing Ctrl+C stops the run.

### A link instead of a file

**Copy the link, double-click Identify tracks and press Enter.** It spots a link you've just copied. You can also paste a link, or drag a file, into the window that opens.

- **sonicwomb.com share links** (`sonicwomb.com/mix/12`, or `/track/`, `/field/`): the audio is read straight from the site, no download. This works for offline mixes too, and doesn't add a play.
- **Mixcloud, SoundCloud, YouTube** (and most sites yt-dlp knows): the audio is downloaded to a temp folder first (a minute or two for a long mix), then deleted when the run ends. A sonicwomb video item goes to its YouTube video.
- The tracklist is saved in your **Downloads** folder, named after the mix, and copied to the clipboard as usual.
- Dragging a link from the browser straight onto the icon usually isn't accepted by Windows. Drag it onto the desktop first (that makes a link file) and drop that file onto the icon, or use copy and double-click.

If the shortcut goes missing, recreate it with:
```
powershell -ExecutionPolicy Bypass -File tools\make-shortcut.ps1
```

## From a terminal

```
python tools/identify.py path\to\mix.mp3
```

Any format ffmpeg reads works (mp3, m4a, wav, flac, ogg…), and so does a link (`python tools/identify.py https://sonicwomb.com/mix/12`). If you leave out the path, it asks for one; you can drag the file into the terminal, paste a link, or press Enter to use a link you've just copied.

It takes a 12-second sample every 30 seconds and asks Shazam about each one, showing results as it goes. Shazam only lets about 3 requests a minute through (measured December 2026), so the script sends one every 20 seconds and waits longer if Shazam starts refusing. **A 1-hour mix takes about 40 minutes and a 2-hour mix about 80**, so leave it running. Press **Ctrl+C** to stop early and still save what has been found.

Running it again straight after a run, or two at once, makes Shazam refuse requests for several minutes.

Options:
- `--every 60`: sample less often. Twice as fast, but tracks shorter than about 2 minutes may be missed. Default 30.
- `--clip 15`: longer samples (can help with busy blends). Default 12.

## Output

`mix_tracklist.txt` is saved next to the mix and also printed at the end:

```
01. Kingsuk Biswas - Currents
02. Ed Moreno - Apollo 11 Mission
03. Unknown
04. Shpongle - Flute Fruit
```

- The same track heard in several samples in a row becomes one line. A different match for a single sample in the middle of a track is treated as a mistake and left out.
- **Unknown** means Shazam found nothing for at least a minute. A single miss is treated as a blend between two tracks and left out.
- The terminal also shows where in the mix each track was first heard, which helps when checking.

Open the file, copy everything, then in Admin → edit the mix → **Paste from Mixcloud**, paste, and check the preview before adding.

## Check before saving

Shazam can name the wrong version or remix, or briefly pick up something else during a blend. A track that appears for only one sample (30 seconds) deserves a second look. Fix anything wrong in the tracklist editor before saving.

The `*_tracklist.txt` files are in `.gitignore`.
