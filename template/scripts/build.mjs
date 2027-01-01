// Turns show.json and episodes/ into a website and an RSS feed.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashFile, IMAGE_TYPES, isTestAddress, main, path, podcastGuid, Problem, readEpisodes, readShow } from "./lib.mjs";
import { renderEpisode, renderFeed, renderHome, renderNotFound } from "./render.mjs";
import { parseTranscript, toParagraphs } from "./transcript.mjs";

export async function build({ drafts = false, baseUrl, out = path("dist") } = {}) {
  const show = readShow();
  if (baseUrl) show.baseUrl = baseUrl;
  if (!/^https?:\/\/[^/]+$/.test(show.baseUrl)) throw new Problem('show.json needs a "baseUrl", such as https://podcast.example.com');
  if (!existsSync(path(show.artwork))) throw new Problem(`The show's artwork is missing: ${show.artwork}`);

  const now = Date.now();
  const media = [];
  const mediaUrl = (key) => `${show.baseUrl}/media/${key}`;
  const use = ({ key, type }) => {
    media.push({ key, type, file: path("media", key) });
    return mediaUrl(key);
  };

  // The show's artwork gets a new name whenever it changes, because Apple only looks again when the address is new.
  const artworkExtension = /\.[a-z]+$/i.exec(show.artwork)[0].toLowerCase();
  const artworkKey = `artwork-${await hashFile(path(show.artwork))}${artworkExtension}`;
  media.push({ key: artworkKey, type: IMAGE_TYPES[artworkExtension], file: path(show.artwork) });

  show.feedUrl = `${show.baseUrl}/feed.xml`;
  show.guid = show.podcastGuid || podcastGuid(show.feedUrl);
  show.artworkUrl = mediaUrl(artworkKey);
  show.isTest = isTestAddress(show.baseUrl);

  const waiting = [];
  const episodes = readEpisodes()
    .filter((episode) => {
      if (drafts) return true;
      if (episode.status !== "published") return false;
      if (Date.parse(episode.date) <= now) return true;
      waiting.push(episode);
      return false;
    })
    .map((episode) => {
      const cues = parseTranscript(readFileSync(path("episodes", episode.slug, "transcript.vtt"), "utf8"));
      return {
        ...episode,
        date: new Date(episode.date ?? now),
        url: `${show.baseUrl}/episodes/${episode.slug}/`,
        audioUrl: use(episode.audio),
        artworkUrl: episode.artwork ? use(episode.artwork) : null,
        transcriptUrl: `${show.baseUrl}/episodes/${episode.slug}/transcript.vtt`,
        notes: readFileSync(path("episodes", episode.slug, "notes.md"), "utf8"),
        paragraphs: toParagraphs(cues),
      };
    })
    .sort((a, b) => b.date - a.date);

  rmSync(out, { recursive: true, force: true });
  const write = (name, content) => {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), content);
  };
  cpSync(path("site"), out, { recursive: true });
  write("index.html", renderHome(show, episodes));
  write("404.html", renderNotFound(show));
  write("feed.xml", renderFeed(show, episodes));
  for (const episode of episodes) {
    write(`episodes/${episode.slug}/index.html`, renderEpisode(show, episode));
    cpSync(path("episodes", episode.slug, "transcript.vtt"), join(out, "episodes", episode.slug, "transcript.vtt"));
  }
  write("robots.txt", show.isTest ? "User-agent: *\nDisallow: /\n" : `User-agent: *\nAllow: /\n\nSitemap: ${show.baseUrl}/sitemap.xml\n`);
  write("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[`${show.baseUrl}/`, ...episodes.map(({ url }) => url)].map((url) => `  <url><loc>${url}</loc></url>`).join("\n")}\n</urlset>\n`);

  return { show, episodes, media, waiting };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(async () => {
    const { show, episodes, waiting } = await build();
    console.log(`Built ${episodes.length} episode${episodes.length === 1 ? "" : "s"} for ${show.baseUrl} in dist/.`);
    for (const { title, date } of waiting) console.log(`! "${title}" is dated ${date}, so it stays out until you release after that.`);
  });
}
