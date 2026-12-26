// Synthetic local stack only. Run inside the browser queue with global Playwright.
// API_CHECK_URL, API_CHECK_WRITE, API_CHECK_READ, API_CHECK_OTHER, API_CHECK_OUT,
// API_CHECK_EMAIL, API_CHECK_PASSWORD, API_CHECK_OTHER_EMAIL, API_CHECK_OTHER_PASSWORD
// and the app's server environment. Supply "off" or "missing" for switch checks.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const env = process.env;
function address(raw, allow) {
  const url = new URL(raw);
  console.log(url.origin);
  if (!["localhost", "127.0.0.1", allow].includes(url.hostname) || url.username || url.password ||
      !["http:", "https:"].includes(url.protocol)) throw Error("Refusing this address");
  return url.origin;
}
const base = address(env.API_CHECK_URL, env.API_CHECK_HOST);
const local = address(env.NEXT_PUBLIC_SUPABASE_URL);
const { API_CHECK_WRITE: write, API_CHECK_READ: read, API_CHECK_OTHER: other, API_CHECK_OUT: out } = env;
const off = ["off", "missing"].includes(process.argv[2]);
let count = 0;
function check(value, label) {
  if (!value) throw Error(label);
  count++;
}
function same(a, b, label) { check(isDeepStrictEqual(a, b), label); }
const clients = [];
async function connect(key, cookie = "") {
  const client = new Client({ name: "choreosync-check", version: "1" });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL(base + "/api/mcp"), {
    requestInit: { headers: { authorization: "Bearer " + key, cookie }, redirect: "error" },
  }));
  return client;
}
async function http(path, key, status, method = "GET", body, cookie = "") {
  const response = await fetch(base + path, {
    method, redirect: "error", body: JSON.stringify(body),
    headers: { ...(key && { authorization: "Bearer " + key }), cookie, "content-type": "application/json" },
  });
  check(response.status === status, method + " " + path + " expected " + status + " got " + response.status);
  const data = await response.json();
  if (status !== 200) check(data.error?.code && data.error.message, "plain JSON error");
  return data;
}
const options = { auth: { persistSession: false, autoRefreshToken: false } };
async function role(prefix) {
  const db = createClient(local, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, options);
  const { data: { user }, error } = await db.auth.signInWithPassword({
    email: env[prefix + "_EMAIL"], password: env[prefix + "_PASSWORD"],
  });
  check(!error && user, "test login");
  return { db, id: user.id };
}
async function rows(query) {
  const { data, error } = await query;
  check(!error, "local fixture or role query");
  return data;
}
async function login(page, prefix) {
  await page.goto(base + "/login");
  await page.waitForLoadState("networkidle");
  for (const field of ["email", "password"]) {
    await page.locator("#" + field).click();
    await page.keyboard.type(env[prefix + "_" + field.toUpperCase()]);
  }
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.waitForURL("**/dashboard");
  await page.getByRole("heading", { name: "Projects", exact: true }).waitFor();
}
async function checkKeyLimit(page, admin, account) {
  const working = () => rows(admin.from("cs_api_keys").select("id").eq("studio_id", account).is("revoked_at", null));
  const before = await working();
  check(before.length > 0 && before.length < 10, "room for temporary keys");
  const prefix = "Key check " + randomUUID().slice(0, 8) + " ";
  const click = name => page.getByRole("button", { name, exact: true }).click();
  const attempt = async n => {
    await click("Make a key");
    await page.getByLabel("Key name").click();
    await page.keyboard.type(prefix + n);
    await click("Make key");
  };
  await page.getByRole("link", { name: "Settings" }).click();
  try {
    for (let n = before.length + 1; n <= 10; n++) {
      await attempt(n);
      await click("Done");
    }
    check((await working()).length === 10, "ten active keys");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await attempt(11);
      const dialog = page.getByRole("dialog");
      const refusal = dialog.getByRole("alert");
      await refusal.waitFor();
      same(await refusal.innerText(), "This studio has 10 working keys. Take one back first.", "eleventh key explanation");
      check((await working()).length === 10, "eleventh key refused");
      await page.screenshot({ path: out + "/limit-" + width + ".png" });
      await dialog.getByRole("button", { name: "Close" }).click();
      const last = page.locator("ul li").filter({ hasText: prefix + "10" });
      await last.getByRole("button", { name: "Take back" }).click();
      await dialog.getByText(/Download addresses already issued/).waitFor();
      check((await dialog.innerText()).includes("up to an hour"), "revocation explains earlier downloads");
      await page.waitForTimeout(250);
      await page.screenshot({ path: out + "/revoke-" + width + ".png" });
      await click("Cancel");
    }
    await page.locator("ul li").filter({ hasText: prefix + "10" }).getByRole("button").click();
    await page.getByRole("dialog").getByRole("button", { name: "Take back" }).click();
    await page.getByText("Key taken back.").waitFor();
    await attempt(11);
    await click("Done");
    check((await working()).length === 10, "can replace a revoked key");
    console.log("Ten key limit, revocation copy and replacement passed");
  } finally {
    await rows(admin.from("cs_api_keys").update({ revoked_at: new Date().toISOString() })
      .eq("studio_id", account).like("name", prefix + "%").is("revoked_at", null));
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  same((await working()).map(k => k.id).sort(), before.map(k => k.id).sort(), "temporary keys retired");
}

async function run(browser) {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.setDefaultTimeout(12000);
  const paths = ["/api/v1/projects", "/api/v1/openapi.json", "/api/mcp"];
  if (off) {
    for (const path of paths) {
      await http(path, write, 404);
      if (path.endsWith("mcp")) await http(path, "", 404, "POST", {});
    }
    await login(p, "API_CHECK");
    check(await p.getByText("Settings").count() === 0, "no Settings entry");
    await p.goto(base + "/settings");
    check(!(await p.content()).includes("API and AI access"), "settings hidden");
    return;
  }
  check([read, write, other, out].every(Boolean), "set the three test keys and output directory");
  const a = await role("API_CHECK"), b = await role("API_CHECK_OTHER");
  check(a.id !== b.id, "different accounts");
  const admin = createClient(local, env.SUPABASE_SERVICE_ROLE_KEY, options);
  const project = await rows(a.db.from("cs_projects").select("*").single());
  const song = await rows(a.db.from("cs_songs").select("*").single());
  check(song.project_id === project.id && song.analysis?.sections.length && song.cut_status === "ready" &&
    song.routine_type && project.user_id === a.id, "one populated test project with a ready cut");
  const project_id = project.id, song_id = song.id;
  const proj = () => rows(a.db.from("cs_projects").select("*").eq("id", project_id).single());
  const track = () => rows(a.db.from("cs_songs").select("*").eq("id", song_id).single());
  // Run on a fresh server. Nothing above has used an API key. Start both
  // requests together, then exercise a separate cold account ten times.
  const cold = async (key, expected) => {
    const response = await fetch(base + paths[0], {
      headers: { authorization: "Bearer " + key }, redirect: "error",
    });
    const body = await response.json();
    if (!response.ok) console.error("Cold call", response.status, JSON.stringify(body.error));
    check(response.ok && body.items?.[0]?.project_id === expected, "cold call returned the correct account");
    return body;
  };
  const pair = await Promise.all([cold(write, project_id), cold(write, project_id)]);
  same(pair[0], pair[1], "two first calls together");
  const peer = await rows(b.db.from("cs_projects").select("id").single());
  for (let i = 0; i < 10; i++) await cold(other, peer.id);
  console.log("First pair and ten sequential project reads passed");

  for (const table of ["cs_api_keys", "cs_api_calls"]) {
    await rows(admin.from(table).select("id").limit(1));
    for (const { db } of [a, b]) check((await db.from(table).select("id")).error, table + " closed");
  }
  for (const [table, id] of [["cs_projects", project_id], ["cs_songs", song_id], ["cs_profiles", a.id]]) {
    same(await rows(b.db.from(table).select("id").eq("id", id)), [], "row rules " + table);
  }
  for (const key of ["", "td_choreosync_" + "a".repeat(43), "td_other_" + "a".repeat(43)]) {
    await http(paths[0], key, 401);
    await http(paths[2], key, 401, "POST", {});
  }
  const spec = await http(paths[1], "", 200);
  writeFileSync(out + "/openapi.json", JSON.stringify(spec, null, 2));
  const routes = new Map();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, info] of Object.entries(methods)) routes.set(info.operationId, [method.toUpperCase(), path]);
  }
  const c = await connect(write), r = await connect(read), second = await connect(other);
  const tools = (await c.listTools()).tools;
  for (const [name, words] of [
    ["set_routine", ["does not make a cut", "solo 150 seconds", "duo 150 seconds", "small_group 165 seconds", "large_group 180 seconds", "production 240 seconds"]],
    ["list_cut_downloads", ["The project page can package them as a ZIP."]],
  ]) {
    const description = tools.find(t => t.name === name)?.description;
    check(words.every(word => description?.includes(word)), name + " guidance");
    const [method, path] = routes.get(name);
    same(spec.paths[path][method.toLowerCase()].description, description, name + " OpenAPI guidance");
  }
  const names = async client => (await client.listTools()).tools.map(t => t.name).sort();
  same(await names(c), [...routes.keys()].sort(), "MCP and OpenAPI names");
  same(await names(r), [...routes.keys()].filter(n => routes.get(n)[0] === "GET").sort(), "read tools only");
  const seen = new Set();
  async function rest(name, args, key = write, expected = 200, cookie) {
    const [method, path] = routes.get(name);
    const body = { ...args };
    const uri = path.replace(/\{(\w+)\}/g, (_, field) => { delete body[field]; return encodeURIComponent(args[field]); });
    const get = method === "GET";
    const query = get && Object.keys(body).length ? "?" + new URLSearchParams(body) : "";
    return http("/api/v1" + uri + query, key, expected, method, get ? undefined : body, cookie);
  }
  async function tool(client, name, args, refused = false) {
    const result = await client.callTool({ name, arguments: args });
    if (refused) {
      check(result.isError && JSON.parse(result.content[0].text).error.code === "not_found", name + " MCP refusal");
    } else {
      check(!result.isError && result.structuredContent, name + " MCP result");
      return result.structuredContent;
    }
  }
  const args = {
    list_projects: {}, list_songs: { project_id }, get_song: { song_id }, get_recital_details: { song_id },
    get_cut_download: { song_id }, list_cut_downloads: { project_id },
    create_project: { name: "API check " + randomUUID().slice(0, 8) },
    rename_project: { project_id, name: project.name + " updated" },
    set_routine: { song_id, routine_type: "duo" },
    set_section_choices: { song_id, choices: [{ name: "part1", choice: "MUST" }] },
  };
  for (const [name, input] of Object.entries(args)) {
    if (routes.get(name)[0] !== "GET") await rest(name, input, read, 403);
    if (input.song_id || input.project_id) {
      await rest(name, input, other, 404);
      await tool(second, name, input, true);
    }
  }
  for (const name of ["list_songs", "list_cut_downloads"]) {
    const own = await rows(b.db.from("cs_projects").select("id").single());
    await rest(name, { project_id: own.id, cursor: song_id }, other, 404);
  }
  await rest("list_projects", { cursor: project_id }, other, 404);
  await rest("set_section_choices", { song_id, choices: [...args.set_section_choices.choices, { name: "missing", choice: "OPEN" }] }, write, 404);
  same(await proj(), project, "refusals preserve project");
  same(await track(), song, "refusals preserve song");
  for (const [name, input] of [
    ["get_song", { song_id, wrong: 1 }], ["list_projects", { limit: 1e30 }],
    ["create_project", { name: "   " }], ["set_routine", { song_id, routine_type: "custom", target_seconds: 660 }],
    ["set_section_choices", { song_id, choices: [{ name: "part1", choice: "KEEP", song_id }] }],
  ]) await rest(name, input, write, 400);

  await login(p, "API_CHECK_OTHER");
  const cookie = (await p.context().cookies()).map(k => k.name + "=" + k.value).join("; ");
  check(cookie.length > 0, "real browser cookie");
  const mixed = await connect(write, cookie);
  const list = await rest("list_projects", {});
  same(list, { items: [{ project_id, name: project.name, created_at: project.created_at, song_count: 1 }], next_cursor: null }, "project and count");
  same(await rest("list_projects", {}, write, 200, cookie), list, "key before browser cookie");
  same(await tool(mixed, "list_projects", {}), list, "MCP key before browser cookie");
  await p.context().clearCookies();
  await login(p, "API_CHECK");
  await checkKeyLimit(p, admin, a.id);
  const both = async (name, input = args[name], normalize = x => x) => {
    const first = await rest(name, input);
    const next = await tool(c, name, input);
    same(await normalize(first), await normalize(next), name + " parity");
    seen.add(name);
    return first;
  };
  await both("list_projects");
  const songs = await both("list_songs");
  same(songs.project_name, project.name, "open project");
  const detail = await both("get_song");
  for (const x of [songs.items[0], detail]) {
    check(x.song_id === song_id && x.filename === song.original_filename && x.duration_seconds === song.original_duration_ms / 1000 &&
      x.bpm === song.bpm && x.cut_seconds === song.cut_duration_ms / 1000 && x.target_seconds === song.target_duration_ms / 1000,
      "saved music values");
  }
  same(detail.eights, song.analysis.eights, "counts");
  same(detail.sections.map(s => [s.start_seconds, s.end_seconds]), song.analysis.sections.map(s => [s.start, s.end]), "part positions");
  same(detail.cut.sections_used, song.cut_metadata.sections_used, "parts used");
  const recital = await both("get_recital_details");
  check(recital.cut_seconds === song.cut_duration_ms / 1000 && recital.source_updated_at === song.updated_at &&
    recital.song_title === song.original_filename.replace(/\.[^.]+$/, ""), "recital details");
  const audio = await rows(a.db.storage.from("choreosync").download(song.cut_storage_path));
  async function file({ url, ...info }) {
    check(new URL(url).origin === local && info.song_id === song_id && info.expires_in_seconds === 3600 && info.filename === recital.cut_filename, "download metadata");
    const response = await fetch(url, { redirect: "error" });
    check(response.ok && Buffer.from(await response.arrayBuffer()).equals(Buffer.from(await audio.arrayBuffer())), "saved audio bytes");
    return info;
  }
  await both("get_cut_download", undefined, file);
  await both("list_cut_downloads", undefined, async result => {
    check(result.items.length === 1 && result.next_cursor === null, "project downloads");
    return file(result.items[0]);
  });
  // A ready row can outlive its file. Keep the good cut and report only the missing song.
  const absent = randomUUID();
  const missingName = "Missing cut.mp3";
  const folder = a.id + "/" + project_id + "/" + absent;
  await rows(a.db.from("cs_songs").insert({
    id: absent, project_id, user_id: a.id, original_filename: missingName,
    storage_path: folder + ".mp3", cut_storage_path: folder + "-cut.mp3", cut_status: "ready",
  }));
  try {
    const unavailable = [{ song_id: absent, filename: missingName }];
    await both("list_cut_downloads", { project_id }, async result => {
      same(result.unavailable, unavailable, "missing song named without an address");
      check(result.items.length === 1, "keep the good cut");
      return file(result.items[0]);
    });
    const page = await both("list_cut_downloads", { project_id, limit: 1 });
    same(page, { items: [], unavailable, next_cursor: absent }, "missing file preserves cursor");
    await both("list_cut_downloads", { project_id, cursor: page.next_cursor }, async result => {
      same(result.unavailable, [], "no missing files on second page");
      return file(result.items[0]);
    });
    await rest("get_cut_download", { song_id: absent }, write, 404);
    await tool(c, "get_cut_download", { song_id: absent }, true);
    console.log("Partial project downloads, paging and single cut refusal passed");
  } finally {
    await rows(a.db.from("cs_songs").delete().eq("id", absent));
  }
  async function picture(name, url, locator) {
    await p.goto(base + url);
    await locator.waitFor();
    await p.waitForLoadState("networkidle");
    await p.screenshot({ path: out + "/" + name + ".png", fullPage: true });
    check(await locator.isVisible(), name + " on page");
  }
  const created = [];
  try {
    // Creates have distinct ids and timestamps. Match each to its saved row.
    for (const result of [await rest("create_project", args.create_project), await tool(c, "create_project", args.create_project)]) {
      created.push(result.project_id);
      const saved = await rows(a.db.from("cs_projects").select("*").eq("id", result.project_id).single());
      same(result, { project_id: saved.id, name: saved.name, created_at: saved.created_at }, "created row");
      same(result.name, args.create_project.name, "name");
    }
    seen.add("create_project");
    check(created[0] !== created[1], "two creates");
    await picture("create_project", "/dashboard", p.getByText(args.create_project.name, { exact: true }).first());
    const first = await both("list_projects", { limit: 1 });
    const more = await both("list_projects", { limit: 1, cursor: first.next_cursor });
    check(first.next_cursor && more.items[0].project_id !== first.items[0].project_id, "cursor");
    const renamed = await both("rename_project");
    same(renamed.name, (await proj()).name, "saved project name");
    await picture("rename_project", "/project/" + project_id, p.getByText(args.rename_project.name, { exact: true }).first());
    const stable = result => ({ ...result, updated_at: null });
    const custom = await both("set_routine", { song_id, routine_type: "custom", target_seconds: 64 }, stable);
    check(custom.target_seconds === 64 && (await track()).target_duration_ms === 64000, "custom length");
    const routine = await both("set_routine", undefined, stable);
    const saved = await track();
    check(routine.target_seconds === saved.target_duration_ms / 1000 && saved.routine_type === "duo", "saved routine");
    await picture("set_routine", "/song/" + song_id, p.getByText("Duo/Trio (2:30)", { exact: true }).first());
    const chosen = await both("set_section_choices", undefined, stable);
    check(chosen.sections[0].choice === "MUST" && (await track()).section_tags.part1 === "MUST", "saved choices");
    await picture("set_section_choices", "/song/" + song_id, p.locator('[aria-label="Always keep: part 1"][aria-pressed="true"]'));
    const cleared = await both("set_section_choices", { song_id, choices: [] }, stable);
    check(cleared.sections.every(part => part.choice === null), "clear choices");
    const concurrent = await Promise.all([rest("get_song", { song_id }), rest("get_song", { song_id })]);
    same(...concurrent, "simultaneous requests");
  } finally {
    // Only restore the two original synthetic records and remove our own empty projects.
    await rows(a.db.from("cs_projects").update({ name: project.name }).eq("id", project_id));
    await rows(a.db.from("cs_songs").update({
      section_tags: song.section_tags, target_duration_ms: song.target_duration_ms, routine_type: song.routine_type,
    }).eq("id", song_id));
    await rows(a.db.from("cs_projects").delete().eq("name", args.create_project.name).eq("user_id", a.id));
  }
  same(await proj(), project, "project restored");
  const restored = await track();
  same({ ...restored, updated_at: song.updated_at }, song, "song restored apart from update clock");
  same(await rest("list_projects", {}), list, "temporary projects removed");
  // Global sign out also ends the cached connection that the API just used.
  const beforeLogout = await rest("list_projects", {});
  const { error: logoutError } = await a.db.auth.signOut({ scope: "global" });
  check(!logoutError, "global sign out");
  await new Promise(resolve => setTimeout(resolve, 11_000));
  same(await rest("list_projects", {}), beforeLogout, "REST connection renewed after global sign out");
  same(await tool(c, "list_projects", {}), beforeLogout, "MCP connection renewed after global sign out");
  await p.goto(base + "/dashboard");
  check(new URL(p.url()).pathname === "/login", "other browser session ended");
  console.log("After global sign out and 11 seconds, REST and MCP still work and the browser needs sign in");
  same([...seen].sort(), [...routes.keys()].sort(), "every operation");
  console.log("REST, MCP, page and database", [...seen].join(", "));

  // Simulate losing ownership by removing the maker's match to the account, then revoke.
  // Only the new throwaway key is touched. This app has no other owner roles.
  const key = "td_choreosync_" + randomBytes(32).toString("base64url");
  const table = () => admin.from("cs_api_keys");
  const { id } = await rows(table().insert({ studio_id: a.id, made_by: a.id, name: "Ownership check",
    scopes: ["read"], key_start: key.slice(0, 18), key_hash: createHash("sha256").update(key).digest("hex") }).select("id").single());
  try {
    await http(paths[0], key, 200);
    await rows(table().update({ made_by: b.id }).eq("id", id));
    await http(paths[0], key, 401);
    await http(paths[2], key, 401, "POST", {});
  } finally {
    await rows(table().update({ made_by: a.id, revoked_at: new Date().toISOString() }).eq("id", id));
  }
  await http(paths[0], key, 401);
  await http(paths[2], key, 401, "POST", {});

  // This disposable local account never visits the dashboard. Ownership must
  // work without a profile and stop immediately when its auth row goes away.
  const { user } = await rows(admin.auth.admin.createUser({
    email: randomUUID() + "@choreosync.test", email_confirm: true,
  }));
  const temporary = "td_choreosync_" + randomBytes(32).toString("base64url");
  try {
    await rows(table().insert({ studio_id: user.id, made_by: user.id, name: "Temporary account",
      scopes: ["read"], key_start: temporary.slice(0, 18), key_hash: createHash("sha256").update(temporary).digest("hex") }));
    same(await http(paths[0], temporary, 200), { items: [], next_cursor: null }, "new account");
    await rows(admin.auth.admin.updateUserById(user.id, { ban_duration: "1h" }));
    await http(paths[0], temporary, 401);
    await http(paths[2], temporary, 401, "POST", {});
    await rows(admin.auth.admin.updateUserById(user.id, { ban_duration: "none" }));
    await http(paths[0], temporary, 200);
    await rows(admin.auth.admin.deleteUser(user.id, true));
    check((await rows(table().select("id").eq("made_by", user.id))).length === 1, "key survives soft deletion");
    await http(paths[0], temporary, 401);
    await http(paths[2], temporary, 401, "POST", {});
    console.log("Cached account refused during ban and after soft deletion");
  } finally {
    await rows(admin.auth.admin.deleteUser(user.id));
  }
  await http(paths[0], temporary, 401);
  await http(paths[2], temporary, 401, "POST", {});
}

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
try {
  await run(browser);
  console.log(count + " checks, 0 failed");
} catch (error) {
  // Never include request headers, signed links, database messages or browser state in reports.
  const line = error.stack?.split("\n").find(s => s.includes("api-check.mjs") && !s.includes("at check "));
  const reason = error.constructor === Error ? error.message.split("\n")[0] : error.name;
  console.error(count + " checks passed, 1 failed", reason.replace(/(td_|eyJ|https?:)\S+/g, "[private]"), line);
  process.exitCode = 1;
} finally {
  await Promise.allSettled(clients.map(client => client.close()));
  await browser.close();
}
