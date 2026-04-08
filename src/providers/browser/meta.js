import path from "node:path";
import { chromium } from "playwright-core";

const DEFAULT_COMPOSER_SELECTORS = [
  'input[placeholder*="Ask Meta AI" i]',
  'input[type="text"]',
  "textarea",
  '[contenteditable="true"][role="textbox"]',
  '[contenteditable="true"]'
];

const DEFAULT_SEND_SELECTORS = [
  'button[type="submit"]',
  'button[aria-label*="Send" i]',
  'button[aria-label*="send" i]'
];

const DEFAULT_RESPONSE_SELECTORS = [
  '[data-message-author-role="assistant"]',
  '[data-testid*="assistant"]',
  "main article",
  'main [role="article"]'
];

const DEFAULT_STOP_SELECTORS = [
  'button[aria-label*="Stop" i]',
  'button[aria-label*="stop" i]'
];

function parseSelectorList(value, fallback) {
  if (!value || !value.trim()) {
    return fallback;
  }

  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function uniqueStrings(values) {
  return [...new Set(values.filter(Boolean))];
}

export class MetaBrowserProvider {
  constructor(config) {
    this.config = config;
    this.context = null;
    this.page = null;
    this.busy = false;
    this.mode = config.headless ? "headless" : "interactive";
    this.selectors = {
      composer: parseSelectorList(config.composerSelectors, DEFAULT_COMPOSER_SELECTORS),
      send: parseSelectorList(config.sendSelectors, DEFAULT_SEND_SELECTORS),
      response: parseSelectorList(config.responseSelectors, DEFAULT_RESPONSE_SELECTORS),
      stop: parseSelectorList(config.stopSelectors, DEFAULT_STOP_SELECTORS)
    };
  }

  async ensureContext({ interactive = false } = {}) {
    const desiredMode = interactive ? "interactive" : (this.config.headless ? "headless" : "interactive");
    if (this.context && this.mode === desiredMode) {
      return this.context;
    }

    if (this.context && this.mode !== desiredMode) {
      await this.close();
    }

    const userDataDir = path.resolve(this.config.userDataDir);
    const launchOptions = {
      headless: desiredMode === "headless",
      viewport: { width: 1440, height: 1024 }
    };

    if (this.config.executablePath) {
      launchOptions.executablePath = this.config.executablePath;
    }

    if (this.config.channel) {
      launchOptions.channel = this.config.channel;
    }

    this.context = await chromium.launchPersistentContext(userDataDir, launchOptions);

    this.context.setDefaultTimeout(this.config.timeoutMs);
    this.mode = desiredMode;
    return this.context;
  }

  async ensurePage({ interactive = false } = {}) {
    const context = await this.ensureContext({ interactive });
    const existing = context.pages()[0];
    this.page = existing || (await context.newPage());
    return this.page;
  }

  async openLoginSession() {
    const page = await this.ensurePage({ interactive: true });
    await page.goto(this.config.baseUrl, { waitUntil: "domcontentloaded" });
    return {
      url: page.url(),
      title: await page.title(),
      mode: this.mode
    };
  }

  async switchToHeadless() {
    this.config.headless = true;
    const page = await this.ensurePage({ interactive: false });
    return {
      ok: true,
      mode: this.mode,
      url: page.url()
    };
  }

  async switchToInteractive() {
    this.config.headless = false;
    return this.openLoginSession();
  }

  getStatus() {
    return {
      mode: this.mode,
      busy: this.busy,
      baseUrl: this.config.baseUrl,
      userDataDir: path.resolve(this.config.userDataDir)
    };
  }

  async inspectPage() {
    const page = await this.ensurePage({ interactive: true });
    await page.goto(this.config.baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4000);

    return page.evaluate((responseSelectors) => {
      const text = document.body?.innerText || "";
      const selectorHits = responseSelectors.map((selector) => ({
        selector,
        count: document.querySelectorAll(selector).length
      }));

      return {
        url: location.href,
        title: document.title,
        bodyPreview: text.slice(0, 4000),
        selectorHits
      };
    }, this.selectors.response);
  }

  async generateText(prompt) {
    if (this.busy) {
      throw new Error("The browser session is busy with another request.");
    }

    this.busy = true;
    try {
      const page = await this.ensurePage();
      await this.prepareFreshPage(page);
      const beforeTexts = await this.collectVisibleAssistantTexts(page);
      await this.fillComposer(page, prompt);
      await this.submitPrompt(page);
      const text = await this.waitForAssistantResponse(page, beforeTexts);
      return text.trim();
    } finally {
      this.busy = false;
    }
  }

  async prepareFreshPage(page) {
    await page.goto(this.config.baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4000);

    const composer = await this.findFirstVisible(page, this.selectors.composer, this.config.timeoutMs);
    if (!composer) {
      throw new Error("Could not find the browser provider prompt composer. Update selectors or log in again.");
    }
  }

  async findFirstVisible(page, selectors, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const selector of selectors) {
        const locator = page.locator(selector).first();
        try {
          if (await locator.isVisible()) {
            return locator;
          }
        } catch {
          // Keep polling.
        }
      }
      await page.waitForTimeout(250);
    }
    return null;
  }

  async fillComposer(page, prompt) {
    const composer = await this.findFirstVisible(page, this.selectors.composer, this.config.timeoutMs);
    if (!composer) {
      throw new Error("Composer not found.");
    }

    const tagName = await composer.evaluate((node) => node.tagName.toLowerCase());
    await composer.click();

    if (tagName === "textarea" || tagName === "input") {
      await composer.fill(prompt);
      return;
    }

    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.keyboard.insertText(prompt);
  }

  async submitPrompt(page) {
    const sendButton = await this.findFirstVisible(page, this.selectors.send, 5000);
    if (sendButton) {
      await sendButton.click();
      return;
    }

    await page.keyboard.press("Enter");
  }

  async collectVisibleAssistantTexts(page) {
    const selectorTexts = await page.evaluate((selectors) => {
      const values = [];
      for (const selector of selectors) {
        const nodes = document.querySelectorAll(selector);
        for (const node of nodes) {
          const text = node.textContent?.trim();
          if (text) {
            values.push(text);
          }
        }
      }
      return values;
    }, this.selectors.response);

    if (selectorTexts.length > 0) {
      return uniqueStrings(selectorTexts);
    }

    const mainText = await page.evaluate(() => document.querySelector("main")?.textContent?.trim() || "");
    return mainText ? [mainText] : [];
  }

  async isGenerating(page) {
    for (const selector of this.selectors.stop) {
      try {
        if (await page.locator(selector).first().isVisible()) {
          return true;
        }
      } catch {
        // Ignore transient locator issues.
      }
    }

    return false;
  }

  async waitForAssistantResponse(page, beforeTexts) {
    let lastCandidate = "";
    let stablePolls = 0;
    const deadline = Date.now() + this.config.timeoutMs;

    while (Date.now() < deadline) {
      await page.waitForTimeout(this.config.pollMs);
      const currentTexts = await this.collectVisibleAssistantTexts(page);
      let candidate = currentTexts.find((text) => !beforeTexts.includes(text)) || "";

      if (!candidate && currentTexts.length > 0 && beforeTexts.length > 0) {
        const latest = currentTexts[currentTexts.length - 1];
        if (latest !== beforeTexts[beforeTexts.length - 1]) {
          candidate = latest;
        }
      }

      if (candidate) {
        stablePolls = candidate === lastCandidate ? stablePolls + 1 : 1;
        lastCandidate = candidate;

        const generating = await this.isGenerating(page);
        if (!generating && stablePolls >= this.config.stablePolls) {
          return candidate;
        }
      }
    }

    throw new Error("Timed out waiting for the browser provider to finish responding.");
  }

  async close() {
    if (this.context) {
      await this.context.close();
      this.context = null;
      this.page = null;
    }
  }
}
