# Stems

bmx2wav can write stems next to the full mix: one WAV (or Ogg) per group of sounds, all the same
length and starting at the same point, so they line up when dropped into a DAW.

## What a BMS can and cannot say about instruments

A BMS file lists its sounds (`#WAVxx file`) and says when each one plays and on which channel:

| Channel        | What it is                                        | Played |
| -------------- | ------------------------------------------------- | ------ |
| `01`           | background (BGM), several rows at once allowed    | yes    |
| `11`-`19`      | 1P keys: `16` scratch, `17` pedal, `18` `19` keys 6 and 7 | yes |
| `21`-`29`      | 2P keys, same layout                              | yes    |
| `51`-`59`, `61`-`69` | long notes on those lanes                   | start only |
| `31`-`39`, `41`-`49` | invisible notes                             | no     |
| `D1`-`E9`      | landmines                                         | no     |

Nothing in the format says what instrument a sound is. What can be read from the chart:

- **Which sounds the player hits and which play by themselves.** This is exact: a sound on `01` is
  background, a sound on a key lane is played by the player.
- **Lanes.** Also exact, but a lane is a gameplay place, not an instrument. Charts move a melody from
  lane to lane to make patterns, and one sound often appears on many lanes.
- **File names**, when the author named the sounds (`kick01.wav`, `piano_c4.ogg`). Many charts do;
  charts made by converters usually do not.
- **The sounds themselves**, once they are loaded: how long they are, how bright, how noisy, how they
  start and fade. This separates a kick from a hi-hat from a pad quite well, but two different
  instruments with the same character land in the same group.

### Example: a converted IIDX chart

A 14-key chart converted by Elpis (470 sounds, all named by number like `18066\00CY.wav`) shows the
limits well:

- 189 sounds are only ever on the background and about 280 are on the keys; 84 of those also play
  on the background.
- Most key sounds are used on 2 to 20 channels: the converter writes each sound on an invisible
  channel when it is assigned to a key and on the key when it is hit, and moves sounds between
  lanes. So lanes do not follow instruments.
- File names carry nothing (base-36 numbers), so grouping by name gives one group.
- The long-note ends on channels `5x`/`6x` carry another sound number than the start. In every case
  it is the sound assigned to that key next (the same number is on the invisible channel at that
  moment). bmx2wav plays the start sound only, as the original did, and logs a NeedFix note for each.

So for this chart: background against keys is exact and meaningful, lanes are exact but not musical,
file names give nothing, and only the sound grouping comes near instruments, as a guess.

## Groupings

Set `StemMode` in the parameter (Output page in the window, `--stems` on the command line):

| Mode        | Stems                                                         | Exact? |
| ----------- | ------------------------------------------------------------- | ------ |
| `None`      | no stems (the default)                                        |        |
| `Keys`      | `bgm`, `keys`                                                 | yes    |
| `Players`   | `bgm`, `1p`, `2p`                                             | yes    |
| `Lanes`     | `bgm`, `1p-key1` ... `1p-key7`, `1p-scratch`, `1p-pedal`, `2p-...` (PMS: `b1` ... `b9`) | yes |
| `FileNames` | one per name with numbers and note names taken off (`kick01`, `kick02` give `kick`); up to 24, the rest and the nameless in `other` | as good as the names |
| `Sounds`    | `StemSoundGroups` groups (default 6) named by their typical sound: `low-hit`, `high-noise-hit`, `mid-long` and so on | a guess |

Only stems that have sounds are written. `Keys` is the one to start with: it is exact for every
chart, and in IIDX-style charts the keys usually carry the lead parts.

### How Sounds groups

For each sound used in the chart: length, spectral centroid (brightness), zero-crossing rate
(noisiness), time to the loudest point (attack) and how much it fades over its first second. Each
measure is taken as a logarithm and scaled to the same spread, then grouped with k-means (fixed
seed, so the same chart always gives the same groups). Each group is named after its median sound:
`low` / `mid` / `high` brightness, `noise` when it is noisy and bright, and `hit` (under 0.3 s),
`note` (under 1.5 s) or `long`.

## Files

Stems go into a `<name>_stems` folder next to the output, named `<name>_<stem>.wav` (or `.ogg`), so
`song.wav` gives `song_stems/song_bgm.wav` and `song_stems/song_keys.wav`. "Never overwrite" applies
to each file. Scripts can choose other paths with the `decideStemFilePath` callback, and see each
stem with `stemStart` and `stemWritten`.

## Adding up to the mix

Each stem is mixed by the same pass as the full mix, with only its own sounds:

- Tempo changes, stops, the convert range and trimming are the same for every stem.
- "Cut off the same sound when it plays again" cuts the earlier copy in the stem that holds it, so a
  sound used on the background and on a key is cut correctly across the two stems.
- Every stem is as long as the mix and gets the mix's front-silence cut, inserted silence, normalize
  gain and volume (not its own normalize), so the stems keep the mix's balance.

So the stems add up to the mix sample for sample, except where the mix itself clips (normalize
"Over" lets a few samples clip by design) and for one 16-bit rounding step per stem.

Stems are mixed one at a time after the mix is written, so memory use grows by one track, not by
the number of stems. Each stem takes about as long as mixing the full chart once.
