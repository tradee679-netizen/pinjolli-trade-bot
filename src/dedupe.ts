
interface DedupeRequest {
  fingerprint: string;
  ttlSeconds?: number;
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

    const url = new URL(request.url);
    const action = url.pathname;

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
      body.fingerprint.length > 500
    ) {
      return Response.json(
        { error: "INVALID FINGERPRINT" },
        { status: 400 }
      );
    }

    const key = `signal:${body.fingerprint}`;

    if (action === "/release") {
      const released = await this.state.storage.transaction(
        async transaction => {
          const existing = await transaction.get<number>(key);

          if (existing === undefined) {
            return false;
          }

          await transaction.delete(key);
          return true;
        }
      );

      return Response.json({
        released,
        reason: released
          ? "SIGNAL RESERVATION RELEASED"
          : "NO RESERVATION FOUND"
      });
    }

    if (action !== "/reserve") {
      return Response.json(
        { error: "UNKNOWN ACTION" },
        { status: 404 }
      );
    }

    const ttlSeconds = body.ttlSeconds;

    if (
      !Number.isInteger(ttlSeconds) ||
      (ttlSeconds as number) < 60 ||
      (ttlSeconds as number) > 86400
    ) {
      return Response.json(
        { error: "INVALID TTL" },
        { status: 400 }
      );
    }

    const result = await this.state.storage.transaction(
      async transaction => {
        const existing = await transaction.get<number>(key);
        const now = Date.now();

        if (existing && existing > now) {
          return false;
        }

        await transaction.put(
          key,
          now + (ttlSeconds as number) * 1000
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
