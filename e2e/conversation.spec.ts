/*
 * Copyright (C) 2026 TomTom Navigation B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { runAgent } from "../evals/harness/mcp-agent";
import { MODELS } from "../evals/harness/model";
import { openStdioSession, type StdioSession } from "../evals/harness/stdio-session";
import { TARGET } from "../evals/harness/target";
import { APPS_CLIENT } from "../src/clientApps";
import { expectMapDrawn, openHost, runTool, WEBGL_LAUNCH_OPTIONS } from "./fixtures/host";

interface Conversation {
  prompt: string;
  expectedTool: string;
}

const HOST_PROFILES = ["chatgpt", "claude"];

const CONVERSATIONS: Conversation[] = [
  { prompt: "Where is the Rijksmuseum in Amsterdam? Show it on a map.", expectedTool: "tomtom-locate-place" },
  { prompt: "Plan a drive from Amsterdam to Utrecht and show me the route.", expectedTool: "tomtom-plan-route" },
  { prompt: "How bad is the traffic in Amsterdam right now?", expectedTool: "tomtom-get-traffic" },
  { prompt: "Find a few coffee shops near Amsterdam Centraal.", expectedTool: "tomtom-discover-places" },
];

const model = MODELS[0];

test.use({ launchOptions: WEBGL_LAUNCH_OPTIONS });
test.skip(!process.env.TOMTOM_API_KEY, "TOMTOM_API_KEY not set");
test.skip(!model, "no model credentials set; see evals/README.md");

let session: StdioSession;
test.beforeAll(async () => {
  session = await openStdioSession(TARGET, APPS_CLIENT);
});
test.afterAll(() => session?.close());

for (const conversation of CONVERSATIONS) {
  test(`"${conversation.prompt}" is answered with ${conversation.expectedTool} and its map renders`, async ({
    page,
  }, testInfo) => {
    const run = await test.step(`${model.id} picks and calls the tools`, () =>
      runAgent({
        model: model.model,
        messages: [{ role: "user", content: conversation.prompt }],
        mode: "stdio",
        session,
      })
    );
    const trace = testInfo.outputPath("conversation.json");
    writeFileSync(trace, JSON.stringify({ model: model.id, toolCalls: run.toolCalls, answer: run.outcome }, null, 2));
    await testInfo.attach("conversation.json", { path: trace, contentType: "application/json" });

    const called = run.toolCalls.map((made) => made.name);
    const call = run.toolCalls.find((made) => made.name === conversation.expectedTool && !made.isError);
    expect(call, `tools called: ${called.join(", ") || "none"}`).toBeDefined();
    if (!call) return;
    const input = call.input as Record<string, unknown>;

    for (const profile of HOST_PROFILES) {
      await test.step(`the ${profile} host renders the map for ${JSON.stringify(input)}`, async () => {
        await openHost(page, profile);
        const app = await runTool(page, call.name, input);
        await expectMapDrawn(app);
        const screenshot = testInfo.outputPath(`${profile}.png`);
        await page.getByTestId("app-iframe").screenshot({ path: screenshot });
        await testInfo.attach(`${profile}.png`, { path: screenshot, contentType: "image/png" });
      });
    }
  });
}
