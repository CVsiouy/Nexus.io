/** Packing numbers into bytes and back. JSON would be about six times larger. */
export class Writer {
  bytes: Uint8Array;
  buf: DataView;
  o = 0;
  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.buf = new DataView(this.bytes.buffer);
  }
  u8(v: number)  { this.buf.setUint8(this.o, v & 0xff); this.o += 1; }
  u16(v: number) { this.buf.setUint16(this.o, v & 0xffff); this.o += 2; }
  u32(v: number) { this.buf.setUint32(this.o, v >>> 0); this.o += 4; }
  done() { return this.bytes.slice(0, this.o); }
}

export class Reader {
  buf: DataView;
  o = 0;
  constructor(b: ArrayBuffer | Uint8Array) {
    const u = b instanceof Uint8Array ? b : new Uint8Array(b);
    this.buf = new DataView(u.buffer, u.byteOffset, u.byteLength);
  }
  u8()  { const v = this.buf.getUint8(this.o); this.o += 1; return v; }
  u16() { const v = this.buf.getUint16(this.o); this.o += 2; return v; }
  u32() { const v = this.buf.getUint32(this.o); this.o += 4; return v; }
  get eof() { return this.o >= this.buf.byteLength; }
}
