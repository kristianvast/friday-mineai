#!/usr/bin/env node
// Your schematic library: the builds mcp__minecraft__list_schematics and build_schematic see.
//   schematics list                                  the builds you have
//   schematics search <words>                        search MineMev (MineMev, redenmc, choculaterie and more)
//   schematics show <vendor/id>                      one MineMev post: description and its files
//   schematics install <vendor/id> <name> [file#]    add a MineMev post's file to your library
//   schematics add <url> <name> --title <t> --description <d> --author <a>
//                  [--source <page url>] [--version <v>] [--tags a,b] [--notes <n>]
//                                                    add any .litematic, .schem or .nbt file from the web
//   schematics remove <name>                         delete a build from your library
// <name> is lowercase letters, digits, - and _; it is how you ask build_schematic for the build.

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const LIBRARY = process.env.SCHEMATIC_LIBRARY ?? "/state/schematics";
const MINEMEV = "https://www.minemev.com/api/v2";
const EXTENSIONS = [".litematic", ".schem", ".nbt"];
const MAX_BYTES = 16 * 1024 * 1024;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function fail(message) {
  console.error(message);
  process.exit(1);
}

async function getJson(url) {
  const response = await fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
  if (!response.ok) fail(`${url} answered ${response.status}.`);
  return response.json();
}

function postKey(key) {
  const match = /^([A-Za-z0-9_-]+)\/([^/\s]+)$/.exec(key ?? "");
  if (!match) fail("Give the post as <vendor>/<id>, as `schematics search` prints it.");
  return { vendor: match[1], id: match[2] };
}

function newest(versions) {
  const parts = (version) => version.split(/[.x]/).filter(Boolean).map(Number);
  return [...versions].sort((a, b) => {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((y[i] ?? 0) !== (x[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
    return 0;
  })[0];
}

function extensionOf(fileName) {
  return EXTENSIONS.find((extension) => fileName.toLowerCase().endsWith(extension));
}

async function save(name, fileUrl, extension, manifest) {
  if (!NAME.test(name)) fail(`"${name}" is not a valid name: use lowercase letters, digits, - and _.`);
  const folder = join(LIBRARY, name);
  if (existsSync(folder)) fail(`${name} is already in your library; remove it first or pick another name.`);
  const response = await fetch(fileUrl, { headers: { "user-agent": USER_AGENT }, redirect: "follow" });
  if (!response.ok) fail(`Downloading ${fileUrl} answered ${response.status}.`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_BYTES) fail(`The file is ${bytes.length} bytes, more than ${MAX_BYTES}.`);
  const gzipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!gzipped && bytes[0] !== 0x0a) fail("That download is not a schematic file (no NBT data); it may be a web page or an archive.");
  const staging = join(LIBRARY, `.${name}-${process.pid}`);
  mkdirSync(staging, { recursive: true });
  writeFileSync(join(staging, `${name}${extension}`), bytes);
  writeFileSync(join(staging, "schematic.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  renameSync(staging, folder);
  console.log(`Added ${name} (${bytes.length} bytes). Study it with list_schematics name "${name}".`);
}

async function search(words) {
  const result = await getJson(`${MINEMEV}/search?search=${encodeURIComponent(words)}&sort=downloads&page=1&pagesize=15`);
  if (result.posts.length === 0) return console.log("Nothing found; try other words.");
  console.log(`${result.total_items} found, most downloaded first:`);
  for (const post of result.posts) {
    const versions = post.versions?.length ? ` [${newest(post.versions)}]` : "";
    console.log(`- ${post.vendor}/${post.uuid}  ${post.post_name}${versions}  by ${post.User}, ${post.downloads} downloads`);
  }
}

async function show(key) {
  const { vendor, id } = postKey(key);
  const [details, files] = await Promise.all([getJson(`${MINEMEV}/details/${vendor}/${id}/`), getJson(`${MINEMEV}/files/${vendor}/${id}/`)]);
  console.log(`${details.post_name} by ${details.creators || details.User}`);
  console.log(`Page: https://www.minemev.com/p/${vendor}/${id}/`);
  if (details.yt_link) console.log(`Video: ${details.yt_link}`);
  if (details.tags?.length) console.log(`Tags: ${details.tags.join(", ")}`);
  console.log(`\n${(details.description_md || details.description || "(no description)").slice(0, 3000)}\n\nFiles:`);
  files.forEach((file, index) =>
    console.log(`  ${index}. ${file.default_file_name} (${file.file_type}, ${file.file_size} bytes, ${(file.versions ?? []).join(", ") || "no version"})`),
  );
}

async function install(key, name, fileIndex) {
  const { vendor, id } = postKey(key);
  if (!name) fail("Give the build a name: schematics install <vendor/id> <name> [file#].");
  const [details, files] = await Promise.all([getJson(`${MINEMEV}/details/${vendor}/${id}/`), getJson(`${MINEMEV}/files/${vendor}/${id}/`)]);
  const usable = files.map((file, index) => ({ file, index })).filter(({ file }) => extensionOf(file.default_file_name));
  if (usable.length === 0) fail("This post has no .litematic, .schem or .nbt file (only archives or nothing).");
  const chosen = fileIndex === undefined ? usable[0] : usable.find(({ index }) => index === Number(fileIndex));
  if (!chosen) fail(`File ${fileIndex} is not a schematic file of this post; see schematics show ${key}.`);
  if (fileIndex === undefined && usable.length > 1) console.log(`This post has ${usable.length} schematic files; installing file ${chosen.index}.`);
  const versions = chosen.file.versions?.length ? chosen.file.versions : details.versions ?? [];
  await save(name, chosen.file.file, extensionOf(chosen.file.default_file_name), {
    title: details.post_name,
    description: (details.description || details.post_name).trim(),
    tags: (details.tags ?? []).map((tag) => String(tag).trim()).filter(Boolean),
    author: details.creators || details.User || "unknown",
    source: `https://www.minemev.com/p/${vendor}/${id}/`,
    minecraft_version: newest(versions) ?? "unknown",
    ...(details.yt_link && { notes: `Video: ${details.yt_link}` }),
  });
}

async function add(url, name, options) {
  if (!url || !name) fail("Usage: schematics add <url> <name> --title <t> --description <d> --author <a> [...]");
  for (const required of ["title", "description", "author"]) if (!options[required]) fail(`--${required} is required.`);
  const extension = extensionOf(new URL(url).pathname) ?? extensionOf(options.file ?? "");
  if (!extension) fail("The URL does not end in .litematic, .schem or .nbt; pass --file <name.ext> to say which it is.");
  await save(name, url, extension, {
    title: options.title,
    description: options.description,
    tags: (options.tags ?? "").split(",").map((tag) => tag.trim()).filter(Boolean),
    author: options.author,
    source: options.source ?? url,
    minecraft_version: options.version ?? "unknown",
    ...(options.notes && { notes: options.notes }),
  });
}

function list() {
  const names = existsSync(LIBRARY) ? readdirSync(LIBRARY).filter((name) => !name.startsWith(".")).sort() : [];
  if (names.length === 0) return console.log("Your library is empty.");
  for (const name of names) {
    try {
      const manifest = JSON.parse(readFileSync(join(LIBRARY, name, "schematic.json"), "utf8"));
      console.log(`- ${name}: ${manifest.title}`);
    } catch {
      console.log(`- ${name}: (no readable schematic.json)`);
    }
  }
}

function remove(name) {
  if (!name || !NAME.test(name) || !existsSync(join(LIBRARY, name))) fail(`${name ?? "(none)"} is not in your library.`);
  rmSync(join(LIBRARY, name), { recursive: true });
  console.log(`Removed ${name}.`);
}

function options(args) {
  const parsed = {};
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i].startsWith("--")) parsed[args[i].slice(2)] = args[++i];
    else positional.push(args[i]);
  }
  return { positional, parsed };
}

mkdirSync(LIBRARY, { recursive: true });
const [command, ...args] = process.argv.slice(2);
const { positional, parsed } = options(args);
if (command === "list") list();
else if (command === "search" && args.length > 0) await search(args.join(" "));
else if (command === "show") await show(args[0]);
else if (command === "install") await install(positional[0], positional[1], positional[2]);
else if (command === "add") await add(positional[0], positional[1], parsed);
else if (command === "remove") remove(args[0]);
else fail("Usage: schematics list | search <words> | show <vendor/id> | install <vendor/id> <name> [file#] | add <url> <name> --title .. --description .. --author .. | remove <name>");
