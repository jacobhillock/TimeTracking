import { lazy, Suspense, useState, useEffect, useRef } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { migrateFromLocalStorage } from "./services/dataMigration";
import { getJiraUrl } from "./services/jira";
import * as timeEntryApi from "@/api/timeEntries";
import * as todoApi from "@/api/todos";
import * as browserApi from "@/api/browser";
import type { TimeEntry, Todo } from "./services/types";
import type {
  EditableTimeEntry,
  EntriesByDate,
  PinnedTicket,
  TicketOption,
  TicketOptionGroups,
} from "./types/app";
import SearchModal from "./SearchModal";
import CollapsibleSection from "./components/CollapsibleSection";
import Toaster from "./components/Toaster";
import { notifyErrorToast } from "./services/toastService";
import { Checkbox } from "@base-ui-components/react/checkbox";
import { Input } from "@base-ui-components/react/input";
import { getContrastColor } from "./components/calendarViewUtilities";
import { useSettings } from "./context/SettingsContext";

const CalendarView = lazy(() => import("./components/CalendarView"));

interface SummaryItem {
  key: string;
  client: string;
  ticket: string;
  minutes: number;
  descriptions: string[];
  allDisabled: boolean;
  someDisabled: boolean;
  entryIds: number[];
  isUntracked: boolean;
  hours: string;
  isIndeterminate: boolean;
}

interface SummaryAccumulator {
  client: string;
  ticket: string;
  minutes: number;
  descriptions: string[];
  allDisabled: boolean;
  someDisabled: boolean;
  entryIds: number[];
  isUntracked: boolean;
}

interface OverlapConfirmState {
  entry: TimeEntry;
  fromDateKey: string;
  toDateKey: string;
}

interface TicketRecentStats {
  client: string;
  ticket: string;
  lastLoggedDate?: string;
}

interface TodoFormFieldsProps {
  description: string;
  descriptionRef: RefObject<HTMLTextAreaElement | null>;
  onDescriptionChange: (value: string) => void;
  onDescriptionInput: (element: HTMLTextAreaElement) => void;
  clientValue: string;
  onClientChange: (value: string) => void;
  clients: string[];
  ticketValue: string;
  onTicketChange: (value: string) => void;
  descriptionClassName?: string;
  descriptionStyle?: CSSProperties;
  rowStyle?: CSSProperties;
  clientSelectClassName?: string;
  clientSelectStyle?: CSSProperties;
  ticketInputClassName?: string;
  ticketInputStyle?: CSSProperties;
}

const formatLocalDate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const parseTimeValue = (value: string): { hours: number; minutes: number } | null => {
  const [hoursRaw, minutesRaw] = value.split(":");
  const hours = Number(hoursRaw);
  const minutes = Number(minutesRaw);

  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) {
    return null;
  }
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }

  return { hours, minutes };
};

// Mirrors --color-info in src/_colors.css; keep this in sync with getContrastColor usage.
const DEFAULT_CLIENT_COLOR = "#2196F3";

const buildDateWithTime = (baseDate: Date, timeValue: string): Date | null => {
  const parsed = parseTimeValue(timeValue);
  if (!parsed) return null;

  return new Date(
    baseDate.getFullYear(),
    baseDate.getMonth(),
    baseDate.getDate(),
    parsed.hours,
    parsed.minutes,
    0,
    0,
  );
};

const isReminderDue = (
  timeValue: string | null,
  lastShownDate: string | null,
  now: Date,
): boolean => {
  if (!timeValue) return false;

  const todayKey = formatLocalDate(now);
  if (lastShownDate === todayKey) return false;

  const scheduled = buildDateWithTime(now, timeValue);
  if (!scheduled) return false;

  return now >= scheduled;
};

const toLocalNoon = (date: Date): Date => {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0);
};

const dateKeyToLocalNoon = (value: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const [yearRaw, monthRaw, dayRaw] = value.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  if (month < 1 || month > 12) {
    return null;
  }

  const maxDay = new Date(year, month, 0).getDate();
  if (day < 1 || day > maxDay) {
    return null;
  }

  return new Date(year, month - 1, day, 12, 0, 0, 0);
};

const normalizeTicketPart = (value: string): string => value.trim();

const toTicketKey = (client: string, ticket: string): string =>
  `${normalizeTicketPart(client)}-${normalizeTicketPart(ticket)}`;

const toTicketKeyLookup = (client: string, ticket: string): string =>
  toTicketKey(client, ticket).toLowerCase();

const renderTicketKeyLink = (
  jiraBaseUrl: string,
  client: string,
  ticket: string,
  key: string,
): ReactNode => {
  const url = getJiraUrl(jiraBaseUrl, client, ticket);
  if (!url) return key;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="summary-link">
      {key}
    </a>
  );
};

const autoResizeTextarea = (element: HTMLTextAreaElement | null): void => {
  if (!element) return;
  element.style.height = "auto";
  element.style.height = `${element.scrollHeight}px`;
};

const EMPTY_STATE_STYLE: CSSProperties = {
  color: "var(--color-text-muted)",
  fontSize: "14px",
  padding: "10px",
};

interface EmptyStateProps {
  children: ReactNode;
}

function EmptyState({ children }: EmptyStateProps) {
  return <div style={EMPTY_STATE_STYLE}>{children}</div>;
}

function TodoFormFields({
  description,
  descriptionRef,
  onDescriptionChange,
  onDescriptionInput,
  clientValue,
  onClientChange,
  clients,
  ticketValue,
  onTicketChange,
  descriptionClassName = "todo-textarea",
  descriptionStyle = { marginBottom: "8px" },
  rowStyle = { display: "flex", gap: "8px", marginBottom: "8px" },
  clientSelectClassName = "todo-form-field",
  clientSelectStyle = { flex: 1 },
  ticketInputClassName = "todo-form-field",
  ticketInputStyle = { flex: 1 },
}: TodoFormFieldsProps) {
  return (
    <>
      <textarea
        placeholder="Todo description"
        value={description}
        ref={descriptionRef}
        onChange={(e) => onDescriptionChange(e.target.value)}
        onInput={(e) => onDescriptionInput(e.currentTarget)}
        style={descriptionStyle}
        className={descriptionClassName}
      />
      <div style={rowStyle}>
        <select
          value={clientValue}
          onChange={(e) => onClientChange(e.target.value)}
          className={clientSelectClassName}
          style={clientSelectStyle}
        >
          <option value="">Optional space</option>
          {clients.map((client) => (
            <option key={client} value={client}>
              {client}
            </option>
          ))}
        </select>
        <Input
          type="text"
          placeholder="Ticket #"
          value={ticketValue}
          onValueChange={(value) => onTicketChange(value)}
          className={ticketInputClassName}
          style={ticketInputStyle}
        />
      </div>
    </>
  );
}

const getRecentDateKeys = (anchorDate: Date): string[] => {
  const keys: string[] = [];
  for (let i = 0; i <= 7; i++) {
    const date = new Date(anchorDate);
    date.setDate(date.getDate() - i);
    keys.push(formatLocalDate(date));
  }
  return keys;
};

const sortTicketOptions = (a: TicketOption, b: TicketOption): number => {
  const dateA = a.sortByRecentDate || "";
  const dateB = b.sortByRecentDate || "";
  if (dateA !== dateB) {
    return dateB.localeCompare(dateA);
  }
  return a.key.localeCompare(b.key);
};

const normalizeTagPart = (value: string): string => value.trim();

const normalizeTagList = (values: string[]): string[] => {
  const seen = new Set<string>();
  const normalized: string[] = [];

  values.forEach((value) => {
    const tag = normalizeTagPart(value);
    if (!tag) return;

    const lookup = tag.toLowerCase();
    if (seen.has(lookup)) return;

    seen.add(lookup);
    normalized.push(tag);
  });

  return normalized;
};

const normalizeEntryTags = <T extends TimeEntry>(entry: T): T => {
  return {
    ...entry,
    tags: normalizeTagList(entry.tags || []),
  };
};

function App() {
  const {
    currentView,
    clients,
    setClients,
    clientColors,
    setClientColors,
    jiraBaseUrl,
    setJiraBaseUrl,
    defaultStartTime,
    setDefaultStartTime,
    calendarInterval,
    setCalendarInterval,
    calendarStartTime,
    setCalendarStartTime,
    calendarEndTime,
    setCalendarEndTime,
    openReminderTime,
    setOpenReminderTime,
    lastOpenReminderDate,
    setLastOpenReminderDate,
    closeReminderTime,
    setCloseReminderTime,
    lastCloseReminderDate,
    setLastCloseReminderDate,
    darkMode,
    setDarkMode,
    mobileView,
    setMobileView,
    sidebarVisible,
    setSidebarVisible,
    collapsedSections,
    setCollapsedSections,
    pinnedTickets,
    setPinnedTickets,
    tagTypes,
    setTagTypes,
    useClassicColors,
    setUseClassicColors,
  } = useSettings();

  const [currentDate, setCurrentDate] = useState(() => toLocalNoon(new Date()));
  const [entries, setEntries] = useState<EntriesByDate>({});
  const [isLoadingEntries, setIsLoadingEntries] = useState(true);
  const [editingEntry, setEditingEntry] = useState<EditableTimeEntry | null>(null);
  const [editingEntryDateKey, setEditingEntryDateKey] = useState<string | null>(null);
  const [showOverlapConfirm, setShowOverlapConfirm] = useState<OverlapConfirmState | null>(null);

  const [newClient, setNewClient] = useState("");
  const [newTagType, setNewTagType] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const [activeReminder, setActiveReminder] = useState<"open" | "close" | null>(null);
  const [clickedSummary, setClickedSummary] = useState<SummaryItem | null>(null);
  const [showLogPrompt, setShowLogPrompt] = useState(false);
  const [todos, setTodos] = useState<Todo[]>([]);
  const [newTodoDescription, setNewTodoDescription] = useState("");
  const [newTodoClient, setNewTodoClient] = useState("");
  const [newTodoTicket, setNewTodoTicket] = useState("");
  const [editingTodoId, setEditingTodoId] = useState<number | null>(null);
  const [editTodoDescription, setEditTodoDescription] = useState("");
  const [editTodoClient, setEditTodoClient] = useState("");
  const [editTodoTicket, setEditTodoTicket] = useState("");
  const [editingPinnedTicketKey, setEditingPinnedTicketKey] = useState<string | null>(null);
  const [editPinnedTicketNumber, setEditPinnedTicketNumber] = useState("");
  const [ticketNameTarget, setTicketNameTarget] = useState<{
    client: string;
    ticket: string;
    pinnedKey?: string;
    pinOnSave?: boolean;
    isDuplicate?: boolean;
  } | null>(null);
  const [ticketNameDraft, setTicketNameDraft] = useState("");
  const [ticketNumberDraft, setTicketNumberDraft] = useState("");
  const newTodoDescriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const editTodoDescriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const [friendlyNameDrafts, setFriendlyNameDrafts] = useState<Record<string, string>>({});
  const headerRef = useRef<HTMLDivElement | null>(null);
  const [headerHeight, setHeaderHeight] = useState(0);
  const nowTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nowIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const openReminderTimeRef = useRef<string | null>(openReminderTime);
  const closeReminderTimeRef = useRef<string | null>(closeReminderTime);
  const lastOpenReminderDateRef = useRef<string | null>(lastOpenReminderDate);
  const lastCloseReminderDateRef = useRef<string | null>(lastCloseReminderDate);
  const activeReminderRef = useRef<"open" | "close" | null>(null);
  const windowWasBlurred = useRef<boolean>(false);
  const friendlyNameTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const loadedRecentDateKeysRef = useRef<Set<string>>(new Set());
  const logPromptConfirmButtonRef = useRef<HTMLButtonElement | null>(null);

  openReminderTimeRef.current = openReminderTime;
  closeReminderTimeRef.current = closeReminderTime;
  lastOpenReminderDateRef.current = lastOpenReminderDate;
  lastCloseReminderDateRef.current = lastCloseReminderDate;
  activeReminderRef.current = activeReminder;

  const dateKey = formatLocalDate(currentDate);

  useEffect(() => {
    if (showLogPrompt) {
      logPromptConfirmButtonRef.current?.focus();
    }
  }, [showLogPrompt]);

  useEffect(() => {
    const handleBlur = () => {
      windowWasBlurred.current = true;
    };

    const handleFocus = () => {
      if (
        windowWasBlurred.current &&
        clickedSummary &&
        !clickedSummary.allDisabled &&
        !clickedSummary.isUntracked
      ) {
        setShowLogPrompt(true);
      }
      windowWasBlurred.current = false;
    };

    window.addEventListener("blur", handleBlur);
    window.addEventListener("focus", handleFocus);

    return () => {
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("focus", handleFocus);
    };
  }, [clickedSummary]);

  useEffect(() => {
    async function initializeDB() {
      try {
        await migrateFromLocalStorage();
        console.log("Database initialized and migration complete");
      } catch (error) {
        console.error("Failed to initialize database:", error);
        notifyErrorToast(
          "Initialization failed",
          "Failed to initialize database. Attempting local fallback.",
        );
        const saved = localStorage.getItem("timeEntries");
        if (saved) {
          try {
            const parsed = JSON.parse(saved);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              setEntries(parsed as EntriesByDate);
            }
          } catch (parseError) {
            console.warn("Failed to parse legacy localStorage timeEntries", parseError);
            notifyErrorToast(
              "Recovery failed",
              "Could not parse legacy time entries from local storage.",
            );
          }
        }
      } finally {
        setIsLoadingEntries(false);
      }
    }

    void initializeDB();
  }, []);

  useEffect(() => {
    async function loadCurrentDayEntries() {
      if (isLoadingEntries) return;

      // Calendar view: load business week
      const d = new Date(currentDate);
      const day = d.getDay();
      const diff = d.getDate() - day + (day === 0 ? -2 : 1);
      const monday = new Date(d.setDate(diff));
      const weekDates = [];

      for (let i = 0; i < 5; i++) {
        const date = new Date(monday);
        date.setDate(date.getDate() + i);
        weekDates.push(formatLocalDate(date));
      }

      // Only fetch dates we don't have yet
      const datesToFetch = weekDates.filter((date) => !entries[date]);

      if (datesToFetch.length > 0) {
        const weekEntries = await timeEntryApi.getForDays(datesToFetch);
        if (Object.keys(weekEntries).length > 0) {
          setEntries((prev) => ({ ...prev, ...weekEntries }));
        }
      }
    }

    void loadCurrentDayEntries();
  }, [currentDate, currentView, isLoadingEntries, dateKey]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
  }, [darkMode]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 720px)");
    const updateMobileClass = (): void => {
      document.documentElement.classList.toggle(
        "mobile-view",
        mobileView === "mobile" || (mobileView === "auto" && mediaQuery.matches),
      );
    };

    updateMobileClass();
    mediaQuery.addEventListener("change", updateMobileClass);
    return () => mediaQuery.removeEventListener("change", updateMobileClass);
  }, [mobileView]);

  useEffect(() => {
    const clearNowTimers = (): void => {
      if (nowTimeoutRef.current) {
        clearTimeout(nowTimeoutRef.current);
        nowTimeoutRef.current = null;
      }
      if (nowIntervalRef.current) {
        clearInterval(nowIntervalRef.current);
        nowIntervalRef.current = null;
      }
    };

    const syncNow = (): void => {
      const nextNow = new Date();
      setNow(nextNow);
      evaluateRemindersNow(nextNow);
    };
    const isActive = (): boolean => document.visibilityState === "visible";

    const scheduleNowUpdates = (): void => {
      clearNowTimers();

      if (!isActive()) {
        return;
      }

      syncNow();
      const timestamp = new Date();
      const delayToNextMinute = Math.max(
        0,
        (60 - timestamp.getSeconds()) * 1000 - timestamp.getMilliseconds(),
      );

      nowTimeoutRef.current = setTimeout(() => {
        syncNow();
        nowIntervalRef.current = setInterval(syncNow, 60_000);
      }, delayToNextMinute);
    };

    const handleActivityChange = (): void => {
      if (isActive()) {
        scheduleNowUpdates();
        return;
      }

      clearNowTimers();
    };

    scheduleNowUpdates();
    document.addEventListener("visibilitychange", handleActivityChange);

    return () => {
      clearNowTimers();
      document.removeEventListener("visibilitychange", handleActivityChange);
    };
  }, []);

  useEffect(() => {
    const loadTodos = async () => {
      const filteredTodos = await todoApi.getAll(dateKey);
      setTodos(filteredTodos);
    };
    void loadTodos();
  }, [dateKey]);

  useEffect(
    () =>
      browserApi.subscribeToChanges((group) => {
        if (group === "timeEntries") {
          void timeEntryApi.getAll().then(setEntries);
        } else if (group === "todos") {
          void todoApi.getAll(dateKey).then(setTodos);
        }
      }),
    [dateKey],
  );

  useEffect(() => {
    autoResizeTextarea(newTodoDescriptionRef.current);
  }, [newTodoDescription]);

  useEffect(() => {
    autoResizeTextarea(editTodoDescriptionRef.current);
  }, [editTodoDescription, editingTodoId]);

  useEffect(() => {
    if (isLoadingEntries) return;

    const recentDateKeys = getRecentDateKeys(currentDate);
    const missingDateKeys = recentDateKeys.filter(
      (key) => !loadedRecentDateKeysRef.current.has(key),
    );

    if (missingDateKeys.length === 0) return;

    missingDateKeys.forEach((key) => loadedRecentDateKeysRef.current.add(key));

    let cancelled = false;
    const loadRecentEntries = async () => {
      try {
        const recentEntries = await timeEntryApi.getForDays(missingDateKeys);
        if (cancelled) return;

        setEntries((prev) => {
          const next = { ...prev };
          missingDateKeys.forEach((key) => {
            if (next[key] === undefined) {
              next[key] = recentEntries[key] || [];
            }
          });
          return next;
        });
      } catch (error) {
        missingDateKeys.forEach((key) => loadedRecentDateKeysRef.current.delete(key));
        console.error("Failed to load recent entries:", error);
      }
    };

    void loadRecentEntries();

    return () => {
      cancelled = true;
    };
  }, [currentDate, isLoadingEntries]);

  useEffect(() => {
    setFriendlyNameDrafts((prev) => {
      const next: Record<string, string> = {};
      pinnedTickets.forEach((ticket) => {
        next[ticket.key] = prev[ticket.key] ?? ticket.friendlyName ?? "";
      });
      return next;
    });
  }, [pinnedTickets]);

  useEffect(() => {
    return () => {
      Object.values(friendlyNameTimersRef.current).forEach((timer) => {
        clearTimeout(timer);
      });
      friendlyNameTimersRef.current = {};
    };
  }, []);

  const updateDayEntries = (
    newEntries: TimeEntry[],
    specificDateKey: string | null = null,
  ): void => {
    const key = specificDateKey || dateKey;
    const normalizedEntries = newEntries.map(normalizeEntryTags);
    setEntries((prev) => ({ ...prev, [key]: normalizedEntries }));

    timeEntryApi.saveDay(key, normalizedEntries).catch((error) => {
      console.error("Failed to sync entries to IndexedDB:", error);
    });
  };

  const addCalendarEntry = (specificDateKey: string, newEntry: EditableTimeEntry): void => {
    const dayEntries = entries[specificDateKey] || [];
    updateDayEntries([...dayEntries, normalizeEntryTags(newEntry)], specificDateKey);
  };

  const deleteCalendarEntry = (specificDateKey: string, entryId: number): void => {
    const dayEntries = entries[specificDateKey] || [];
    updateDayEntries(
      dayEntries.filter((e) => e.id !== entryId),
      specificDateKey,
    );
  };

  const executeMoveAndClose = async () => {
    if (!showOverlapConfirm) return;
    const { entry, fromDateKey, toDateKey } = showOverlapConfirm;
    try {
      await timeEntryApi.move(fromDateKey, toDateKey, entry);
      setEntries((prev) => ({
        ...prev,
        [fromDateKey]: (prev[fromDateKey] || []).filter((e) => e.id !== entry.id),
        [toDateKey]: [...(prev[toDateKey] || []), entry],
      }));
      setShowOverlapConfirm(null);
      setEditingEntry(null);
      setEditingEntryDateKey(null);
    } catch (error) {
      console.error("Failed to move entry after overlap confirmation:", error);
      notifyErrorToast("Move failed", "Could not move the entry. Please try again.");
    }
  };

  const updateCalendarEntry = async (
    updatedEntry: TimeEntry,
    newDateKey?: string,
  ): Promise<{ shouldClose: boolean }> => {
    const updatedEntryForSave = normalizeEntryTags(updatedEntry);
    let fromDateKey: string | null = null;
    for (const key in entries) {
      if (entries[key]?.some((e) => e.id === updatedEntry.id)) {
        fromDateKey = key;
        break;
      }
    }
    const targetDateKey = newDateKey ?? fromDateKey;

    if (!fromDateKey || !targetDateKey) {
      console.warn("Entry not found in entries");
      return { shouldClose: true };
    }

    if (targetDateKey === fromDateKey) {
      const dayEntries = entries[fromDateKey] || [];
      const index = dayEntries.findIndex((e) => e.id === updatedEntry.id);
      if (index !== -1) {
        const updated = [...dayEntries];
        updated[index] = updatedEntryForSave;
        updateDayEntries(updated, fromDateKey);
      }
      return { shouldClose: true };
    }

    const overlapping = await timeEntryApi.findOverlaps(targetDateKey, updatedEntryForSave);
    if (overlapping.length > 0) {
      setShowOverlapConfirm({ entry: updatedEntryForSave, fromDateKey, toDateKey: targetDateKey });
      return { shouldClose: false };
    }

    try {
      await timeEntryApi.move(fromDateKey, targetDateKey, updatedEntryForSave);
      setEntries((prev) => ({
        ...prev,
        [fromDateKey]: (prev[fromDateKey] || []).filter((e) => e.id !== updatedEntry.id),
        [targetDateKey]: [...(prev[targetDateKey] || []), updatedEntryForSave],
      }));
      return { shouldClose: true };
    } catch (error) {
      console.error("Failed to move entry:", error);
      notifyErrorToast("Move failed", "Could not move the entry. Please try again.");
      return { shouldClose: false };
    }
  };

  const changeDate = (days: number): void => {
    const newDate = new Date(currentDate);
    newDate.setDate(newDate.getDate() + days);
    setCurrentDate(newDate);
  };

  const changeWeekOrDay = (direction: -1 | 1): void => {
    const step = document.documentElement.classList.contains("mobile-view") ? 1 : 7;
    changeDate(direction * step);
  };

  const addClient = () => {
    if (newClient.trim() && !clients.includes(newClient.trim())) {
      setClients([...clients, newClient.trim()]);
      setNewClient("");
    }
  };

  const removeClient = (client: string): void => {
    setClients(clients.filter((c) => c !== client));
  };

  const addTagType = (): void => {
    const nextTag = normalizeTagPart(newTagType);
    if (!nextTag) return;

    setTagTypes((prev) => normalizeTagList([...prev, nextTag]));
    setNewTagType("");
  };

  const removeTagType = (tag: string): void => {
    const lookup = tag.toLowerCase();
    setTagTypes((prev) => prev.filter((existingTag) => existingTag.toLowerCase() !== lookup));
  };

  const handleAddTodo = async () => {
    const description = newTodoDescription.trim();
    if (!description) {
      notifyErrorToast("Todo description required", "Enter a description before adding a todo.");
      return;
    }

    const newTodo = await todoApi.upsert({
      description,
      client: newTodoClient.trim() || undefined,
      ticket: newTodoTicket.trim() || undefined,
      completed: false,
      createdDate: dateKey,
    });
    if (!newTodo || typeof newTodo === "boolean") {
      notifyErrorToast("Todo not added", "Could not save the todo. Please try again.");
      return;
    }

    setTodos((prev) => [newTodo, ...prev.filter((todo) => todo.id !== newTodo.id)]);
    setNewTodoDescription("");
    setNewTodoClient("");
    setNewTodoTicket("");
  };

  const handleToggleTodo = async (id: number): Promise<void> => {
    console.log("Toggling todo:", id);
    const success = await todoApi.toggleCompletion(id);
    console.log("Toggle result:", success);
    if (success) {
      const filteredTodos = await todoApi.getAll(dateKey);
      console.log("Refetched todos:", filteredTodos);
      setTodos(filteredTodos);
    }
  };

  const handleDeleteTodo = async (id: number): Promise<void> => {
    console.log("Deleting todo:", id);
    const success = await todoApi.remove(id);
    console.log("Delete result:", success);
    if (success) {
      const filteredTodos = await todoApi.getAll(dateKey);
      setTodos(filteredTodos);
    }
  };

  const handleStartEditTodo = (todo: Todo): void => {
    setEditingTodoId(todo.id);
    setEditTodoDescription(todo.description);
    setEditTodoClient(todo.client || "");
    setEditTodoTicket(todo.ticket || "");
  };

  const handleSaveEditTodo = async () => {
    if (editingTodoId === null) return;
    if (editTodoDescription.trim()) {
      const success = await todoApi.upsert({
        id: editingTodoId,
        description: editTodoDescription.trim(),
        client: editTodoClient.trim() || undefined,
        ticket: editTodoTicket.trim() || undefined,
        completed: false,
        createdDate: dateKey,
      });
      if (success) {
        const filteredTodos = await todoApi.getAll(dateKey);
        setTodos(filteredTodos);
        setEditingTodoId(null);
        setEditTodoDescription("");
        setEditTodoClient("");
        setEditTodoTicket("");
      }
    }
  };

  const handleCancelEditTodo = () => {
    setEditingTodoId(null);
    setEditTodoDescription("");
    setEditTodoClient("");
    setEditTodoTicket("");
  };

  const getSortedTodos = () => {
    const uncompleted = todos.filter((t) => !t.completed).sort((a, b) => b.id - a.id);
    const completed = todos.filter((t) => t.completed).sort((a, b) => b.id - a.id);
    return [...uncompleted, ...completed];
  };

  const isTicketPinned = (client: string, ticket: string): boolean => {
    const lookup = toTicketKeyLookup(client, ticket);
    return pinnedTickets.some(
      (pinned) =>
        pinned.pinned === "yes" && toTicketKeyLookup(pinned.client, pinned.ticket) === lookup,
    );
  };

  const getSummaryTicketLabel = (client: string, ticket: string): string => {
    const pinned = pinnedTickets.find(
      (item) => toTicketKeyLookup(item.client, item.ticket) === toTicketKeyLookup(client, ticket),
    );
    const friendlyName = pinned?.friendlyName?.trim();
    const key = `${client}-${ticket}`;
    return friendlyName ? `${friendlyName} (${key})` : key;
  };

  const getSummaryTicketName = (client: string, ticket: string): string | null =>
    pinnedTickets
      .find(
        (item) => toTicketKeyLookup(item.client, item.ticket) === toTicketKeyLookup(client, ticket),
      )
      ?.friendlyName?.trim() || null;

  const openTicketNameModal = (client: string, ticket: string): void => {
    const existingName = pinnedTickets.find(
      (item) => toTicketKeyLookup(item.client, item.ticket) === toTicketKeyLookup(client, ticket),
    )?.friendlyName;
    setTicketNameTarget({ client, ticket, pinOnSave: true });
    setTicketNameDraft(existingName ?? "");
    setTicketNumberDraft(ticket);
  };

  const handlePinSummaryTicket = (client: string, ticket: string): void => {
    const namedTicket = pinnedTickets.find(
      (item) => toTicketKeyLookup(item.client, item.ticket) === toTicketKeyLookup(client, ticket),
    );
    if (namedTicket?.friendlyName?.trim()) {
      setPinnedTickets((prev) =>
        prev.map((item) => (item.key === namedTicket.key ? { ...item, pinned: "yes" } : item)),
      );
      return;
    }
    openTicketNameModal(client, ticket);
  };

  const openDuplicateTicketModal = (ticket: PinnedTicket): void => {
    setTicketNameTarget({ client: ticket.client, ticket: "", pinOnSave: true, isDuplicate: true });
    setTicketNameDraft(ticket.friendlyName ?? "");
    setTicketNumberDraft("");
  };

  const closeTicketNameModal = (): void => {
    setTicketNameTarget(null);
    setTicketNameDraft("");
    setTicketNumberDraft("");
  };

  const saveTicketName = (): void => {
    if (!ticketNameTarget) return;
    const friendlyName = ticketNameDraft.trim();
    if (!friendlyName) return;

    const client = normalizeTicketPart(ticketNameTarget.client);
    const ticket = normalizeTicketPart(ticketNumberDraft);
    if (!ticket) {
      notifyErrorToast("Invalid ticket number", "A labeled ticket must have a ticket number.");
      return;
    }
    const key = toTicketKey(client, ticket);
    const duplicate = pinnedTickets.find(
      (item) =>
        item.key !== ticketNameTarget.pinnedKey &&
        toTicketKeyLookup(item.client, item.ticket) === toTicketKeyLookup(client, ticket),
    );
    if (duplicate) {
      notifyErrorToast("Ticket already labeled", "That ticket is already in your labeled tickets.");
      return;
    }
    setPinnedTickets((prev) => {
      const existing = prev.find(
        (item) =>
          item.key === ticketNameTarget.pinnedKey ||
          toTicketKeyLookup(item.client, item.ticket) === toTicketKeyLookup(client, ticket),
      );
      if (existing) {
        return prev.map((item) =>
          item.key === existing.key
            ? {
                ...item,
                key,
                client,
                ticket,
                friendlyName,
                pinned: item.pinned === "yes" || !ticketNameTarget.pinOnSave ? item.pinned : "yes",
              }
            : item,
        );
      }
      return [
        ...prev,
        { key, client, ticket, friendlyName, pinned: ticketNameTarget.pinOnSave ? "yes" : "" },
      ];
    });
    closeTicketNameModal();
  };

  const unpinTicket = (key: string): void => {
    if (friendlyNameTimersRef.current[key]) {
      clearTimeout(friendlyNameTimersRef.current[key]);
      delete friendlyNameTimersRef.current[key];
    }
    setFriendlyNameDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setPinnedTickets((prev) =>
      prev.map((ticket) => (ticket.key === key ? { ...ticket, pinned: "" } : ticket)),
    );
  };

  const handleStartEditPinnedTicket = (ticket: PinnedTicket): void => {
    setTicketNameTarget({ client: ticket.client, ticket: ticket.ticket, pinnedKey: ticket.key });
    setTicketNumberDraft(ticket.ticket);
    setTicketNameDraft(ticket.friendlyName ?? "");
  };

  const handleCancelEditPinnedTicket = (): void => {
    setEditingPinnedTicketKey(null);
    setEditPinnedTicketNumber("");
  };

  const handleSaveEditPinnedTicket = (): void => {
    if (!editingPinnedTicketKey) return;

    const currentTicket = pinnedTickets.find((ticket) => ticket.key === editingPinnedTicketKey);
    const trimmedTicket = normalizeTicketPart(editPinnedTicketNumber);
    if (!currentTicket) {
      handleCancelEditPinnedTicket();
      return;
    }
    if (!trimmedTicket) {
      notifyErrorToast("Invalid ticket number", "A labeled ticket must have a ticket number.");
      return;
    }

    const nextKey = toTicketKey(currentTicket.client, trimmedTicket);
    const duplicate = pinnedTickets.some(
      (ticket) =>
        ticket.key !== currentTicket.key &&
        toTicketKeyLookup(ticket.client, ticket.ticket) ===
          toTicketKeyLookup(currentTicket.client, trimmedTicket),
    );
    if (duplicate) {
      notifyErrorToast("Ticket already labeled", "That ticket is already in your labeled tickets.");
      return;
    }

    if (friendlyNameTimersRef.current[currentTicket.key]) {
      clearTimeout(friendlyNameTimersRef.current[currentTicket.key]);
      delete friendlyNameTimersRef.current[currentTicket.key];
    }
    const friendlyName = friendlyNameDrafts[currentTicket.key] ?? currentTicket.friendlyName ?? "";

    setPinnedTickets((prev) =>
      prev.map((ticket) =>
        ticket.key === currentTicket.key
          ? { ...ticket, key: nextKey, ticket: trimmedTicket, friendlyName }
          : ticket,
      ),
    );
    setFriendlyNameDrafts((prev) => {
      const next = { ...prev };
      delete next[currentTicket.key];
      next[nextKey] = friendlyName;
      return next;
    });
    handleCancelEditPinnedTicket();
  };

  const getRecentTicketStats = (): Record<string, TicketRecentStats> => {
    const recentDateKeys = getRecentDateKeys(currentDate);
    const stats: Record<string, TicketRecentStats> = {};

    recentDateKeys.forEach((recentDateKey) => {
      const dayEntries = entries[recentDateKey] || [];
      dayEntries.forEach((entry) => {
        const client = normalizeTicketPart(entry.client);
        const ticket = normalizeTicketPart(entry.ticket);
        if (!client || !ticket) return;
        const lookup = toTicketKeyLookup(client, ticket);
        const currentLastLogged = stats[lookup]?.lastLoggedDate;
        if (!currentLastLogged || recentDateKey > currentLastLogged) {
          stats[lookup] = { client, ticket, lastLoggedDate: recentDateKey };
        }
      });
    });

    return stats;
  };

  const recentTicketStats = getRecentTicketStats();

  const getTicketOptionGroups = (): TicketOptionGroups => {
    const groups: TicketOptionGroups = { workedToday: [], pinned: [], todos: [], recent: [] };
    const seenGlobal = new Set<string>();

    pinnedTickets
      .filter((ticket) => ticket.pinned === "yes")
      .forEach((pinned) => {
        const lookup = toTicketKeyLookup(pinned.client, pinned.ticket);
        if (seenGlobal.has(lookup)) return;

        const lastLoggedDate = recentTicketStats[lookup]?.lastLoggedDate;
        groups.pinned.push({
          key: pinned.key,
          client: pinned.client,
          ticket: pinned.ticket,
          source: "pinned",
          friendlyName: pinned.friendlyName,
          lastLoggedDate,
          sortByRecentDate: lastLoggedDate,
        });
        seenGlobal.add(lookup);
      });

    const workedTodaySeen = new Set<string>();
    const workedTodayEntries = entries[dateKey] || [];
    workedTodayEntries.forEach((entry) => {
      const client = normalizeTicketPart(entry.client);
      const ticket = normalizeTicketPart(entry.ticket);
      if (!client || !ticket) return;

      const lookup = toTicketKeyLookup(client, ticket);
      if (workedTodaySeen.has(lookup) || seenGlobal.has(lookup)) return;

      const pinnedMatch = pinnedTickets.find(
        (pinned) => toTicketKeyLookup(pinned.client, pinned.ticket) === lookup,
      );
      groups.workedToday.push({
        key: toTicketKey(client, ticket),
        client,
        ticket,
        source: "workedToday",
        friendlyName: pinnedMatch?.friendlyName,
        lastLoggedDate: dateKey,
        sortByRecentDate: dateKey,
      });
      workedTodaySeen.add(lookup);
      seenGlobal.add(lookup);
    });

    const todosSeen = new Set<string>();
    todos
      .filter((todo) => !todo.completed || todo.completedDate === dateKey)
      .filter((todo) => Boolean(todo.client && todo.ticket))
      .forEach((todo) => {
        const client = normalizeTicketPart(todo.client || "");
        const ticket = normalizeTicketPart(todo.ticket || "");
        if (!client || !ticket) return;

        const lookup = toTicketKeyLookup(client, ticket);
        if (todosSeen.has(lookup) || seenGlobal.has(lookup)) return;

        const pinnedMatch = pinnedTickets.find(
          (pinned) => toTicketKeyLookup(pinned.client, pinned.ticket) === lookup,
        );
        const lastLoggedDate = recentTicketStats[lookup]?.lastLoggedDate;
        groups.todos.push({
          key: toTicketKey(client, ticket),
          client,
          ticket,
          source: "todo",
          friendlyName: pinnedMatch?.friendlyName,
          lastLoggedDate,
          sortByRecentDate: lastLoggedDate,
        });
        todosSeen.add(lookup);
        seenGlobal.add(lookup);
      });

    const recentSeen = new Set<string>();
    Object.entries(recentTicketStats).forEach(([lookup, stats]) => {
      if (recentSeen.has(lookup) || seenGlobal.has(lookup)) return;
      const client = stats.client;
      const ticket = stats.ticket;
      if (!client || !ticket) return;

      const pinnedMatch = pinnedTickets.find(
        (pinned) => toTicketKeyLookup(pinned.client, pinned.ticket) === lookup,
      );
      groups.recent.push({
        key: toTicketKey(client, ticket),
        client,
        ticket,
        source: "recent",
        friendlyName: pinnedMatch?.friendlyName,
        lastLoggedDate: stats.lastLoggedDate,
        sortByRecentDate: stats.lastLoggedDate,
      });
      recentSeen.add(lookup);
      seenGlobal.add(lookup);
    });

    pinnedTickets.forEach((named) => {
      const lookup = toTicketKeyLookup(named.client, named.ticket);
      if (seenGlobal.has(lookup)) return;
      groups.recent.push({
        key: named.key,
        client: named.client,
        ticket: named.ticket,
        source: "recent",
        friendlyName: named.friendlyName,
        lastLoggedDate: recentTicketStats[lookup]?.lastLoggedDate,
      });
      seenGlobal.add(lookup);
    });

    groups.workedToday.sort(sortTicketOptions);
    groups.pinned.sort(sortTicketOptions);
    groups.todos.sort(sortTicketOptions);
    groups.recent.sort(sortTicketOptions);
    groups.recent = groups.recent.slice(0, 30);

    return groups;
  };

  const ticketOptionGroups = getTicketOptionGroups();

  const pinnedTicketsForDisplay = pinnedTickets
    .filter((ticket) => ticket.pinned === "yes")
    .map((ticket) => ticket)
    .map((ticket) => {
      const lookup = toTicketKeyLookup(ticket.client, ticket.ticket);
      return {
        ...ticket,
        lastLoggedDate: recentTicketStats[lookup]?.lastLoggedDate,
      };
    })
    .sort((a, b) => {
      const dateA = a.lastLoggedDate || "";
      const dateB = b.lastLoggedDate || "";
      if (dateA !== dateB) {
        return dateB.localeCompare(dateA);
      }
      return a.key.localeCompare(b.key);
    });

  const getSummary = () => {
    const dayEntries = entries[dateKey] || [];
    const summary: Record<string, SummaryAccumulator> = {};

    dayEntries.forEach((entry) => {
      if (entry.client && entry.startTime && entry.endTime) {
        const ticketTrim = entry.ticket ? entry.ticket.trim() : "";
        const key = ticketTrim
          ? `${entry.client}-${ticketTrim}`
          : `${entry.client}-untracked-${entry.id}`;
        const isUntracked = !ticketTrim;

        const [startH, startM] = entry.startTime.split(":").map(Number);
        const [endH, endM] = entry.endTime.split(":").map(Number);
        const start = startH * 60 + startM;
        const end = endH * 60 + endM;
        const minutes = end - start;

        if (!summary[key]) {
          summary[key] = {
            client: entry.client,
            ticket: ticketTrim,
            minutes: 0,
            descriptions: [],
            allDisabled: true,
            someDisabled: false,
            entryIds: [],
            isUntracked,
          };
        }
        summary[key].minutes += minutes;
        summary[key].entryIds.push(entry.id);
        if (!entry.disabled) {
          summary[key].allDisabled = false;
        } else {
          summary[key].someDisabled = true;
        }
        if (entry.description && entry.description.trim()) {
          summary[key].descriptions.push(entry.description.trim());
        }
      }
    });

    const summaryArray = Object.entries(summary).map(([key, data]) => ({
      key,
      ...data,
      hours: (data.minutes / 60).toFixed(2),
      isIndeterminate: data.someDisabled && !data.allDisabled,
    }));

    return summaryArray.sort((a, b) => {
      if (a.allDisabled === b.allDisabled) return 0;
      return a.allDisabled ? 1 : -1;
    });
  };

  const getSummaryTotalHours = () => {
    const summary = getSummary();
    const totalMinutes = summary.reduce((acc, item) => acc + item.minutes, 0);
    return (totalMinutes / 60).toFixed(2);
  };

  const getClientTotals = () => {
    const dayEntries = entries[dateKey] || [];
    const clientTotals: Record<string, number> = {};

    dayEntries.forEach((entry) => {
      if (entry.client && entry.startTime && entry.endTime) {
        const [startH, startM] = entry.startTime.split(":").map(Number);
        const [endH, endM] = entry.endTime.split(":").map(Number);
        const start = startH * 60 + startM;
        const end = endH * 60 + endM;
        const minutes = end - start;

        if (!clientTotals[entry.client]) {
          clientTotals[entry.client] = 0;
        }
        clientTotals[entry.client] += minutes;
      }
    });

    return clientTotals;
  };

  const isEntryUntracked = (entry: TimeEntry): boolean => !entry.ticket || !entry.ticket.trim();

  const toggleSummaryEntries = (entryIds: number[], disabled: boolean): void => {
    const dayEntries = entries[dateKey] || [];
    const trackedIds = disabled
      ? entryIds.filter((id) => {
          const entry = dayEntries.find((e) => e.id === id);
          return entry && !isEntryUntracked(entry);
        })
      : entryIds;
    const updatedEntries = dayEntries.map((entry) => {
      if (trackedIds.includes(entry.id)) {
        return { ...entry, disabled };
      }
      return entry;
    });
    updateDayEntries(updatedEntries);
  };

  const handleMarkAsLogged = () => {
    if (clickedSummary) {
      toggleSummaryEntries(clickedSummary.entryIds, true);
      setClickedSummary(null);
    }
    setShowLogPrompt(false);
  };

  const formatDate = (date: Date): string => {
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  };

  const handleCalendarClick = () => {
    const datePicker = document.getElementById("date-picker");
    if (datePicker instanceof HTMLInputElement && typeof datePicker.showPicker === "function") {
      try {
        datePicker.showPicker();
      } catch {
        // Ignore unsupported or user-gesture restricted picker invocation failures.
      }
    }
  };

  const toggleSection = (sectionName: string): void => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionName]: !prev[sectionName],
    }));
  };

  const evaluateRemindersNow = (referenceNow: Date): void => {
    if (activeReminderRef.current) return;

    const openDue = isReminderDue(
      openReminderTimeRef.current,
      lastOpenReminderDateRef.current,
      referenceNow,
    );
    const closeDue = isReminderDue(
      closeReminderTimeRef.current,
      lastCloseReminderDateRef.current,
      referenceNow,
    );
    const todayKey = formatLocalDate(referenceNow);

    if (openDue) {
      lastOpenReminderDateRef.current = todayKey;
      setLastOpenReminderDate(todayKey);
      activeReminderRef.current = "open";
      setActiveReminder("open");
      return;
    }

    if (closeDue) {
      lastCloseReminderDateRef.current = todayKey;
      setLastCloseReminderDate(todayKey);
      activeReminderRef.current = "close";
      setActiveReminder("close");
    }
  };

  const handleDismissReminder = () => {
    activeReminderRef.current = null;
    setActiveReminder(null);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const target = e.target;
        const isEditing = target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']"));
        if (!isEditing) {
          e.preventDefault();
          changeDate(e.key === "ArrowLeft" ? -1 : 1);
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "q") {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentDate]);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;

    const updateHeight = () => {
      const headerH = header.offsetHeight;
      const headerMarginBottom = 20;
      setHeaderHeight(headerH + headerMarginBottom);
    };

    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(header);
    return () => observer.disconnect();
  }, [currentView]);

  return (
    <>
      <div className="app">
        <SearchModal
          isOpen={isSearchOpen}
          onClose={() => setIsSearchOpen(false)}
          currentDate={currentDate}
          onNavigateToDate={(date) => {
            const parsedDate = dateKeyToLocalNoon(date);
            if (parsedDate) {
              setCurrentDate(parsedDate);
            } else {
              notifyErrorToast("Invalid date", "Could not navigate to the selected date.");
            }
          }}
        />
        {activeReminder && (
          <div className="reminder-modal-overlay" onClick={handleDismissReminder}>
            <div className="reminder-modal" onClick={(e) => e.stopPropagation()}>
              <h3>Reminder</h3>
              <p>Reminder: send {activeReminder} email</p>
              <div className="confirmation-buttons">
                <button className="btn-confirm" onClick={handleDismissReminder}>
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}
        <div className="main-content">
          <button
            className="sidebar-toggle-button"
            onClick={() => setSidebarVisible(!sidebarVisible)}
            title={sidebarVisible ? "Hide Sidebar" : "Show Sidebar"}
          >
            {sidebarVisible ? "›" : "‹"}
          </button>
          <div className="header" ref={headerRef}>
            <h1>Time Tracker</h1>

            <div className="date-navigation">
              <button onClick={() => changeWeekOrDay(-1)}>← Previous</button>
              <span>{formatDate(currentDate)}</span>
              <button onClick={() => changeWeekOrDay(1)}>Next →</button>
              <button onClick={() => setCurrentDate(toLocalNoon(new Date()))}>Today</button>
              <div className="date-picker-wrapper">
                <span className="calendar-icon" onClick={handleCalendarClick}>
                  📅
                </span>
                <input
                  id="date-picker"
                  type="date"
                  value={formatLocalDate(currentDate)}
                  onChange={(e) => {
                    const parsedDate = dateKeyToLocalNoon(e.target.value);
                    if (parsedDate) {
                      setCurrentDate(parsedDate);
                    } else {
                      notifyErrorToast("Invalid date", "Please select a valid date.");
                    }
                  }}
                  className="date-picker-input"
                />
              </div>
              <button
                className="search-button"
                onClick={() => setIsSearchOpen(true)}
                title="Search entries (Ctrl/Cmd+Q)"
              >
                🔍
              </button>
            </div>
          </div>

          <Suspense fallback={<div className="total-hours">Loading view...</div>}>
            <CalendarView
              style={{ height: `calc(100% - ${headerHeight}px)` }}
              entries={entries}
              now={now}
              currentDate={currentDate}
              onSelectDate={(date) => setCurrentDate(toLocalNoon(date))}
              onAddEntry={addCalendarEntry}
              onUpdateEntry={updateCalendarEntry}
              onDeleteEntry={deleteCalendarEntry}
              onEditEntry={(entry, dateKey) => {
                setEditingEntry(entry);
                setEditingEntryDateKey(dateKey ?? null);
              }}
              editingEntry={editingEntry}
              editingEntryDateKey={editingEntryDateKey}
              ticketOptions={ticketOptionGroups}
              isEntryUntracked={isEntryUntracked}
            />
          </Suspense>
        </div>

        {sidebarVisible && (
          <div className="sidebar-container">
            <div className="sidebar">
              <CollapsibleSection
                title={`Ticket Summaries (Total: ${getSummaryTotalHours()}h)`}
                sectionName="summary"
                isCollapsed={collapsedSections.summary}
                onToggle={() => toggleSection("summary")}
              >
                {getSummary().length > 0 ? (
                  <ul className="client-list">
                    {getSummary().map((item) => (
                      <li
                        key={item.key}
                        className="client-item summary-ticket-card"
                        style={{
                          opacity: item.allDisabled ? 0.5 : 1,
                        }}
                      >
                        <div className="summary-ticket-main">
                          <div className="summary-ticket-title-row">
                            <div className="summary-ticket-name">
                              {getJiraUrl(jiraBaseUrl, item.client, item.ticket) ? (
                                <a
                                  href={getJiraUrl(jiraBaseUrl, item.client, item.ticket)!}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="summary-link"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(item.hours + "h");
                                    setClickedSummary(item);
                                  }}
                                >
                                  {item.isUntracked
                                    ? `${item.client} (untracked)`
                                    : getSummaryTicketName(item.client, item.ticket) ||
                                      getSummaryTicketLabel(item.client, item.ticket)}
                                </a>
                              ) : (
                                <span className="summary-link">
                                  {item.isUntracked
                                    ? `${item.client} (untracked)`
                                    : getSummaryTicketName(item.client, item.ticket) ||
                                      getSummaryTicketLabel(item.client, item.ticket)}
                                </span>
                              )}
                            </div>
                            <div className="summary-hours">{item.hours}h</div>
                          </div>
                          <div className="summary-ticket-bottom-row">
                            {!item.isUntracked && (
                              <span className="summary-ticket-number">{`${item.client}-${item.ticket}`}</span>
                            )}
                            <div className="summary-actions">
                              {!item.isUntracked && (
                                <label className="summary-logged-control">
                                  <Checkbox.Root
                                    className="todo-checkbox summary-logged-checkbox"
                                    checked={item.allDisabled}
                                    indeterminate={item.isIndeterminate}
                                    onCheckedChange={(checked) =>
                                      toggleSummaryEntries(item.entryIds, checked)
                                    }
                                    aria-label="Is logged"
                                  >
                                    <Checkbox.Indicator className="todo-checkbox-indicator">
                                      <svg viewBox="0 0 16 16" aria-hidden="true">
                                        {item.isIndeterminate ? (
                                          <path d="M3 8h10" />
                                        ) : (
                                          <path d="M3.5 8.2 6.6 11 12.5 4.8" />
                                        )}
                                      </svg>
                                    </Checkbox.Indicator>
                                  </Checkbox.Root>
                                  <span>Is logged</span>
                                </label>
                              )}
                              {!item.isUntracked && !isTicketPinned(item.client, item.ticket) && (
                                <button
                                  className="summary-pin-button"
                                  onClick={() => handlePinSummaryTicket(item.client, item.ticket)}
                                  title="Pin"
                                >
                                  Pin
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                        {item.descriptions.length > 0 && (
                          <ul style={{ marginTop: "8px", paddingLeft: "20px", width: "100%" }}>
                            {item.descriptions
                              .flatMap((desc) =>
                                desc
                                  .split(/[;\n]/)
                                  .map((part) => part.trim())
                                  .filter((part) => part.length > 0),
                              )
                              .map((desc, idx) => (
                                <li key={idx} className="summary-description">
                                  {desc}
                                </li>
                              ))}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState>No entries with space yet</EmptyState>
                )}
              </CollapsibleSection>

              <CollapsibleSection
                title="Pinned Tickets"
                sectionName="pinnedTickets"
                isCollapsed={collapsedSections.pinnedTickets}
                onToggle={() => toggleSection("pinnedTickets")}
              >
                {pinnedTicketsForDisplay.length > 0 ? (
                  <ul className="client-list">
                    {pinnedTicketsForDisplay.map((ticket) => (
                      <li key={ticket.key} className="client-item pinned-ticket-item">
                        {editingPinnedTicketKey === ticket.key ? (
                          <div className="pinned-ticket-edit">
                            <input
                              type="text"
                              value={editPinnedTicketNumber}
                              onChange={(e) => setEditPinnedTicketNumber(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleSaveEditPinnedTicket();
                                } else if (e.key === "Escape") {
                                  handleCancelEditPinnedTicket();
                                }
                              }}
                              aria-label="Ticket number"
                              placeholder="Ticket number"
                              autoFocus
                            />
                            <div className="pinned-ticket-edit-actions">
                              <button onClick={handleCancelEditPinnedTicket}>Cancel</button>
                              <button onClick={handleSaveEditPinnedTicket}>Save</button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="pinned-ticket-header">
                              <span className="pinned-ticket-label">
                                {ticket.friendlyName?.trim() ? (
                                  <>
                                    {ticket.friendlyName.trim()} (
                                    {renderTicketKeyLink(
                                      jiraBaseUrl,
                                      ticket.client,
                                      ticket.ticket,
                                      ticket.key,
                                    )}
                                    )
                                  </>
                                ) : (
                                  renderTicketKeyLink(
                                    jiraBaseUrl,
                                    ticket.client,
                                    ticket.ticket,
                                    ticket.key,
                                  )
                                )}
                              </span>
                              <div className="pinned-ticket-recent">
                                Last logged: {ticket.lastLoggedDate || "> 7 days ago"}
                              </div>
                            </div>
                            <div className="pinned-ticket-actions">
                              <button onClick={() => openDuplicateTicketModal(ticket)}>
                                Duplicate
                              </button>
                              <button onClick={() => handleStartEditPinnedTicket(ticket)}>
                                Edit Name
                              </button>
                              <button onClick={() => unpinTicket(ticket.key)}>Unpin</button>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState>No labeled tickets yet</EmptyState>
                )}
              </CollapsibleSection>

              <CollapsibleSection
                title="Todo"
                sectionName="todo"
                isCollapsed={collapsedSections.todo}
                onToggle={() => toggleSection("todo")}
              >
                <div className="todo-form" style={{ marginBottom: "15px" }}>
                  <TodoFormFields
                    description={newTodoDescription}
                    descriptionRef={newTodoDescriptionRef}
                    onDescriptionChange={setNewTodoDescription}
                    onDescriptionInput={autoResizeTextarea}
                    clientValue={newTodoClient}
                    onClientChange={setNewTodoClient}
                    clients={clients}
                    ticketValue={newTodoTicket}
                    onTicketChange={setNewTodoTicket}
                  />
                  <button className="add-button" onClick={handleAddTodo}>
                    Add Todo
                  </button>
                </div>

                {getSortedTodos().length > 0 ? (
                  <ul className="client-list">
                    {getSortedTodos().map((todo) => (
                      <li
                        key={todo.id}
                        className={`client-item todo-item ${todo.completed ? "todo-completed" : ""}`}
                      >
                        {editingTodoId === todo.id ? (
                          <>
                            <div>
                              <TodoFormFields
                                description={editTodoDescription}
                                descriptionRef={editTodoDescriptionRef}
                                onDescriptionChange={setEditTodoDescription}
                                onDescriptionInput={autoResizeTextarea}
                                clientValue={editTodoClient}
                                onClientChange={setEditTodoClient}
                                clients={clients}
                                ticketValue={editTodoTicket}
                                onTicketChange={setEditTodoTicket}
                                descriptionStyle={{ width: "100%", marginBottom: "8px" }}
                              />
                            </div>
                            <div
                              style={{
                                display: "flex",
                                gap: "8px",
                                justifyContent: "flex-end",
                                width: "100%",
                              }}
                            >
                              <button
                                onClick={handleCancelEditTodo}
                                style={{ padding: "4px 8px", fontSize: "12px", marginLeft: "auto" }}
                              >
                                Cancel
                              </button>
                              <button
                                onClick={handleSaveEditTodo}
                                style={{ padding: "4px 8px", fontSize: "12px" }}
                              >
                                Save
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="todo-card-top">
                              <Checkbox.Root
                                className="todo-checkbox"
                                checked={todo.completed}
                                onCheckedChange={() => handleToggleTodo(todo.id)}
                                aria-label={
                                  todo.completed
                                    ? "Mark todo as incomplete"
                                    : "Mark todo as complete"
                                }
                              >
                                <Checkbox.Indicator className="todo-checkbox-indicator">
                                  <svg viewBox="0 0 16 16" aria-hidden="true">
                                    <path d="M3.5 8.2 6.6 11 12.5 4.8" />
                                  </svg>
                                </Checkbox.Indicator>
                              </Checkbox.Root>
                              <div className="todo-card-spacer" />
                              {todo.client && (
                                <div className="todo-ticket">
                                  {todo.ticket ? (
                                    getJiraUrl(jiraBaseUrl, todo.client, todo.ticket) ? (
                                      <a
                                        href={getJiraUrl(jiraBaseUrl, todo.client, todo.ticket)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="summary-link"
                                        style={{ fontSize: "inherit" }}
                                      >
                                        {todo.client}-{todo.ticket}
                                      </a>
                                    ) : (
                                      <span>
                                        {todo.client}-{todo.ticket}
                                      </span>
                                    )
                                  ) : (
                                    <span>{todo.client}</span>
                                  )}
                                </div>
                              )}
                              <button
                                className="todo-delete-button"
                                onClick={() => handleDeleteTodo(todo.id)}
                                aria-label="Delete todo"
                                title="Delete todo"
                              >
                                <svg viewBox="0 0 20 20" aria-hidden="true">
                                  <path d="M4 4 L16 16 M16 4 L4 16" />
                                </svg>
                              </button>
                            </div>
                            <div
                              className="todo-description-wrap"
                              onClick={() => handleStartEditTodo(todo)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
                                  e.preventDefault();
                                  handleStartEditTodo(todo);
                                }
                              }}
                              tabIndex={0}
                              role="button"
                              aria-label="Edit todo description"
                              title="Click to edit"
                            >
                              <pre
                                className={`todo-description-pre ${todo.completed ? "todo-description-complete" : ""}`}
                              >
                                {todo.description}
                              </pre>
                            </div>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div
                    style={{ color: "var(--color-text-muted)", fontSize: "14px", padding: "10px" }}
                  >
                    No todos yet
                  </div>
                )}
              </CollapsibleSection>

              <CollapsibleSection
                title="Space Summaries"
                sectionName="clients"
                isCollapsed={collapsedSections.clients}
                onToggle={() => toggleSection("clients")}
              >
                <input
                  type="text"
                  placeholder="New space name"
                  value={newClient}
                  onChange={(e) => setNewClient(e.target.value)}
                  onKeyPress={(e) => e.key === "Enter" && addClient()}
                />
                <button className="add-button" onClick={addClient}>
                  Add Space
                </button>
                <ul className="client-list">
                  {[...clients]
                    .sort((a, b) => {
                      const clientTotals = getClientTotals();
                      const aTotals = clientTotals[a] || 0;
                      const bTotals = clientTotals[b] || 0;
                      // Clients with time first
                      if (aTotals > 0 && bTotals === 0) return -1;
                      if (aTotals === 0 && bTotals > 0) return 1;
                      // Then alphabetically
                      return a.localeCompare(b);
                    })
                    .map((client) => {
                      const clientTotals = getClientTotals();
                      const totalHours = clientTotals[client]
                        ? (clientTotals[client] / 60).toFixed(2)
                        : "0.00";
                      return (
                        <li key={client} className="client-item client-item-with-color">
                          <div className="client-info">
                            <span>
                              {client}
                              {clientTotals[client] && clientTotals[client] > 0 && (
                                <span
                                  style={{
                                    color: "var(--color-text-muted)",
                                    fontSize: "12px",
                                    marginLeft: "8px",
                                  }}
                                >
                                  ({totalHours}h)
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="client-color-picker">
                            <input
                              type="color"
                              value={clientColors[client] || DEFAULT_CLIENT_COLOR}
                              onChange={(e) =>
                                setClientColors({ ...clientColors, [client]: e.target.value })
                              }
                              style={{
                                marginBottom: "0",
                              }}
                              title="Set space color"
                            />
                            <div
                              className="color-preview"
                              style={{
                                backgroundColor: clientColors[client] || DEFAULT_CLIENT_COLOR,
                                color: getContrastColor(
                                  clientColors[client] || DEFAULT_CLIENT_COLOR,
                                  useClassicColors ? "blackWhite" : "oklch",
                                ),
                              }}
                            >
                              Aa
                            </div>
                          </div>
                          <button onClick={() => removeClient(client)}>Remove</button>
                        </li>
                      );
                    })}
                </ul>
              </CollapsibleSection>

              <CollapsibleSection
                title="Settings"
                sectionName="settings"
                isCollapsed={collapsedSections.settings}
                onToggle={() => toggleSection("settings")}
              >
                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Mobile Layout
                  </h3>
                  <select
                    value={mobileView}
                    onChange={(e) => setMobileView(e.target.value as typeof mobileView)}
                    aria-label="Mobile layout mode"
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "4px",
                      border: "1px solid var(--color-border)",
                    }}
                  >
                    <option value="auto">Auto</option>
                    <option value="mobile">Always mobile</option>
                    <option value="desktop">Always desktop</option>
                  </select>
                </div>
                <div style={{ marginBottom: "20px" }}>
                  <Checkbox.Root
                    className="todo-checkbox"
                    checked={useClassicColors}
                    onCheckedChange={(checked) => setUseClassicColors(checked)}
                    aria-label={
                      useClassicColors
                        ? "Using black and white contrast"
                        : "Using dynamic color contrast"
                    }
                  >
                    <Checkbox.Indicator className="todo-checkbox-indicator">
                      <svg viewBox="0 0 16 16" aria-hidden="true">
                        <path d="M3.5 8.2 6.6 11 12.5 4.8" />
                      </svg>
                    </Checkbox.Indicator>
                  </Checkbox.Root>
                  <>
                    {useClassicColors
                      ? "Using black and white contrast"
                      : "Using dynamic color contrast"}
                  </>
                </div>
                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Jira Base URL
                  </h3>
                  <input
                    type="text"
                    placeholder="e.g., https://jira.example.com/browse"
                    value={jiraBaseUrl}
                    onChange={(e) => setJiraBaseUrl(e.target.value)}
                  />
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    Tickets will link to: {jiraBaseUrl || "(not set)"}/SPACE-123
                  </div>
                </div>

                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Default Start Time
                  </h3>
                  <input
                    type="time"
                    value={defaultStartTime}
                    onChange={(e) => setDefaultStartTime(e.target.value)}
                  />
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    New entries will start at {defaultStartTime} (if no previous entries)
                  </div>
                </div>

                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Open Reminder Time
                  </h3>
                  <Input
                    type="time"
                    value={openReminderTime ?? ""}
                    onChange={(e) => {
                      const nextValue = e.target.value || null;
                      if (nextValue === openReminderTime) return;
                      openReminderTimeRef.current = nextValue;
                      lastOpenReminderDateRef.current = null;
                      setOpenReminderTime(nextValue);
                      setLastOpenReminderDate(null);
                      evaluateRemindersNow(new Date());
                    }}
                  />
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    Shows a daily reminder to send your open email.
                  </div>
                </div>

                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Close Reminder Time
                  </h3>
                  <input
                    type="time"
                    value={closeReminderTime ?? ""}
                    onChange={(e) => {
                      const nextValue = e.target.value || null;
                      if (nextValue === closeReminderTime) return;
                      closeReminderTimeRef.current = nextValue;
                      lastCloseReminderDateRef.current = null;
                      setCloseReminderTime(nextValue);
                      setLastCloseReminderDate(null);
                      evaluateRemindersNow(new Date());
                    }}
                  />
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    Shows a daily reminder to send your close email.
                  </div>
                </div>

                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Calendar Interval
                  </h3>
                  <select
                    value={calendarInterval}
                    onChange={(e) => setCalendarInterval(Number(e.target.value))}
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "4px",
                      border: "1px solid var(--color-border)",
                    }}
                  >
                    <option value="5">5 minutes</option>
                    <option value="15">15 minutes</option>
                    <option value="30">30 minutes</option>
                    <option value="60">60 minutes</option>
                  </select>
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    Drag precision for calendar view
                  </div>
                </div>

                <div style={{ marginBottom: "20px" }}>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Calendar Start Time
                  </h3>
                  <input
                    type="time"
                    value={calendarStartTime}
                    onChange={(e) => setCalendarStartTime(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "4px",
                      border: "1px solid var(--color-border)",
                    }}
                  />
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    Earliest time to display in calendar
                  </div>
                </div>

                <div>
                  <h3 style={{ fontSize: "14px", marginBottom: "8px", fontWeight: "600" }}>
                    Calendar End Time
                  </h3>
                  <input
                    type="time"
                    value={calendarEndTime}
                    onChange={(e) => setCalendarEndTime(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "10px",
                      borderRadius: "4px",
                      border: "1px solid var(--color-border)",
                    }}
                  />
                  <div
                    style={{
                      fontSize: "12px",
                      color: "var(--color-text-muted)",
                      marginTop: "10px",
                    }}
                  >
                    Latest time to display in calendar
                  </div>
                </div>
              </CollapsibleSection>

              <CollapsibleSection
                title="Tag Types"
                sectionName="tagTypes"
                isCollapsed={collapsedSections.tagTypes}
                onToggle={() => toggleSection("tagTypes")}
              >
                <div style={{ marginBottom: "15px" }}>
                  <input
                    type="text"
                    placeholder="New tag type"
                    value={newTagType}
                    onChange={(e) => setNewTagType(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addTagType()}
                  />
                  <button className="add-button" onClick={addTagType}>
                    Add Tag Type
                  </button>
                </div>

                {tagTypes.length > 0 ? (
                  <ul className="client-list">
                    {tagTypes.map((tag) => (
                      <li key={tag} className="client-item tag-type-item">
                        <span className="tag-type-label">{tag}</span>
                        <button onClick={() => removeTagType(tag)}>Remove</button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div
                    style={{ color: "var(--color-text-muted)", fontSize: "14px", padding: "10px" }}
                  >
                    No tag types configured yet
                  </div>
                )}
              </CollapsibleSection>

              <div className="sidebar-section dark-mode-section">
                <button
                  className="dark-mode-toggle"
                  onClick={() => setDarkMode(!darkMode)}
                  title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
                >
                  {darkMode ? "☀️ Light Mode" : "🌙 Dark Mode"}
                </button>
              </div>
            </div>
          </div>
        )}

        {showLogPrompt && clickedSummary && (
          <div className="calendar-modal-overlay">
            <div
              className="calendar-modal"
              style={{ maxWidth: "400px", position: "relative" }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="calendar-modal-close"
                aria-label="Close"
                onClick={() => {
                  setShowLogPrompt(false);
                  setClickedSummary(null);
                }}
              >
                ×
              </button>
              <h3>Mark as Logged?</h3>
              <p>
                Would you like to mark <strong>{clickedSummary.key}</strong> as logged?
              </p>
              <div className="modal-buttons">
                <button
                  className="btn-cancel"
                  onClick={() => {
                    setShowLogPrompt(false);
                    setClickedSummary(null);
                  }}
                >
                  No
                </button>
                <button
                  ref={logPromptConfirmButtonRef}
                  className="btn-save"
                  onClick={handleMarkAsLogged}
                >
                  Yes, Mark as Logged
                </button>
              </div>
            </div>
          </div>
        )}

        {showOverlapConfirm && (
          <div className="calendar-modal-overlay" onClick={() => setShowOverlapConfirm(null)}>
            <div
              className="calendar-modal"
              style={{ maxWidth: "400px" }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3>Time Overlap Warning</h3>
              <p>
                Moving this entry will create overlapping time with existing entries on{" "}
                {showOverlapConfirm.toDateKey}. Continue?
              </p>
              <div className="modal-buttons">
                <button className="btn-cancel" onClick={() => setShowOverlapConfirm(null)}>
                  Cancel
                </button>
                <button className="btn-save" onClick={executeMoveAndClose}>
                  Continue
                </button>
              </div>
            </div>
          </div>
        )}

        {ticketNameTarget && (
          <div className="calendar-modal-overlay" onClick={closeTicketNameModal}>
            <div
              className="calendar-modal"
              style={{ maxWidth: "400px" }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3>
                {ticketNameTarget.isDuplicate ? "Duplicate Pinned Ticket" : "Edit Pinned Ticket"}
              </h3>
              <div className="ticket-name-modal-row">
                <div className="modal-field">
                  <label htmlFor="ticket-space-input">Space</label>
                  <select
                    id="ticket-space-input"
                    value={ticketNameTarget.client}
                    onChange={(e) =>
                      setTicketNameTarget((target) =>
                        target ? { ...target, client: e.target.value } : target,
                      )
                    }
                  >
                    {!clients.includes(ticketNameTarget.client) && (
                      <option value={ticketNameTarget.client}>{ticketNameTarget.client}</option>
                    )}
                    {clients.map((client) => (
                      <option key={client} value={client}>
                        {client}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="modal-field">
                  <label htmlFor="ticket-number-input">Ticket number</label>
                  <input
                    id="ticket-number-input"
                    type="text"
                    autoFocus
                    value={ticketNumberDraft}
                    onChange={(e) => setTicketNumberDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && ticketNameDraft.trim() && ticketNumberDraft.trim())
                        saveTicketName();
                      if (e.key === "Escape") closeTicketNameModal();
                    }}
                  />
                </div>
              </div>
              <div className="modal-field">
                <label htmlFor="ticket-name-input">Ticket name</label>
                <input
                  id="ticket-name-input"
                  type="text"
                  value={ticketNameDraft}
                  onChange={(e) => setTicketNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && ticketNameDraft.trim() && ticketNumberDraft.trim())
                      saveTicketName();
                    if (e.key === "Escape") closeTicketNameModal();
                  }}
                />
              </div>
              <div className="modal-buttons">
                <button className="btn-cancel" onClick={closeTicketNameModal}>
                  Cancel
                </button>
                <button
                  className="btn-save"
                  onClick={saveTicketName}
                  disabled={!ticketNameDraft.trim() || !ticketNumberDraft.trim()}
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <Toaster />
    </>
  );
}

export default App;
