export type StructuredLogLevel = "info" | "warn" | "error";

export interface StructuredLogEntry {
  readonly timestamp: string;
  readonly level: StructuredLogLevel;
  readonly event: string;
  readonly requestId?: string | undefined;
  readonly jobId?: string | undefined;
  readonly attemptId?: string | undefined;
  readonly quoteId?: string | undefined;
  readonly [key: string]: unknown;
}

const SECRET_KEY_RE = /\bS[A-Z2-7]{55}\b/g;
const SESSION_TOKEN_RE = /\bcl_sess_[A-Za-z0-9_-]{12,}\b/g;
const DB_URL_RE = /\bpostgres(?:ql)?:\/\/[^\s"']+/gi;
const SENSITIVE_KEY_RE = /(secret|token|signature|password|credential|database_url|xdr)/i;

export function redactSensitiveString(input: string): string {
  return input
    .replace(SECRET_KEY_RE, "[REDACTED_STELLAR_SECRET]")
    .replace(SESSION_TOKEN_RE, "[REDACTED_SESSION_TOKEN]")
    .replace(DB_URL_RE, "[REDACTED_DATABASE_URL]");
}

export function redactSensitiveValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSensitiveString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveValue(item));
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitiveValue(v);
      }
    }
    return out;
  }
  return value;
}

export interface StructuredLogger {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
}

export function createStructuredLogger(
  sink: (entry: StructuredLogEntry) => void = (entry) => {
    const line = JSON.stringify(entry);
    if (entry.level === "error") {
      console.error(line);
    } else if (entry.level === "warn") {
      console.warn(line);
    } else {
      console.info(line);
    }
  },
): StructuredLogger {
  function emit(level: StructuredLogLevel, event: string, fields?: Record<string, unknown>) {
    const sanitized = fields ? (redactSensitiveValue(fields) as Record<string, unknown>) : {};
    sink({
      timestamp: new Date().toISOString(),
      level,
      event,
      ...sanitized,
    });
  }

  return {
    info: (event, fields) => emit("info", event, fields),
    warn: (event, fields) => emit("warn", event, fields),
    error: (event, fields) => emit("error", event, fields),
  };
}
