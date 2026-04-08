export function buildAnthropicTextResponse({ model, text, stopReason = "end_turn" }) {
  const inputTokens = Math.max(1, Math.ceil((text?.length || 1) / 4));
  const outputTokens = Math.max(1, Math.ceil((text?.length || 1) / 4));

  return {
    id: `msg_${Date.now()}`,
    type: "message",
    role: "assistant",
    model,
    content: [
      {
        type: "text",
        text
      }
    ],
    stop_reason: stopReason,
    stop_sequence: null,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens
    }
  };
}

function sendSse(res, event, data) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

export function streamAnthropicMessage(res, message) {
  const usage = message?.usage || { input_tokens: 1, output_tokens: 0 };
  const contentBlocks = Array.isArray(message?.content) ? message.content : [];

  sendSse(res, "message_start", {
    type: "message_start",
    message: {
      id: message.id || `msg_${Date.now()}`,
      type: "message",
      role: message.role || "assistant",
      model: message.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: usage.input_tokens || 1,
        output_tokens: 0
      }
    }
  });

  contentBlocks.forEach((block, index) => {
    if (block?.type === "tool_use") {
      sendSse(res, "content_block_start", {
        type: "content_block_start",
        index,
        content_block: {
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: {}
        }
      });

      sendSse(res, "content_block_delta", {
        type: "content_block_delta",
        index,
        delta: {
          type: "input_json_delta",
          partial_json: JSON.stringify(block.input || {})
        }
      });

      sendSse(res, "content_block_stop", {
        type: "content_block_stop",
        index
      });
      return;
    }

    const text = block?.type === "text" ? (block.text || "") : JSON.stringify(block);
    sendSse(res, "content_block_start", {
      type: "content_block_start",
      index,
      content_block: {
        type: "text",
        text: ""
      }
    });

    const chunkSize = 120;
    for (let i = 0; i < text.length; i += chunkSize) {
      sendSse(res, "content_block_delta", {
        type: "content_block_delta",
        index,
        delta: {
          type: "text_delta",
          text: text.slice(i, i + chunkSize)
        }
      });
    }

    sendSse(res, "content_block_stop", {
      type: "content_block_stop",
      index
    });
  });

  sendSse(res, "message_delta", {
    type: "message_delta",
    delta: {
      stop_reason: message.stop_reason || "end_turn",
      stop_sequence: message.stop_sequence || null
    },
    usage: {
      output_tokens: usage.output_tokens || 0
    }
  });

  sendSse(res, "message_stop", {
    type: "message_stop"
  });

  res.end();
}
