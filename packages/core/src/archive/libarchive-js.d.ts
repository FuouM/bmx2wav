// Types for the parts of libarchive.js (MIT) used directly: the Emscripten factory and its wrapper.
declare module "libarchive.js/src/webworker/wasm-gen/libarchive.js" {
  const factory: (module: object) => Promise<object>;
  export default factory;
}
declare module "libarchive.js/src/webworker/wasm-module.js" {
  export class WasmModule {}
}
