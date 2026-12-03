import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sequenceOf, type TiledEvent } from "./types";

/** One row of a subscription's event log. */
export interface StreamLogEntry {
  id: number;
  receivedAt: number;
  /** The event's `__typename`, or `status` / `error` for lifecycle notes. */
  kind: string;
  sequence?: number;
  summary: string;
  detail?: unknown;
}

export interface StreamLog {
  /** Newest first. */
  entries: StreamLogEntry[];
  /** Events per type since the last clear. Lifecycle notes are not counted. */
  counts: Record<string, number>;
  total: number;
  lastSequence?: number;
  /** Events per second over the last few seconds. */
  rate: number;
  pushEvent: (event: TiledEvent) => void;
  pushNote: (kind: "status" | "error", summary: string) => void;
  clear: () => void;
}

const RATE_WINDOW_MS = 5_000;

/**
 * A bounded, newest-first log that re-renders at most once per animation frame, however fast
 * events arrive: they land in refs, and React state is updated on a schedule.
 */
export function useStreamLog(limit = 200): StreamLog {
  const buffer = useRef<StreamLogEntry[]>([]);
  const counts = useRef<Record<string, number>>({});
  const total = useRef(0);
  const lastSequence = useRef<number | undefined>(undefined);
  const arrivals = useRef<number[]>([]);
  const nextId = useRef(1);
  const frame = useRef<number | null>(null);

  const [snapshot, setSnapshot] = useState({
    entries: [] as StreamLogEntry[],
    counts: {} as Record<string, number>,
    total: 0,
    lastSequence: undefined as number | undefined,
    rate: 0,
  });

  const flush = useCallback(() => {
    frame.current = null;
    const now = Date.now();
    arrivals.current = arrivals.current.filter(
      (at) => now - at < RATE_WINDOW_MS,
    );
    setSnapshot({
      entries: buffer.current.slice(),
      counts: { ...counts.current },
      total: total.current,
      lastSequence: lastSequence.current,
      rate: arrivals.current.length / (RATE_WINDOW_MS / 1000),
    });
  }, []);

  const schedule = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(flush);
  }, [flush]);

  const add = useCallback(
    (entry: Omit<StreamLogEntry, "id" | "receivedAt">) => {
      buffer.current.unshift({
        ...entry,
        id: nextId.current++,
        receivedAt: Date.now(),
      });
      if (buffer.current.length > limit) buffer.current.length = limit;
      schedule();
    },
    [limit, schedule],
  );

  const pushEvent = useCallback(
    (event: TiledEvent) => {
      counts.current[event.__typename] =
        (counts.current[event.__typename] ?? 0) + 1;
      total.current += 1;
      arrivals.current.push(Date.now());
      const sequence = sequenceOf(event);
      if (sequence !== undefined) lastSequence.current = sequence;
      add({
        kind: event.__typename,
        sequence,
        summary: summarize(event),
        detail: event,
      });
    },
    [add],
  );

  const pushNote = useCallback(
    (kind: "status" | "error", summary: string) => add({ kind, summary }),
    [add],
  );

  const clear = useCallback(() => {
    buffer.current = [];
    counts.current = {};
    total.current = 0;
    lastSequence.current = undefined;
    arrivals.current = [];
    schedule();
  }, [schedule]);

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  return useMemo(
    () => ({ ...snapshot, pushEvent, pushNote, clear }),
    [snapshot, pushEvent, pushNote, clear],
  );
}

/** One line describing an event. */
export function summarize(event: TiledEvent): string {
  switch (event.__typename) {
    case "ContainerSchema":
    case "TableSchema":
      return `schema v${event.version}`;
    case "ArraySchema": {
      const { kind, itemsize, endianness } = event.dataType;
      return `schema v${event.version} · dtype ${kind}${itemsize} ${endianness}`;
    }
    case "ChildCreated":
      return `${event.key} [${event.structureFamily}]`;
    case "ChildMetadataUpdated": {
      const keys = Object.keys(event.metadata ?? {}).join(", ") || "(empty)";
      return `${event.key} · metadata keys: ${keys}`;
    }
    case "StreamArrayData":
      return `shape [${event.shape.join(", ")}]${
        event.offset
          ? ` at offset [${event.offset.join(", ")}]`
          : " · full write"
      }`;
    case "ArrayRef":
      return `ref shape [${event.shape.join(", ")}]`;
    case "StreamTableData":
      return `partition ${event.partition ?? "-"}${event.append ? " · append" : " · overwrite"}`;
  }
}
