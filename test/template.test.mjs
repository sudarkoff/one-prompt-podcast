import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lookUp } from "../template/scripts/dns.mjs";
import { podcastGuid, parseDuration, slugify } from "../template/scripts/lib.mjs";
import { renderNotes } from "../template/scripts/render.mjs";
import { parseTranscript, toParagraphs, toVtt } from "../template/scripts/transcript.mjs";
import { parseRange } from "../template/src/range.js";
import worker from "../template/src/worker.js";

const repo = fileURLToPath(new URL("..", import.meta.url));
const example = (name) => join(repo, "example", name);

// A fresh copy of the template, filled in with the example show.
function makeShow(changes = {}) {
  const root = mkdtempSync(join(tmpdir(), "podcast-"));
  cpSync(join(repo, "template"), root, { recursive: true, filter: (file) => !/node_modules|\.wrangler|[\\/](dist|preview|media)$/.test(file) });
  symlinkSync(join(repo, "template", "node_modules"), join(root, "node_modules"));
  writeFileSync(join(root, "show.json"), JSON.stringify({ ...JSON.parse(readFileSync(example("show.json"))), ...changes }));
  cpSync(example("artwork.jpg"), join(root, "artwork.jpg"));
  const run = (script, ...args) => spawnSync("node", [join(root, "scripts", `${script}.mjs`), ...args], { cwd: root, encoding: "utf8", env: { ...process.env, PODCAST_ROOT: root } });
  const add = (...args) => run("add", "--audio", example("episode.mp3"), "--transcript", example("transcript.srt"), "--notes", example("notes.md"), "--title", "Hello & welcome", "--summary", "A test.", "--duration", "30", ...args);
  const edit = (slug, fields) => {
    const file = join(root, "episodes", slug, "episode.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), ...fields }));
  };
  const read = (name) => readFileSync(join(root, name), "utf8");
  return { root, run, add, edit, read };
}
const published = { status: "published", date: "2026-12-01T14:00:00.000Z" };

test("the podcast GUID matches the published example", () => {
  assert.equal(podcastGuid("https://podnews.net/rss"), "9b024349-ccf0-5f69-a609-6b82873eab3c");
});

test("slugs and durations", () => {
  assert.equal(slugify("Don't Panic: Café & Friends!"), "dont-panic-cafe-friends");
  assert.equal(parseDuration("1:02:03"), 3723);
  assert.equal(parseDuration("42:10"), 2530);
  assert.throws(() => parseDuration("42 min"));
});

test("SRT becomes WebVTT with speakers and the same words", () => {
  const cues = parseTranscript(readFileSync(example("transcript.srt"), "utf8"));
  assert.equal(cues.length, 6);
  assert.equal(cues[0].speaker, "Ana");
  assert.equal(cues[3].text, "One thing to remember: the words in a transcript are never changed, even <these> & those.");
  const vtt = toVtt(cues);
  assert.match(vtt, /^WEBVTT\n\n00:00:00\.500 --> 00:00:04\.000\n<v Ana>Welcome/);
  assert.match(vtt, /even &lt;these&gt; &amp; those/);
  assert.deepEqual(parseTranscript(vtt), cues);
});

test("a colon in a sentence isn't a speaker", () => {
  const [cue] = parseTranscript("WEBVTT\n\nNOTE made by hand\n\n00:01.000 --> 00:02.000 align:start\nRemember: drink water.\n");
  assert.equal(cue.speaker, null);
  assert.equal(cue.text, "Remember: drink water.");
});

test("transcripts are grouped by speaker", () => {
  const paragraphs = toParagraphs(parseTranscript(readFileSync(example("transcript.srt"), "utf8")));
  assert.deepEqual(paragraphs.map(({ speaker }) => speaker), ["Ana", "Ben", "Ana", "Ben"]);
});

test("notes can't carry scripts", () => {
  const html = renderNotes('<script>alert(1)</script>\n\n[x](javascript:alert(1)) [y](/about) ![z](pic.png)', "https://podcast.example.com");
  assert.doesNotMatch(html, /<script|javascript:/);
  assert.match(html, /href="https:\/\/podcast\.example\.com\/about"/);
  assert.match(html, /<img src="https:\/\/podcast\.example\.com\/pic\.png"/);
});

test("byte ranges", () => {
  const info = { size: 1000, httpEtag: '"a"', uploaded: new Date("2026-01-01T00:00:00Z") };
  const range = (value, extra = {}) => parseRange(new Request("https://x.test/", { headers: { ...(value && { range: value }), ...extra } }), info);
  assert.equal(range(), null);
  assert.deepEqual(range("bytes=0-1"), { offset: 0, length: 2 });
  assert.deepEqual(range("bytes=900-"), { offset: 900, length: 100 });
  assert.deepEqual(range("bytes=900-5000"), { offset: 900, length: 100 });
  assert.deepEqual(range("bytes=-10"), { offset: 990, length: 10 });
  assert.equal(range("bytes=1000-"), "unsatisfiable");
  assert.equal(range("bytes=5-1"), null);
  assert.equal(range("bytes=0-1,5-6"), null);
  assert.deepEqual(range("bytes=0-1", { "if-range": '"a"' }), { offset: 0, length: 2 });
  assert.equal(range("bytes=0-1", { "if-range": '"old"' }), null);
});

test("the Worker refuses writes and odd names", async () => {
  const env = { MEDIA: { head: async () => assert.fail("shouldn't look") } };
  assert.equal((await worker.fetch(new Request("https://x.test/media/a.mp3", { method: "DELETE" }), env)).status, 405);
  assert.equal((await worker.fetch(new Request("https://x.test/media/a/b.mp3"), env)).status, 404);
});

test("a draft stays out of the site until it's published", () => {
  const show = makeShow();
  const added = show.add();
  assert.equal(added.status, 0, added.stderr);
  assert.equal(show.run("build").status, 0);
  assert.doesNotMatch(show.read("dist/feed.xml"), /<item>/);

  show.edit("hello-welcome", published);
  const checked = show.run("check");
  assert.equal(checked.status, 0, checked.stderr);
  const feed = show.read("dist/feed.xml");
  const key = JSON.parse(show.read("episodes/hello-welcome/episode.json")).audio.key;
  assert.match(feed, /<title>Hello &amp; welcome<\/title>/);
  assert.match(feed, new RegExp(`<enclosure url="https://podcast.example.com/media/${key}" length="\\d+" type="audio/mpeg"/>`));
  assert.match(feed, /<pubDate>Tue, 01 Dec 2026 14:00:00 \+0000<\/pubDate>/);
  assert.match(feed, /<itunes:duration>30<\/itunes:duration>/);
  assert.match(feed, /<podcast:transcript url="[^"]+transcript\.vtt" type="text\/vtt"/);
  const page = show.read("dist/episodes/hello-welcome/index.html");
  assert.match(page, /even &lt;these&gt; &amp; those/);
  assert.match(page, /December 1, 2026/);
});

test("an episode dated in the future waits", () => {
  const show = makeShow();
  show.add();
  show.edit("hello-welcome", { status: "published", date: "2999-01-01T00:00:00Z" });
  assert.match(show.run("build").stdout, /stays out/);
  assert.doesNotMatch(show.read("dist/feed.xml"), /<item>/);
});

test("replacing the audio keeps the GUID and changes the address", () => {
  const show = makeShow();
  show.add();
  const before = JSON.parse(show.read("episodes/hello-welcome/episode.json"));
  const other = join(show.root, "other.mp3");
  writeFileSync(other, Buffer.concat([readFileSync(example("episode.mp3")), Buffer.alloc(10)]));
  const updated = show.run("add", "--slug", "hello-welcome", "--audio", other, "--duration", "30");
  assert.equal(updated.status, 0, updated.stderr);
  const after = JSON.parse(show.read("episodes/hello-welcome/episode.json"));
  assert.equal(after.guid, before.guid);
  assert.notEqual(after.audio.key, before.audio.key);
});

test("adding the same title twice is refused", () => {
  const show = makeShow();
  show.add();
  assert.match(show.add().stderr, /already an episode/);
});

test("problems stop a release", () => {
  const show = makeShow({ category: ["Mental Health"], description: "" });
  const { status, stderr } = show.run("check");
  assert.equal(status, 1);
  assert.match(stderr, /isn't an Apple Podcasts category/);
  assert.match(stderr, /needs a "description"/);
});

test("the wrong audio format is refused", () => {
  const show = makeShow();
  assert.match(show.add("--audio", example("notes.md")).stderr, /isn't an MP3 or M4A/);
});

test("a failed release leaves the episode a draft", () => {
  const show = makeShow({ category: ["Nope"] });
  show.add();
  assert.equal(show.run("release", "hello-welcome").status, 1);
  const episode = JSON.parse(show.read("episodes/hello-welcome/episode.json"));
  assert.equal(episode.status, "draft");
  assert.equal(episode.date, null);
});

test("a name is free only if the domain above it can be seen", async () => {
  const zone = (records) => async (name, type) => {
    const found = Object.entries(records).find(([key]) => key === `${name} ${type}` || (key.startsWith("*.") && `${name} ${type}`.endsWith(key.slice(1))));
    if (!found) throw Object.assign(new Error(), { code: "ENOTFOUND" });
    return [found[1]];
  };
  const ns = { "example.com NS": "ada.ns.cloudflare.com" };
  assert.deepEqual((await lookUp("podcast.example.com", zone(ns))).records, []);
  assert.deepEqual(await lookUp("podcast.example.com", zone({ ...ns, "podcast.example.com A": "192.0.2.1" })), { records: ["A 192.0.2.1"], wildcard: false, nameservers: ["ada.ns.cloudflare.com"] });
  assert.equal((await lookUp("podcast.example.com", zone({ ...ns, "*.example.com A": "192.0.2.1" }))).wildcard, true);
  await assert.rejects(lookUp("podcast.example.com", zone({})), /isn't clear whether the name is free/);
  await assert.rejects(lookUp("podcast.example.com", async () => { throw Object.assign(new Error(), { code: "ESERVFAIL" }); }), /ESERVFAIL/);
});
