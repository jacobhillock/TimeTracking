import {
  fromPinnedTicketRecord,
  getDB,
  PINNED_TICKET_CLIENT_TICKET_INDEX,
  PINNED_TICKET_NAME_INDEX,
  PINNED_TICKET_PINNED_INDEX,
  PINNED_TICKET_STORE_NAME,
  toPinnedTicketRecord,
} from "../services/db";
import type { PinnedTicket } from "../types/app";
import { publishChange } from "./browser";

export async function getAll(): Promise<PinnedTicket[]> {
  const store = (await getDB()).transaction(PINNED_TICKET_STORE_NAME, "readonly").store;
  const [pinned, unpinned] = await Promise.all([
    store.index(PINNED_TICKET_PINNED_INDEX).getAll("yes"),
    store.index(PINNED_TICKET_PINNED_INDEX).getAll(""),
  ]);
  return [...pinned, ...unpinned].map(fromPinnedTicketRecord);
}

export async function saveAll(tickets: PinnedTicket[]): Promise<void> {
  const tx = (await getDB()).transaction(PINNED_TICKET_STORE_NAME, "readwrite");
  await tx.store.clear();
  await Promise.all(tickets.map((ticket) => tx.store.put(toPinnedTicketRecord(ticket))));
  await tx.done;
  publishChange("pinnedTickets");
}

export async function find(client: string, ticket: string): Promise<PinnedTicket | undefined> {
  const record = await (
    await getDB()
  )
    .transaction(PINNED_TICKET_STORE_NAME, "readonly")
    .store.index(PINNED_TICKET_CLIENT_TICKET_INDEX)
    .get([client.trim().toLocaleLowerCase(), ticket.trim().toLocaleLowerCase()]);
  return record ? fromPinnedTicketRecord(record) : undefined;
}

export async function searchByName(query: string): Promise<PinnedTicket[]> {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return [];
  const records = await (
    await getDB()
  )
    .transaction(PINNED_TICKET_STORE_NAME, "readonly")
    .store.index(PINNED_TICKET_NAME_INDEX)
    .getAll(IDBKeyRange.bound(normalizedQuery, `${normalizedQuery}\uffff`));
  return records.map(fromPinnedTicketRecord);
}

export async function getByStatus(): Promise<PinnedTicket[]> {
  const records = await (
    await getDB()
  )
    .transaction(PINNED_TICKET_STORE_NAME, "readonly")
    .store.index(PINNED_TICKET_PINNED_INDEX)
    .getAll("yes");
  return records.map(fromPinnedTicketRecord);
}
