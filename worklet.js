// The browser's audio thread: runs the instrument and passes files and news between it
// and the page (app.js).
import { start } from './wasm.js?v=3415050077';

const PART = 131072;                        // bytes of a file copied per block, so that none is late
const VIEW_EVERY = 4;                       // blocks

registerProcessor('macrogranny', class extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { wasm, samples, files, open } = options.processorOptions;
    const m = this.m = start(new WebAssembly.Module(wasm), () => currentTime + 1);
    const x = this.x = m.x;
    this.queue = [];
    this.count = 0;
    x.mg_new(sampleRate);
    for (const name of samples) { this.name(name); x.mg_expect(); }
    for (const f of files) {                // presets, and what the browser has kept
      if (f.bytes) { m.bytes(x.mg_file(f.bytes.byteLength), f.bytes.byteLength).set(new Uint8Array(f.bytes)); this.name(f.name); x.mg_file_put(); }
      else if (f.from) { this.name(f.from); x.mg_file_from(); this.name(f.name); x.mg_file_from(); }
      else { this.name(f.name); x.mg_file_removed(); }
    }
    x.mg_open(...open);                        // before the first block, so that nothing else is ever shown
    this.port.onmessage = (e) => this.message(e.data);
  }

  name(s) { this.m.write(this.x.mg_text(), s); }

  message(d) {
    const x = this.x;
    if (d.buttons !== undefined) x.mg_buttons(d.buttons);
    if (d.turn) x.mg_knob(d.turn[0], d.turn[1]);
    if (d.grip) x.mg_grip(d.grip[0], d.grip[1]);
    if (d.scale !== undefined) x.mg_scale(d.scale);
    if (d.tape !== undefined) x.mg_tape(d.tape ? 1 : 0);
    if (d.channel !== undefined) x.mg_channel(d.channel);
    if (d.levels) x.mg_levels(d.levels[0], d.levels[1]);
    if (d.midi) x.mg_midi(d.midi[0], d.midi[1] || 0, d.midi[2] || 0);
    if (d.stop) this.stopped = true;        // another set of sounds takes over
    if (d.file) this.queue.push({ name: d.file, bytes: new Uint8Array(d.bytes), done: 0, to: 0 });
  }

  copyFiles() {
    const f = this.queue[0];
    if (!f) return;
    if (!f.to) f.to = this.x.mg_file(f.bytes.length);
    const n = Math.min(PART, f.bytes.length - f.done);
    this.m.bytes(f.to + f.done, n).set(f.bytes.subarray(f.done, f.done + n));
    f.done += n;
    if (f.done < f.bytes.length) return;
    this.queue.shift();
    this.name(f.name);
    this.x.mg_file_arrived();
  }

  news() {
    const { m, x } = this;
    let name;
    while ((name = m.read(x.mg_wanted()))) this.port.postMessage({ want: name });
    while ((name = m.read(x.mg_changed()))) {
      this.name(name);
      const size = x.mg_size();
      if (size === -2) { this.port.postMessage({ changed: name, from: m.read(x.mg_text()) }); continue; }
      const bytes = size < 0 ? null : m.bytes(x.mg_bytes(), size).slice().buffer;
      this.port.postMessage({ changed: name, bytes }, bytes ? [bytes] : []);
    }
    if (this.count++ % VIEW_EVERY === 0) {
      const view = m.bytes(x.mg_view(), x.mg_view_size()).slice().buffer;
      this.port.postMessage({ view }, [view]);
    }
  }

  process(inputs, outputs) {
    const { m, x } = this, out = outputs[0], n = out[0].length, input = inputs[0];
    if (this.stopped) return false;
    try {
      this.copyFiles();
      if (input && input.length) {
        const to = m.floats(x.mg_input(), n);
        to.set(input[0]);
        for (let c = 1; c < input.length; ++c) for (let i = 0; i < n; ++i) to[i] += input[c][i];
        for (let i = 0; i < n && input.length > 1; ++i) to[i] /= input.length;
      }
      x.mg_process(n, input && input.length ? 1 : 0);
      out[0].set(m.floats(x.mg_left(), n));
      if (out[1]) out[1].set(m.floats(x.mg_right(), n));
      this.news();
    } catch (e) {
      this.stopped = true;
      this.port.postMessage({ error: String(e && e.message || e) });
    }
    return true;
  }
});
