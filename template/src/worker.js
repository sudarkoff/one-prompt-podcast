import { parseRange, seconds } from "./range.js";

// Serves /media/* from R2. Every other path is a static file and never runs this code.
//
// Podcast apps need HEAD requests and byte ranges, so that people can skip around
// in an episode without downloading it first. Static files on Workers answer
// neither kind of range request, so audio and artwork go through here instead.

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/media/")) return env.ASSETS.fetch(request);
    return serveMedia(request, env.MEDIA, pathname.slice("/media/".length));
  },
};

async function serveMedia(request, bucket, key) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, HEAD",
        "access-control-allow-headers": "range",
        "access-control-max-age": "86400",
      },
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD, OPTIONS" } });
  }

  const info = /^[A-Za-z0-9._-]+$/.test(key) ? await bucket.head(key) : null;
  if (!info) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

  const headers = new Headers({
    "accept-ranges": "bytes",
    "access-control-allow-origin": "*",
    "access-control-expose-headers": "accept-ranges, content-length, content-range",
    // A file never changes under the same name, because its name holds a hash of its content.
    "cache-control": "public, max-age=31536000, immutable",
    etag: info.httpEtag,
    "last-modified": info.uploaded.toUTCString(),
    "x-content-type-options": "nosniff",
  });
  info.writeHttpMetadata(headers);

  if (isUnchanged(request.headers, info)) return new Response(null, { status: 304, headers });

  const range = parseRange(request, info);
  if (range === "unsatisfiable") {
    headers.set("content-range", `bytes */${info.size}`);
    return new Response(null, { status: 416, headers });
  }

  const length = range ? range.length : info.size;
  headers.set("content-length", String(length));
  if (range) {
    headers.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${info.size}`);
  }
  const status = range ? 206 : 200;
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const object = await bucket.get(key, range ? { range } : undefined);
  if (!object) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(object.body, { status, headers });
}

function isUnchanged(headers, info) {
  const tags = headers.get("if-none-match");
  if (tags) return tags.trim() === "*" || tags.split(",").some((tag) => tag.trim().replace(/^W\//, "") === info.httpEtag);
  const since = Date.parse(headers.get("if-modified-since") ?? "");
  return !Number.isNaN(since) && seconds(info.uploaded) <= since / 1000;
}
