export function logTwilioError(operation: string, error: unknown): void {
  const response = typeof error === "object" && error !== null
    ? (error as { code?: unknown; status?: unknown })
    : {};
  const code = typeof response.code === "number" &&
    Number.isInteger(response.code) && response.code >= 1000 && response.code <= 999999
    ? response.code
    : undefined;
  const status = typeof response.status === "number" &&
    Number.isInteger(response.status) && response.status >= 100 && response.status <= 599
    ? response.status
    : undefined;

  console.error(`[${operation}] Twilio request failed`, { code, status });
}
