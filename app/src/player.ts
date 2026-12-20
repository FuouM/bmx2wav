// "Play directly": plays a converted wave through Web Audio.
import { createSignal } from "solid-js";
import type { Wave } from "@bmx2wav/core";

let context: AudioContext | undefined;
let source: AudioBufferSourceNode | undefined;
const [playing, setPlaying] = createSignal(false);
export { playing };

export function stop(): void {
  if (source !== undefined) {
    source.onended = null;
    source.stop();
    source.disconnect();
    source = undefined;
  }
  setPlaying(false);
}

export async function play(wave: Wave): Promise<void> {
  stop();
  // The context runs at the device rate; a buffer at another rate is resampled by the browser.
  context ??= new AudioContext();
  await context.resume();
  const [l, r] = wave.toFloat32();
  const buffer = context.createBuffer(2, Math.max(1, l.length), wave.sampleRate);
  buffer.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
  const s = context.createBufferSource();
  s.buffer = buffer;
  s.connect(context.destination);
  s.onended = () => {
    if (source === s) stop();
  };
  source = s;
  s.start();
  setPlaying(true);
}
