// Adds an episode as a draft, or updates the one with the same --slug.
// It copies your files and never edits them. Nothing goes online here.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { extname } from "node:path";
import { parseArgs } from "node:util";
import { hashFile, inspectArtwork, inspectAudio, main, measureDuration, parseDuration, path, Problem, readJson, slugify, writeJson } from "./lib.mjs";
import { parseTranscript, toVtt } from "./transcript.mjs";

const HELP = `
npm run add -- --audio episode.mp3 --transcript episode.srt --notes notes.md \\
               --title "Title" --summary "One or two sentences."

  --audio       MP3 or M4A, finished and ready to publish
  --transcript  WebVTT or SRT
  --notes       show notes in Markdown
  --title       without the episode number
  --summary     plain text, for the episode list and link previews
  --artwork     optional, square JPEG or PNG, 1400 to 3000 pixels
  --episode, --season   optional numbers
  --type        full (default), trailer or bonus
  --explicit    yes or no, if this episode differs from the show
  --date        optional, such as 2027-02-01T06:00:00-08:00; by default, the moment of release
  --duration    only if it can't be measured, such as 42:10
  --slug        the episode's address; give an existing one to update that episode
`;

await main(async () => {
  let values;
  try {
    ({ values } = parseArgs({
      options: Object.fromEntries(
        ["audio", "transcript", "notes", "title", "summary", "artwork", "episode", "season", "type", "explicit", "date", "duration", "slug"]
          .map((name) => [name, { type: "string" }]).concat([["help", { type: "boolean" }]]),
      ),
    }));
  } catch (error) {
    throw new Problem(`${error.message}\n${HELP}`);
  }
  if (values.help) return console.log(HELP);

  const slug = values.slug ?? slugify(values.title ?? "");
  if (!slug || slug !== slugify(slug)) throw new Problem("Give a --title, or a --slug made of a-z, 0-9 and hyphens.");
  const folder = path("episodes", slug);
  const isUpdate = existsSync(path("episodes", slug, "episode.json"));
  if (isUpdate && !values.slug) throw new Problem(`There is already an episode at "${slug}". To update it, add --slug ${slug}. For a new one, choose another --slug.`);

  const missing = ["title", "summary", "audio", "transcript", "notes"].filter((name) => !values[name]);
  if (!isUpdate && missing.length) throw new Problem(`Missing: ${missing.map((name) => `--${name}`).join(", ")}\n${HELP}`);
  for (const name of ["audio", "transcript", "notes", "artwork"]) {
    if (values[name] && !existsSync(values[name])) throw new Problem(`There is no file at ${values[name]}`);
  }

  const episode = isUpdate ? readJson(path("episodes", slug, "episode.json")) : { guid: randomUUID(), status: "draft", date: null };
  const warnings = [];

  for (const name of ["title", "summary"]) if (values[name]) episode[name] = values[name].trim();
  for (const name of ["season", "episode"]) {
    if (values[name] === undefined) continue;
    if (!/^[1-9]\d*$/.test(values[name])) throw new Problem(`--${name} has to be a whole number, 1 or higher.`);
    episode[name] = Number(values[name]);
  }
  if (values.type) {
    if (!["full", "trailer", "bonus"].includes(values.type)) throw new Problem("--type is full, trailer or bonus.");
    episode.type = values.type;
  }
  if (values.explicit) {
    if (!["yes", "no"].includes(values.explicit)) throw new Problem("--explicit is yes or no.");
    episode.explicit = values.explicit === "yes";
  }
  if (values.date) {
    if (!/T.*(Z|[+-]\d{2}:\d{2})$/.test(values.date) || Number.isNaN(Date.parse(values.date))) {
      throw new Problem("--date needs a time and a time zone, such as 2027-02-01T06:00:00-08:00.");
    }
    episode.date = values.date;
  }

  // Check everything before writing anything.
  const cues = values.transcript ? parseTranscript(readFileSync(values.transcript, "utf8")) : null;
  mkdirSync(path("media"), { recursive: true });

  if (values.audio) {
    const { type, bytes, warnings: found } = inspectAudio(values.audio);
    warnings.push(...found);
    const seconds = values.duration ? parseDuration(values.duration) : measureDuration(values.audio);
    if (!seconds) throw new Problem("Couldn't measure the audio, because neither ffprobe nor afinfo is installed. Add --duration, such as --duration 42:10.");
    const kbps = Math.round((bytes * 8) / seconds / 1000);
    if (kbps < 64) warnings.push(`The audio is only ${kbps} kbps. Apple suggests 64 or more, and Spotify 96 or more.`);
    if (kbps > 320) warnings.push(`The audio is ${kbps} kbps. Spotify suggests 320 at most, and 128 is plenty for speech.`);
    const key = `${slug}-${await hashFile(values.audio)}${extname(values.audio).toLowerCase()}`;
    copyFileSync(values.audio, path("media", key));
    episode.audio = { key, type, bytes, seconds };
  } else if (values.duration) {
    episode.audio.seconds = parseDuration(values.duration);
  }

  if (values.artwork) {
    const { errors, type } = inspectArtwork(values.artwork);
    if (errors.length) throw new Problem(`The episode artwork ${errors.join(", and ")}.`);
    const key = `${slug}-${await hashFile(values.artwork)}${type === "image/png" ? ".png" : ".jpg"}`;
    copyFileSync(values.artwork, path("media", key));
    episode.artwork = { key, type };
  }

  if (cues && episode.audio.seconds && cues.at(-1).end > episode.audio.seconds + 5) {
    warnings.push("The transcript runs longer than the audio. Check that they belong to the same cut.");
  }
  if (cues && cues.at(-1).end < episode.audio.seconds * 0.8) {
    warnings.push("The transcript ends well before the audio does. Check that it's complete.");
  }

  mkdirSync(folder, { recursive: true });
  if (cues) writeFileSync(path("episodes", slug, "transcript.vtt"), toVtt(cues));
  if (values.notes) copyFileSync(values.notes, path("episodes", slug, "notes.md"));
  writeJson(path("episodes", slug, "episode.json"), episode);

  console.log(`${isUpdate ? "Updated" : "Added"} "${episode.title}" in episodes/${slug} (${episode.status}).`);
  for (const warning of warnings) console.log(`! ${warning}`);
  console.log("Next: npm run preview");
});
