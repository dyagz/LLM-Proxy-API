import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import express from "express";
import { loadConfig } from "./config.js";
import { buildAnthropicTextResponse } from "./core/anthropicFormat.js";
import {
  extractTextFromMessage,
  hasToolResults,
  compileCompactionPrompt,
  compileTextOnlyPrompt,
  isLikelyCompactionRequest
} from "./core/promptAdapter.js";
import { registerAnthropicFrontend } from "./frontends/anthropic.js";
import { registerOpenAIFrontend } from "./frontends/openai.js";
import { MetaBrowserProvider } from "./providers/browser/meta.js";
import { ZaiBrokerProvider } from "./providers/broker/zai.js";

const config = loadConfig();

const browserProvider = new MetaBrowserProvider(config.browser);
const brokerProvider = new ZaiBrokerProvider(config.broker);

function listModels() {
  const models = [
    {
      id: config.primaryModelId,
      type: "model",
      display_name: config.primaryModelId,
      created_at: new Date().toISOString()
    }
  ];

  if (brokerProvider.getStatus().configured) {
    models.push({
      id: config.toolBrokerModelId,
      type: "model",
      display_name: config.toolBrokerModelId,
      created_at: new Date().toISOString()
    });
  }

  return models;
}

async function runLoginMode() {
  const browserTarget = config.browser.executablePath || config.browser.channel || "playwright default";
  console.log(`Using browser: ${browserTarget}`);
  console.log(`Profile dir: ${path.resolve(config.browser.userDataDir)}`);
  const session = await browserProvider.openLoginSession();
  console.log(`Opened ${session.title} at ${session.url}`);
  console.log("Log into the browser-backed provider in the opened browser window.");
  console.log("Leave the profile in place for the proxy server to reuse.");
  console.log("Press Ctrl+C here when you are done.");
}

async function runInspectMode() {
  const snapshot = await browserProvider.inspectPage();
  console.log(JSON.stringify(snapshot, null, 2));
}

function requireJson(req, res, next) {
  const jsonPaths = new Set(["/v1/messages", "/v1/chat/completions"]);
  if (req.method === "POST" && jsonPaths.has(req.path) && !req.is("application/json")) {
    res.status(415).json({ error: "Expected application/json" });
    return;
  }

  next();
}

async function generateBrowserText(body, options = {}) {
  const prompt = compileTextOnlyPrompt(body, options);
  return browserProvider.generateText(prompt);
}

async function generateCompactionText(body) {
  const prompt = compileCompactionPrompt(body);

  if (brokerProvider.getStatus().configured) {
    const summaryBody = {
      model: config.broker.model,
      max_tokens: Math.min(Number(body?.max_tokens ?? 1200) || 1200, 1200),
      system: "Return only a dense continuation summary for the next assistant.",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: prompt
            }
          ]
        }
      ]
    };

    const brokerMessage = await brokerProvider.sendMessages(summaryBody);
    const summary = extractTextFromMessage(brokerMessage).trim();
    if (summary) {
      return summary;
    }
  }

  return browserProvider.generateText(prompt);
}

async function dispatch(requestedModel, body) {
  const modelId = requestedModel || config.primaryModelId;
  const isCompaction = isLikelyCompactionRequest(body);

  if (isCompaction) {
    const text = await generateCompactionText(body);
    return buildAnthropicTextResponse({ model: modelId, text });
  }

  if (modelId === config.toolBrokerModelId) {
    const brokerMessage = await brokerProvider.sendMessages(body);

    if (brokerMessage.stop_reason === "tool_use") {
      return {
        ...brokerMessage,
        model: config.toolBrokerModelId
      };
    }

    const brokerText = extractTextFromMessage(brokerMessage);
    if (hasToolResults(body) && config.policy.finalSynthesisMode === "browser" && brokerText) {
      const text = await generateBrowserText(body, { assistantDraft: brokerText });
      return buildAnthropicTextResponse({ model: config.toolBrokerModelId, text });
    }

    return {
      ...brokerMessage,
      model: config.toolBrokerModelId
    };
  }

  const text = await generateBrowserText(body);
  return buildAnthropicTextResponse({ model: config.primaryModelId, text });
}

async function runServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use((error, _req, res, next) => {
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "Malformed JSON request body."
        }
      });
      return;
    }

    next(error);
  });
  app.use(requireJson);

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      browserProvider: config.browser.provider,
      brokerProvider: config.broker.provider,
      browserBaseUrl: config.browser.baseUrl,
      profileDir: path.resolve(config.browser.userDataDir),
      profileExists: fs.existsSync(path.resolve(config.browser.userDataDir)),
      mode: browserProvider.getStatus().mode,
      models: listModels().map((item) => item.id),
      brokerConfigured: brokerProvider.getStatus().configured
    });
  });

  app.get("/v1/models", (_req, res) => {
    res.json({ data: listModels() });
  });

  registerAnthropicFrontend(app, { dispatch });
  registerOpenAIFrontend(app, { dispatch });

  app.post("/admin/login", async (_req, res) => {
    try {
      const session = await browserProvider.switchToInteractive();
      res.json({ ok: true, ...session });
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  app.get("/admin/status", (_req, res) => {
    res.json({
      ok: true,
      browser: browserProvider.getStatus(),
      broker: brokerProvider.getStatus(),
      models: listModels().map((item) => item.id)
    });
  });

  app.post("/admin/headless", async (_req, res) => {
    try {
      const session = await browserProvider.switchToHeadless();
      res.json(session);
    } catch (error) {
      res.status(500).json({
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  });

  const server = app.listen(config.port, () => {
    console.log(`BYOK proxy listening on http://localhost:${config.port}`);
    console.log(`Primary model id: ${config.primaryModelId}`);
    if (brokerProvider.getStatus().configured) {
      console.log(`Broker model id: ${config.toolBrokerModelId}`);
    }
  });

  async function shutdown() {
    server.close();
    await browserProvider.close();
    process.exit(0);
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const args = new Set(process.argv.slice(2));

try {
  if (args.has("--login")) {
    await runLoginMode();
  } else if (args.has("--inspect")) {
    await runInspectMode();
    await browserProvider.close();
  } else {
    await runServer();
  }
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  await browserProvider.close();
  process.exit(1);
}
