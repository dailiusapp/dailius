// Exercise the real generation control and hook. The loopback fixture commits
// a plan before dropping the HTTP response, and keeps receipts across reloads.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const boundary = {
  "next/navigation": "export const useRouter = () => ({ refresh() {} });",
  "../services/prepareGeneration": "export const prepareGeneration = async () => (await fetch('/prepare')).json();",
  "../services/generatePlan": `export async function generatePlan(choices, request) {
    return (await fetch('/generate', {method:'POST', body:JSON.stringify(request)})).json();
  }`,
};
const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../../", import.meta.url)), loader: "tsx",
    contents: `import {createRoot} from 'react-dom/client';
      import {GeneratePlanButton} from './features/planning/components/GeneratePlanButton';
      createRoot(document.querySelector('main')).render(<GeneratePlanButton label="Generate Weekly Plan"
        onGenerated={() => document.querySelector('output').textContent = 'Acknowledged'}/>);`,
  },
  bundle: true, write: false, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "fixture-actions", setup(api) {
    api.onResolve({filter: /.*/}, args => Object.hasOwn(boundary, args.path) ? {path: args.path, namespace:"fixture"} : undefined);
    api.onLoad({filter: /.*/, namespace:"fixture"}, args => ({contents: boundary[args.path]}));
  } }],
});

let userId = "sample-a";
let week = "2026-11-02";
let loseReply = true;
const active = new Map();
const receipts = new Map();
const attempts = [];
const server = createServer(async (req, res) => {
  const scope = userId + "/" + week;
  if (req.url === "/prepare") {
    return res.end(JSON.stringify({id: randomUUID(), userId, week, basePlanId: active.get(scope) ?? null}));
  }
  if (req.url === "/generate") {
    let body = "";
    for await (const part of req) body += part;
    const request = JSON.parse(body);
    attempts.push(request);
    assert.equal(request.userId, userId);
    assert.equal(request.week, week);
    const key = scope + "/" + request.id;
    if (!receipts.has(key)) {
      assert.equal(request.basePlanId, active.get(scope) ?? null);
      const planId = randomUUID();
      receipts.set(key, planId);
      active.set(scope, planId);
    }
    if (loseReply) {
      loseReply = false;
      res.writeHead(200, {"Content-Type":"application/json","Content-Length":"1000"});
      res.write('{"ok":');
      setTimeout(() => res.destroy(), 30);
      return;
    }
    return res.end(JSON.stringify({ok:true, weeklyPlanId:receipts.get(key), blocksPlaced:0}));
  }
  if (req.url === "/bundle.js") return res.writeHead(200, {"Content-Type":"application/javascript"}).end(bundle.outputFiles[0].contents);
  res.writeHead(200, {"Content-Type":"text/html; charset=utf-8"}).end('<main></main><output></output><script src="/bundle.js"></script>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + server.address().port);
  page.on("pageerror", error => console.error(error));
  const generate = page.getByRole("button", {name:"Generate Weekly Plan"});
  async function lose() {
    loseReply = true;
    await generate.click();
    await page.getByText(/No generation result was received/).waitFor({timeout: 8000}).catch(async error => {
      console.error(await page.locator("body").innerText(), attempts);
      throw error;
    });
    return attempts.at(-1);
  }
  const first = await lose();
  const original = active.get(userId + "/" + week);
  await page.reload();
  await generate.click();
  await page.getByText("Acknowledged", {exact:true}).waitFor();
  assert.deepEqual(attempts.at(-1), first);
  assert.equal(active.get(userId + "/" + week), original);
  assert.equal(receipts.size, 1);

  const second = await lose();
  assert.notEqual(second.id, first.id);
  assert.notEqual(active.get(userId + "/" + week), original);
  userId = "sample-b";
  await page.reload();
  const other = await lose();
  assert.notEqual(other.id, second.id);
  week = "2026-11-09";
  await page.reload();
  assert.notEqual((await lose()).id, other.id);

  userId = "sample-a";
  week = "2026-11-02";
  await page.reload();
  await generate.click();
  await page.getByText("Acknowledged", {exact:true}).waitFor();
  assert.deepEqual(attempts.at(-1), second);
  console.log("Passed Chromium reload recovery, acknowledged regeneration, owner and week isolation.");
} finally {
  await browser?.close();
  server.close();
}
