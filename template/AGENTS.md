# This folder is a podcast

- `show.json`: the show's details. `episodes/<slug>/`: each episode's details, show notes and transcript. `site/`: the look.
- To publish, change or take down an episode, follow `.claude/skills/publish-episode/SKILL.md`.
- `dist/` and `preview/` are rebuilt every time. Don't edit them.
- `media/` holds the audio that gets uploaded. It isn't in Git.
- Nothing goes online until someone runs `npm run release`. Ask the person first, every time.
- Never run `npx wrangler deploy` yourself. `npm run release` uploads the audio first and checks the result.
- Never change an episode's `guid` or folder name after it's published. Podcast apps would show it as a new episode.
