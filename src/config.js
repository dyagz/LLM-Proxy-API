import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

dotenv.config();

function pickEnv(...keys) {
  for (const key of keys) {
    const value = process.env[key];
    if (value !== undefined && value !== "") {
      return value;
    }
  }
  return undefined;
}

function envBool(defaultValue, ...keys) {
  const value = pickEnv(...keys);
  if (value === undefined) {
    return defaultValue;
  }
  return String(value).toLowerCase() === "true";
}

function envNumber(defaultValue, ...keys) {
  const value = pickEnv(...keys);
  if (value === undefined) {
    return defaultValue;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

function loadFactoryBrokerDefaults() {
  const fromFactory = envBool(false, "BROKER_FROM_FACTORY", "GLM_BROKER_FROM_FACTORY");
  if (!fromFactory) {
    return null;
  }

  try {
    const defaultSettingsPath = path.join(process.env.USERPROFILE || "", ".factory", "settings.json");
    const settingsPath = pickEnv("FACTORY_SETTINGS_PATH", "GLM_BROKER_FACTORY_SETTINGS_PATH") || defaultSettingsPath;
    if (!fs.existsSync(settingsPath)) {
      return null;
    }

    const settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    const modelId = pickEnv("FACTORY_BROKER_MODEL_ID") || "custom:glm-5-anthropic";
    const broker = Array.isArray(settings.customModels)
      ? settings.customModels.find((entry) => entry.id === modelId)
      : null;

    if (!broker) {
      return null;
    }

    return {
      baseUrl: broker.baseUrl,
      apiKey: broker.apiKey,
      model: broker.model
    };
  } catch {
    return null;
  }
}

export function loadConfig() {
  const factoryBroker = loadFactoryBrokerDefaults();

  return {
    port: envNumber(8327, "PORT"),
    primaryModelId: pickEnv("PRIMARY_MODEL_ID", "META_AI_MODEL") || "meta-ai-proxy",
    toolBrokerModelId: pickEnv("TOOL_BROKER_MODEL_ID", "META_AI_TOOL_BROKER_MODEL", "BROWSER_TOOLS_MODEL_ID") || "meta-ai-tools-proxy",
    browser: {
      provider: pickEnv("BROWSER_PROVIDER") || "meta",
      baseUrl: pickEnv("BROWSER_BASE_URL", "META_AI_BASE_URL") || "https://www.meta.ai/",
      executablePath: pickEnv("BROWSER_EXECUTABLE_PATH", "META_AI_BROWSER_PATH") || "",
      channel: pickEnv("BROWSER_CHANNEL", "META_AI_BROWSER_CHANNEL") || "",
      userDataDir: pickEnv("BROWSER_USER_DATA_DIR", "META_AI_USER_DATA_DIR") || "./.local/browser-profile",
      headless: envBool(true, "BROWSER_HEADLESS", "META_AI_HEADLESS"),
      timeoutMs: envNumber(180000, "BROWSER_TIMEOUT_MS", "META_AI_TIMEOUT_MS"),
      pollMs: envNumber(1200, "BROWSER_POLL_MS", "META_AI_POLL_MS"),
      stablePolls: envNumber(3, "BROWSER_STABLE_POLLS", "META_AI_STABLE_POLLS"),
      composerSelectors: pickEnv("BROWSER_COMPOSER_SELECTORS", "META_AI_COMPOSER_SELECTORS") || "",
      sendSelectors: pickEnv("BROWSER_SEND_SELECTORS", "META_AI_SEND_SELECTORS") || "",
      responseSelectors: pickEnv("BROWSER_RESPONSE_SELECTORS", "META_AI_RESPONSE_SELECTORS") || "",
      stopSelectors: pickEnv("BROWSER_STOP_SELECTORS", "META_AI_STOP_SELECTORS") || ""
    },
    broker: {
      provider: pickEnv("BROKER_PROVIDER") || "zai",
      baseUrl: pickEnv("BROKER_BASE_URL", "GLM_BROKER_BASE_URL") || factoryBroker?.baseUrl || "",
      apiKey: pickEnv("BROKER_API_KEY", "GLM_BROKER_API_KEY") || factoryBroker?.apiKey || "",
      model: pickEnv("BROKER_MODEL", "GLM_BROKER_MODEL") || factoryBroker?.model || "GLM-5",
      anthropicVersion: pickEnv("BROKER_ANTHROPIC_VERSION", "GLM_BROKER_ANTHROPIC_VERSION") || "2023-06-01"
    },
    policy: {
      finalSynthesisMode: pickEnv("FINAL_SYNTHESIS_MODE", "BROKER_FINAL_SYNTHESIS_MODE") || "browser"
    }
  };
}
