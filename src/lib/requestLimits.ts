export class BodyTooLargeError extends Error {}

/** Read a request body without buffering more than the allowed number of bytes. */
export async function readLimitedBody(request: Request, maxBytes: number): Promise<Buffer> {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new BodyTooLargeError("Request too large");
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new BodyTooLargeError("Request too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export async function readLimitedForm(request: Request, maxBytes: number): Promise<FormData> {
  const body = await readLimitedBody(request, maxBytes);
  return new Response(new Uint8Array(body), {
    headers: { "content-type": request.headers.get("content-type") || "" },
  }).formData();
}

export async function readLimitedJson(request: Request, maxBytes = 100_000): Promise<unknown> {
  const body = await readLimitedBody(request, maxBytes);
  return JSON.parse(body.toString("utf8"));
}
