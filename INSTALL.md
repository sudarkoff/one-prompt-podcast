# Set up a podcast on Cloudflare

These are instructions for an AI agent that can run commands and edit files on the person's computer. People: read [the README](README.md) first.

---

You are setting up a podcast website for the person you work with. When you're done, they have a website with a page for each episode, an RSS feed that podcast apps accept, and a skill that publishes new episodes. Everything runs in their own Cloudflare account.

Work through the steps in order. Tell them in a few words what each step did, and keep your questions short.

## Rules

- **Ask before anything that costs money, changes DNS or goes public.** Say exactly what will happen, and wait for a yes to that step. A yes to one step isn't a yes to the next.
- **Never ask for a password, an API token or a card number, and don't accept one in the chat.** The person signs in and pays in their own browser.
- **Don't replace or delete anything you didn't create here.** If a name is taken, pick another one.
- **Use the Wrangler that comes with the project** (`npx wrangler`, inside the project folder). It may suggest installing or moving to another tool. Don't.
- **When you aren't in a terminal that a person is typing in, Wrangler answers "yes" to its own questions.** That includes replacing DNS records and other Workers. So do the checks below before you run it, every time.
- If something fails twice, stop and show them the error.

## 1. Check the computer

- Node 22 or newer: `node --version`. If it's missing or older, ask them to install it from nodejs.org.
- Git: `git --version`.

## 2. Ask about the show

Ask for these, a few at a time. Suggest answers where you can.

1. The show's name.
2. A description, one short paragraph.
3. The host or hosts, as listeners should see them.
4. An email address for the feed. Tell them that **anyone can read it there**. Spotify uses it to check that the show is theirs, so an address made for the podcast is best.
5. The spoken language, and their time zone.
6. A category from `CATEGORIES` in `template/scripts/check.mjs`, and a subcategory if one fits.
7. Whether the show has explicit content.
8. The artwork: a square JPEG or PNG, 1400 to 3000 pixels, with no transparency. If they don't have it yet, use `example/artwork.jpg` for now and remind them at the end.
9. The address they want, such as `podcast.example.com`. The domain has to be on Cloudflare already. They can also decide later.

## 3. Make the project

Ask where to put it, and use a new folder. Here it's called `my-podcast`.

```bash
git clone --depth 1 https://github.com/sudarkoff/one-prompt-podcast
cp -R one-prompt-podcast/template my-podcast
cd my-podcast
npm ci
```

`npm ci` installs two packages and what they depend on: `marked`, which turns Markdown into HTML, and `wrangler`, Cloudflare's command-line tool.

Copy the artwork into the folder, and put the answers in `show.json`. Leave `baseUrl`, `podcastGuid` and `links` empty.

## 4. Look at it before anything goes online

Add the example episode and start the preview. It runs only on this computer.

```bash
npm run add -- --audio ../one-prompt-podcast/example/episode.mp3 \
  --transcript ../one-prompt-podcast/example/transcript.srt \
  --notes ../one-prompt-podcast/example/notes.md \
  --title "Testing, testing" --summary "Thirty seconds of a quiet tone." --duration 30
npm run preview
```

The preview keeps running until you stop it, so run it in the background. Give them the address it prints. Colors are at the top of `site/style.css`.

When they're happy, stop the preview and delete `episodes/testing-testing`, so that the example never goes online.

## 5. Connect Cloudflare

1. If they have no Cloudflare account, ask them to make one at dash.cloudflare.com.
2. Run `npx wrangler login`. A browser page opens, and they approve it there. Then run `npx wrangler whoami`. If it lists more than one account, ask which one, and add `"account_id"` with that ID to `wrangler.jsonc`.
3. Run `npx wrangler r2 bucket list`. R2 is the storage for the audio. If this says that R2 isn't enabled, tell them what it costs (below), and ask them to turn it on in the dashboard, under **Storage & databases > R2**. Cloudflare asks for a payment method there, even for the free amount.
4. Pick a name for the Worker and one for the bucket, such as `my-show-podcast` and `my-show-podcast-media`.
   - The bucket's name must not be in the list from step 3.
   - `npx wrangler deployments list --name <worker name>` has to fail because that Worker doesn't exist. If it shows deployments, the name is taken, and deploying would replace that Worker.
5. Put both names in `wrangler.jsonc`, as `name` and `bucket_name`.

**What it costs.** A small show normally fits in the free amounts. Check the current numbers at the links before you quote them.

- [R2](https://developers.cloudflare.com/r2/pricing/): 10 GB stored for free, about 170 hours of audio at 128 kbps. More than that is billed monthly, a few cents per GB. Downloads are free. There is no spending cap.
- [Workers](https://developers.cloudflare.com/workers/platform/pricing/): 100,000 audio and artwork requests a day for free. On the free plan nothing is billed beyond that, but audio stops until midnight UTC. The website and the feed don't count.

## 6. Put it at a test address

Ask first: "Should I create the storage and put the site online at a test address? Anyone with the link could open it." On a yes:

```bash
npx wrangler r2 bucket create <bucket name> --update-config=false
mkdir -p dist && echo "Coming soon" > dist/index.html
npx wrangler deploy
```

If Wrangler says that the account has no `workers.dev` address, ask them to choose one in the dashboard, under **Workers & Pages**.

The deploy prints an address that ends in `.workers.dev`. Put it in `show.json` as `baseUrl`, then run:

```bash
npm run release
```

This builds the site, uploads the artwork, deploys, and then checks the site the way podcast apps do. Give them the address. Nobody should submit the feed at the test address to a podcast app, because its address is about to change.

## 7. Give it its own domain

Skip this if they want to wait. They can come back to it at any time before the first real episode.

```bash
npm run domain -- podcast.example.com
```

This changes two files and nothing online. It stops if the name already leads somewhere. Then they decide what happens to that record, and they change it themselves in the dashboard.

Ask first: "Should I point podcast.example.com at the podcast? This adds a DNS record and a certificate to your domain, and takes the test address offline." On a yes, run `npm run release`. A new certificate can take a few minutes.

## 8. Hand it over

Tell them, in a short list:

- The address of the site and of the feed.
- To publish, they open this folder with you and say "publish this episode", with the audio, the transcript and the show notes. The skill is in `.claude/skills/publish-episode/`.
- This folder is the show. `episodes/` and `show.json` can't be rebuilt from the site, so it needs a backup. Offer to run `git init` and make the first commit. Push it to a private repository only if they ask.
- Once the first episode is out, they submit the feed themselves, once per app: [Apple Podcasts Connect](https://podcastsconnect.apple.com) and [Spotify for Creators](https://creators.spotify.com). When they have the show's links there, you add them to `links` in `show.json` and release again.
- Anything that's still missing, such as the real artwork.
