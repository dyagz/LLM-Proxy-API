function toText(parts) {
  if (parts == null) {
    return "";
  }

  if (typeof parts === "string") {
    return parts;
  }

  if (Array.isArray(parts)) {
    return parts
      .map((part) => {
        if (typeof part === "string") {
          return part;
        }
        if (part?.type === "text" && typeof part.text === "string") {
          return part.text;
        }
        if (part?.type === "input_text" && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }

  return "";
}

function parseArguments(raw) {
  if (!raw || typeof raw !== "string") {
    return {};
  }

  try {
    return JSON.parse(raw);
  } catch {
    return { _raw_arguments: raw };
  }
}

export function normalizeOpenAIChatRequest(body) {
  const sourceMessages = Array.isArray(body?.messages) ? body.messages : [];
  const systemParts = [];
  const messages = [];

  for (const message of sourceMessages) {
    if (message.role === "system") {
      const text = toText(message.content);
      if (text) {
        systemParts.push(text);
      }
      continue;
    }

    if (message.role === "assistant") {
      const content = [];
      const text = toText(message.content);
      if (text) {
        content.push({ type: "text", text });
      }

      if (Array.isArray(message.tool_calls)) {
        for (const toolCall of message.tool_calls) {
          if (toolCall?.type !== "function") {
            continue;
          }

          content.push({
            type: "tool_use",
            id: toolCall.id,
            name: toolCall.function?.name || "unknown_tool",
            input: parseArguments(toolCall.function?.arguments)
          });
        }
      }

      if (content.length > 0) {
        messages.push({ role: "assistant", content });
      }
      continue;
    }

    if (message.role === "tool") {
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: message.tool_call_id,
            content: toText(message.content)
          }
        ]
      });
      continue;
    }

    messages.push({
      role: message.role === "assistant" ? "assistant" : "user",
      content: [{ type: "text", text: toText(message.content) }]
    });
  }

  const tools = Array.isArray(body?.tools)
    ? body.tools
        .filter((tool) => tool?.type === "function" && tool.function?.name)
        .map((tool) => ({
          name: tool.function.name,
          description: tool.function.description || "",
          input_schema: tool.function.parameters || { type: "object", properties: {} }
        }))
    : [];

  return {
    model: body?.model,
    max_tokens: body?.max_completion_tokens ?? body?.max_tokens ?? 1024,
    system: systemParts.join("\n\n"),
    messages,
    tools,
    stream: Boolean(body?.stream)
  };
}

function contentText(message) {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  const text = blocks
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
  return text || null;
}

function toolCalls(message) {
  const blocks = Array.isArray(message?.content) ? message.content : [];
  return blocks
    .filter((block) => block?.type === "tool_use")
    .map((block) => ({
      id: block.id,
      type: "function",
      function: {
        name: block.name,
        arguments: JSON.stringify(block.input || {})
      }
    }));
}

export function formatOpenAIChatCompletion(message, requestedModel) {
  const calls = toolCalls(message);
  const finishReason = calls.length > 0 ? "tool_calls" : "stop";

  return {
    id: `chatcmpl_${Date.now()}`,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: requestedModel,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: contentText(message),
          ...(calls.length > 0 ? { tool_calls: calls } : {})
        },
        finish_reason: finishReason
      }
    ],
    usage: {
      prompt_tokens: message?.usage?.input_tokens || 0,
      completion_tokens: message?.usage?.output_tokens || 0,
      total_tokens: (message?.usage?.input_tokens || 0) + (message?.usage?.output_tokens || 0)
    }
  };
}

function writeChunk(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function streamOpenAIChatCompletion(res, message, requestedModel) {
  const id = `chatcmpl_${Date.now()}`;
  const created = Math.floor(Date.now() / 1000);
  const calls = toolCalls(message);
  const text = contentText(message) || "";

  writeChunk(res, {
    id,
    object: "chat.completion.chunk",
    created,
    model: requestedModel,
    choices: [
      {
        index: 0,
        delta: { role: "assistant" },
        finish_reason: null
      }
    ]
  });

  if (text) {
    const chunkSize = 120;
    for (let i = 0; i < text.length; i += chunkSize) {
      writeChunk(res, {
        id,
        object: "chat.completion.chunk",
        created,
        model: requestedModel,
        choices: [
          {
            index: 0,
            delta: { content: text.slice(i, i + chunkSize) },
            finish_reason: null
          }
        ]
      });
    }
  }

  calls.forEach((call, index) => {
    writeChunk(res, {
      id,
      object: "chat.completion.chunk",
      created,
      model: requestedModel,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index,
                id: call.id,
                type: "function",
                function: {
                  name: call.function.name,
                  arguments: call.function.arguments
                }
              }
            ]
          },
          finish_reason: null
        }
      ]
    });
  });

  writeChunk(res, {
    id,
    object: "chat.completion.chunk",
    created,
    model: requestedModel,
    choices: [
      {
        index: 0,
        delta: {},
        finish_reason: calls.length > 0 ? "tool_calls" : "stop"
      }
    ]
  });

  res.write("data: [DONE]\n\n");
  res.end();
}
