import {
  type FileSystem,
  toolChangeVolume,
  toolChangeVolumeFolder,
  toolCheckWavsOfFolder,
  toolConvertFolderOggAndWav,
  toolDecodeToWav,
  toolEncodeToOgg,
} from "@bmx2wav/core";
import { io } from "./io.ts";
import { last, type Parsed } from "./args.ts";

const out = { puts: (s: string) => void io.out(`${s}\n`), print: (s: string) => void io.out(s) };

/** bmx2wav tool <name> <path>: the original's script tools. */
export async function runTool(p: Parsed, fs: FileSystem): Promise<number> {
  const [name, target] = p.positionals;
  if (name === undefined || target === undefined) {
    io.err("tool needs a name and a path: encode-ogg <wav> | decode-wav <ogg> | volume <file|folder> --volume <percent> | check-wavs <folder> | convert-folder <folder>\n");
    return 2;
  }
  const quality = Number(last(p, "quality") ?? "0.5");
  switch (name) {
    case "encode-ogg":
      await toolEncodeToOgg(fs, target, out, quality);
      return 0;
    case "decode-wav":
      await toolDecodeToWav(fs, target, out);
      return 0;
    case "volume": {
      const percent = Number(last(p, "volume") ?? Number.NaN);
      if (!Number.isFinite(percent)) {
        io.err("volume needs --volume <percent>\n");
        return 2;
      }
      const isFolder = await fs.listDirectory?.(target).then(
        () => true,
        () => false,
      );
      if (isFolder) await toolChangeVolumeFolder(fs, target, percent, out);
      else await toolChangeVolume(fs, target, percent, out);
      return 0;
    }
    case "check-wavs":
      await toolCheckWavsOfFolder(fs, target, out);
      return 0;
    case "convert-folder":
      await toolConvertFolderOggAndWav(fs, target, out, quality);
      return 0;
    default:
      io.err(`unknown tool: ${name}\n`);
      return 2;
  }
}
