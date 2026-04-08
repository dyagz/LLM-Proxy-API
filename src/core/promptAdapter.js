function safeJson(value) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function summarizeSchema(schema) {
  if (!schema || typeof schema !== "object") {
    return "";
  }

  const properties = schema.properties && typeof schema.properties === "object"
    ? Object.keys(schema.properties)
    : [];
  const required = Array.isArray(schema.required) ? schema.required : [];

  const lines = [];
  if (properties.length > 0) {
    lines.push(`Fields: ${properties.join(", ")}`);
  }
  if (required.length > 0) {
    lines.push(`Required: ${required.join(", ")}`);
  }

  return lines.join(" | ");
}

function renderBlock(block) {
  if (!block) {
    return "";
  }

  if (typeof block === "string") {
    return block;
  }

  switch (block.type) {
    case "text":
      return typeof block.text === "string" ? block.text : "";
    case "tool_use":
      return [
        "[Assistant tool request]",
        `Tool: ${block.name || "unknown"}`,
        `Input: ${safeJson(block.input || {})}`
      ].join("\n");
    case "tool_result": {
      const content = normalizeMessageContent(block.content);
      return [
        `[Tool result${block.tool_use_id ? ` for ${block.tool_use_id}` : ""}]`,
        content || safeJson(block.content ?? "")
      ].join("\n");
    }
    case "image":
      return "[Image omitted in browser adapter]";
    case "document":
      return "[Document omitted in browser adapter]";
    default:
      return block.text || safeJson(block);
  }
}

function normalizeSystem(system) {
  if (!system) {
    return "";
  }

  if (typeof system === "string") {
    return system.trim();
  }

  if (Array.isArray(system)) {
    return system.map(renderBlock).filter(Boolean).join("\n").trim();
  }

  return "";
}

function normalizeMessageContent(content) {
  if (typeof content === "string") {
    return content.trim();
  }

  if (!Array.isArray(content)) {
    return "";
  }

  return content.map(renderBlock).filter(Boolean).join("\n").trim();
}

function summarizeTools(tools) {
  if (!Array.isArray(tools) || tools.length === 0) {
    return "";
  }

  return tools.map((tool) => {
    const parts = [`- ${tool.name || "unnamed-tool"}`];
    if (tool.description) {
      parts.push(`Description: ${tool.description}`);
    }
    const schemaSummary = summarizeSchema(tool.input_schema);
    if (schemaSummary) {
      parts.push(schemaSummary);
    }
    return parts.join("\n");
  }).join("\n\n");
}

export function hasToolResults(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  return messages.some((message) =>
    Array.isArray(message?.content) &&
    message.content.some((block) => block?.type === "tool_result")
  );
}

function collectBodyText(body, { sanitize = false } = {}) {
  const parts = [];
  const system = normalizeSystem(body?.system);
  if (system) {
    parts.push(system);
  }

  const messages = Array.isArray(body?.messages) ? body.messages : [];
  for (const message of messages) {
    const text = normalizeMessageContent(message?.content);
    if (!text) {
      continue;
    }
    parts.push(sanitize ? stripTranscriptNoise(text) : text);
  }

  return parts.filter(Boolean).join("\n\n").trim();
}

function stripTranscriptNoise(text) {
  if (!text) {
    return "";
  }

  let cleaned = String(text);
  cleaned = cleaned.replace(/Adapter note:\n[\s\S]*?Conversation transcript:\n/gi, "");
  cleaned = cleaned.replace(/\n?Write only the next assistant reply(?: in plain text)?\.?/gi, "");
  cleaned = cleaned.replace(/TodaySomething went wrong\. Please try again\.[\s\S]*?Ask Meta AI\.\.\.Instant/gi, "");
  cleaned = cleaned.replace(/\n{3,}/g, "\n\n");
  return cleaned.trim();
}

export function isLikelyCompactionRequest(body) {
  const text = collectBodyText(body).toLowerCase();
  if (!text) {
    return false;
  }

  const hasCompactionTerms = /(compaction|compact(?: the)? conversation|compress(?: the)? conversation|context limit|context window|rollover summary)/.test(text);
  const hasSummaryTerms = /(summary|summarize|handoff)/.test(text);
  const hasContinuationTerms = /(continue(?: the)? conversation|continuation|future assistant|next assistant|resume from this summary)/.test(text);
  const hasConversationTerms = /(conversation|session|context)/.test(text);
  const outputBudget = Number(body?.max_tokens ?? body?.max_output_tokens ?? 0);
  const hasLowSummaryBudget = Number.isFinite(outputBudget) && outputBudget > 0 && outputBudget <= 1200;

  return hasCompactionTerms || (hasSummaryTerms && hasContinuationTerms && hasConversationTerms) || (hasSummaryTerms && hasConversationTerms && hasLowSummaryBudget);
}

export function compileCompactionPrompt(body) {
  const system = normalizeSystem(body?.system);
  const toolsSummary = summarizeTools(body?.tools);
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const transcript = [];

  transcript.push("You are creating a continuation summary for a long-running software engineering conversation.");
  transcript.push("Write a compact but information-dense handoff summary for the next assistant.");
  transcript.push("Requirements:");
  transcript.push("- Do not write placeholders such as 'Continuing.' or generic filler.");
  transcript.push("- Preserve the user's current request, intended outcome, constraints, and important decisions.");
  transcript.push("- Include concrete details that matter: file paths, commands, model/provider behavior, errors, blockers, and what has already been verified.");
  transcript.push("- Separate completed work from remaining work.");
  transcript.push("- End with the next actions the assistant should take.");
  transcript.push("");

  if (system) {
    transcript.push("System instructions in effect:");
    transcript.push(system);
    transcript.push("");
  }

  if (toolsSummary) {
    transcript.push("Tools made available by the client:");
    transcript.push(toolsSummary);
    transcript.push("");
  }

  transcript.push("Conversation transcript:");
  for (const message of messages) {
    const role = message?.role === "assistant" ? "Assistant" : "User";
    const text = stripTranscriptNoise(normalizeMessageContent(message?.content));
    if (!text) {
      continue;
    }

    transcript.push(`${role}:`);
    transcript.push(text);
    transcript.push("");
  }

  transcript.push("Write only the continuation summary.");
  return transcript.join("\n").trim();
}

export function compileTextOnlyPrompt(body, options = {}) {
  const system = normalizeSystem(body.system);
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const toolsSummary = summarizeTools(body.tools);
  const transcript = [];
  const assistantDraft = options.assistantDraft?.trim();

  transcript.push("Adapter note:");
  transcript.push("You are replying through a text-only compatibility adapter.");
  transcript.push("External tool calling is unavailable in this environment.");
  transcript.push("If tool definitions or tool results appear below, use them only as context.");
  transcript.push("Do not emit tool calls, XML tool tags, or structured function-call payloads.");
  transcript.push("Reply in normal natural language only.");
  transcript.push("");

  if (system) {
    transcript.push("System instructions:");
    transcript.push(system);
    transcript.push("");
  }

  if (toolsSummary) {
    transcript.push("Available tools described by the client (context only, not callable here):");
    transcript.push(toolsSummary);
    transcript.push("");
  }

  transcript.push("Conversation transcript:");

  for (const message of messages) {
    const role = message?.role === "assistant" ? "Assistant" : "User";
    const text = normalizeMessageContent(message?.content);
    if (!text) {
      continue;
    }

    transcript.push(`${role}:`);
    transcript.push(text);
    transcript.push("");
  }

  if (assistantDraft) {
    transcript.push("Tool-capable broker draft answer:");
    transcript.push(assistantDraft);
    transcript.push("");
    transcript.push("Use the draft and tool results above to write the final assistant answer.");
  }

  transcript.push("Write only the next assistant reply in plain text.");
  return transcript.join("\n").trim();
}

export function extractTextFromMessage(message) {
  if (!Array.isArray(message?.content)) {
    return "";
  }

  return message.content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}
