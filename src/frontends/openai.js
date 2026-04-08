import {
  formatOpenAIChatCompletion,
  normalizeOpenAIChatRequest,
  streamOpenAIChatCompletion
} from "../core/openaiFormat.js";

function formatOpenAIError(error) {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("busy with another request")) {
    return {
      status: 503,
      body: {
        error: {
          message,
          type: "server_overloaded"
        }
      }
    };
  }

  return {
    status: 500,
    body: {
      error: {
        message,
        type: "server_error"
      }
    }
  };
}

export function registerOpenAIFrontend(app, { dispatch }) {
  app.post("/v1/chat/completions", async (req, res) => {
    try {
      const normalized = normalizeOpenAIChatRequest(req.body);
      const message = await dispatch(req.body?.model, normalized);

      if (req.body?.stream) {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        streamOpenAIChatCompletion(res, message, req.body?.model || normalized.model);
        return;
      }

      res.json(formatOpenAIChatCompletion(message, req.body?.model || normalized.model));
    } catch (error) {
      const formatted = formatOpenAIError(error);
      res.status(formatted.status).json(formatted.body);
    }
  });
}
