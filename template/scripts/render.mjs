// The HTML pages and the RSS feed.
import { Marked } from "marked";

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escape = (text) => String(text ?? "").replace(/[&<>"']/g, (character) => ESCAPES[character]);
const cdata = (html) => `<![CDATA[${html.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
// Characters that XML 1.0 doesn't allow, which sometimes come along when text is pasted.
const clean = (text) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");

export function clock(total) {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  const seconds = String(Math.floor(total) % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

// HTML typed into the notes is shown as text, and only web and mail links stay links.
// Podcast apps support a few tags only, so headings and images become simpler in the feed.
export function renderNotes(markdown, baseUrl, { feed = false } = {}) {
  const resolve = (href) => {
    try {
      const url = new URL(href, `${baseUrl}/`);
      return ["http:", "https:", "mailto:"].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  };
  const marked = new Marked({
    renderer: {
      html: ({ text }) => escape(text),
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const level = Math.min(Math.max(depth, 2) + 1, 6); // the page already has an h1 and an h2
        return feed ? `<p><strong>${text}</strong></p>\n` : `<h${level}>${text}</h${level}>\n`;
      },
      link({ href, tokens }) {
        const text = this.parser.parseInline(tokens);
        const url = resolve(href);
        return url ? `<a href="${escape(url)}">${text}</a>` : text;
      },
      image({ href, text }) {
        const url = resolve(href);
        if (!url) return escape(text);
        return feed ? `<a href="${escape(url)}">${escape(text || "Image")}</a>` : `<img src="${escape(url)}" alt="${escape(text)}" loading="lazy">`;
      },
    },
  });
  return marked.parse(markdown).trim();
}

// RSS

export const MAX_DESCRIPTION = 4000; // bytes
export const byteLength = (text) => Buffer.byteLength(text, "utf8");

export function renderFeed(show, episodes) {
  const tag = (name, value) => (value === undefined || value === null || value === "" ? null : `<${name}>${escape(value)}</${name}>`);
  const [category, subcategory] = [show.category].flat();

  const items = episodes.map((episode) => {
    const notes = renderNotes(episode.notes, show.baseUrl, { feed: true });
    const short = `<p>${escape(episode.summary)}</p><p><a href="${escape(episode.url)}">Show notes and transcript</a></p>`;
    return [
      "<item>",
      tag("title", episode.title),
      tag("link", episode.url),
      `<guid isPermaLink="false">${escape(episode.guid)}</guid>`,
      tag("pubDate", episode.date.toUTCString().replace("GMT", "+0000")),
      `<description>${cdata(byteLength(notes) <= MAX_DESCRIPTION ? notes : short)}</description>`,
      `<content:encoded>${cdata(notes)}</content:encoded>`,
      `<enclosure url="${escape(episode.audioUrl)}" length="${episode.audio.bytes}" type="${episode.audio.type}"/>`,
      tag("itunes:duration", episode.audio.seconds),
      tag("itunes:explicit", episode.explicit ?? show.explicit),
      tag("itunes:episodeType", episode.type ?? "full"),
      tag("itunes:season", episode.season),
      tag("itunes:episode", episode.episode),
      episode.artworkUrl && `<itunes:image href="${escape(episode.artworkUrl)}"/>`,
      `<podcast:transcript url="${escape(episode.transcriptUrl)}" type="text/vtt" language="${escape(show.language)}"/>`,
      "</item>",
    ].filter(Boolean).join("\n      ").replace(/\s+<\/item>$/, "\n    </item>");
  });

  const channel = [
    tag("title", show.title),
    tag("link", `${show.baseUrl}/`),
    `<atom:link href="${escape(show.feedUrl)}" rel="self" type="application/rss+xml"/>`,
    tag("description", show.description),
    tag("language", show.language),
    tag("copyright", show.copyright),
    tag("itunes:author", show.author),
    show.ownerEmail && `<itunes:owner>${tag("itunes:name", show.author)}${tag("itunes:email", show.ownerEmail)}</itunes:owner>`,
    `<itunes:image href="${escape(show.artworkUrl)}"/>`,
    category && (subcategory
      ? `<itunes:category text="${escape(category)}"><itunes:category text="${escape(subcategory)}"/></itunes:category>`
      : `<itunes:category text="${escape(category)}"/>`),
    tag("itunes:explicit", show.explicit),
    tag("itunes:type", show.type),
    tag("podcast:guid", show.guid),
    ...items,
  ].filter(Boolean).join("\n    ");

  return clean(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    ${channel}
  </channel>
</rss>
`);
}

// HTML

const APPS = { apple: "Apple Podcasts", spotify: "Spotify", youtube: "YouTube" };
const json = (data) => JSON.stringify(data).replace(/</g, "\\u003c");

function renderPage(show, { title, description, url, image, type = "website", head = "", body }) {
  return `<!doctype html>
<html lang="${escape(show.language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
${show.isTest ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${escape(url)}">`}
<link rel="alternate" type="application/rss+xml" title="${escape(show.title)}" href="${escape(show.feedUrl)}">
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="${escape(show.artworkUrl)}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${escape(show.title)}">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<meta property="og:url" content="${escape(url)}">
<meta property="og:image" content="${escape(image ?? show.artworkUrl)}">
<meta name="twitter:card" content="summary">
${head}</head>
<body>
${body}
<footer>${escape(show.copyright || show.author)} · <a href="${escape(show.feedUrl)}">RSS feed</a></footer>
</body>
</html>
`;
}

const subscribeLinks = (show) => `<nav class="apps" aria-label="Listen in an app">${Object.entries(APPS)
  .filter(([key]) => show.links?.[key])
  .map(([key, name]) => `<a href="${escape(show.links[key])}">${name}</a>`)
  .concat(`<a href="${escape(show.feedUrl)}">RSS</a>`).join("")}</nav>`;

function details(show, episode) {
  const date = new Intl.DateTimeFormat(show.language, { dateStyle: "long", timeZone: show.timeZone || "UTC" }).format(episode.date);
  const number = { trailer: "Trailer", bonus: "Bonus" }[episode.type]
    ?? (episode.episode ? `${episode.season ? `Season ${episode.season}, e` : "E"}pisode ${episode.episode}` : null);
  return [number, `<time datetime="${episode.date.toISOString()}">${escape(date)}</time>`, clock(episode.audio.seconds)].filter(Boolean).join(" · ");
}

export function renderHome(show, episodes) {
  const list = episodes.map((episode) => `<li>
<p class="details">${details(show, episode)}</p>
<h2><a href="/episodes/${episode.slug}/">${escape(episode.title)}</a></h2>
<p>${escape(episode.summary)}</p>
</li>`).join("\n");
  return renderPage(show, {
    title: show.title,
    description: show.description,
    url: `${show.baseUrl}/`,
    head: `<script type="application/ld+json">${json({ "@context": "https://schema.org", "@type": "PodcastSeries", name: show.title, description: show.description, url: `${show.baseUrl}/`, webFeed: show.feedUrl, image: show.artworkUrl, author: { "@type": "Person", name: show.author } })}</script>\n`,
    body: `<header class="show">
<img src="${escape(show.artworkUrl)}" alt="" width="200" height="200">
<div>
<h1>${escape(show.title)}</h1>
<p class="details">${escape(show.author)}</p>
<p>${escape(show.description)}</p>
${subscribeLinks(show)}
</div>
</header>
<main>
${list ? `<ol class="episodes">\n${list}\n</ol>` : "<p>The first episode is on its way.</p>"}
</main>`,
  });
}

export function renderEpisode(show, episode) {
  const transcript = episode.paragraphs.map(({ start, speaker, text }, index, all) => `<p><button type="button" data-time="${start}" aria-label="Play from ${clock(start)}">${clock(start)}</button> ${speaker && speaker !== all[index - 1]?.speaker ? `<strong>${escape(speaker)}:</strong> ` : ""}${escape(text)}</p>`).join("\n");
  return renderPage(show, {
    title: `${episode.title} | ${show.title}`,
    description: episode.summary,
    url: episode.url,
    image: episode.artworkUrl,
    type: "article",
    head: `<script type="application/ld+json">${json({ "@context": "https://schema.org", "@type": "PodcastEpisode", name: episode.title, description: episode.summary, url: episode.url, datePublished: episode.date.toISOString(), timeRequired: `PT${episode.audio.seconds}S`, associatedMedia: { "@type": "AudioObject", contentUrl: episode.audioUrl, encodingFormat: episode.audio.type }, partOfSeries: { "@type": "PodcastSeries", name: show.title, url: `${show.baseUrl}/` } })}</script>\n<script src="/player.js" defer></script>\n`,
    body: `<header class="back"><a href="/">${escape(show.title)}</a></header>
<main>
<article>
<p class="details">${details(show, episode)}</p>
<h1>${escape(episode.title)}</h1>
<p class="summary">${escape(episode.summary)}</p>
<audio controls preload="metadata" src="${escape(episode.audioUrl)}"></audio>
${subscribeLinks(show)}
<section>
<h2>Show notes</h2>
${renderNotes(episode.notes, show.baseUrl)}
</section>
<section class="transcript">
<h2>Transcript</h2>
${transcript}
</section>
</article>
</main>`,
  });
}

export const renderNotFound = (show) => renderPage(show, {
  title: `Page not found | ${show.title}`,
  description: "This page doesn't exist.",
  url: `${show.baseUrl}/`,
  body: `<main><h1>Page not found</h1><p><a href="/">See all episodes</a></p></main>`,
});
