# BMX2WAV

BMX2WAV converts BMS files to WAV or OGG files.

Version 3 is a rewrite in TypeScript: the converter runs in a browser window built with
[SoulWindow](https://github.com/FuouM/soulwindow), or as the `bmx2wav` command, on any system.
The original Windows program (BMX2WAV 2.2.1, C++) is in this repository's history up to commit
`acf304d`. See [docs/typescript-port.md](docs/typescript-port.md) for where version 3 behaves
differently from it.


## Features

- Supports a wide range of standard BMS descriptions
 - #RANDOM syntax
 - 00 - ZZ extended definitions
 - Extended BPM
 - STOP sequence
 - Long notes
- Supports BMSON
- OGG input/output support
- Volume adjustment (normalization) function
- Stem export: background / keys, per player, per key lane, by file name, or grouped by sound
  (see [docs/stems.md](docs/stems.md))
- BMX2WAV Searcher for finding the BMS files you want to convert
- Batch conversion functionality
- Opens BMS packages straight from .zip, .7z and .rar files, and saves results as one .zip
- Allows collaboration with other programs (e.g., MP3 conversion) after conversion (command line)
- Extension scripts in JavaScript
- Localization support, currently supporting Japanese and English


## Directory Structure

```
├─packages
│ ├─core      the converter: parsing, audio, mixing, parameters, scripting (no DOM or Node APIs)
│ └─cli       the bmx2wav command
├─app         the window (Solid 2, Vite, SoulWindow)
├─lang        English and Japanese strings (english.rc, japanese.rc)
├─scripts     gen-strings.mjs: builds the strings for the code from lang/
└─docs        typescript-port.md, stems.md
```


## Usage

Node 22.18 or later.

```
npm ci
npm run dev                                         # the window, at http://localhost:5173
node packages/cli/src/main.ts convert song.bms      # the command line
```

The window is also online at https://fuoum.github.io/bmx2wav/ (published from `master` by
`.github/workflows/pages.yml`).

In the window, add a folder of BMS packages with Add folder (or drop folders, or `.zip` / `.7z` /
`.rar` packages, on it), select a BMS and press Convert. The converted file is written next to the BMS as WAV or OGG (in Chrome and Edge), or
kept for download (in other browsers). `npm run build` builds the window as static files in
`app/dist` and bundles the command into `packages/cli/dist/bmx2wav.mjs`.

To write stems as well as the mix, pick a grouping under Stems on the Output page of the convert
parameter, or pass `--stems keys` (or `players`, `lanes`, `filenames`, `sounds`) on the command line.

To change the language, use Tools > Settings in the window, or `--lang` on the command line.


## Localization Instructions

Translations are welcomed. The strings are in `lang/english.rc` and `lang/japanese.rc` (Shift_JIS).
Edit them, or add a language next to them, then run `npm run strings` to rebuild
`packages/core/src/i18n/strings.ts`. A new language also needs its code added in
`scripts/gen-strings.mjs` and `packages/core/src/i18n/index.ts`.


## Links

- [BMX2WAV Official Website](http://childs.squares.net/program/bmx2wav/index.html)

- [Hatena DevBlog](https://bmx2wav.hatenadiary.jp/)


## Contributing

If you find any issues or have suggestions for improvement, please open an issue or submit a pull request.
