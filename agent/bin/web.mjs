#!/usr/bin/env node
// The open internet from the shell:
//   web search "<question>"    Google Search through Gemini: a short answer and its source links
//   web read <url> [max_chars]  a page as plain text, then its links (download links first)
// Download files with curl -L -o <file> <url>.

const MODEL = process.env.WEB_SEARCH_MODEL ?? "gemini-flash-latest";
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const DOWNLOADISH = /\.(litematic|schem|schematic|nbt|zip)(\?|$)|download/i;

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function resolveRedirect(uri) {
  try {
    const response = await fetch(uri, { redirect: "manual" });
    return response.headers.get("location") ?? uri;
  } catch {
    return uri;
  }
}

async function search(query) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) fail("GEMINI_API_KEY is not set, so web search is unavailable.");
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: query }] }], tools: [{ google_search: {} }] }),
  });
  const body = await response.json();
  if (!response.ok) fail(`Search failed (${response.status}): ${body.error?.message ?? "no message"}`);
  const candidate = body.candidates?.[0];
  const answer = candidate?.content?.parts?.map((part) => part.text ?? "").join("").trim();
  const chunks = candidate?.groundingMetadata?.groundingChunks ?? [];
  const sources = await Promise.all(
    chunks.filter((chunk) => chunk.web?.uri).map(async (chunk) => ({ title: chunk.web.title, url: await resolveRedirect(chunk.web.uri) })),
  );
  console.log(answer || "(no answer)");
  if (sources.length > 0) {
    console.log("\nSources:");
    sources.forEach((source, index) => console.log(`${index + 1}. ${source.title} ${source.url}`));
  }
}

function decodeEntities(text) {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)));
}

async function read(url, maxChars) {
  const response = await fetch(url, {
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/json,text/plain,*/*" },
    redirect: "follow",
  });
  const type = response.headers.get("content-type") ?? "";
  console.log(`${response.status} ${response.url} (${type || "unknown type"})`);
  if (!/text|json|xml|html/.test(type)) {
    console.log("Not a text page; download it with curl -L -o <file> <url>.");
    return;
  }
  const body = await response.text();
  if (!type.includes("html")) {
    console.log(body.slice(0, maxChars));
    return;
  }
  const text = decodeEntities(
    body
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  console.log(text.slice(0, maxChars) + (text.length > maxChars ? `\n... (${text.length - maxChars} more characters)` : ""));
  const links = new Map();
  for (const [, href, label] of body.matchAll(/<a\s[^>]*?href="([^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    try {
      const absolute = new URL(decodeEntities(href), response.url).href;
      if (!absolute.startsWith("http") || links.has(absolute)) continue;
      links.set(absolute, decodeEntities(label.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 80));
    } catch {
      continue;
    }
  }
  const ordered = [...links].sort(([a], [b]) => Number(DOWNLOADISH.test(b)) - Number(DOWNLOADISH.test(a)));
  if (ordered.length > 0) {
    console.log("\nLinks:");
    for (const [href, label] of ordered.slice(0, 40)) console.log(`- ${label || "(no text)"} ${href}`);
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === "search" && args.length > 0) await search(args.join(" "));
else if (command === "read" && args[0]) await read(args[0], Number(args[1] ?? 12000));
else fail('Usage: web search "<question>" | web read <url> [max_chars]');
