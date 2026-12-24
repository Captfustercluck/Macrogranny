// Starts a copy of macrogranny.wasm. Used on the audio thread, by the page and by
// test/web_sim.mjs. `seconds()`: the time it lives by.
export function start(module, seconds) {
  let memory;
  const ints = () => new DataView(memory.buffer);
  const system = {
    clock_time_get(id, precision, at) { ints().setBigUint64(at, BigInt(Math.round(seconds() * 1e9)), true); return 0; },
    clock_res_get(id, at) { ints().setBigUint64(at, 1000n, true); return 0; },
    random_get(at, n) { const b = new Uint8Array(memory.buffer, at, n); for (let i = 0; i < n; ++i) b[i] = Math.random() * 256; return 0; },
    environ_sizes_get(count, size) { ints().setUint32(count, 0, true); ints().setUint32(size, 0, true); return 0; },
    args_sizes_get(count, size) { ints().setUint32(count, 0, true); ints().setUint32(size, 0, true); return 0; },
    proc_exit(code) { throw new Error('stopped with ' + code); },
  };
  const imports = {};
  for (const i of WebAssembly.Module.imports(module)) (imports[i.module] ||= {})[i.name] = system[i.name] || (() => 8);      // no files: "bad file"
  const x = new WebAssembly.Instance(module, imports).exports;
  memory = x.memory;
  x._initialize();
  return {
    x,
    bytes: (at, n) => new Uint8Array(memory.buffer, at, n),
    floats: (at, n) => new Float32Array(memory.buffer, at, n),
    // Plain letters only, so no TextDecoder, which the audio thread may lack.
    read(at) { if (!at) return null; const b = new Uint8Array(memory.buffer); let s = ''; while (b[at]) s += String.fromCharCode(b[at++]); return s; },
    write(at, s) { const b = new Uint8Array(memory.buffer, at, s.length + 1); for (let i = 0; i < s.length; ++i) b[i] = s.charCodeAt(i); b[s.length] = 0; },
  };
}
