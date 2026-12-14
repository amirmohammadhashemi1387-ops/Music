/** Tiny ID3v2 reader: title, artist, album and embedded cover art (MP3 and friends). */

export interface Tags {
  title?: string;
  artist?: string;
  album?: string;
  cover?: Blob;
}

const syncsafe = (b: Uint8Array, o: number) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const be32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const be24 = (b: Uint8Array, o: number) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...Array.from(b.subarray(o, o + n)));

function decode(enc: number, data: Uint8Array): string {
  try {
    if (enc === 1 || enc === 2) {
      let label = enc === 2 ? "utf-16be" : "utf-16le";
      if (data[0] === 0xff && data[1] === 0xfe) {
        label = "utf-16le";
        data = data.subarray(2);
      } else if (data[0] === 0xfe && data[1] === 0xff) {
        label = "utf-16be";
        data = data.subarray(2);
      }
      return new TextDecoder(label).decode(data).replace(/\0+$/g, "").trim();
    }
    const label = enc === 3 ? "utf-8" : "windows-1252";
    return new TextDecoder(label).decode(data).replace(/\0.*$/s, "").trim();
  } catch {
    return "";
  }
}

const text = (f: Uint8Array) => (f.length > 1 ? decode(f[0], f.subarray(1)) : "");

/** Index of the end of a null-terminated string, taking encoding width into account. */
function termEnd(f: Uint8Array, from: number, enc: number): number {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < f.length; i += 2) if (f[i] === 0 && f[i + 1] === 0) return i + 2;
    return f.length;
  }
  for (let i = from; i < f.length; i++) if (f[i] === 0) return i + 1;
  return f.length;
}

function parseApic(f: Uint8Array, v22: boolean): Blob | undefined {
  const enc = f[0];
  let p = 1;
  let mime = "image/jpeg";
  if (v22) {
    const fmt = ascii(f, 1, 3).toUpperCase();
    mime = fmt === "PNG" ? "image/png" : "image/jpeg";
    p = 4;
  } else {
    let e = p;
    while (e < f.length && f[e] !== 0) e++;
    const m = ascii(f, p, e - p).toLowerCase();
    if (m.startsWith("image/")) mime = m;
    p = e + 1;
  }
  p += 1; // picture type
  p = termEnd(f, p, enc); // description
  if (p >= f.length) return undefined;
  const img = f.subarray(p);
  // sniff: some taggers lie about the mime type
  if (img[0] === 0x89 && img[1] === 0x50) mime = "image/png";
  else if (img[0] === 0xff && img[1] === 0xd8) mime = "image/jpeg";
  return new Blob([img.slice().buffer], { type: mime });
}

export async function readId3(file: File): Promise<Tags> {
  const out: Tags = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return out; // "ID3"
    const ver = head[3];
    if (ver < 2 || ver > 4) return out;
    const size = syncsafe(head, 6);
    const buf = new Uint8Array(await file.slice(10, 10 + Math.min(size, 8 * 1024 * 1024)).arrayBuffer());
    let p = 0;

    if (ver >= 3 && head[5] & 0x40 && buf.length > 6) {
      // extended header
      p = ver === 4 ? syncsafe(buf, 0) : be32(buf, 0) + 4;
    }

    const idLen = ver === 2 ? 3 : 4;
    const hdr = ver === 2 ? 6 : 10;
    while (p + hdr <= buf.length) {
      const id = ascii(buf, p, idLen);
      if (!/^[A-Z0-9]+$/.test(id)) break;
      const fsize = ver === 2 ? be24(buf, p + 3) : ver === 4 ? syncsafe(buf, p + 4) : be32(buf, p + 4);
      const start = p + hdr;
      const end = start + fsize;
      if (fsize <= 0 || end > buf.length) break;
      const fr = buf.subarray(start, end);
      switch (id) {
        case "TIT2":
        case "TT2":
          out.title = text(fr) || out.title;
          break;
        case "TPE1":
        case "TP1":
          out.artist = text(fr) || out.artist;
          break;
        case "TALB":
        case "TAL":
          out.album = text(fr) || out.album;
          break;
        case "APIC":
        case "PIC":
          if (!out.cover) out.cover = parseApic(fr, ver === 2);
          break;
      }
      p = end;
    }
  } catch {
    /* unreadable tags are fine — we fall back to the file name */
  }
  return out;
}
