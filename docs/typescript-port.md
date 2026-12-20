# The TypeScript port

BMX2WAV 3 is a TypeScript rewrite of the C++ program BMX2WAV 2.2.1. The C++ sources were removed
from the tree once the port was merged; they are in the repository's history up to commit `acf304d`.
The original's English and Japanese strings stay in `lang/`, because the port's messages are built
from them. The layout:

| Folder | What it is |
|---|---|
| `packages/core` | The engine: BMS and BMSON parsing, `#RANDOM`, the WAV/Ogg readers and resamplers, mixing, normalizing, WAV/Ogg writing, the output file template, convert parameters (the original INI format), scripting and list columns. No DOM or Node APIs, so it runs in a browser, a worker or Node. |
| `packages/cli` | The `bmx2wav` command: convert one or many charts with a parameter INI, `--set` overrides, scripts, a log file and the after-process; `info`, `bmson2bms`, `search` (the Searcher's methods), `param`, `template`, `script` and the original script tools (`tool encode-ogg`, `decode-wav`, `volume`, `check-wavs`, `convert-folder`). `npm run build` bundles it to `packages/cli/dist/bmx2wav.mjs`. |
| `app` | The window: a browser app built with Solid 2, Vite and [SoulWindow](https://github.com/FuouM/soulwindow) (`soulwindow#v1.1.0`), so it keeps the WinForms look of the original. Main window with the column groups, the parameter editor, the converter, random statement, batch and entry dialogs, settings and the BMSON tool. `npm run dev` serves it; `npm run build` writes `app/dist`. |
| `scripts/gen-strings.mjs` | Builds `packages/core/src/i18n/strings.ts` (English and Japanese) from `lang/english.rc` and `lang/japanese.rc`, so the messages are the original's. Run `npm run strings` after editing the `.rc` files. |

`npm ci && npm run check` type-checks and runs the tests (Node 22.18 or later runs the `.ts` files directly).

## Command line

```sh
npm ci
node packages/cli/src/main.ts convert path/to/song.bms            # writes song.wav next to it
node packages/cli/src/main.ts convert *.bme --ogg --quality 0.6 -q
node packages/cli/src/main.ts convert song.bms -p bmx2wav.ini --set NormalizeKind=Peak --log convert.log
node packages/cli/src/main.ts search D:/BMS --method maxlevel --tsv > list.tsv
node packages/cli/src/main.ts convert pack.7z                     # every chart in it, to pack/ next to it
node packages/cli/src/main.ts convert pack.zip/Song/a.bms other.rar --zip out.zip   # outputs into one zip
node packages/cli/src/main.ts help
```

An archive (`.zip`, `.7z`, `.rar`) is opened in memory, not extracted to disk. What would be written
inside it goes to a folder named after it next to it (`pack.zip` gives `pack/Song/a.wav`). `--zip
<file>` puts every output into one zip instead (`pack/Song/a.wav` inside it). Zip names that are not
marked UTF-8 are read as UTF-8 when they are valid UTF-8 and as Shift_JIS otherwise, like the BMS
text; `--name-encoding euc-kr` (or any other encoding name) overrides that.

`-p` reads the `[ConvertParameter]` section of an INI written by BMX2WAV 2 (or by `bmx2wav param --write`).
Files are found the way Windows finds them: `\` and `/` both work and letter case does not matter.

## The app

```sh
npm ci
npm run dev        # http://localhost:5173
npm run build      # static files in app/dist, any web server can host them
```

It runs in the browser and needs no server. Add a folder of BMS packages with **Add folder** (or drop
folders on the window): every `.bms`, `.bme`, `.bml`, `.pms` and `.bmson` inside is listed, and the
sounds are read from beside each chart, as before.

- **Chrome and Edge** (File System Access API): a folder added with Add folder, or dropped, can be
  written to once you allow it, so output files land next to the BMS as the template says. The
  browser asks the first time you convert in that folder.
- **Firefox and Safari**: folders are read-only. Converted files go to the "Converted files" list
  on the left for download, and the converter dialog's **Open output file** / **Save as** buttons
  download them too.
- Paths in parameters start at the added folder's name: `/Songs/log.txt`, or a script at
  `/Songs/scripts/rename.js`.
- Conversion runs in the page; the converter yields every few bars, so the window and **Abort** stay
  responsive. A very large chart can still pause the window for a moment while it is written to WAV
  or Ogg.
- **After process** (running a program when a file is written) works in the command-line tool only;
  the parameter keeps those settings so the same INI works there.
- **Tools > Start BMX2WAV Searcher** searches an added folder with the original's two methods, with
  its column groups and display filters, exports TSV (clipboard) or CSV, and adds what it found to
  the BMS list.
- **Tools > Execute script file** runs a JavaScript script for the window, like the original's
  startup scripts: it can replace column groups, the first column and the entry dialog's items, add
  "Run script function" items to the right-click menu, and override conversion callbacks (under a
  parameter's own script). Scripts run this way are remembered and run again on **Reload script
  files** and at the next start; **Forget script files** drops them. `puts` / `print` go to the
  script output window.
- **Tools > Script tools** runs the original's `script_tools` (encode to Ogg, decode to WAV, change
  volume, check a folder's sounds, make missing WAV / Ogg twins) on the added folders.
- Settings (the common parameter, the column group, the language, theme and layout) are kept in the
  browser's local storage. **Save settings** downloads the parameter as the original's INI;
  **Load settings** reads one, UTF-8 or the Shift_JIS files BMX2WAV 2 wrote.

### Archives

**Open archive** (File menu, the button by Folders, or dropping a `.zip`, `.7z` or `.rar` on the
window; **Add files** takes them too) opens a BMS package without unpacking it first. The archive
becomes a read-only entry under Folders, named after the file (`/pack.zip/Song/a.bms`), and every
chart in it is listed. Converted files go to the "Converted files" list, and **Download all as ZIP**
(the zip button there, or the File menu) saves the whole list as one zip, with archive roots named
without their extension (`pack/Song/a.wav`). The zip is stored, not compressed: WAV and Ogg hardly
shrink, and storing is fast. That button also helps in Firefox and Safari, where folders are
read-only and every result lands in the list.

- **Zip** is read in place from the file: only the central directory is read when it is opened, and
  each sound is read and inflated when the converter asks for it, so a large package is never held
  in memory whole. The reader and writer are in `packages/core/src/archive` (deflate via
  [fflate](https://github.com/101arrowz/fflate), MIT). They handle ZIP64, self-extracting archives,
  Shift_JIS names without the UTF-8 flag, Info-ZIP Unicode names, and skip `__MACOSX` and
  `.DS_Store`. Only stored and deflated entries can be read (not Deflate64, BZIP2, LZMA or
  encrypted ones).
- **7z and RAR** go through libarchive compiled to WebAssembly by
  [libarchive.js](https://github.com/nika-begiashvili/libarchivejs) (MIT; libarchive is BSD). Its
  build sets a UTF-8 locale, so Japanese names come through (libarchive-wasm, which was tried
  first, turns them into `*`). It runs in a Web Worker, loaded only when such an archive is opened
  (a ~1 MB wasm, ~490 kB compressed). 7z is usually one solid stream, so the whole archive is read
  into the worker and each file is sent back as a Blob as it is extracted; the worker is ended
  afterwards, which frees its memory. Archives over about 1.5 GB do not fit in the worker's
  2 GB WebAssembly memory. Encrypted archives are refused.
- **No 7z output.** libarchive.js can write 7z, but only into one buffer in WebAssembly memory
  (the 2 GB cap again), and LZMA on WAV files is slow and saves little.

## Where the port behaves differently

The port follows the C++ code closely in how it reads charts, places sounds and reports errors. These
are the places it deliberately does something else, because the original produced wrong output,
crashed, could not apply outside Windows, or was held back by limits of its time:

- **Audio quality** — the original mixed at 44.1 kHz only, resampled 22.05 and 11.025 kHz files by
  averaging neighbouring samples and every other rate by straight-line interpolation (which aliases),
  read only mono and stereo files, rounded Ogg sounds to 16 bits, cut samples to whole numbers after
  every volume change, and wrote 16-bit WAV with `>> 16` (rounding down). Now any input rate is
  resampled with a band-limited (windowed-sinc) filter, files with any number of channels are read
  (the first two as left and right), 64-bit float WAV is read, sounds keep full precision through
  mixing, and samples are clipped and rounded only when written.
- **Output format** — new parameters `OutputSampleRate` (default 44100; any rate from 8000 to
  768000; the mix itself runs at that rate) and `OutputBitDepth` (16, 24, or 32 for 32-bit float WAV;
  32-bit float keeps values past full scale). Both are in the parameter editor's Output page and in
  the INI (`--set OutputSampleRate=48000` on the command line). Full scale is now symmetric, so a
  peak-normalized 16-bit file reaches ±32767 rather than -32768.

- **WAV playing range end bar** — the original used `max(end bar, last bar with objects)`, so a smaller end bar did nothing. The end bar now limits the conversion.
- **Bar length change** — `#xxx02` with an unreadable value was accepted with an uninitialised ratio (`!parsed && ratio <= 0`); an unreadable or non-positive ratio is now the "invalid bar length change" error.
- **BMSON note positions** — a bar's resolution grew to `lcm(resolution, gcd(length, offset))`, which put notes that are not on the bar's beat grid slightly early. It now grows to `lcm(resolution, length / gcd(length, offset))`, the smallest exact one. Duplicate BMSON bar lines are merged instead of making a zero-length bar.
- **BMSON numbers** — BPM, STOP and similar values were written with six significant digits (`133.3333` became `133.333`, which drifts); they keep full precision.
- **BMSON to BMS** — 2P lanes (9 to 16) went to wrong channels and long notes never became `51`–`69` channels; both are fixed. Identical sound slices now share one WAV (the original compared them by pointer, so every object got its own file and large charts ran out of `ZZ`). A continuation note after its sound has ended no longer stops the conversion. The `.bms` is written in Shift_JIS as before.
- **Few-sample normalize on silence** divided by zero; it now leaves the volume alone. A disposal rate of 0 ppm normalizes to the peak.
- **Audio files** — the file's own signature decides WAV or Ogg (BMS packages often hold Ogg data in `.wav` files; the original went by the extension only). WAV files in `WAVE_FORMAT_EXTENSIBLE`, 32-bit integer and 32 and 64-bit float are read, a data chunk cut short is read as far as it goes, and an odd-sized chunk's pad byte is skipped. A one-sample file at an unusual rate, or an empty file, makes an empty sound instead of reading out of bounds.
- **`#LNOBJ` with a value that is not a word** made the original throw; it is now only the "invalid LNOBJ" error.
- **File names** — paths accept `/` and `\` and file lookups ignore letter case, as Windows does. With "Remove characters that cannot be used as file paths" on, `/` and `\` are removed from `%header%(...)` values rather than from the whole path, because `/` is a separator here.
- **Never overwrite** — the original's numbering for a free file name lived in its TTL library, which is not in this repository; the port uses `name(2).wav`, `name(3).wav` and so on.
- **Default output template** — a new parameter writes `<bms name>.wav` next to the BMS (`%change_auto_extension%{%input%}%`); the original's built-in default was empty (nothing written until a template was set).
- **Scripting** — Squirrel scripts are replaced by JavaScript modules with the same hooks (`callbacks`, column groups, entry processors, display filters). See `packages/core/src/script.ts`.
- **Stems** are new in the port (`StemMode` and `StemSoundGroups` in the INI; the original ignores both keys). See [stems.md](stems.md).
- **Memory limit** — "usable memory" is checked only where the host can measure memory (Node); a browser has no reliable measure.

## Not verified here

Everything above is covered by unit tests on synthetic charts and sounds (see `packages/core/test`).
The app's folder access and conversion flow are tested under Node with stand-ins for the browser's
folder handles (`app/test`); the windows themselves were type-checked and built but not opened in a
browser where this was written.
Archives are tested with zips made by the port's own writer and by fflate, hand-built zips with
Shift_JIS and Info-ZIP names, and a small 7z made with py7zr (LZMA2, solid); no real BMS package
archive was opened, no RAR at all, and the 7z worker has not run in a browser.
Nothing has been compared sample for sample against the Windows build of BMX2WAV 2.2.1, and no real
BMS packages were converted, because neither the Windows program nor a song library was available
where this was written.
