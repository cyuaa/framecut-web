// Store PNGs without recompression. Keep their Blob backing stores in the ZIP.
const table = new Uint32Array(256).map((_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1;
  return i >>> 0;
});
export class ImageArchive {
  data = [];
  directory = [];
  offset = 0;
  async add(filename, blob) {
    const name = new TextEncoder().encode(filename),
      bytes = new Uint8Array(await blob.arrayBuffer());
    let crc = 0xffffffff;
    for (const byte of bytes) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = new Uint8Array(30 + name.length),
      l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x800, true);
    l.setUint16(12, 0x21, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, blob.size, true);
    l.setUint32(22, blob.size, true);
    l.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length),
      c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    central.set(local.subarray(4, 28), 6);
    c.setUint32(42, this.offset, true);
    central.set(name, 46);
    this.data.push(local, blob);
    this.directory.push(central);
    this.offset += local.length + blob.size;
  }
  finish() {
    const end = new Uint8Array(22),
      v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, this.directory.length, true);
    v.setUint16(10, this.directory.length, true);
    v.setUint32(
      12,
      this.directory.reduce((n, row) => n + row.length, 0),
      true,
    );
    v.setUint32(16, this.offset, true);
    return new Blob([...this.data, ...this.directory, end], {
      type: "application/zip",
    });
  }
}
