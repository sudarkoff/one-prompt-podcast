# one-prompt-podcast

Paste one prompt into your AI agent, and it sets up a podcast website on your own Cloudflare account. After that, you hand it finished files, and it publishes the episode.

> **Status:** a first version. It's tested on a computer, and it hasn't run a real show yet.

## Why

Podcast hosts charge a monthly fee to keep a few audio files online and write an RSS feed. Cloudflare can store the files for little or nothing, and an AI agent can do the rest.

There's no dashboard, no database and no account to make with anyone else. Your show is a folder of files on your computer, and your agent knows how to publish it.

## Set it up

You need:

- An AI agent that can run commands on your computer, such as Claude Code
- [Node](https://nodejs.org) 22 or newer, and Git
- A Cloudflare account, and a payment method on it. Cloudflare asks for one before it turns on storage, even for the free amount
- A domain on Cloudflare, if you want the show at your own address

Then paste this:

```text
Set up a podcast for me on Cloudflare. Clone
https://github.com/sudarkoff/one-prompt-podcast, read its INSTALL.md,
and follow it one step at a time. Ask me before anything that costs
money, changes DNS or goes public, and never ask me for a password or
a token.
```

Your agent follows [INSTALL.md](INSTALL.md). It's short, so read it first.

## Publish an episode

Open your podcast's folder with your agent and say:

```text
Publish this episode: ~/Podcast/episode-12/
```

You bring the finished audio, a transcript and the show notes. The agent shows you the page on your own computer, waits for your yes, and then puts it online. The steps are in [the publishing skill](template/.claude/skills/publish-episode/SKILL.md).

## What you get

- **A website:** a home page and a page for each episode, with a player, show notes and the full transcript. Click a time in the transcript to play from there.
- **An RSS feed:** built to [Apple's requirements](https://podcasters.apple.com/support/823-podcast-requirements) and the [PSP-1 podcast standard](https://github.com/Podcast-Standards-Project/PSP-1-Podcast-RSS-Specification), with transcripts that Apple Podcasts can show.
- **Checks before and after:** nothing is released with a missing field or the wrong artwork, and every release is tested online the way podcast apps use it.

## What it leaves to other tools

Recording, editing, transcription and writing show notes. For recording people in different places, there's [double-ender](https://github.com/sudarkoff/double-ender).

It also has no video, no download numbers and no timer for scheduled episodes.

## How it runs

- **Website, feed and transcripts:** static files on Cloudflare Workers.
- **Audio and artwork:** a private R2 bucket, served by [a small Worker](template/src/worker.js) so that people can skip around in an episode.
- **Cost:** a small show normally fits in Cloudflare's free amounts: 10 GB of audio, about 170 hours, and 100,000 audio requests a day. Above 10 GB, [R2](https://developers.cloudflare.com/r2/pricing/) costs a few cents per GB a month, with no spending cap. Downloads are free.

### Remove it

This takes the podcast offline for good:

1. In your podcast's folder, run `npx wrangler delete`.
2. Empty and delete the bucket in the Cloudflare dashboard, under **Storage & databases > R2**.
3. If you used your own domain, check under **DNS** that its record is gone.

## Work on it

`npm test` runs the tests. The `example/` folder has an episode to try things with.

## License

[MIT](LICENSE)
