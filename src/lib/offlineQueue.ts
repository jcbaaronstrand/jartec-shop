/** Client-side queue for shop POSTs when the network is down. */

export type QueuedShopAction = {
  id: string;
  body: Record<string, unknown>;
  enqueuedAt: string;
};

const KEY = "jartec-offline-queue";

export function loadQueue(): QueuedShopAction[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedShopAction[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveQueue(items: QueuedShopAction[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(items.slice(0, 40)));
  } catch {
    /* ignore quota */
  }
}

export function enqueueAction(body: Record<string, unknown>): QueuedShopAction {
  const item: QueuedShopAction = {
    id: `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    body,
    enqueuedAt: new Date().toISOString(),
  };
  const next = [...loadQueue(), item];
  saveQueue(next);
  return item;
}

export function clearQueue() {
  saveQueue([]);
}

export async function flushQueue(
  post: (body: Record<string, unknown>) => Promise<unknown>,
): Promise<{ flushed: number; remaining: number; error?: string }> {
  const items = loadQueue();
  if (!items.length) return { flushed: 0, remaining: 0 };
  let flushed = 0;
  const remaining: QueuedShopAction[] = [];
  let error: string | undefined;
  for (const item of items) {
    try {
      await post(item.body);
      flushed += 1;
    } catch (e) {
      remaining.push(item, ...items.slice(items.indexOf(item) + 1));
      error = e instanceof Error ? e.message : "Flush failed";
      break;
    }
  }
  saveQueue(remaining);
  return { flushed, remaining: remaining.length, error };
}
