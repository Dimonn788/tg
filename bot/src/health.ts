import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

export interface HealthStatus {
  polling: boolean;
  mode?: "polling" | "webhook";
  webhookReady?: boolean;
}

export interface HealthServer {
  readonly host: string;
  readonly port: number;
  close(): Promise<void>;
}

export interface HealthServerOptions {
  port: number;
  host?: string;
  getStatus?: () => HealthStatus;
  /**
   * Optional handler for non-health requests (for example the Telegram webhook).
   * Return true when the request was handled; return false to get the default 404.
   */
  onRequest?: (request: IncomingMessage, response: ServerResponse) => boolean | Promise<boolean>;
}

/**
 * Layero (and any container platform) requires the app to answer GET / on $PORT.
 * The health routes are independent of Telegram: they answer 200 even while the bot
 * waits for the PostgreSQL leader lock or sleeps on Layero Free before a Telegram request.
 */
export async function startHealthServer(options: HealthServerOptions): Promise<HealthServer> {
  const host = options.host ?? "0.0.0.0";
  const startedAt = Date.now();

  const server = http.createServer((request, response) => {
    void (async () => {
      try {
        let pathname: string;
        try {
          pathname = new URL(request.url ?? "/", "http://localhost").pathname;
        } catch {
          pathname = "/";
        }

        const isHealthRoute = pathname === "/" || pathname === "/health" || pathname === "/healthz";
        if ((request.method === "GET" || request.method === "HEAD") && isHealthRoute) {
          const status = options.getStatus?.() ?? { polling: false };
          const body = JSON.stringify({
            ok: true,
            service: "horiz4nsmp-bot",
            ...status,
            uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          });
          response.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          });
          response.end(request.method === "HEAD" ? undefined : body);
          return;
        }

        if (options.onRequest && (await options.onRequest(request, response))) {
          return;
        }

        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not found");
      } catch {
        if (response.headersSent) {
          if (!response.writableEnded) response.end();
          return;
        }
        response.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        response.end(JSON.stringify({ ok: false, error: "internal_error" }));
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(options.port, host);
  });

  const address = server.address();
  const actualPort = address && typeof address === "object" ? address.port : options.port;

  return {
    host,
    port: actualPort,
    async close() {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
