/**
 * The subset of the Express API the market-data engine uses, on top of web Request/Response,
 * so its handlers run unchanged inside a server route.
 */
type Query = Record<string, string | undefined>;
type CloseListener = () => void;

export interface EngineRequest {
  method: string;
  path: string;
  query: Query;
  body: any;
  ip: string;
  headers: Record<string, string>;
  socket: { remoteAddress: string };
  on(event: string, listener: CloseListener): void;
}

const encoder = new TextEncoder();

export class EngineResponse {
  headersSent = false;
  readonly ready: Promise<Response>;
  private resolveReady!: (response: Response) => void;
  private statusCode = 200;
  private readonly headers = new Headers();
  private readonly closeListeners: CloseListener[] = [];
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private closed = false;

  constructor() {
    this.ready = new Promise((resolve) => {
      this.resolveReady = resolve;
    });
  }

  status(code: number): this {
    this.statusCode = code;
    return this;
  }

  setHeader(name: string, value: string | number): this {
    this.headers.set(name, String(value));
    return this;
  }

  json(body: unknown): void {
    if (!this.headers.has('Content-Type')) this.headers.set('Content-Type', 'application/json');
    this.finish(JSON.stringify(body));
  }

  send(body: BodyInit | Buffer): void {
    this.finish(body as BodyInit);
  }

  flushHeaders(): void {
    this.openStream();
  }

  write(chunk: string | Uint8Array): boolean {
    this.openStream();
    if (this.closed || !this.controller) throw new Error('Response stream is closed');
    this.controller.enqueue(typeof chunk === 'string' ? encoder.encode(chunk) : chunk);
    return true;
  }

  end(chunk?: string | Uint8Array): void {
    if (chunk !== undefined) this.write(chunk);
    if (!this.headersSent) return this.finish(null);
    if (this.closed) return;
    this.controller?.close();
    this.close();
  }

  on(event: string, listener: CloseListener): this {
    if (event === 'close') this.closeListeners.push(listener);
    return this;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const listener of this.closeListeners) listener();
  }

  private openStream(): void {
    if (this.headersSent) return;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.controller = controller;
      },
      cancel: () => this.close(),
    });
    this.finish(stream);
  }

  private finish(body: BodyInit | null): void {
    if (this.headersSent) return;
    this.headersSent = true;
    this.resolveReady(new Response(body, { status: this.statusCode, headers: this.headers }));
  }
}

type Handler = (req: EngineRequest, res: EngineResponse) => unknown;

const MAX_BODY_BYTES = 4 * 1024 * 1024;

class EngineApp {
  private readonly routes = new Map<string, Handler>();
  private fallback: Handler | null = null;

  get(path: string, handler: Handler): void {
    this.routes.set(`GET ${path}`, handler);
  }

  post(path: string, handler: Handler): void {
    this.routes.set(`POST ${path}`, handler);
  }

  use(_path: string, handler: Handler): void {
    this.fallback = handler;
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const handler = this.routes.get(`${request.method} ${url.pathname}`) ?? this.fallback;
    if (!handler) return new Response('Not found', { status: 404 });

    let body: unknown = {};
    if (request.method === 'POST') {
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) return Response.json({ error: 'Request is too large.' }, { status: 413 });
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        return Response.json({ error: 'Request body must be JSON.' }, { status: 400 });
      }
    }

    const headers = Object.fromEntries(request.headers);
    const ip = headers['cf-connecting-ip'] ?? 'local';
    const res = new EngineResponse();
    request.signal.addEventListener('abort', () => res.close());
    const req: EngineRequest = {
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
      ip,
      headers,
      socket: { remoteAddress: ip },
      on: (event, listener) => {
        res.on(event, listener);
      },
    };

    void Promise.resolve()
      .then(() => handler(req, res))
      .catch((error: unknown) => {
        console.error(`[engine] ${request.method} ${url.pathname} failed:`, error);
        res.status(500).json({ error: 'The market data request failed.' });
      });
    return res.ready;
  }
}

function express(): EngineApp {
  return new EngineApp();
}

// eslint-disable-next-line @typescript-eslint/no-namespace -- keeps the `express.Request` type names the engine uses
declare namespace express {
  export type { EngineRequest as Request, EngineResponse as Response };
}

export default express;
