'use strict';
// A small ZIP writer and reader, so packaging the extension needs no dependency.
// The writer gives every entry the same date and sorts the names: the same files always make the same archive.

const zlib = require('node:zlib');

const TABLE = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;   // 1 January 2026, 00:00
const UTF8_NAMES = 0x0800;

/* files: Map or plain object of path (forward slashes) -> Buffer. Returns the archive as a Buffer. */
function writeZip(files) {
  const entries = (files instanceof Map ? [...files] : Object.entries(files)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    if (name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) throw new Error('Bad path in archive: ' + name);
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const store = packed.length >= data.length;   // already compressed (fonts, images): keep as is
    const body = store ? data : packed;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);                 // version needed
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt16LE(0, 10);                 // time
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);                 // extra field length
    parts.push(local, nameBytes, body);

    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);                  // made by
    head.writeUInt16LE(20, 6);                  // version needed
    head.writeUInt16LE(UTF8_NAMES, 8);
    head.writeUInt16LE(store ? 0 : 8, 10);
    head.writeUInt16LE(0, 12);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(nameBytes.length, 28);
    head.writeUInt32LE(offset, 42);             // extra, comment, disk, attributes stay 0
    central.push(head, nameBytes);

    offset += local.length + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/* Returns a Map of path -> Buffer. Reads what writeZip() and ordinary zip tools produce (no ZIP64, no encryption). */
function readZip(zip) {
  let at = zip.length - 22;
  while (at >= 0 && zip.readUInt32LE(at) !== 0x06054b50) at--;
  if (at < 0) throw new Error('Not a ZIP archive');
  const count = zip.readUInt16LE(at + 10);
  let pos = zip.readUInt32LE(at + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('Damaged ZIP directory');
    const method = zip.readUInt16LE(pos + 10);
    const crc = zip.readUInt32LE(pos + 16);
    const size = zip.readUInt32LE(pos + 20);
    const nameLength = zip.readUInt16LE(pos + 28);
    const skip = zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
    const local = zip.readUInt32LE(pos + 42);
    const name = zip.toString('utf8', pos + 46, pos + 46 + nameLength);
    pos += 46 + nameLength + skip;
    if (name.endsWith('/')) continue;   // a folder entry
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new Error('Unsupported compression in ' + name);
    const data = method === 0 ? Buffer.from(body) : zlib.inflateRawSync(body);
    if (crc32(data) !== crc) throw new Error('Checksum mismatch in ' + name);
    files.set(name, data);
  }
  return files;
}

module.exports = { writeZip, readZip, crc32 };
