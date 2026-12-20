// In-memory stand-ins for File System Access API handles, for tests under node --test.

export class FakeFile {
  kind = "file" as const;
  name: string;
  data: Uint8Array;
  constructor(name: string, data: Uint8Array) {
    this.name = name;
    this.data = data;
  }
  async getFile() {
    return new File([this.data as BlobPart], this.name);
  }
  async createWritable() {
    const chunks: Uint8Array[] = [];
    return {
      write: async (d: Uint8Array) => void chunks.push(d),
      close: async () => {
        const n = chunks.reduce((a, c) => a + c.length, 0);
        const all = new Uint8Array(n);
        let o = 0;
        for (const c of chunks) {
          all.set(c, o);
          o += c.length;
        }
        this.data = all;
      },
    };
  }
}

export class FakeDir {
  kind = "directory" as const;
  name: string;
  children = new Map<string, FakeDir | FakeFile>();
  constructor(name: string) {
    this.name = name;
  }
  async *entries(): AsyncGenerator<[string, FakeDir | FakeFile]> {
    for (const [k, v] of this.children) yield [k, v];
  }
  async getDirectoryHandle(name: string, o?: { create?: boolean }) {
    let d = this.children.get(name);
    if (d === undefined && o?.create) {
      d = new FakeDir(name);
      this.children.set(name, d);
    }
    if (!(d instanceof FakeDir)) throw new Error("NotFound");
    return d;
  }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    let f = this.children.get(name);
    if (f === undefined && o?.create) {
      f = new FakeFile(name, new Uint8Array());
      this.children.set(name, f);
    }
    if (!(f instanceof FakeFile)) throw new Error("NotFound");
    return f;
  }
  async removeEntry(name: string) {
    this.children.delete(name);
  }
}
