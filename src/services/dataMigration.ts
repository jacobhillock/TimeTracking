import { getDB, toTimeEntryRecord } from "./db";
import type { TimeEntry } from "./types";

export async function migrateFromLocalStorage(): Promise<void> {
  try {
    const entriesJson = localStorage.getItem("timeEntries");
    if (!entriesJson) return;

    const entries = JSON.parse(entriesJson) as Record<string, TimeEntry[]>;
    const db = await getDB();
    let hasFailures = false;
    await Promise.all(
      Object.entries(entries).flatMap(([date, dayEntries]) =>
        dayEntries.map(async (entry, sortOrder) => {
          try {
            await db.put("timeEntries", toTimeEntryRecord(entry, date, sortOrder));
          } catch (error) {
            hasFailures = true;
            console.error(`Failed to migrate entry ${entry.id} for ${date}:`, error);
          }
        }),
      ),
    );

    if (!hasFailures) localStorage.removeItem("timeEntries");
  } catch (error) {
    console.error("Failed to migrate from localStorage:", error);
    throw new Error("Migration failed");
  }
}
