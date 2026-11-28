import type { IncomingMessage, ServerResponse } from 'node:http';

type Handler = (request: IncomingMessage, response: ServerResponse) => unknown;
type Report = (entry: Record<string, unknown>) => void;

const writeError: Report = entry => process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level: 'error', ...entry })}\n`);

// One faulty request must never stop the web player. A restart would also
// revoke every active Cast capability. Log only the error class and message:
// request URLs can contain signed Cast capabilities.
export function guardRequestHandler(handler: Handler, report: Report = writeError): Handler {
  return (request, response) => {
    const fail = (error: unknown): void => {
      report({ message: 'Web player request failed', error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
      if (response.destroyed) return;
      if (response.headersSent) { response.destroy(); return; }
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(request.method === 'HEAD' ? undefined : 'Temporary server error');
    };
    try {
      const result = handler(request, response);
      if (result && typeof (result as Promise<unknown>).then === 'function') (result as Promise<unknown>).catch(fail);
    } catch (error) { fail(error); }
  };
}
