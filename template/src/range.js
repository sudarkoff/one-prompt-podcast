// Returns { offset, length }, "unsatisfiable", or null for "send the whole file".
export function parseRange(request, info) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range")?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return null; // none, malformed, or several ranges at once

  const condition = request.headers.get("if-range");
  if (condition && condition !== info.httpEtag && Date.parse(condition) / 1000 !== seconds(info.uploaded)) return null;

  const { size } = info;
  if (!match[1]) {
    const length = Math.min(Number(match[2]), size);
    return length > 0 ? { offset: size - length, length } : "unsatisfiable";
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (match[2] && Number(match[2]) < start) return null;
  if (start >= size) return "unsatisfiable";
  return { offset: start, length: end - start + 1 };
}

export const seconds = (date) => Math.floor(date.getTime() / 1000);
