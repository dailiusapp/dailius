import assert from "node:assert/strict";
export async function checkChat(
  day,
  sendChatMessage,
  confirmChatReplan,
  writes,
) {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright");
  const { createServer } = await import("node:http");
  const boundary = {
    "next/navigation": "export const useRouter=()=>({refresh(){}})",
    "../services/sendChatMessage":
      "export const sendChatMessage=async(...args)=>(await fetch('/send',{method:'POST',body:JSON.stringify(args)})).json()",
    "../services/confirmChatReplan":
      "export const confirmChatReplan=async(...args)=>(await fetch('/accept',{method:'POST',body:JSON.stringify(args)})).json()",
  };
  const bundle = await build({
    stdin: {
      loader: "tsx",
      resolveDir: process.cwd(),
      contents:
        "import {createRoot} from 'react-dom/client'; import {AssistantChat} from './features/assistant/components/AssistantChat';createRoot(document.querySelector('main')).render(<AssistantChat/>);",
    },
    bundle: true,
    write: false,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "fixture",
        setup(api) {
          api.onResolve({ filter: /.*/ }, (args) =>
            Object.hasOwn(boundary, args.path)
              ? { path: args.path, namespace: "fixture" }
              : undefined,
          );
          api.onLoad({ filter: /.*/, namespace: "fixture" }, (args) => ({
            contents: boundary[args.path],
          }));
        },
      },
    ],
  });
  const server = createServer(async (req, res) => {
    if (req.method === "POST") {
      let data = "";
      for await (const part of req) data += part;
      const args = JSON.parse(data);
      const result =
        req.url === "/send"
          ? await sendChatMessage(args[0])
          : await confirmChatReplan(...args);
      return res.end(JSON.stringify(result));
    }
    if (req.url === "/app.js")
      return res
        .writeHead(200, { "Content-Type": "application/javascript" })
        .end(bundle.outputFiles[0].contents);
    res
      .writeHead(200, { "Content-Type": "text/html" })
      .end('<!doctype html><main></main><script src="/app.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", console.error);
    page.on("console", (m) => console.log(m.text()));
    await page.goto("http://127.0.0.1:" + server.address().port);
    async function send() {
      await page
        .getByLabel("Message", { exact: true })
        .fill("work late today from 5 pm to 9 pm");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await page.getByText("Skip Run on " + day, { exact: false }).waitFor();
    }
    await send();
    await page.getByRole("button", { name: "Keep Current Plan" }).click();
    await page.getByText(/your current schedule is unchanged/).waitFor();
    assert.equal(writes(), 0);
    await send();
    await page.getByRole("button", { name: "Accept Changes" }).click();
    await page.getByText(/approved changes are saved/).waitFor();
    assert.equal(writes(), 1);
  } finally {
    await browser.close();
    server.close();
  }
}
