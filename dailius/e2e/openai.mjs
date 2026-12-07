import { createServer } from "node:http";

createServer(async (request, response) => {
  try {
    if (request.url !== "/v1/chat/completions") throw new Error("Unexpected endpoint");
    let body = "";
    for await (const chunk of request) body += chunk;
    const { messages, response_format } = JSON.parse(body);
    const input = JSON.parse(messages.at(-1).content);
    let result;
    switch (response_format.json_schema.name) {
      case "missed_activity_match":
        result = { blockId: input.candidates.find(c => c.activityName === "Gym")?.id ?? null };
        break;
      case "planning_proposal":
        result = {
          summary: "Move the missed Gym session to Thursday.",
          operations: [{ type: "MOVE_ACTIVITY", blockId: input.trigger.blockId, targetDate: "2026-12-03" }],
        };
        break;
      default:
        throw new Error("Unexpected response schema: " + response_format.json_schema.name);
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(result) } }] }));
  } catch (error) {
    console.error(error.message);
    response.writeHead(400).end();
  }
}).listen(3101, "127.0.0.1");
