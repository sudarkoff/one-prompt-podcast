// Points the show at its own domain: npm run domain -- podcast.example.com
// This only changes show.json and wrangler.jsonc. The next release creates the DNS record.
//
// When nobody is at the keyboard, Wrangler replaces existing DNS records without asking.
// So this refuses any name that already leads somewhere.
import { lookUp } from "./dns.mjs";
import { main, path, podcastGuid, Problem, readJson, writeJson } from "./lib.mjs";

await main(async () => {
  const [name, flag] = process.argv.slice(2);
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(name ?? "")) throw new Problem("Usage: npm run domain -- podcast.example.com");

  const config = readJson(path("wrangler.jsonc"));
  const isOurs = config.routes?.some(({ pattern }) => pattern === name);
  if (!isOurs) {
    const { records, wildcard, nameservers } = await lookUp(name);
    if (records.length && !(wildcard && flag === "--checked-in-dashboard")) {
      throw new Problem(`${name} already leads somewhere:\n  ${records.join("\n  ")}\n${wildcard
        ? "That may only be a wildcard record (*), because made-up names there answer too. The owner of the domain has to look in the Cloudflare dashboard, under DNS. If there's no record for this exact name, run this again with --checked-in-dashboard."
        : "Releasing would replace that record. Choose another name, or have the owner of the domain remove the record first."}\nNothing was changed.`);
    }
    if (!nameservers.some((server) => server.endsWith(".ns.cloudflare.com"))) {
      console.log(`! This domain doesn't seem to be on Cloudflare (${nameservers.join(", ")}). It has to be in the same account as the podcast.`);
    }
  }

  const show = readJson(path("show.json"));
  const previous = (show.baseUrl ?? "").replace(/\/+$/, "");
  // A show that already had its own domain keeps its identity when it moves.
  if (/^https:/.test(previous) && !previous.endsWith(".workers.dev") && previous !== `https://${name}` && !show.podcastGuid) {
    show.podcastGuid = podcastGuid(`${previous}/feed.xml`);
  }
  show.baseUrl = `https://${name}`;
  config.routes = [{ pattern: name, custom_domain: true }];
  config.workers_dev = false;
  writeJson(path("show.json"), show);
  writeJson(path("wrangler.jsonc"), config);
  console.log(`The show's address is now https://${name}\nNext: npm run release, which creates the DNS record and takes the test address offline.`);
});
