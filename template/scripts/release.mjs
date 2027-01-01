// Puts the site online: npm run release -- <slug>
// With a slug, that draft is published first. Without one, the site is updated as it is.
import { existsSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "./build.mjs";
import { check, checkLive, report } from "./check.mjs";
import { bucketName, main, path, Problem, readJson, writeJson, wrangler } from "./lib.mjs";

await main(async () => {
  const slugs = process.argv.slice(2);
  if (slugs.some((slug) => slug.startsWith("-"))) throw new Problem("Usage: npm run release -- <slug>");
  const originals = new Map();
  for (const slug of slugs) {
    const file = path("episodes", slug, "episode.json");
    if (!existsSync(file)) throw new Problem(`There is no episode at episodes/${slug}.`);
    const episode = readJson(file);
    originals.set(file, episode);
    writeJson(file, { ...episode, status: "published", date: episode.date ?? new Date().toISOString() });
  }

  let site;
  try {
    site = await build();
    report(check(site));
    await upload(site);
  } catch (error) {
    // Nothing is online yet, so the episode goes back to being a draft.
    for (const [file, episode] of originals) writeJson(file, episode);
    throw error;
  }
  wrangler(["deploy"]);

  console.log("\nChecking the site as podcast apps see it...");
  let errors;
  for (let attempt = 0; attempt < 6; attempt++) {
    errors = await checkLive(site);
    if (!errors.length) break;
    await sleep(10000); // a new address or certificate can take a little while
  }
  if (errors.length) throw new Problem(`The site was deployed, but these checks still fail:\n✗ ${errors.join("\n✗ ")}\nWait a few minutes and run: npm run check -- --live`);

  console.log(`✓ Online and working.\n  Site: ${site.show.baseUrl}/\n  Feed: ${site.show.feedUrl}`);
  for (const slug of slugs) {
    const episode = site.episodes.find((one) => one.slug === slug);
    console.log(episode ? `  Episode: ${episode.url}` : `! "${slug}" has a date in the future. Run npm run release again after that date, and it goes out.`);
  }
});

// Audio goes up before the feed does, so the feed never names a file that isn't there.
async function upload({ show, media }) {
  for (const { key, type, file } of media) {
    const online = await fetch(`${show.baseUrl}/media/${key}`, { method: "HEAD", signal: AbortSignal.timeout(20000) })
      .then(({ status, headers }) => status === 200 && headers.get("accept-ranges") === "bytes").catch(() => false);
    if (online) continue;
    if (!existsSync(file)) throw new Problem(`${key} is neither online nor on this computer. Add the audio again with npm run add -- --slug <slug> --audio <file>.`);
    console.log(`Uploading ${key}`);
    wrangler(["r2", "object", "put", `${bucketName()}/${key}`, "--file", file, "--content-type", type, "--remote"]);
  }
}
