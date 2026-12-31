/**
 * Citrix ShareFile upload helper.
 * Set SHAREFILE_SUBDOMAIN, SHAREFILE_CLIENT_ID, SHAREFILE_CLIENT_SECRET,
 * SHAREFILE_USERNAME, SHAREFILE_PASSWORD, SHAREFILE_FOLDER_ID to enable.
 * Without credentials, uploads are skipped and documents stay in-app only.
 */

export type ShareFileUploadResult = {
  ok: boolean;
  skipped?: boolean;
  id?: string;
  url?: string;
  error?: string;
};

function configured(): boolean {
  return Boolean(
    process.env.SHAREFILE_SUBDOMAIN?.trim() &&
      process.env.SHAREFILE_CLIENT_ID?.trim() &&
      process.env.SHAREFILE_CLIENT_SECRET?.trim() &&
      process.env.SHAREFILE_FOLDER_ID?.trim(),
  );
}

async function getAccessToken(): Promise<string> {
  const subdomain = process.env.SHAREFILE_SUBDOMAIN!.trim();
  const body = new URLSearchParams({
    grant_type: process.env.SHAREFILE_USERNAME?.trim()
      ? "password"
      : "client_credentials",
    client_id: process.env.SHAREFILE_CLIENT_ID!.trim(),
    client_secret: process.env.SHAREFILE_CLIENT_SECRET!.trim(),
  });
  if (process.env.SHAREFILE_USERNAME?.trim()) {
    body.set("username", process.env.SHAREFILE_USERNAME.trim());
    body.set("password", process.env.SHAREFILE_PASSWORD?.trim() || "");
  }
  const res = await fetch(`https://${subdomain}.sharefile.com/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!res.ok) {
    throw new Error(`ShareFile token failed (${res.status})`);
  }
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("ShareFile token missing");
  return data.access_token;
}

export async function uploadPdfToShareFile(opts: {
  filename: string;
  bytes: Buffer;
}): Promise<ShareFileUploadResult> {
  if (!configured()) {
    return {
      ok: true,
      skipped: true,
      error: "ShareFile not configured — PDF kept in tool run history only",
    };
  }
  try {
    const subdomain = process.env.SHAREFILE_SUBDOMAIN!.trim();
    const folderId = process.env.SHAREFILE_FOLDER_ID!.trim();
    const token = await getAccessToken();
    const form = new FormData();
    form.append(
      "FileUpload",
      new Blob([new Uint8Array(opts.bytes)], { type: "application/pdf" }),
      opts.filename,
    );
    const res = await fetch(
      `https://${subdomain}.sf-api.com/sf/v3/Items(${folderId})/Upload`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      },
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `ShareFile upload ${res.status}: ${text.slice(0, 200)}` };
    }
    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      url?: string;
      DownloadUrl?: string;
    };
    return {
      ok: true,
      id: data.id,
      url: data.url || data.DownloadUrl || "",
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "ShareFile upload failed",
    };
  }
}

export function shareFileStatus() {
  return {
    configured: configured(),
    folderId: process.env.SHAREFILE_FOLDER_ID?.trim() || "",
    subdomain: process.env.SHAREFILE_SUBDOMAIN?.trim() || "",
  };
}

export type ShareFileItem = { id: string; name: string };

async function apiGet(path: string): Promise<Response> {
  const subdomain = process.env.SHAREFILE_SUBDOMAIN!.trim();
  const token = await getAccessToken();
  return fetch(`https://${subdomain}.sf-api.com/sf/v3${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

/** List PDF files in the configured ShareFile folder and its immediate subfolders. */
export async function listShareFilePdfs(): Promise<ShareFileItem[]> {
  if (!configured()) throw new Error("ShareFile is not configured.");
  const folderId = process.env.SHAREFILE_FOLDER_ID!.trim();
  const out: ShareFileItem[] = [];

  async function walk(id: string, depth: number) {
    const res = await apiGet(`/Items(${encodeURIComponent(id)})/Children`);
    if (!res.ok) throw new Error(`ShareFile list failed (${res.status})`);
    const data = (await res.json()) as {
      value?: { Id?: string; id?: string; FileName?: string; Name?: string; name?: string }[];
    };
    for (const item of data.value || []) {
      const itemId = String(item.Id || item.id || "");
      const name = String(item.FileName || item.Name || item.name || "");
      if (!itemId || !name) continue;
      if (name.toLowerCase().endsWith(".pdf")) out.push({ id: itemId, name });
      else if (depth < 2 && !name.includes(".")) await walk(itemId, depth + 1);
    }
  }

  await walk(folderId, 0);
  return out;
}

export async function downloadShareFilePdf(id: string): Promise<Buffer> {
  if (!configured()) throw new Error("ShareFile is not configured.");
  const res = await apiGet(`/Items(${encodeURIComponent(id)})/Download`);
  if (!res.ok) throw new Error(`ShareFile download failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
