// Reads WebVTT and SRT, and writes WebVTT. The words are never changed.
import { Problem } from "./lib.mjs";

const TIMING = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;

const toSeconds = (time) => time.replace(",", ".").split(":").reduce((total, part) => total * 60 + Number(part), 0);
const decode = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const encode = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Returns [{ start, end, speaker, text }], with times in seconds.
export function parseTranscript(source) {
  const cues = [];
  for (const block of source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => TIMING.test(line));
    if (at < 0 || at > 1) continue; // the WEBVTT header, or a NOTE or STYLE block
    const [, start, end] = TIMING.exec(lines[at]);
    const raw = lines.slice(at + 1).join(" ").trim();
    const voice = /^<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec(raw);
    const text = decode(raw.replace(/<\/?(?:[cibuv]|ruby|rt|lang|font)(?:[.\s][^>]*)?>|<[\d:.]+>/gi, "")).replace(/\s+/g, " ").trim();
    if (text) cues.push({ start: toSeconds(start), end: toSeconds(end), speaker: voice ? decode(voice[1].trim()) : null, text });
  }
  if (!cues.length) throw new Problem("The transcript has no timed lines. Use a WebVTT (.vtt) or SRT (.srt) file.");
  return nameSpeakers(cues);
}

// Many tools write "Ana: Hello" in the text. Treat a label as a speaker only if it
// comes back at least twice, so that a sentence with a colon in it stays a sentence.
function nameSpeakers(cues) {
  if (cues.some((cue) => cue.speaker)) return cues;
  const LABEL = /^([\p{Lu}][\p{L}\p{N} .'’-]{0,40}):\s+(?=\S)/u;
  const counts = new Map();
  for (const { text } of cues) {
    const label = LABEL.exec(text)?.[1];
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  let current = null;
  return cues.map((cue) => {
    const label = LABEL.exec(cue.text);
    if (!label || counts.get(label[1]) < 2) return { ...cue, speaker: current };
    current = label[1];
    return { ...cue, speaker: current, text: cue.text.slice(label[0].length) };
  });
}

const vttTime = (value) => {
  const ms = Math.round(value * 1000);
  const pad = (number, width = 2) => String(number).padStart(width, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${pad(ms % 1000, 3)}`;
};

export const toVtt = (cues) =>
  `WEBVTT\n\n${cues
    .map(({ start, end, speaker, text }) => `${vttTime(start)} --> ${vttTime(end)}\n${speaker ? `<v ${encode(speaker)}>` : ""}${encode(text)}`)
    .join("\n\n")}\n`;

// Joins cues into paragraphs for reading: a new one for each speaker, or at the
// first finished sentence after about 80 words.
export function toParagraphs(cues) {
  const paragraphs = [];
  let words = 0;
  for (const cue of cues) {
    const last = paragraphs.at(-1);
    const full = words >= 80 && /[.?!…]["”’)]?$/.test(last.text);
    if (last && last.speaker === cue.speaker && !full) {
      last.text += ` ${cue.text}`;
      words += cue.text.split(" ").length;
    } else {
      paragraphs.push({ start: cue.start, speaker: cue.speaker, text: cue.text });
      words = cue.text.split(" ").length;
    }
  }
  return paragraphs;
}
