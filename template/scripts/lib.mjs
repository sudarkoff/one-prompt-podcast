// Shared helpers: reading the show's files, checking them, and running Wrangler.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = process.env.PODCAST_ROOT ?? fileURLToPath(new URL("..", import.meta.url));
export const path = (...parts) => join(ROOT, ...parts);
export const MB = 1024 * 1024;
// Wrangler uploads at most 315 MB in one go. Stay a little under it.
export const MAX_UPLOAD = 300 * MB;

export const AUDIO_TYPES = { ".mp3": "audio/mpeg", ".m4a": "audio/x-m4a" };
export const IMAGE_TYPES = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png" };

// A problem the person or their agent can fix. Shown without a stack trace.
export class Problem extends Error {}

export async function main(run) {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    console.error(`\n✗ ${error.message}`);
    process.exit(1);
  }
}

export const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Problem(`Can't read ${file}: ${error.message}`);
  }
};
export const writeJson = (file, data) => writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

export function readShow() {
  const show = readJson(path("show.json"));
  show.baseUrl = (show.baseUrl ?? "").replace(/\/+$/, "");
  return show;
}

export function readEpisodes() {
  if (!existsSync(path("episodes"))) return [];
  return readdirSync(path("episodes"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(path("episodes", entry.name, "episode.json")))
    .map((entry) => ({ ...readJson(path("episodes", entry.name, "episode.json")), slug: entry.name }));
}

export const slugify = (text) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80).replace(/-+$/, "");

export async function hashFile(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex").slice(0, 12);
}

// The podcast GUID is a UUIDv5 of the feed address, as the Podcasting 2.0 namespace defines it.
export function podcastGuid(feedUrl) {
  const namespace = Buffer.from("ead4c236bf5858c6a2c6a6b28d128cb6", "hex");
  const name = feedUrl.replace(/^[a-z]+:\/\//i, "").replace(/\/+$/, "");
  const bytes = createHash("sha1").update(namespace).update(name).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

function readBytes(file, offset, length) {
  const fd = openSync(file, "r");
  try {
    const buffer = Buffer.alloc(length);
    return buffer.subarray(0, readSync(fd, buffer, 0, length, offset));
  } finally {
    closeSync(fd);
  }
}

// Returns what's wrong with an audio file, without changing it.
export function inspectAudio(file) {
  const type = AUDIO_TYPES[extname(file).toLowerCase()];
  if (!type) throw new Problem(`${file} isn't an MP3 or M4A. Export the finished episode in one of those formats.`);
  const bytes = statSync(file).size;
  const warnings = [];
  if (bytes > MAX_UPLOAD) {
    throw new Problem(`${file} is ${Math.round(bytes / MB)} MB, and Wrangler uploads at most 315 MB. Export it at a lower bitrate: 128 kbps is about 58 MB an hour.`);
  }
  const head = readBytes(file, 0, 12);
  if (type === "audio/mpeg") {
    const isMp3 = head.toString("latin1", 0, 3) === "ID3" || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0);
    if (!isMp3) throw new Problem(`${file} is named .mp3, but its content isn't MP3.`);
  } else {
    if (head.toString("latin1", 4, 8) !== "ftyp") throw new Problem(`${file} is named .m4a, but its content isn't M4A.`);
    if (indexComesLast(file, bytes)) {
      warnings.push("This M4A keeps its index at the end, so it starts slowly when streamed. To fix it without re-encoding: ffmpeg -i in.m4a -c copy -movflags +faststart out.m4a");
    }
  }
  return { type, bytes, warnings };
}

function indexComesLast(file, size) {
  for (let offset = 0; offset + 16 <= size; ) {
    const box = readBytes(file, offset, 16);
    const name = box.toString("latin1", 4, 8);
    if (name === "moov") return false;
    if (name === "mdat") return true;
    let length = box.readUInt32BE(0);
    if (length === 1) length = Number(box.readBigUInt64BE(8));
    if (length < 8) return false;
    offset += length;
  }
  return false;
}

// "1:02:03", "62:03" or "3723" to seconds.
export function parseDuration(text) {
  if (!/^\d+(:[0-5]?\d){0,2}(\.\d+)?$/.test(text)) throw new Problem(`"${text}" isn't a duration. Use seconds, mm:ss or hh:mm:ss.`);
  return Math.round(text.split(":").reduce((total, part) => total * 60 + Number(part), 0));
}

export function measureDuration(file) {
  const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" });
  if (probe.status === 0 && Number(probe.stdout) > 0) return Math.round(Number(probe.stdout));
  const afinfo = spawnSync("afinfo", [file], { encoding: "utf8" }); // comes with macOS
  const found = /estimated duration: ([\d.]+)/.exec(afinfo.stdout ?? "");
  return found ? Math.round(Number(found[1])) : null;
}

// Apple wants square artwork, 1400 to 3000 pixels, JPEG or PNG, RGB, with no transparency.
export function inspectArtwork(file) {
  const errors = [];
  const extension = extname(file).toLowerCase();
  const data = readFileSync(file);
  let width, height, actual;
  if (data.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    actual = "image/png";
    width = data.readUInt32BE(16);
    height = data.readUInt32BE(20);
    if (data[25] === 4 || data[25] === 6 || data.includes("tRNS")) errors.push("has a transparency channel, which Apple doesn't allow");
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    actual = "image/jpeg";
    for (let i = 2; i + 9 < data.length && data[i] === 0xff; i += 2 + data.readUInt16BE(i + 2)) {
      const marker = data[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        height = data.readUInt16BE(i + 5);
        width = data.readUInt16BE(i + 7);
        if (data[i + 9] !== 3) errors.push("isn't in RGB color");
        break;
      }
    }
  }
  if (!actual || !width) return { errors: ["isn't a JPEG or PNG"] };
  if (IMAGE_TYPES[extension] !== actual) errors.push(`is really ${actual}, which doesn't match its file name`);
  if (width !== height) errors.push(`is ${width}×${height}, and it has to be square`);
  if (Math.min(width, height) < 1400 || Math.max(width, height) > 3000) errors.push(`is ${width}×${height} pixels, and Apple needs 1400×1400 to 3000×3000`);
  return { errors, width, height, type: actual };
}

// Wrangler answers "yes" to its own questions when nobody is at the keyboard,
// so anything it might ask has to be checked before this is called.
export function wrangler(args, options = {}) {
  const command = path("node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" }, shell: process.platform === "win32", ...options });
  if (result.error) throw new Problem(`Couldn't start Wrangler (${result.error.message}). Run npm install first.`);
  if (result.status !== 0) throw new Problem(`Wrangler stopped with an error: wrangler ${args.slice(0, 4).join(" ")}`);
  return result;
}

export const bucketName = () => readJson(path("wrangler.jsonc")).r2_buckets[0].bucket_name;

export const isTestAddress = (baseUrl) => /\.workers\.dev$|^http:\/\/localhost/.test(baseUrl);
