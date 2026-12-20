// One conversion as the converter dialog shows it: five stages, a result line, the detailed log and
// the finished audio. Runs on the main thread; the converter yields between audio files and every
// eight bars, so the window stays responsive and the Abort button works.
import { createSignal, type Accessor } from "solid-js";
import {
  applyRandomTree,
  buildRandomTree,
  chainCallbacks,
  Converter,
  defaultScriptCallbacks,
  ErrorLevel,
  errorText,
  hasRandomBlocks,
  scriptToConverterCallbacks,
  sprintf,
  type ConvertError,
  type ConvertParameter,
  type ConverterCallbacks,
  type ConvertResult,
  type Output,
  type RandomTreeNode,
  type ScriptCallbacks,
  type SessionHost,
} from "@bmx2wav/core";
import { fs, keepForDownload } from "./store.ts";
import { A, L } from "./i18n.ts";
import { browserScriptApi, runScriptFile } from "./scripts.ts";

export type StageKey = "initialize" | "parse" | "audio" | "mixin" | "after";
export const STAGES: StageKey[] = ["initialize", "parse", "audio", "mixin", "after"];

export type StageStatus = "waiting" | "running" | "done" | "error" | "aborted" | "noOutput";

export interface StageState {
  status: StageStatus;
  /** "3 / 40" while audio files load. */
  detail: string;
  /** 0..1 while it runs, when known. */
  progress: number | undefined;
}

/** Shows the random statement tree and resolves once the user pressed OK; the ticks are then applied. */
export type RandomChooser = (nodes: RandomTreeNode[]) => Promise<void>;

export interface WrittenOutput {
  path: string;
  /** Written into the folder, or kept for download. */
  where: "folder" | "download";
}

// A message-channel tick is not throttled like setTimeout in a background tab.
const channel = new MessageChannel();
const port = channel.port1 as MessagePort & { ref?: () => void; unref?: () => void };
const waiting: (() => void)[] = [];
port.onmessage = () => {
  waiting.shift()?.();
  // Lets Node exit while nothing waits (tests); browsers have no ref / unref.
  if (waiting.length === 0) port.unref?.();
};
port.unref?.();
const yieldNow = (): Promise<void> =>
  new Promise((r) => {
    waiting.push(r);
    port.ref?.();
    channel.port2.postMessage(0);
  });

function memoryUsageMB(): number | undefined {
  const m = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return m === undefined ? undefined : m.usedJSHeapSize / (1024 * 1024);
}

export class ConversionRun {
  readonly parameter: ConvertParameter;
  readonly stages: Record<StageKey, Accessor<StageState>>;
  private readonly setStage: Record<StageKey, (s: StageState) => void>;
  readonly message: Accessor<string>;
  private readonly setMessage: (s: string) => void;
  readonly log: Accessor<string>;
  private readonly setLog: (f: (s: string) => string) => void;
  readonly result: Accessor<ConvertResult | undefined>;
  private readonly setResult: (r: ConvertResult) => void;
  readonly output: Accessor<WrittenOutput | undefined>;
  private readonly setOutput: (o: WrittenOutput) => void;
  /** Stem files written (or kept for download), in order. */
  readonly stems: Accessor<WrittenOutput[]>;
  private readonly setStems: (f: (s: WrittenOutput[]) => WrittenOutput[]) => void;
  converter: Converter | undefined;
  private current: StageKey = "initialize";
  private stageHadError = false;
  /** Roots the user allowed writing to. */
  private readonly writableRoots: ReadonlySet<string>;

  /** Callbacks the window's scripts replaced; they go over the defaults, under the parameter's script. */
  private readonly overrides: ScriptCallbacks;

  constructor(parameter: ConvertParameter, writableRoots: ReadonlySet<string>, overrides: ScriptCallbacks = {}) {
    this.parameter = parameter;
    this.writableRoots = writableRoots;
    this.overrides = overrides;
    const stages = {} as Record<StageKey, Accessor<StageState>>;
    const setters = {} as Record<StageKey, (s: StageState) => void>;
    for (const k of STAGES) {
      const [get, set] = createSignal<StageState>({ status: "waiting", detail: "", progress: undefined });
      stages[k] = get;
      setters[k] = set;
    }
    this.stages = stages;
    this.setStage = setters;
    [this.message, this.setMessage] = createSignal("");
    const [log, setLog] = createSignal("");
    this.log = log;
    this.setLog = (f) => setLog(f);
    const [result, setResult] = createSignal<ConvertResult | undefined>(undefined);
    this.result = result;
    this.setResult = (r) => setResult(r);
    const [output, setOutput] = createSignal<WrittenOutput | undefined>(undefined);
    this.output = output;
    this.setOutput = (o) => setOutput(o);
    const [stems, setStems] = createSignal<WrittenOutput[]>([]);
    this.stems = stems;
    this.setStems = (f) => setStems(f);
  }

  private start(stage: StageKey, message: string): void {
    this.current = stage;
    this.stageHadError = false;
    this.setStage[stage]({ status: "running", detail: "", progress: undefined });
    this.setMessage(message);
  }

  private finish(stage: StageKey): void {
    this.setStage[stage]({ status: this.stageHadError ? "error" : "done", detail: "", progress: undefined });
  }

  private progress(stage: StageKey, progress: number, detail = ""): void {
    this.setStage[stage]({ status: "running", detail, progress });
  }

  requestAbort(): void {
    this.converter?.requestAbort();
  }

  /** The UI layer of callbacks: stage rows, progress, the random statement dialog. */
  private uiCallbacks(chooseRandom: RandomChooser): ConverterCallbacks {
    return {
      beforeInitialize: () => this.start("initialize", L("CONVERT_REPORT_RESULT_INITIALIZE_RUNNING")),
      afterInitialize: () => this.finish("initialize"),
      beforeParse: () => this.start("parse", L("CONVERT_REPORT_RESULT_PARSE_RUNNING")),
      afterParse: () => this.finish("parse"),
      randomStatements: async (_c, parser) => {
        if (!hasRandomBlocks(parser.frame.root)) return;
        const nodes = buildRandomTree(parser.frame.root);
        await chooseRandom(nodes);
        applyRandomTree(nodes);
      },
      beforeReadAudioFiles: () => this.start("audio", L("CONVERT_REPORT_RESULT_READ_AUDIO_FILES_RUNNING")),
      oneAudioFileRead: (_c, index, total) => this.progress("audio", total === 0 ? 1 : index / total, `${index} / ${total}`),
      afterReadAudioFiles: () => this.finish("audio"),
      beforeMixinWaves: () => this.start("mixin", L("CONVERT_REPORT_RESULT_MIXIN_RUNNING")),
      mixinProgress: (_c, f) => this.progress("mixin", f, `${Math.round(f * 100)}%`),
      afterMixinWaves: () => this.finish("mixin"),
      beforeAffectWave: () => this.start("after", L("CONVERT_REPORT_RESULT_AFFECT_WAVE_RUNNING")),
      beforeOutputToFile: () => this.setMessage(L("CONVERT_REPORT_RESULT_OUTPUT_TO_FILE_RUNNING")),
      stemStart: (_c, name, index, total) => {
        this.progress("after", total === 0 ? 1 : index / total, A("stemProgress", index + 1, total, name));
        this.setMessage(A("stemProgress", index + 1, total, name));
      },
      afterOutputToFile: (c) => {
        if (c.outputFilePath === "") this.setStage.after({ status: "noOutput", detail: "", progress: undefined });
        else this.finish("after");
        this.setMessage(sprintf(L("CONVERT_REPORT_RESULT_AFTER_OUTPUT_TO_FILE_COMPLETED"), c.processingTime()));
      },
      aborted: () => {
        this.setStage[this.current]({ status: "aborted", detail: "", progress: undefined });
        this.setMessage(L("CONVERT_REPORT_RESULT_ABORT"));
      },
      exceptionOccurred: (_c, e: ConvertError) => {
        if (e.errorLevel <= ErrorLevel.Tiny) this.stageHadError = true;
      },
    };
  }

  private async writeFile(path: string, data: Uint8Array): Promise<WrittenOutput> {
    const root = (path.split(/[\\/]+/).find((p) => p !== "") ?? "").toLowerCase();
    if (fs.isWritable(path) && this.writableRoots.has(root)) {
      await fs.writeFile(path, data);
      return { path, where: "folder" };
    }
    keepForDownload(path, data);
    return { path, where: "download" };
  }

  private async writeOutput(path: string, data: Uint8Array): Promise<void> {
    this.setOutput(await this.writeFile(path, data));
  }

  private async writeStem(path: string, data: Uint8Array): Promise<void> {
    const written = await this.writeFile(path, data);
    this.setStems((s) => [...s, written]);
  }

  /** Runs the conversion to the end (or the abort). */
  async run(chooseRandom: RandomChooser): Promise<void> {
    const out: Output = {
      puts: (s) => this.setLog((l) => `${l}${s}\n`),
      print: (s) => this.setLog((l) => l + s),
    };
    const host: SessionHost = {
      fs,
      now: () => performance.now(),
      yieldNow,
      memoryUsageMB,
      writeOutput: (path, data) => this.writeOutput(path, data),
      writeStem: (path, data) => this.writeStem(path, data),
    };
    const p = this.parameter;
    const api = browserScriptApi(out, { ...defaultScriptCallbacks(out, host), ...this.overrides }, () => p.name);
    if (p.useScriptFile && p.scriptFilePath !== "") {
      try {
        await runScriptFile(p.scriptFilePath, api);
      } catch (e) {
        out.puts(`${L("CONVERT_MB_ERROR_SCRIPT_MSG")} ${errorText(e)}`);
        this.setMessage(L("CONVERT_MB_ERROR_SCRIPT_MSG"));
        this.setStage.initialize({ status: "aborted", detail: "", progress: undefined });
        this.setResult("Aborted");
        return;
      }
    }
    const converter = new Converter(p, host, chainCallbacks(this.uiCallbacks(chooseRandom), scriptToConverterCallbacks(api.callbacks)));
    this.converter = converter;
    try {
      await converter.convert();
    } catch (e) {
      out.puts(`${L("CONVERT_MB_ERROR_UNEXPECTED_MSG")} ${errorText(e)}`);
      this.setMessage(L("CONVERT_MB_ERROR_UNEXPECTED_MSG"));
      this.setStage[this.current]({ status: "aborted", detail: "", progress: undefined });
      this.setResult("Aborted");
      return;
    }
    if (p.outputLog && p.logFilePath !== "") {
      try {
        if (fs.isWritable(p.logFilePath) && this.writableRoots.has((p.logFilePath.split(/[\\/]+/).find((x) => x !== "") ?? "").toLowerCase())) {
          await fs.appendText(p.logFilePath, this.log());
        } else {
          keepForDownload(p.logFilePath, new TextEncoder().encode(this.log()));
        }
      } catch (e) {
        out.puts(`${L("CONVERT_OUTPUT_TO_LOG_ERROR")} ${errorText(e)}`);
      }
    }
    this.setResult(converter.result);
  }
}
