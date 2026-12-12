export class ProviderError extends Error {
  readonly providerId?: string;

  constructor(message: string, providerId?: string) {
    super(message);
    this.name = "ProviderError";
    this.providerId = providerId;
  }
}

export class UnknownProviderError extends ProviderError {
  readonly availableProviders: readonly string[];

  constructor(providerId: string, availableProviders: readonly string[]) {
    super(
      `Unknown provider "${providerId}". Available providers: ${availableProviders.join(", ")}`,
      providerId,
    );
    this.name = "UnknownProviderError";
    this.availableProviders = availableProviders;
  }
}

export class MissingApiKeyError extends ProviderError {
  readonly envVars: readonly string[];

  constructor(providerId: string, envVars: readonly string[] = []) {
    const envHint =
      envVars.length > 0
        ? ` Set ${envVars.join(" or ")} in your environment`
        : " Provide an API key";
    super(
      `Missing API key for provider "${providerId}".${envHint}, or save it in ~/.fujincode/providers.json.`,
      providerId,
    );
    this.name = "MissingApiKeyError";
    this.envVars = envVars;
  }
}

export class InvalidProviderConfigError extends ProviderError {
  constructor(message: string, providerId?: string) {
    super(message, providerId);
    this.name = "InvalidProviderConfigError";
  }
}
