
interface DedupeRequest {
  fingerprint: string;
  ttlSeconds: number;
}

interface DedupeResponse {
  reserved: boolean;
  reason: string;
}

export class SignalDedupe {
  private state: DurableObjectState;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== "POST") {
      return Response.json(
        { error: "METHOD NOT ALLOWED" },
        { status: 405 }
      );
    }

    let body: DedupeRequest;

    try {
      body = await request.json() as DedupeRequest;
    } catch {
      return Response.json(
        { error: "INVALID JSON" },
        { status: 400 }
      );
    }

    if (
      typeof body.fingerprint !== "string" ||
      body.fingerprint.length < 5 ||
      body.fingerprint.length > 500 ||
      !Number.isInteger(body.ttlSeconds) ||
      body.ttlSeconds < 60 ||
      body.ttlSeconds > 86400
    ) {
      return Response.json(
        { error: "INVALID DEDUPE REQUEST" },
        { status: 400 }
      );
    }

    const result = await this.state.storage.transaction(
      async transaction => {
        const key = `signal:${body.fingerprint}`;
        const existing = await transaction.get<number>(key);
        const now = Date.now();

        if (existing && existing > now) {
          return false;
        }

        await transaction.put(
          key,
          now + body.ttlSeconds * 1000
        );

        return true;
      }
    );

    const response: DedupeResponse = {
      reserved: result,
      reason: result
        ? "SIGNAL RESERVED"
        : "DUPLICATE SIGNAL BLOCKED"
    };

    return Response.json(response);
  }
}
