import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, MouseEvent as ReactMouseEvent } from "react";
import type { TimeEntry } from "../services/types";
import { useSettings } from "../context/SettingsContext";
import type { CalendarViewProps, EditableTimeEntry, TicketOption } from "../types/app";
import { getContrastColor } from "./calendarViewUtilities";
import { Combobox } from "@base-ui-components/react/combobox";
import { searchByName } from "@/api/pinnedTickets";

type ResizeEdge = "top" | "bottom";

interface DragRegion {
  date: Date;
  minutes: number;
}

interface HoveredTimeRange {
  start: number;
  end: number;
}

interface HoveredTicket {
  dateKey: string;
  ticket: string;
}

interface GridMetrics {
  slotHeight: number;
}

function CalendarView({
  entries,
  now,
  currentDate,
  onSelectDate,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onEditEntry,
  editingEntry,
  editingEntryDateKey,
  ticketOptions,
  isEntryUntracked,
  style,
}: CalendarViewProps) {
  const {
    clients,
    clientColors,
    calendarInterval: intervalMinutes,
    calendarStartTime,
    calendarEndTime,
    tagTypes,
    useClassicColors,
    pinnedTickets,
    setPinnedTickets,
  } = useSettings();

  const [dragStartRegion, setDragStartRegion] = useState<DragRegion | null>(null);
  const [dragCurrentRegion, setDragCurrentRegion] = useState<DragRegion | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredTimeRange, setHoveredTimeRange] = useState<HoveredTimeRange | null>(null);
  const [hoveredTicket, setHoveredTicket] = useState<HoveredTicket | null>(null);
  const [resizingEntry, setResizingEntry] = useState<EditableTimeEntry | null>(null);
  const [resizeEdge, setResizeEdge] = useState<ResizeEdge | null>(null);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [ticketPickerOpen, setTicketPickerOpen] = useState(false);
  const [ticketSearch, setTicketSearch] = useState("");
  const [ticketNameDraft, setTicketNameDraft] = useState("");
  const [ticketNameError, setTicketNameError] = useState("");
  const previousTicketNameTarget = useRef<string | null>(null);
  const [indexedNamedOptions, setIndexedNamedOptions] = useState<TicketOption[]>([]);
  const [gridMetrics, setGridMetrics] = useState<GridMetrics>({ slotHeight: 0 });
  const [scrollbarGutterWidth, setScrollbarGutterWidth] = useState(0);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  const businessWeekDates = getBusinessWeekDates();
  const allTicketOptions = [
    ...ticketOptions.workedToday,
    ...ticketOptions.pinned,
    ...ticketOptions.todos,
    ...ticketOptions.recent,
  ];
  useEffect(() => {
    let current = true;
    const query = ticketSearch.trim();
    if (!query) {
      setIndexedNamedOptions([]);
      return;
    }
    void searchByName(query)
      .then((matches) => {
        if (!current) return;
        const existingKeys = new Set(allTicketOptions.map((option) => option.key.toLowerCase()));
        setIndexedNamedOptions(
          matches
            .filter(
              (ticket) => ticket.pinned !== "yes" && !existingKeys.has(ticket.key.toLowerCase()),
            )
            .map((ticket) => ({
              key: ticket.key,
              client: ticket.client,
              ticket: ticket.ticket,
              source: "recent" as const,
              friendlyName: ticket.friendlyName,
            })),
        );
      })
      .catch((error) => console.error("Failed to search named tickets", error));
    return () => {
      current = false;
    };
  }, [ticketSearch]);
  const ticketOptionGroupsForPicker = [
    { label: "Pinned", options: ticketOptions.pinned },
    { label: "Worked Today", options: ticketOptions.workedToday },
    { label: "ToDo", options: ticketOptions.todos },
    { label: "Recent", options: [...ticketOptions.recent, ...indexedNamedOptions] },
  ].map((group) => ({
    ...group,
    options: group.options.filter((option) =>
      `${option.friendlyName ?? ""} ${option.client}-${option.ticket}`
        .toLowerCase()
        .includes(ticketSearch.toLowerCase()),
    ),
  }));
  const getCalendarTicketName = (client: string, ticket: string): string => {
    const clientLookup = client.trim().toLowerCase();
    const ticketLookup = ticket.trim().toLowerCase();
    const option = allTicketOptions.find(
      (item) =>
        item.client.trim().toLowerCase() === clientLookup &&
        item.ticket.trim().toLowerCase() === ticketLookup,
    );
    const friendlyName = option?.friendlyName?.trim();
    return friendlyName ?? "";
  };
  const editingTicketName =
    pinnedTickets.find(
      (item) =>
        item.client.trim().toLowerCase() === (editingEntry?.client ?? "").trim().toLowerCase() &&
        item.ticket.trim().toLowerCase() === (editingEntry?.ticket ?? "").trim().toLowerCase(),
    )?.friendlyName ?? "";
  useEffect(() => {
    const target = editingEntry
      ? `${editingEntry.id}:${editingEntry.client.trim().toLowerCase()}:${editingEntry.ticket.trim().toLowerCase()}`
      : null;
    const targetChanged = target !== previousTicketNameTarget.current;
    const entryChanged =
      target !== null &&
      (previousTicketNameTarget.current === null ||
        target.split(":", 1)[0] !== previousTicketNameTarget.current.split(":", 1)[0]);

    if (!target || entryChanged) {
      setTicketNameDraft(editingTicketName);
    } else if (targetChanged && editingTicketName.trim()) {
      setTicketNameDraft(editingTicketName);
    }
    previousTicketNameTarget.current = target;
  }, [editingEntry?.id, editingEntry?.client, editingEntry?.ticket]);
  const updateEditingTicketName = (friendlyName: string): void => {
    if (!editingEntry?.ticket.trim()) return;
    const client = editingEntry.client.trim();
    const ticket = editingEntry.ticket.trim();
    const key = `${client}-${ticket}`;
    setPinnedTickets((prev) => {
      const found = prev.find(
        (item) =>
          item.client.trim().toLowerCase() === client.toLowerCase() &&
          item.ticket.trim().toLowerCase() === ticket.toLowerCase(),
      );
      if (found) {
        return prev.map((item) =>
          item.key === found.key
            ? { ...item, friendlyName: friendlyName.trim() ? friendlyName : undefined }
            : item,
        );
      }
      if (!friendlyName.trim()) return prev;
      return [...prev, { key, client, ticket, friendlyName, pinned: "" }];
    });
  };
  const formatLocalDate = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };
  const todayDateKey = formatLocalDate(new Date());
  const selectedDateKey = formatLocalDate(currentDate);

  const getDayColumnClassName = (dateKey: string, baseClass: string): string => {
    const classes = [baseClass];
    if (dateKey === todayDateKey) classes.push("calendar-day-today");
    if (dateKey === selectedDateKey) classes.push("calendar-day-selected");
    return classes.join(" ");
  };
  const timeToMinutes = (timeStr: string): number => {
    const [h, m] = timeStr.split(":").map(Number);
    return h * 60 + m;
  };
  const selectedEntryTags = editingEntry?.tags || [];
  const availableTagTypes = (() => {
    const options = [...tagTypes];
    const seen = new Set(options.map((tag) => tag.toLowerCase()));

    selectedEntryTags.forEach((tag) => {
      const trimmedTag = tag.trim();
      if (!trimmedTag) return;
      const lookup = trimmedTag.toLowerCase();
      if (seen.has(lookup)) return;
      seen.add(lookup);
      options.push(trimmedTag);
    });

    return options;
  })();
  const normalizedSelectedTags = (() => {
    const optionsByLookup = new Map(availableTagTypes.map((tag) => [tag.toLowerCase(), tag]));
    const seen = new Set<string>();
    const normalized: string[] = [];

    selectedEntryTags.forEach((tag) => {
      const trimmedTag = tag.trim();
      if (!trimmedTag) return;

      const lookup = trimmedTag.toLowerCase();
      if (seen.has(lookup)) return;

      seen.add(lookup);
      normalized.push(optionsByLookup.get(lookup) || trimmedTag);
    });

    return normalized;
  })();
  const resizeDescriptionTextarea = (element: HTMLTextAreaElement | null): void => {
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  };

  const handleSave = async () => {
    if (!editingEntry) return;
    if (ticketNameDraft.trim() && (!editingEntry.client.trim() || !editingEntry.ticket.trim())) {
      setTicketNameError("A space and ticket number are required to save a ticket name.");
      return;
    }
    setTicketNameError("");
    const { isNew: _isNew, ...entryToSave } = editingEntry;
    const targetDateKey =
      editingEntryDateKey ||
      Object.keys(entries).find((k) => entries[k]?.some((e) => e.id === entryToSave.id));
    const result = await onUpdateEntry(entryToSave, targetDateKey);
    if (result?.shouldClose !== false) {
      updateEditingTicketName(ticketNameDraft);
      onEditEntry(null, null);
    }
  };

  const handleDiscardNewEntry = () => {
    if (editingEntry && editingEntry.isNew) {
      for (const dateKey in entries) {
        const dayEntries = entries[dateKey];
        if (dayEntries && dayEntries.some((e) => e.id === editingEntry.id)) {
          onDeleteEntry(dateKey, editingEntry.id);
          break;
        }
      }
    }
    setShowCloseConfirm(false);
    onEditEntry(null, null);
  };

  function getBusinessWeekDates(): Date[] {
    const d = new Date(currentDate);
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -2 : 1);
    const monday = new Date(d.setDate(diff));
    const dates = [];
    for (let i = 0; i < 5; i++) {
      const date = new Date(monday);
      date.setDate(date.getDate() + i);
      dates.push(date);
    }
    return dates;
  }

  const minutesToTime = (mins: number): string => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };

  const getVisibleMinutes = (): { start: number; end: number; duration: number } => {
    const start = timeToMinutes(calendarStartTime);
    const end = timeToMinutes(calendarEndTime);
    return { start, end, duration: end - start };
  };

  const handleSlotMouseDown = (date: Date, slotMinutes: number): void => {
    setDragStartRegion({ date, minutes: slotMinutes });
    setDragCurrentRegion({ date, minutes: slotMinutes });
    setIsDragging(true);
  };

  const handleSlotMouseEnterDrag = (date: Date, slotMinutes: number): void => {
    if (resizingEntry && resizeEdge) {
      const updatedEntry = { ...resizingEntry };
      if (resizeEdge === "top") {
        const endMinutes = timeToMinutes(resizingEntry.endTime);
        const nextStartTime = minutesToTime(slotMinutes);
        if (slotMinutes < endMinutes && nextStartTime !== resizingEntry.startTime) {
          updatedEntry.startTime = nextStartTime;
          updatedEntry.disabled = false;
          setResizingEntry(updatedEntry);
          void onUpdateEntry(updatedEntry);
        }
      } else {
        const startMinutes = timeToMinutes(resizingEntry.startTime);
        const nextEndTime = minutesToTime(slotMinutes + intervalMinutes);
        if (slotMinutes + intervalMinutes > startMinutes && nextEndTime !== resizingEntry.endTime) {
          updatedEntry.endTime = nextEndTime;
          updatedEntry.disabled = false;
          setResizingEntry(updatedEntry);
          void onUpdateEntry(updatedEntry);
        }
      }
      return;
    }

    if (!isDragging || !dragStartRegion) return;
    setDragCurrentRegion({ date, minutes: slotMinutes });
  };

  const handleMouseUp = () => {
    if (resizingEntry) {
      setResizingEntry(null);
      setResizeEdge(null);
      setIsDragging(false);
      return;
    }

    if (!isDragging || !dragStartRegion || !dragCurrentRegion) {
      setDragStartRegion(null);
      setDragCurrentRegion(null);
      setIsDragging(false);
      return;
    }

    const startMin = Math.min(dragStartRegion.minutes, dragCurrentRegion.minutes);
    const endMin = Math.max(dragStartRegion.minutes, dragCurrentRegion.minutes) + intervalMinutes;
    const dateKey = formatLocalDate(dragStartRegion.date);

    const newEntry: EditableTimeEntry = {
      id: Date.now(),
      startTime: minutesToTime(startMin),
      endTime: minutesToTime(endMin),
      client: "",
      ticket: "",
      description: "",
      disabled: false,
      tags: [],
      isNew: true,
    };

    onAddEntry(dateKey, newEntry);
    onEditEntry(newEntry, dateKey);
    setDragStartRegion(null);
    setDragCurrentRegion(null);
    setIsDragging(false);
  };

  const handleResizeMouseDown = (
    e: ReactMouseEvent<HTMLDivElement>,
    entry: TimeEntry,
    edge: ResizeEdge,
    dateKey: string,
  ): void => {
    e.stopPropagation();
    e.preventDefault();
    setResizingEntry({ ...entry, dateKey });
    setResizeEdge(edge);
    setIsDragging(true);
  };

  useEffect(() => {
    if (resizingEntry) {
      const handleUp = () => handleMouseUp();
      window.addEventListener("mouseup", handleUp);
      return () => {
        window.removeEventListener("mouseup", handleUp);
      };
    }
  }, [resizingEntry, resizeEdge]);

  useEffect(() => {}, [editingEntry?.id]);

  useEffect(() => {
    resizeDescriptionTextarea(descriptionRef.current);
  }, [editingEntry?.id, editingEntry?.description]);

  useEffect(() => {
    let frameId: number | null = null;

    const updateGridMetrics = (): void => {
      const grid = gridRef.current;
      if (!grid) return;

      const nextScrollbarGutterWidth = Math.max(0, grid.offsetWidth - grid.clientWidth);
      setScrollbarGutterWidth((current) =>
        current === nextScrollbarGutterWidth ? current : nextScrollbarGutterWidth,
      );

      const firstSlot = grid.querySelector<HTMLElement>(".calendar-hour-slot");
      const slotHeight = firstSlot?.getBoundingClientRect().height ?? 0;

      setGridMetrics((prev) => {
        const next = { slotHeight };
        if (prev.slotHeight === next.slotHeight) {
          return prev;
        }
        return next;
      });
    };

    const scheduleGridMetricsUpdate = (): void => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }

      frameId = requestAnimationFrame(() => {
        frameId = null;
        updateGridMetrics();
      });
    };

    const grid = gridRef.current;
    if (!grid) return;

    scheduleGridMetricsUpdate();

    const resizeObserver = new ResizeObserver(() => {
      scheduleGridMetricsUpdate();
    });
    resizeObserver.observe(grid);

    const firstSlot = grid.querySelector<HTMLElement>(".calendar-hour-slot");
    if (firstSlot) {
      resizeObserver.observe(firstSlot);
    }

    window.addEventListener("resize", scheduleGridMetricsUpdate);

    return () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
      window.removeEventListener("resize", scheduleGridMetricsUpdate);
      resizeObserver.disconnect();
    };
  }, [entries, intervalMinutes, calendarStartTime, calendarEndTime]);

  const handleEntryMouseEnter = (entry: TimeEntry, dateKey: string): void => {
    const startMin = timeToMinutes(entry.startTime);
    const endMin = timeToMinutes(entry.endTime);
    setHoveredTimeRange({ start: startMin, end: endMin });

    const ticket = entry.ticket?.trim().toLowerCase() ?? "";
    setHoveredTicket(ticket ? { dateKey, ticket } : null);
  };

  const isTimeLabelInRange = (min: number): boolean => {
    if (!hoveredTimeRange) return false;
    return min >= hoveredTimeRange.start && min < hoveredTimeRange.end;
  };

  const getHourMarkers = () => {
    const { start, end } = getVisibleMinutes();
    const markers = [];
    for (let min = start; min < end; min += intervalMinutes) {
      markers.push(min);
    }
    return markers;
  };

  const hourMarkers = getHourMarkers();
  const { start: visibleStart, end: visibleEnd } = getVisibleMinutes();
  const visibleSlotCount = hourMarkers.length;
  const visibleRenderedDuration = visibleSlotCount * intervalMinutes;
  const calendarContentHeight =
    gridMetrics.slotHeight > 0
      ? gridMetrics.slotHeight * visibleSlotCount
      : (gridRef.current?.scrollHeight ?? 0);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const currentTimeMode =
    currentMinutes <= visibleStart ? "before" : currentMinutes >= visibleEnd ? "after" : "within";
  const currentTimeTopPxRaw =
    currentTimeMode === "before"
      ? 0
      : currentTimeMode === "after"
        ? calendarContentHeight
        : ((currentMinutes - visibleStart) / visibleRenderedDuration) * calendarContentHeight;
  const currentTimeTopPx = Math.max(0, currentTimeTopPxRaw);
  const currentTimeLineTop =
    currentTimeMode === "after"
      ? `${Math.max(0, calendarContentHeight - 2)}px`
      : `${currentTimeTopPx}px`;
  const currentTimeLabelTop =
    currentTimeMode === "before"
      ? "4px"
      : currentTimeMode === "after"
        ? "calc(100% - 4px)"
        : `${currentTimeTopPx}px`;
  const currentTimeLabel = minutesToTime(currentMinutes);
  const overlayHeight = calendarContentHeight;
  const currentTimeLabelWithinTop = `${currentTimeTopPx}px`;

  const handleQuickTicketSelect = (value: string): void => {
    if (!editingEntry || !value) return;

    const selectedOption = allTicketOptions.find((option) => option.key === value);
    if (!selectedOption) return;

    onEditEntry(
      {
        ...editingEntry,
        client: selectedOption.client,
        ticket: selectedOption.ticket,
      },
      editingEntryDateKey,
    );
    setTicketPickerOpen(false);
    setTicketSearch("");
  };

  const handleTagSelectionChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    if (!editingEntry) return;

    const nextTags = Array.from(event.currentTarget.selectedOptions, (option) => option.value)
      .map((tag) => tag.trim())
      .filter((tag) => tag.length > 0);

    const normalizedTags: string[] = [];
    const seen = new Set<string>();

    nextTags.forEach((tag) => {
      const lookup = tag.toLowerCase();
      if (seen.has(lookup)) return;
      seen.add(lookup);
      normalizedTags.push(tag);
    });

    onEditEntry(
      {
        ...editingEntry,
        tags: normalizedTags,
      },
      editingEntryDateKey,
    );
  };

  return (
    <div className="calendar-view" style={style}>
      <div className="calendar-header" style={{ paddingRight: `${scrollbarGutterWidth}px` }}>
        <div className="calendar-time-column"></div>
        {businessWeekDates.map((date) => {
          const dateKey = formatLocalDate(date);
          return (
            <div key={dateKey} className={getDayColumnClassName(dateKey, "calendar-day-header")}>
              <div className="day-name">
                {date.toLocaleDateString("en-US", { weekday: "short" })}
              </div>
              <button
                type="button"
                className="day-date"
                onClick={() => onSelectDate(date)}
                aria-label={`Focus ${date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}`}
              >
                {date.getDate()}
              </button>
            </div>
          );
        })}
      </div>

      <div
        className="calendar-grid"
        ref={gridRef}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        <div className="calendar-time-column">
          {hourMarkers.map((min) => (
            <div
              key={min}
              className={`calendar-hour-label ${isTimeLabelInRange(min) ? "highlighted" : ""}`}
            >
              {minutesToTime(min)} – {minutesToTime(min + intervalMinutes)}
            </div>
          ))}
        </div>

        {businessWeekDates.map((date) => {
          const dateKey = formatLocalDate(date);
          const dayEntries = entries[dateKey] || [];
          return (
            <div key={dateKey} className={getDayColumnClassName(dateKey, "calendar-day-column")}>
              {hourMarkers.map((min) => (
                <div
                  key={min}
                  className="calendar-hour-slot"
                  onMouseDown={(e) => {
                    if (e.button === 0 && !(e.target as HTMLElement).closest(".calendar-entry")) {
                      handleSlotMouseDown(date, min);
                    }
                  }}
                  onMouseEnter={() => {
                    setHoveredTimeRange({ start: min, end: min + intervalMinutes });
                    handleSlotMouseEnterDrag(date, min);
                  }}
                  onMouseLeave={() => setHoveredTimeRange(null)}
                ></div>
              ))}

              {isDragging &&
                dragStartRegion &&
                dragCurrentRegion &&
                formatLocalDate(dragStartRegion.date) === dateKey && (
                  <div
                    className="calendar-drag-preview"
                    style={{
                      top: `${((Math.min(dragStartRegion.minutes, dragCurrentRegion.minutes) - visibleStart) / visibleRenderedDuration) * calendarContentHeight}px`,
                      height: `${Math.max(
                        0,
                        ((Math.max(dragStartRegion.minutes, dragCurrentRegion.minutes) +
                          intervalMinutes -
                          Math.min(dragStartRegion.minutes, dragCurrentRegion.minutes)) /
                          visibleRenderedDuration) *
                          calendarContentHeight -
                          8,
                      )}px`,
                    }}
                  >
                    <div className="preview-time">
                      {minutesToTime(Math.min(dragStartRegion.minutes, dragCurrentRegion.minutes))}{" "}
                      -{" "}
                      {minutesToTime(
                        Math.max(dragStartRegion.minutes, dragCurrentRegion.minutes) +
                          intervalMinutes,
                      )}
                    </div>
                  </div>
                )}

              {dayEntries.map((entry) => {
                const startMin = timeToMinutes(entry.startTime);
                const endMin = timeToMinutes(entry.endTime);
                const durationHours = ((endMin - startMin) / 60).toFixed(2);

                if (endMin < visibleStart || startMin > visibleEnd) return null;

                const clampedStart = Math.max(startMin, visibleStart);
                const clampedEnd = Math.min(endMin, visibleEnd);
                const topPx =
                  ((clampedStart - visibleStart) / visibleRenderedDuration) * calendarContentHeight;
                const heightPx =
                  ((clampedEnd - clampedStart) / visibleRenderedDuration) * calendarContentHeight;
                const clientColor =
                  entry.client && clientColors[entry.client]
                    ? clientColors[entry.client]
                    : "#2196F3";
                const textColor = getContrastColor(
                  clientColor,
                  useClassicColors ? "blackWhite" : "oklch",
                );
                const ticketLookup = entry.ticket?.trim().toLowerCase() ?? "";
                const isMatchingHoveredTicket =
                  Boolean(ticketLookup) &&
                  ((hoveredTicket?.dateKey === dateKey && hoveredTicket?.ticket === ticketLookup) ||
                    (resizingEntry?.dateKey === dateKey &&
                      resizingEntry.ticket?.trim().toLowerCase() === ticketLookup));
                const isResizingThisEntry = resizingEntry?.id === entry.id;
                const friendlyName = entry.ticket
                  ? getCalendarTicketName(entry.client, entry.ticket)
                  : "";
                const ticketNumber = entry.ticket ? `${entry.client}-${entry.ticket}` : "";
                const displayName = friendlyName || ticketNumber || entry.client;

                return (
                  <div
                    key={entry.id}
                    className={`calendar-entry ${entry.disabled ? "disabled" : ""} ${
                      isMatchingHoveredTicket ? "calendar-entry-ticket-match" : ""
                    } ${isResizingThisEntry ? "calendar-entry-resizing" : ""}`}
                    style={{
                      top: `${topPx}px`,
                      height: `${Math.max(0, heightPx - 8)}px`,
                      pointerEvents:
                        resizingEntry && resizingEntry.id === entry.id ? "none" : "auto",
                      backgroundColor: clientColor,
                      color: textColor,
                      opacity: entry.disabled ? 0.5 : 1,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditEntry(entry, dateKey);
                    }}
                    onMouseEnter={() => handleEntryMouseEnter(entry, dateKey)}
                    onMouseLeave={() => {
                      setHoveredTimeRange(null);
                      setHoveredTicket(null);
                    }}
                  >
                    <div
                      className="entry-resize-handle entry-resize-top"
                      onMouseDown={(e) => handleResizeMouseDown(e, entry, "top", dateKey)}
                      title="Drag to adjust start time"
                      style={{ pointerEvents: "auto" }}
                    />
                    <div className="entry-client">
                      <span className="entry-ticket-name">{displayName}</span>
                      {friendlyName && ticketNumber && (
                        <span className="entry-ticket-label">{ticketNumber}</span>
                      )}
                      <span className="entry-duration">({durationHours}h)</span>
                    </div>
                    <div className="entry-description">{entry.description}</div>
                    <div
                      className="entry-hover-content"
                      aria-hidden="true"
                      style={{ backgroundColor: clientColor, color: textColor }}
                    >
                      <div className="entry-ticket-name">{displayName}</div>
                      {friendlyName && ticketNumber && (
                        <div className="entry-ticket-label">{ticketNumber}</div>
                      )}
                      <div className="entry-duration">({durationHours}h)</div>
                      {entry.description && (
                        <div className="entry-description">{entry.description}</div>
                      )}
                    </div>
                    <button
                      className="entry-delete"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteEntry(dateKey, entry.id);
                      }}
                      style={{ color: textColor }}
                    >
                      ✕
                    </button>
                    <div
                      className="entry-resize-handle entry-resize-bottom"
                      onMouseDown={(e) => handleResizeMouseDown(e, entry, "bottom", dateKey)}
                      title="Drag to adjust end time"
                      style={{ pointerEvents: "auto" }}
                    />
                  </div>
                );
              })}
            </div>
          );
        })}

        <div className="calendar-current-time-overlay" aria-hidden="true">
          <div
            className="calendar-current-time-overlay-content"
            style={{ height: `${overlayHeight}px` }}
          >
            <div className="calendar-current-time-line" style={{ top: currentTimeLineTop }} />
            <div
              className={`calendar-current-time-label calendar-current-time-label-${currentTimeMode}`}
              style={{
                top: currentTimeMode === "within" ? currentTimeLabelWithinTop : currentTimeLabelTop,
              }}
              title={`Current time ${currentTimeLabel}`}
            >
              {currentTimeLabel}
            </div>
          </div>
        </div>
      </div>

      {editingEntry && (
        <div className="calendar-modal-overlay">
          <div
            className="calendar-modal"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSave();
              }
            }}
          >
            <h3>{editingEntry.isNew ? "New Entry" : "Edit Entry"}</h3>
            <div className="modal-grid-row modal-grid-row-three">
              <div className="modal-field">
                <label>Date</label>
                <input
                  type="date"
                  value={editingEntryDateKey || ""}
                  onChange={(e) => onEditEntry({ ...editingEntry }, e.target.value)}
                  tabIndex={0}
                />
              </div>
              <div className="modal-field">
                <label>Start Time</label>
                <input
                  type="time"
                  value={editingEntry.startTime}
                  onChange={(e) =>
                    onEditEntry({ ...editingEntry, startTime: e.target.value }, editingEntryDateKey)
                  }
                  tabIndex={1}
                />
              </div>
              <div className="modal-field">
                <label>End Time</label>
                <input
                  type="time"
                  value={editingEntry.endTime}
                  onChange={(e) =>
                    onEditEntry({ ...editingEntry, endTime: e.target.value }, editingEntryDateKey)
                  }
                  tabIndex={2}
                />
              </div>
            </div>
            <div className="modal-grid-row modal-grid-row-ticket-editor">
              <div className="modal-field ticket-picker-field">
                <label>Select ticket already logged to</label>
                <Combobox.Root<TicketOption>
                  items={[...allTicketOptions, ...indexedNamedOptions]}
                  open={ticketPickerOpen}
                  onOpenChange={setTicketPickerOpen}
                  openOnInputClick
                  itemToStringLabel={(option) =>
                    option.friendlyName?.trim()
                      ? `${option.friendlyName.trim()} (${option.client}-${option.ticket})`
                      : `${option.client}-${option.ticket}`
                  }
                  onValueChange={(option) => {
                    if (option) handleQuickTicketSelect(option.key);
                  }}
                  onInputValueChange={(value) => {
                    setTicketSearch(value);
                  }}
                  filter={(option, query) =>
                    `${option.friendlyName ?? ""} ${option.client}-${option.ticket}`
                      .toLowerCase()
                      .includes(query.toLowerCase())
                  }
                >
                  <Combobox.Input
                    placeholder="Select ticket or search by name..."
                    tabIndex={3}
                    onFocus={() => setTicketPickerOpen(true)}
                    onClick={() => setTicketPickerOpen(true)}
                  />
                  {ticketPickerOpen && (
                    <div className="ticket-picker-popup">
                      <Combobox.List>
                        {ticketOptionGroupsForPicker.map((group) =>
                          group.options.length > 0 ? (
                            <div
                              className="ticket-picker-group"
                              role="group"
                              aria-label={group.label}
                              key={group.label}
                            >
                              <div className="ticket-picker-group-label">{group.label}</div>
                              {group.options.map((option) => (
                                <Combobox.Item
                                  className="ticket-picker-item"
                                  key={`${group.label}-${option.key}`}
                                  value={option}
                                >
                                  {option.friendlyName?.trim()
                                    ? `${option.friendlyName.trim()} (${option.client}-${option.ticket})`
                                    : `${option.client}-${option.ticket}`}
                                </Combobox.Item>
                              ))}
                            </div>
                          ) : null,
                        )}
                        {ticketOptionGroupsForPicker.every(
                          (group) => group.options.length === 0,
                        ) ? (
                          <div className="ticket-picker-empty">No matching tickets</div>
                        ) : null}
                      </Combobox.List>
                    </div>
                  )}
                </Combobox.Root>
              </div>
              <div className="modal-field ticket-space-field">
                <label>Space</label>
                <select
                  value={editingEntry.client}
                  onChange={(e) =>
                    onEditEntry({ ...editingEntry, client: e.target.value }, editingEntryDateKey)
                  }
                  tabIndex={4}
                >
                  <option value="">Select Space</option>
                  {clients.map((client) => (
                    <option key={client} value={client}>
                      {client}
                    </option>
                  ))}
                </select>
              </div>
              <div className="modal-field ticket-number-field">
                <label>Ticket #</label>
                <input
                  type="text"
                  value={editingEntry.ticket}
                  onChange={(e) =>
                    onEditEntry({ ...editingEntry, ticket: e.target.value }, editingEntryDateKey)
                  }
                  tabIndex={5}
                />
              </div>
              <div className="modal-field ticket-name-field">
                <label htmlFor="editing-ticket-name">Ticket name</label>
                <input
                  id="editing-ticket-name"
                  type="text"
                  value={ticketNameDraft}
                  aria-invalid={Boolean(ticketNameError)}
                  aria-describedby={ticketNameError ? "editing-ticket-name-error" : undefined}
                  onChange={(e) => {
                    setTicketNameDraft(e.target.value);
                    setTicketNameError("");
                  }}
                  placeholder="Add a name for this ticket"
                  tabIndex={6}
                />
                {ticketNameError && (
                  <div id="editing-ticket-name-error" role="alert">
                    {ticketNameError}
                  </div>
                )}
              </div>
            </div>
            <div className="modal-field">
              <label>Description</label>
              <textarea
                ref={descriptionRef}
                value={editingEntry.description}
                onChange={(e) =>
                  onEditEntry({ ...editingEntry, description: e.target.value }, editingEntryDateKey)
                }
                onInput={(e) => resizeDescriptionTextarea(e.currentTarget)}
                rows={1}
                style={{ overflow: "hidden" }}
                tabIndex={6}
              />
            </div>
            <div className="modal-field">
              <label>Tags</label>
              <select
                multiple
                value={normalizedSelectedTags}
                onChange={handleTagSelectionChange}
                tabIndex={7}
                size={Math.max(4, Math.min(availableTagTypes.length || 0, 8))}
                disabled={availableTagTypes.length === 0}
              >
                {availableTagTypes.length > 0 ? (
                  availableTagTypes.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))
                ) : (
                  <option value="" disabled>
                    No tag types configured
                  </option>
                )}
              </select>
              <div className="modal-helper-text">Hold Ctrl or Cmd to choose multiple tags.</div>
            </div>
            <div className="modal-field modal-field-checkbox">
              <label>
                <input
                  type="checkbox"
                  checked={editingEntry.disabled || false}
                  disabled={isEntryUntracked?.(editingEntry)}
                  onChange={(e) => {
                    if (isEntryUntracked?.(editingEntry) && e.target.checked) return;
                    onEditEntry(
                      { ...editingEntry, disabled: e.target.checked },
                      editingEntryDateKey,
                    );
                  }}
                  tabIndex={8}
                />
                Logged
              </label>
            </div>
            <div className="modal-buttons">
              {editingEntry.isNew ? (
                <button
                  className="btn-cancel"
                  onClick={() => setShowCloseConfirm(true)}
                  tabIndex={10}
                >
                  Discard
                </button>
              ) : (
                <button
                  className="btn-cancel"
                  onClick={() => onEditEntry(null, null)}
                  tabIndex={10}
                >
                  Cancel
                </button>
              )}
              <button
                className="btn-save"
                onClick={() => void handleSave()}
                disabled={
                  Boolean(ticketNameDraft.trim()) &&
                  (!editingEntry.client.trim() || !editingEntry.ticket.trim())
                }
                tabIndex={9}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {showCloseConfirm && (
        <div className="calendar-modal-overlay" onClick={() => setShowCloseConfirm(false)}>
          <div
            className="calendar-modal"
            style={{ maxWidth: "400px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3>Discard Entry?</h3>
            <p>Are you sure you want to discard this new entry? This action cannot be undone.</p>
            <div className="modal-buttons">
              <button className="btn-cancel" onClick={() => setShowCloseConfirm(false)}>
                Cancel
              </button>
              <button className="btn-save" onClick={handleDiscardNewEntry}>
                Discard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default CalendarView;
