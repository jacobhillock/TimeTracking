export type DataGroup = "timeEntries" | "todos" | "pinnedTickets";

const CHANNEL_NAME = "time-tracking-data";
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHANNEL_NAME);
const listeners = new Set<(group: DataGroup) => void>();

if (channel) {
  channel.addEventListener("message", (event: MessageEvent<unknown>) => {
    const group = event.data;
    if (group !== "timeEntries" && group !== "todos" && group !== "pinnedTickets") return;
    listeners.forEach((listener) => listener(group));
  });
}

export function publishChange(group: DataGroup): void {
  channel?.postMessage(group);
}

export function subscribeToChanges(listener: (group: DataGroup) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
