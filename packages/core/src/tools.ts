// The original's script_tools/*.nut, as plain functions over a FileSystem. They write next to their
// input and never overwrite (name(2).ext and so on).
import * as Path from "./path.ts";
import type { FileSystem } from "./fs.ts";
import { Parser } from "./parser/parser.ts";
import { readAudio } from "./audio/wave-maker.ts";
import { encodeWav } from "./audio/wav-writer.ts";
import { encodeOgg, wasmOggDecoder } from "./audio/ogg.ts";
import type { Output } from "./convert/session.ts";

async function write(fs: FileSystem, path: string, data: Uint8Array): Promise<void> {
  if (fs.writeFile === undefined) throw new Error("This file source cannot be written to.");
  await fs.writeFile(path, data);
}

async function files(fs: FileSystem, folder: string): Promise<string[]> {
  if (fs.listDirectory === undefined) throw new Error("This file source cannot list folders.");
  return (await fs.listDirectory(folder)).filter((e) => !e.isDirectory).map((e) => e.path);
}

const free = (fs: FileSystem, p: string) => Path.nonExistingPath(p, (x) => fs.exists(x));

/** encode_to_ogg.nut: one WAV to Ogg (quality 0.5). Returns the output path. */
export async function toolEncodeToOgg(fs: FileSystem, input: string, out: Output, quality = 0.5): Promise<string> {
  const output = await free(fs, Path.changeExtension(input, "ogg"));
  out.puts(`input = ${input}`);
  out.puts(`output = ${output}`);
  const wave = await readAudio(await fs.readFile(input), input, wasmOggDecoder);
  await write(fs, output, await encodeOgg(wave, quality));
  return output;
}

/** decode_to_wav.nut: one Ogg to WAV. */
export async function toolDecodeToWav(fs: FileSystem, input: string, out: Output): Promise<string> {
  const output = await free(fs, Path.changeExtension(input, "wav"));
  out.puts(`input = ${input}`);
  out.puts(`output = ${output}`);
  const wave = await readAudio(await fs.readFile(input), input, wasmOggDecoder);
  await write(fs, output, encodeWav(wave));
  return output;
}

/** change_volume_wav_file.nut: one file's volume (percent), into a "volume_changed" folder beside it. */
export async function toolChangeVolume(fs: FileSystem, input: string, percent: number, out: Output): Promise<string> {
  const output = await free(fs, Path.join(Path.dirname(input), "volume_changed", Path.basename(input)));
  out.puts(`input = ${input}`);
  out.puts(`output = ${output}`);
  out.print("start ... ");
  const wave = await readAudio(await fs.readFile(input), input, wasmOggDecoder);
  wave.changeVolume(percent / 100);
  await write(fs, output, encodeWav(wave));
  out.puts("end");
  return output;
}

/** change_volume_folder_all_wav.nut: every .wav in a folder, into "<folder>/volume_changed". */
export async function toolChangeVolumeFolder(fs: FileSystem, folder: string, percent: number, out: Output): Promise<string[]> {
  out.puts(`volume : ${percent} %`);
  const done: string[] = [];
  for (const file of await files(fs, folder)) {
    if (Path.hasExtension(file, "wav")) done.push(await toolChangeVolume(fs, file, percent, out));
  }
  return done;
}

export interface WavCheckRow {
  name: string;
  wav: boolean;
  ogg: boolean;
  usedByBms: boolean;
}

/** check_wavs_of_folder.nut: which sounds exist as WAV / Ogg and which the folder's BMS files use. */
export async function toolCheckWavsOfFolder(fs: FileSystem, folder: string, out: Output): Promise<WavCheckRow[]> {
  const table = new Map<string, WavCheckRow>();
  const row = (name: string) => {
    let r = table.get(name);
    if (r === undefined) {
      r = { name, wav: false, ogg: false, usedByBms: false };
      table.set(name, r);
    }
    return r;
  };
  for (const file of await files(fs, folder)) {
    const name = Path.removeExtension(Path.basename(file));
    if (Path.hasExtension(file, "wav")) row(name).wav = true;
    if (Path.hasExtension(file, "ogg")) row(name).ogg = true;
    if (Path.hasExtension(file, "bms") || Path.hasExtension(file, "bme")) {
      const data = await new Parser({ mustAbortErrorLevel: 0 }).parse(await fs.readFile(file), file);
      for (const wav of data.wavArray.array) if (wav !== undefined) row(Path.removeExtension(wav)).usedByBms = true;
    }
  }
  const rows = [...table.values()];
  const width = Math.max(4, ...rows.map((r) => r.name.length));
  out.puts(`${"name".padStart(width)} : WAV : OGG : BMS`);
  const ok = (b: boolean) => (b ? "OK" : "--");
  for (const r of rows) out.puts(`${r.name.padStart(width)} :  ${ok(r.wav)} :  ${ok(r.ogg)} :  ${ok(r.usedByBms)}`);
  return rows;
}

/** convert_folder_all_ogg_and_wav.nut: makes the missing .wav or .ogg twin of every sound in a folder. */
export async function toolConvertFolderOggAndWav(fs: FileSystem, folder: string, out: Output, quality = 0.5): Promise<string[]> {
  out.puts(`target = ${folder}`);
  const made: string[] = [];
  for (const file of await files(fs, folder)) {
    if (!Path.hasExtension(file, "wav") && !Path.hasExtension(file, "ogg")) continue;
    const wavFile = Path.changeExtension(file, "wav");
    const oggFile = Path.changeExtension(file, "ogg");
    const hasWav = await fs.exists(wavFile);
    const hasOgg = await fs.exists(oggFile);
    if (hasWav && hasOgg) continue;
    out.puts(`reading ${file}`);
    const wave = await readAudio(await fs.readFile(file), file, wasmOggDecoder);
    if (!hasWav) {
      await write(fs, wavFile, encodeWav(wave));
      out.puts(`output ${wavFile}`);
      made.push(wavFile);
    }
    if (!hasOgg) {
      await write(fs, oggFile, await encodeOgg(wave, quality));
      out.puts(`output ${oggFile}`);
      made.push(oggFile);
    }
  }
  out.puts("completed.");
  return made;
}
