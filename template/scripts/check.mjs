// Checks the show against what podcast apps ask for. --live also checks the site as it is online.
// Sources: https://help.apple.com/itc/podcasts_connect/#/itcb54353390
//          https://podcasters.apple.com/support/823-podcast-requirements
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "./build.mjs";
import { inspectArtwork, main, MAX_UPLOAD, path, Problem } from "./lib.mjs";
import { byteLength, MAX_DESCRIPTION } from "./render.mjs";

// https://podcasters.apple.com/support/1691-apple-podcasts-categories
const CATEGORIES = {
  "Arts": ["Books", "Design", "Fashion & Beauty", "Food", "Performing Arts", "Visual Arts"],
  "Business": ["Careers", "Entrepreneurship", "Investing", "Management", "Marketing", "Non-Profit"],
  "Comedy": ["Comedy Interviews", "Improv", "Stand-Up"],
  "Education": ["Courses", "How To", "Language Learning", "Self-Improvement"],
  "Fiction": ["Comedy Fiction", "Drama", "Science Fiction"],
  "Government": [],
  "History": [],
  "Health & Fitness": ["Alternative Health", "Fitness", "Medicine", "Mental Health", "Nutrition", "Sexuality"],
  "Kids & Family": ["Education for Kids", "Parenting", "Pets & Animals", "Stories for Kids"],
  "Leisure": ["Animation & Manga", "Automotive", "Aviation", "Crafts", "Games", "Hobbies", "Home & Garden", "Video Games"],
  "Music": ["Music Commentary", "Music History", "Music Interviews"],
  "News": ["Business News", "Daily News", "Entertainment News", "News Commentary", "Politics", "Sports News", "Tech News"],
  "Religion & Spirituality": ["Buddhism", "Christianity", "Hinduism", "Islam", "Judaism", "Religion", "Spirituality"],
  "Science": ["Astronomy", "Chemistry", "Earth Sciences", "Life Sciences", "Mathematics", "Natural Sciences", "Nature", "Physics", "Social Sciences"],
  "Society & Culture": ["Documentary", "Personal Journals", "Philosophy", "Places & Travel", "Relationships"],
  "Sports": ["Baseball", "Basketball", "Cricket", "Fantasy Sports", "Football", "Golf", "Hockey", "Rugby", "Running", "Soccer", "Swimming", "Tennis", "Volleyball", "Wilderness", "Wrestling"],
  "Technology": [],
  "True Crime": [],
  "TV & Film": ["After Shows", "Film History", "Film Interviews", "Film Reviews", "TV Reviews"],
};

// Returns { errors, warnings }. Errors stop a release.
export function check({ show, episodes, media }) {
  const errors = [];
  const warnings = [];
  const need = (ok, message) => ok || errors.push(message);

  for (const field of ["title", "description", "author", "language"]) need(show[field]?.trim(), `show.json needs a "${field}".`);
  need(byteLength(show.title ?? "") <= 255, "The show's title is longer than 255 characters.");
  need(byteLength(show.description ?? "") <= MAX_DESCRIPTION, `The show's description is longer than ${MAX_DESCRIPTION} bytes.`);
  need(typeof show.explicit === "boolean", 'show.json needs "explicit": true or false.');
  need(["episodic", "serial"].includes(show.type), 'show.json needs "type": "episodic" or "serial".');
  if (show.timeZone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: show.timeZone });
    } catch {
      errors.push(`"${show.timeZone}" isn't a time zone. Use a name such as America/Los_Angeles.`);
    }
  }

  const [category, subcategory] = [show.category].flat();
  if (!CATEGORIES[category]) errors.push(`"${category}" isn't an Apple Podcasts category. Choose one of: ${Object.keys(CATEGORIES).join(", ")}.`);
  else if (subcategory && !CATEGORIES[category].includes(subcategory)) errors.push(`"${subcategory}" isn't part of ${category}. Choose from: ${CATEGORIES[category].join(", ") || "none"}.`);

  for (const problem of inspectArtwork(path(show.artwork)).errors) errors.push(`The show's artwork ${problem}.`);
  if (!show.ownerEmail) warnings.push("The feed has no owner email. Spotify uses it to check that the show is yours.");
  if (show.isTest) warnings.push("This is a test address. Don't submit the feed to podcast apps until the show has its own domain.");
  else need(show.baseUrl.startsWith("https://"), 'The "baseUrl" has to start with https://');
  if (!episodes.length) warnings.push("There are no published episodes yet. Podcast apps need at least one.");

  const seen = new Map();
  for (const episode of episodes) {
    const name = `"${episode.title}"`;
    need(episode.title?.trim() && episode.title.length <= 255, `${name} needs a title of 255 characters or fewer.`);
    need(episode.summary?.trim(), `${name} needs a summary.`);
    need(episode.notes.trim(), `${name} has empty show notes.`);
    need(episode.audio?.seconds > 0, `${name} has no duration.`);
    if (show.type === "serial" && (episode.type ?? "full") === "full") need(episode.episode, `${name} needs an episode number, because the show is serial.`);
    if (/^(episode|ep\.?|#)\s*\d+/i.test(episode.title)) warnings.push(`${name} has its number in the title. Apple asks for it in the episode number only.`);
    for (const key of [episode.guid, episode.audio.key]) {
      need(key && !seen.has(key), `${name} and ${seen.get(key)} share the same ${key === episode.guid ? "GUID" : "audio file"}.`);
      seen.set(key, name);
    }
  }
  for (const { file, key } of media) {
    if (!existsSync(file)) continue; // release checks that it's online already
    need(statSync(file).size <= MAX_UPLOAD, `${key} is too large to upload.`);
    const episode = episodes.find(({ audio }) => audio.key === key);
    if (episode) need(statSync(file).size === episode.audio.bytes, `${key} changed after it was added. Add the audio again.`);
  }
  return { errors, warnings };
}

// Asks the live site what a podcast app would ask it.
export async function checkLive({ show, episodes }, { newest = 5, dist = path("dist") } = {}) {
  const errors = [];
  const ask = (url, options) => fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000), ...options });
  const expect = async (what, test) => {
    try {
      const problem = await test();
      if (problem) errors.push(`${what}: ${problem}`);
    } catch (error) {
      errors.push(`${what}: ${error.cause?.code ?? error.message}`);
    }
  };

  await expect("Feed", async () => {
    const response = await ask(show.feedUrl, { cache: "no-store" });
    if (response.status !== 200) return `answered ${response.status}`;
    if (!response.headers.get("content-type")?.includes("rss+xml")) return `has type ${response.headers.get("content-type")}`;
    if ((await response.text()) !== readFileSync(`${dist}/feed.xml`, "utf8")) return "isn't the version that was just built";
  });
  await expect("Home page", async () => {
    const { status } = await ask(`${show.baseUrl}/`);
    if (status !== 200) return `answered ${status}`;
  });
  await expect("Artwork", async () => {
    const response = await ask(show.artworkUrl, { method: "HEAD" });
    if (response.status !== 200) return `answered ${response.status}`;
    if (!response.headers.get("last-modified")) return "has no Last-Modified date";
  });
  for (const episode of episodes.slice(0, newest)) {
    await expect(`Page of "${episode.title}"`, async () => {
      const { status } = await ask(episode.url);
      if (status !== 200) return `answered ${status}`;
    });
    await expect(`Transcript of "${episode.title}"`, async () => {
      const response = await ask(episode.transcriptUrl);
      if (response.status !== 200) return `answered ${response.status}`;
      if (!response.headers.get("content-type")?.includes("text/vtt")) return `has type ${response.headers.get("content-type")}`;
    });
    await expect(`Audio of "${episode.title}"`, async () => {
      const head = await ask(episode.audioUrl, { method: "HEAD", headers: { "accept-encoding": "identity" } });
      if (head.status !== 200) return `answered ${head.status}`;
      if (Number(head.headers.get("content-length")) !== episode.audio.bytes) return `is ${head.headers.get("content-length")} bytes online, and the feed says ${episode.audio.bytes}`;
      if (head.headers.get("content-type") !== episode.audio.type) return `has type ${head.headers.get("content-type")}`;
      const part = await ask(episode.audioUrl, { headers: { range: "bytes=100-199" } });
      const size = (await part.arrayBuffer()).byteLength;
      if (part.status !== 206 || size !== 100) return `doesn't support byte ranges (answered ${part.status})`;
    });
  }
  return errors;
}

export function report({ errors, warnings }) {
  for (const warning of warnings) console.log(`! ${warning}`);
  if (errors.length) throw new Problem(errors.join("\n✗ "));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async () => {
    const site = await build();
    report(check(site));
    if (process.argv.includes("--live")) {
      report({ errors: await checkLive(site), warnings: [] });
      console.log(`✓ ${show(site)} is online and works as podcast apps expect.`);
    } else {
      console.log(`✓ ${show(site)} is ready to release.`);
    }
  });
}

function show({ show: { title }, episodes }) {
  return `${title}, with ${episodes.length} published episode${episodes.length === 1 ? "" : "s"},`;
}
