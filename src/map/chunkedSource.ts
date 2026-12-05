// A PMTiles archive served as several files (static hosts cap file size, e.g. 25 MiB on Cloudflare Pages).
// Byte ranges are mapped onto the parts and fetched with HTTP Range requests.
import type { RangeResponse, Source } from 'pmtiles';

export interface PartsManifest {
  release: string;
  bytes: number;
  parts: { path: string; size: number }[];
}

export class ChunkedSource implements Source {
  private starts: number[] = [];

  constructor(
    private key: string,
    private base: string,
    private manifest: PartsManifest,
  ) {
    let o = 0;
    for (const p of manifest.parts) {
      this.starts.push(o);
      o += p.size;
    }
  }

  getKey() {
    return this.key;
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal): Promise<RangeResponse> {
    const end = Math.min(offset + length, this.manifest.bytes);
    const pieces: Promise<ArrayBuffer>[] = [];
    this.manifest.parts.forEach((p, i) => {
      const s = Math.max(offset, this.starts[i]);
      const e = Math.min(end, this.starts[i] + p.size);
      if (s < e) pieces.push(this.fetchRange(new URL(p.path, this.base).href, s - this.starts[i], e - this.starts[i], signal));
    });
    const bufs = await Promise.all(pieces);
    if (bufs.length === 1) return { data: bufs[0] };
    const out = new Uint8Array(bufs.reduce((n, b) => n + b.byteLength, 0));
    let o = 0;
    for (const b of bufs) {
      out.set(new Uint8Array(b), o);
      o += b.byteLength;
    }
    return { data: out.buffer };
  }

  private async fetchRange(url: string, s: number, e: number, signal?: AbortSignal): Promise<ArrayBuffer> {
    const r = await fetch(url, { headers: { range: `bytes=${s}-${e - 1}` }, signal });
    if (r.status === 206) return r.arrayBuffer();
    if (r.status === 200) return (await r.arrayBuffer()).slice(s, e); // server ignored Range
    throw new Error(`Building tiles: HTTP ${r.status} for ${url}`);
  }
}
