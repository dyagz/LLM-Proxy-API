export class ZaiBrokerProvider {
  constructor(config) {
    this.config = config;
  }

  getStatus() {
    return {
      provider: this.config.provider,
      configured: Boolean(this.config.baseUrl && this.config.apiKey),
      baseUrl: this.config.baseUrl,
      model: this.config.model
    };
  }

  async sendMessages(body) {
    if (!this.config.baseUrl || !this.config.apiKey) {
      throw new Error("Broker provider is not configured.");
    }

    const response = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}/v1/messages`, {
      method: "POST",
      headers: {
        "x-api-key": this.config.apiKey,
        "anthropic-version": this.config.anthropicVersion,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        ...body,
        model: this.config.model,
        stream: false
      })
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Broker upstream failed (${response.status}): ${text}`);
    }

    return response.json();
  }
}
