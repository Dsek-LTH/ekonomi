// A zip archive of files already in memory, stored rather than deflated: what goes in is receipts, JPEGs and PDFs
// that are compressed already, so deflating them again costs time and saves nothing. No zip64, so an archive must stay
// under 4 GiB and 65 535 entries; callers cap what they put in well below that.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The MS-DOS date and time a zip entry carries, in local time as unzip tools read it. */
function dosDateTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export interface ZipEntry {
  /** The path inside the archive. Forward slashes make folders. */
  name: string;
  bytes: Uint8Array;
}

/** Bit 11: the name is UTF-8, so å, ä and ö survive. */
const UTF8 = 0x0800;

/**
 * The archive as a stream, one entry at a time as `next` hands them over, so the whole archive is never held in memory,
 * only one file of it. `next` returns null when there are no more.
 */
export function zipStream(
  next: () => Promise<ZipEntry | null>,
  now = new Date(),
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(now);
  const central: Uint8Array[] = [];
  let offset = 0;
  let count = 0;
  let done = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (done) return;
      const entry = await next();
      if (entry) {
        const name = encoder.encode(entry.name);
        const crc = crc32(entry.bytes);
        const size = entry.bytes.length;

        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(4, 20, true); // version needed
        local.setUint16(6, UTF8, true);
        local.setUint16(8, 0, true); // stored
        local.setUint16(10, time, true);
        local.setUint16(12, date, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, size, true);
        local.setUint32(22, size, true);
        local.setUint16(26, name.length, true);
        local.setUint16(28, 0, true);

        const dir = new DataView(new ArrayBuffer(46));
        dir.setUint32(0, 0x02014b50, true);
        dir.setUint16(4, 20, true); // made by
        dir.setUint16(6, 20, true); // version needed
        dir.setUint16(8, UTF8, true);
        dir.setUint16(10, 0, true);
        dir.setUint16(12, time, true);
        dir.setUint16(14, date, true);
        dir.setUint32(16, crc, true);
        dir.setUint32(20, size, true);
        dir.setUint32(24, size, true);
        dir.setUint16(28, name.length, true);
        dir.setUint32(42, offset, true);
        central.push(new Uint8Array(dir.buffer), name);

        controller.enqueue(new Uint8Array(local.buffer));
        controller.enqueue(name);
        controller.enqueue(entry.bytes);
        offset += 30 + name.length + size;
        count += 1;
        return;
      }

      // The central directory, then its end record.
      const dirStart = offset;
      let dirSize = 0;
      for (const part of central) {
        controller.enqueue(part);
        dirSize += part.length;
      }
      const end = new DataView(new ArrayBuffer(22));
      end.setUint32(0, 0x06054b50, true);
      end.setUint16(8, count, true);
      end.setUint16(10, count, true);
      end.setUint32(12, dirSize, true);
      end.setUint32(16, dirStart, true);
      controller.enqueue(new Uint8Array(end.buffer));
      done = true;
      controller.close();
    },
  });
}
