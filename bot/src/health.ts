import http from "node:http";

export interface HealthStatus {
  polling: boolean;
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
}

/**
 * Layero (and any container platform) requires the app to answer GET / on $PORT.
 * This endpoint is independent of Telegram polling and works even while the bot is
 * waiting for the leader lock during a deploy.
 */
export async function startHealthServer(options: HealthServerOptions): Promise<HealthServer> {
  const host = options.host ?? "0.0.0.0";
  const startedAt = Date.now();

  const server = http.createServer((request, response) => {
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
        polling: status.polling,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      });
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : body);
      return;
    }

    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found");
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
