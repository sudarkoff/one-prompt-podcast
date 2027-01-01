// Shows the whole site on this computer, drafts included. Nothing goes online.
import { existsSync } from "node:fs";
import { build } from "./build.mjs";
import { check } from "./check.mjs";
import { bucketName, main, path, Problem, wrangler } from "./lib.mjs";

await main(async () => {
  const port = process.env.PORT ?? "8787";
  const site = await build({ drafts: true, baseUrl: `http://localhost:${port}`, out: path("preview") });
  const { errors, warnings } = check(site);
  for (const message of [...errors, ...warnings.filter((warning) => !warning.startsWith("This is a test"))]) console.log(`! ${message}`);

  for (const { key, file, type } of site.media) {
    if (!existsSync(file)) {
      console.log(`! ${key} isn't on this computer, so it won't play in the preview.`);
      continue;
    }
    wrangler(["r2", "object", "put", `${bucketName()}/${key}`, "--file", file, "--content-type", type, "--local"], { stdio: ["ignore", "ignore", "inherit"] });
  }
  console.log(`\nPreview: http://localhost:${port}/`);
  for (const { title, url, status } of site.episodes) if (status !== "published") console.log(`Draft "${title}": ${url}`);
  console.log("Press Ctrl+C to stop.\n");
  try {
    wrangler(["dev", "--local", "--port", port, "--assets", "preview", "--infer-origin-from-routes=false", "--show-interactive-dev-session=false"]);
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
  }
});
