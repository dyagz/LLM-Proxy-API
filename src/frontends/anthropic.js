import { streamAnthropicMessage } from "../core/anthropicFormat.js";

function hasNonEmptyTextContent(message) {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  return blocks.some((block) => block?.type === "text" && typeof block.text === "string" && block.text.trim());
}

function buildFallbackText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  const toolNames = blocks
    .filter((block) => block?.type === "tool_use" && typeof block.name === "string" && block.name.trim())
    .map((block) => block.name.trim());

  if (toolNames.length === 1) {
    return `Using tool: ${toolNames[0]}.`;
  }

  if (toolNames.length > 1) {
    return "Using available tools.";
  }

  if (message?.stop_reason === "tool_use") {
    return "Using available tools.";
  }

  return "Continuing.";
}

function ensureAnthropicTextContent(message) {
  if (hasNonEmptyTextContent(message)) {
    return message;
  }

  const content = Array.isArray(message?.content) ? message.content : [];
  return {
    ...message,
    content: [
      {
        type: "text",
        text: buildFallbackText(message)
      },
      ...content
    ]
  };
}

function formatAnthropicError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("busy with another request")) {
    return {
      status: 503,
      body: {
        type: "error",
        error: {
          type: "overloaded_error",
          message
        }
      }
    };
  }

  return {
    status: 500,
    body: {
      type: "error",
      error: {
        type: "api_error",
        message
      }
    }
  };
}

export function registerAnthropicFrontend(app, { dispatch }) {
  app.post("/v1/messages", async (req, res) => {
    try {
      const message = ensureAnthropicTextContent(await dispatch(req.body?.model, req.body));

      if (req.body?.stream) {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        streamAnthropicMessage(res, message);
        return;
      }

      res.json(message);
    } catch (error) {
      const formatted = formatAnthropicError(error);
      res.status(formatted.status).json(formatted.body);
    }
  });
}
