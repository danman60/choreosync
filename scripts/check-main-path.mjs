// Walks ChoreoSync start to finish in a real browser, then tries to reach the same project as somebody else.
//   CS_EMAIL=.. CS_PASSWORD=.. CS_OTHER_EMAIL=.. CS_OTHER_PASSWORD=.. node scripts/check-main-path.mjs <address> [folder for pictures]
// Both logins must exist already. It makes its own click-track song and deletes its projects at the end (CS_KEEP=1 keeps them).
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import ffmpeg from "ffmpeg-static";

const { chromium } = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright");
const site = process.argv[2]?.replace(/\/$/, "");
const { CS_EMAIL, CS_PASSWORD, CS_OTHER_EMAIL, CS_OTHER_PASSWORD, CS_KEEP } = process.env;
if (!site || !CS_EMAIL || !CS_PASSWORD || !CS_OTHER_EMAIL || !CS_OTHER_PASSWORD) {
  console.error("Give the address, and two logins in CS_EMAIL, CS_PASSWORD, CS_OTHER_EMAIL, CS_OTHER_PASSWORD.");
  process.exit(2);
}
console.log("Checking", site);

const folder = mkdtempSync(path.join(tmpdir(), "cs-check-"));
const pictures = process.argv[3] || folder;
const title = "Café check [1]"; // accents and brackets on purpose
const song = path.join(folder, `${title}.wav`);
execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "aevalsrc='0.6*exp(-60*mod(t,0.5))*sin(6283*t)+0.05*(1+floor(mod(t/8,3)))*sin(1382*t)':s=22050:d=64", song]);

const second = path.join(folder, "Second song.wav"); // the same beat under a tone, almost silent for its last ten seconds
execFileSync(ffmpeg, ["-loglevel", "error", "-f", "lavfi", "-i", "aevalsrc='(0.6*exp(-60*mod(t,0.5))*sin(6283*t)+0.3*sin(2764*t))*if(lt(t,54),1,0.03)':s=22050:d=64", second]);

const browser = await chromium.launch();
const pageErrors = [];
const ok = (text) => console.log("  ok  ", text);

async function person(email, password, width) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  page.on("pageerror", (error) => pageErrors.push(String(error).slice(0, 200)));
  const api = {}; // the database address and this person's own access, as their browser sends them
  page.on("request", (request) => {
    const headers = request.headers();
    const at = request.url().match(/^(.*)\/(auth|rest|storage)\/v1\//);
    if (at && headers.apikey) Object.assign(api, { url: at[1], apikey: headers.apikey });
    const own = headers.authorization?.startsWith("Bearer ey") && headers.authorization !== `Bearer ${headers.apikey}`;
    if (at && own) api.authorization = headers.authorization;
  });
  const signIn = async () => {
    await page.goto(`${site}/login`);
    if (!page.url().includes("/login")) return; // still signed in
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.waitForURL(/dashboard/);
  };
  await signIn();
  return { page, api, signIn };
}
const post = (page, url, body) =>
  page.evaluate(async ([u, b]) => {
    const response = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    return { status: response.status, ...(await response.json()) };
  }, [url, body]);
const noSideScroll = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "page scrolls sideways");
const removeProject = async (page, name) => {
  await page.goto(`${site}/dashboard`);
  const card = page.locator("[data-slot=card]", { hasText: name });
  await card.getByRole("button").first().click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("dialog").getByText(name).waitFor(); // the question names the project
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await card.waitFor({ state: "detached" });
};

async function makeProject(page, name) {
  await page.goto(`${site}/dashboard`);
  await page.getByRole("button", { name: /new project|create your first project/i }).first().click();
  await page.getByPlaceholder(/Spring Recital/).fill(name);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("link", { name: new RegExp(name) }).first().click();
  await page.waitForURL(/\/project\//);
  await page.locator("input[type=file]").first().setInputFiles(song);
  await page.getByRole("link", { name: `${title}.wav` }).waitFor();
  return page.url();
}

const made = [];
try {
  let target;
  for (const width of [1440, 390]) {
    console.log(`Main path at ${width}`);
    const { page, api, signIn } = await person(CS_EMAIL, CS_PASSWORD, width);
    const name = `Check ${width} ${Date.now().toString(36)}`;
    made.push([page, name, signIn]);
    const projectUrl = await makeProject(page, name);
    await noSideScroll(page);
    ok("signed in, new project, song uploaded");

    await page.getByRole("link", { name: `${title}.wav` }).click();
    await page.waitForURL(/\/song\//);
    const songUrl = page.url();
    await page.getByRole("button", { name: "Find the parts of this song" }).click();
    await page.getByText("The beat: 120 a minute").waitFor();
    const parts = Number((await page.getByText(/^Part 1 of \d+$/).innerText()).split(" ").pop());
    assert.ok(parts >= 7 && parts <= 8, `${parts} parts`);
    ok(`120 beats a minute and ${parts} parts found`);

    await page.getByRole("button", { name: "Play part 3" }).last().click();
    await page.getByRole("button", { name: "Pause audio" }).first().waitFor();
    await page.getByRole("button", { name: "Pause audio" }).first().click();
    ok("pressing a part plays it");

    const beat = async (button) => {
      await page.getByRole("button", { name: "Correct the beat" }).click();
      await page.getByRole("button", { name: button }).click();
    };
    await beat("Half (60)");
    await page.getByText("The beat: 60 a minute").waitFor();
    assert.ok(Number((await page.getByText(/^Part 1 of \d+$/).innerText()).split(" ").pop()) < parts);
    await beat("Double (120)");
    await page.getByText("The beat: 120 a minute").waitFor();
    ok("beat halved and doubled by hand, the parts follow");

    await page.getByRole("combobox", { name: "Routine type" }).click();
    await page.getByRole("option", { name: "My own length" }).click();
    const length = async (minutes, seconds) => {
      await page.getByLabel("Minutes").fill(minutes);
      await page.getByLabel("Seconds").fill(seconds);
      await page.getByLabel("Seconds").blur();
      await page.waitForTimeout(400);
    };
    await length("0", "30");
    for (const [part, label] of [[1, "Start here"], [2, "Leave out"], [3, "Always keep"], [parts, "End here"]]) {
      await page.getByRole("button", { name: `${label}: part ${part}`, exact: true }).click();
      await page.waitForTimeout(400);
    }
    await page.getByRole("button", { name: "Make the cut", exact: true }).dblclick(); // a double press must be harmless
    await page.getByText("This cut is 30.000 seconds long.", { exact: false }).waitFor();
    const used = async () => (await page.getByText("Parts used:").locator("..").innerText()).match(/Part \d+/g).join(", ");
    assert.match(await used(), new RegExp(`^Part 1, Part 3, .*Part ${parts}$`));
    assert.equal(await page.getByText("from before your last change").count(), 0);
    await page.getByText("one count of four instead of eight").waitFor(); // 30 seconds is no whole number of eights here
    ok(`cut made: ${await used()}`);

    const play = page.getByRole("button", { name: "Play audio" }).last();
    await play.click();
    await page.getByText(/^0:0[2-9] \/ 0:30$/).waitFor();
    const sounding = () => page.getByRole("button", { name: "Pause audio" });
    await page.getByRole("button", { name: "Play part 5" }).last().click(); // the song starts, so the cut must stop
    await page.getByText(/^0:3[3-9] \/ 1:04$/).waitFor(); // a second in, so it is really playing
    assert.equal(await sounding().count(), 1);
    await play.click(); // the cut starts again, so the song must stop
    await page.waitForTimeout(700);
    assert.equal(await sounding().count(), 1);
    assert.equal(await page.getByRole("button", { name: "Play audio" }).count(), 1);
    ok("the cut plays, and the song and the cut never sound together");
    await page.screenshot({ path: path.join(pictures, `song-${width}.png`), fullPage: true });
    await noSideScroll(page);

    const save = async (button) => {
      const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button }).click()]);
      const file = path.join(folder, `${width}-${download.suggestedFilename()}`);
      await download.saveAs(file);
      return [file, download.suggestedFilename()];
    };
    const [mp3, mp3Name] = await save("Download the cut");
    const sound = execFileSync(ffmpeg, ["-loglevel", "error", "-i", mp3, "-f", "s16le", "-ac", "1", "-ar", "8000", "-"], { maxBuffer: 1e8 });
    assert.equal(mp3Name, `cut-${title}.mp3`);
    assert.ok(Math.abs(sound.length / 16000 - 30) < 0.02, `downloaded cut is ${sound.length / 16000} s`);
    const details = JSON.parse(readFileSync((await save("Download recital details"))[0], "utf8"));
    assert.deepEqual([details.songTitle, details.cutDurationMs, details.source], [title, 30000, "choreosync"]);
    ok("downloaded the MP3 (30 s) and the recital details");

    const dropped = (await used()).split(", ")[2]; // the part it filled the gap with
    await page.getByRole("button", { name: `Leave out: ${dropped.toLowerCase()}`, exact: true }).click();
    await page.getByText("from before your last change").waitFor();
    await page.getByRole("button", { name: "Make the cut again" }).click();
    await page.getByText("Making your cut", { exact: false }).waitFor();
    await page.getByText("Making your cut", { exact: false }).waitFor({ state: "detached" });
    const again = await used();
    assert.ok(!again.includes(dropped), `${dropped} is still in the cut`);
    assert.equal(await page.getByText("from before your last change").count(), 0);
    ok(`the old cut said it was old; made again without ${dropped}: ${again}`);

    const elsewhere = await person(CS_EMAIL, CS_PASSWORD, width); // the same person in another browser
    await page.goto(`${site}/dashboard`);
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(`${site}/`);
    await page.goto(songUrl);
    await page.waitForURL(/\/login/);
    await elsewhere.page.goto(songUrl);
    await elsewhere.page.getByText("Parts used:").waitFor();
    await elsewhere.page.context().close();
    await signIn();
    await page.goto(songUrl);
    assert.equal(await used(), again);
    ok("signed out here only (song is closed, the other browser stays signed in), signed in, same cut is there");

    if (width === 1440) {
      await page.goto(projectUrl);
      const choosing = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: "Upload", exact: true }).click();
      await (await choosing).setFiles(second);
      await page.getByRole("link", { name: "Second song.wav" }).click();
      await page.waitForURL(/\/song\//);
      await page.getByRole("button", { name: "Find the parts of this song" }).click();
      await page.getByText("The beat: 120 a minute").waitFor();
      await page.getByRole("combobox", { name: "Routine type" }).click();
      await page.getByRole("option", { name: /^Solo/ }).click();
      await page.getByRole("button", { name: "Make the cut", exact: true }).click();
      await page.getByText(/You asked for 2:30\. This song has only 1:0\d of music/).waitFor();
      ok("a length the song cannot reach is explained with the cut");

      await page.getByRole("combobox", { name: "Routine type" }).click();
      await page.getByRole("option", { name: "My own length" }).click();
      await page.waitForTimeout(600);
      let held = 0;
      await page.route(/\/rest\/v1\/cs_songs/, async (route) => {
        if (route.request().method() === "PATCH" && !held++) await new Promise((done) => setTimeout(done, 4000)); // the first save arrives late
        await route.continue();
      });
      const remake = async (seconds) => {
        await page.getByRole("button", { name: "Make the cut again" }).click();
        await page.getByText(`This cut is ${seconds}.000 seconds long.`, { exact: false }).waitFor();
      };
      await page.getByLabel("Minutes").fill("0");
      await page.getByLabel("Seconds").fill("40");
      await remake(40);
      assert.ok(held >= 2);
      await page.unroute(/\/rest\/v1\/cs_songs/);
      await page.reload();
      assert.deepEqual([await page.getByLabel("Minutes").inputValue(), await page.getByLabel("Seconds").inputValue()], ["0", "40"]);
      ok("length typed fast with a late first save: the cut and the page both keep 0:40");

      const count = Number((await page.getByText(/^Part 1 of \d+$/).innerText()).split(" ").pop());
      for (let part = 1; part <= count; part++) await page.getByRole("button", { name: `Always keep: part ${part}`, exact: true }).click();
      await page.getByRole("button", { name: "Make the cut again" }).click();
      const message = page.getByRole("alert").filter({ hasText: "The parts you chose are" });
      await message.waitFor();
      assert.match(await message.innerText(), /are 1 min( \d+ sec)? long and the cut is 40 seconds/);
      await page.getByRole("button", { name: "Clear all choices" }).click();
      await message.waitFor({ state: "detached" });
      await page.waitForTimeout(1500);
      await page.reload();
      await page.getByText(/^Part 1 of \d+$/).waitFor();
      assert.equal(await page.locator("[aria-pressed=true]").count(), 0);
      ok("too many parts: the real length is named; clearing removes the message and stays cleared");

      for (const part of [count - 1, count]) await page.getByRole("button", { name: `End here: part ${part}`, exact: true }).click();
      await remake(40);
      await page.getByText(/The last \d+ seconds of this cut are almost silent/).waitFor();
      ok("a cut that ends almost silent says so");
      await page.goto(projectUrl);
      const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download All" }).click()]);
      const zipFile = path.join(folder, "all.zip");
      await zip.saveAs(zipFile);
      const inside = execFileSync("python3", ["-c", "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('|'.join(sorted(z.namelist())))", zipFile], { encoding: "utf8" }).trim();
      assert.equal(inside, `cut-${title}.mp3|cut-Second song.mp3`);
      ok("Download All gives one zip with both cuts");
    }

    const row = await page.evaluate(async ([a, id]) => (await (await fetch(`${a.url}/rest/v1/cs_songs?id=eq.${id}&select=*`, { headers: { apikey: a.apikey, Authorization: a.authorization } })).json())[0], [api, songUrl.split("/").pop()]);
    target = { projectUrl, songUrl, row };
  }

  console.log("Somebody else");
  const { page, api, signIn } = await person(CS_OTHER_EMAIL, CS_OTHER_PASSWORD, 1440);
  const { row } = target;
  assert.ok(row?.storage_path && row.cut_storage_path);
  for (const url of [target.projectUrl, target.songUrl]) {
    await page.goto(url);
    assert.ok(!(await page.locator("body").innerText()).includes(title), `${url} shows the song`);
    await page.getByText(/not found/i).first().waitFor();
  }
  ok("project and song pages: not found");
  for (const type of ["cut", "original"]) assert.equal((await page.request.get(`${site}/api/download?songId=${row.id}&type=${type}`)).status(), 404);
  assert.equal((await post(page, "/api/download/batch", { songIds: [row.id] })).status, 404);
  for (const job of ["analyze", "generate"]) assert.equal((await post(page, `/api/${job}`, { songId: row.id })).status, 404);
  ok("downloads and jobs: not found");

  const name = `Check other ${Date.now().toString(36)}`;
  made.push([page, name, signIn]);
  const ownProject = (await makeProject(page, name)).split("/").pop();
  const database = (method, where, body) =>
    page.evaluate(async ([a, m, w, b]) => {
      const response = await fetch(a.url + w, { method: m, headers: { apikey: a.apikey, Authorization: a.authorization, "Content-Type": "application/json", Prefer: "return=representation" }, body: b && JSON.stringify(b) });
      return { status: response.status, body: await response.json().catch(() => null) };
    }, [api, method, where, body]);
  assert.ok(api.authorization, "no database access seen for the second person");
  for (const [table, id] of [["cs_songs", row.id], ["cs_projects", row.project_id], ["cs_profiles", row.user_id]]) {
    assert.deepEqual((await database("GET", `/rest/v1/${table}?id=eq.${id}`)).body, []);
  }
  assert.deepEqual((await database("PATCH", `/rest/v1/cs_songs?id=eq.${row.id}`, { original_filename: "taken" })).body, []);
  assert.deepEqual((await database("DELETE", `/rest/v1/cs_songs?id=eq.${row.id}`)).body, []);
  for (const file of [row.storage_path, row.cut_storage_path]) {
    const at = `/choreosync/${file.split("/").map(encodeURIComponent).join("/")}`;
    assert.notEqual((await database("GET", `/storage/v1/object/authenticated${at}`)).status, 200);
    assert.notEqual((await database("GET", `/storage/v1/object/public${at}`)).status, 200);
    assert.notEqual((await database("POST", `/storage/v1/object/sign${at}`, { expiresIn: 60 })).status, 200);
  }
  ok("database rows and audio files: refused");

  const [own] = (await database("GET", `/rest/v1/cs_songs?project_id=eq.${ownProject}&select=id,storage_path`)).body;
  await database("PATCH", `/rest/v1/cs_songs?id=eq.${own.id}`, { storage_path: row.storage_path });
  const stolen = await post(page, "/api/analyze", { songId: own.id });
  assert.equal(stolen.status, 500);
  assert.equal((await page.request.get(`${site}/api/download?songId=${own.id}&type=original`)).status(), 500);
  await database("PATCH", `/rest/v1/cs_songs?id=eq.${own.id}`, { storage_path: own.storage_path });
  ok("pointing their own song at the other person's file: refused");

  const visitor = await (await browser.newContext()).newPage();
  assert.equal((await visitor.request.get(`${site}/api/download?songId=${row.id}`)).status(), 401);
  await visitor.goto(target.songUrl);
  await visitor.waitForURL(/\/login/);
  ok("signed out: sent to sign in");
  assert.deepEqual(pageErrors, []);
  console.log("PASS");
} catch (error) {
  const page = browser.contexts().at(-1)?.pages()[0];
  await page?.screenshot({ path: path.join(pictures, "stopped.png") }).catch(() => {});
  console.log("FAIL", String(error.stack || error).slice(0, 900), "at", page?.url().split("?")[0]);
  process.exitCode = 1;
} finally {
  if (!CS_KEEP) for (const [page, name, signIn] of made) await signIn().catch(() => {}).then(() => removeProject(page, name)).catch((e) => console.log("could not delete", name, String(e).slice(0, 120)));
  await browser.close();
}
