import { useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import {
  useNodeEvents,
  useTiledStreamContext,
  type UseNodeEventsResult,
} from "../hooks";
import type { NodeSubscriptionOptions } from "../NodeSubscription";
import { fetchArrayRegion, fetchTablePartition } from "../tiledRest";
import type {
  ChildCreated,
  ChildMetadataUpdated,
  StreamArrayData,
  SubscriptionStatus,
  TiledEvent,
  Transport,
} from "../types";
import { useStreamLog, type StreamLog } from "../useStreamLog";
import { ArrayPreview } from "./ArrayPreview";
import { StreamLogView } from "./StreamLogView";

export type PanelMode = "container" | "array" | "table" | "generic";

export function modeForFamily(family: string | null | undefined): PanelMode {
  if (family === "container" || family === "array" || family === "table")
    return family;
  if (family === "sparse") return "array";
  return "generic";
}

export const TRANSPORT_LABELS: Record<Transport, string> = {
  glazed: "glazed (GraphQL, via proxy)",
  tiled: "Tiled websocket (direct, via proxy)",
};

interface Draft {
  start: string;
  reconnect: boolean;
  reconnectDelay: string;
  maxReconnectDelay: string;
  maxReconnectAttempts: string;
  fetchData: boolean;
}

const DEFAULT_DRAFT: Draft = {
  start: "",
  reconnect: true,
  reconnectDelay: "1000",
  maxReconnectDelay: "30000",
  maxReconnectAttempts: "",
  fetchData: true,
};

interface Committed {
  subscription: NodeSubscriptionOptions;
  fetchData: boolean;
}

function commit(draft: Draft): Committed {
  const number = (value: string) =>
    value.trim() === "" || Number.isNaN(Number(value))
      ? undefined
      : Number(value);
  return {
    subscription: {
      start: number(draft.start),
      reconnect: draft.reconnect,
      reconnectDelay: number(draft.reconnectDelay),
      maxReconnectDelay: number(draft.maxReconnectDelay),
      maxReconnectAttempts: number(draft.maxReconnectAttempts),
    },
    fetchData: draft.fetchData,
  };
}

export interface SubscriptionPanelProps {
  initialPath: string;
  initialMode: PanelMode;
  initialTransport: Transport;
  /** Subscribe as soon as the panel opens, with the default options. Default true. */
  autoSubscribe?: boolean;
  onRemove: () => void;
  /** Open another panel, e.g. on a child a container subscription just reported. */
  onSubscribeChild: (path: string, mode: PanelMode) => void;
}

/**
 * One subscription: pick a node, transport and options, subscribe, and watch what arrives.
 * Options are staged and only apply on Subscribe, since each change opens a new stream.
 */
export function SubscriptionPanel({
  initialPath,
  initialMode,
  initialTransport,
  autoSubscribe = true,
  onRemove,
  onSubscribeChild,
}: SubscriptionPanelProps) {
  const [path, setPath] = useState(initialPath);
  const [mode, setMode] = useState<PanelMode>(initialMode);
  const [transport, setTransport] = useState<Transport>(initialTransport);
  const [draft, setDraft] = useState<Draft>(DEFAULT_DRAFT);
  const [active, setActive] = useState<Committed | null>(() =>
    autoSubscribe ? commit(DEFAULT_DRAFT) : null,
  );
  const [generation, setGeneration] = useState(0);
  const log = useStreamLog();
  const locked = active !== null;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const subscribe = () => {
    log.pushNote("status", `subscribe ${path || "/"} via ${transport}`);
    setActive(commit(draft));
    setGeneration((value) => value + 1);
  };

  const field = (key: keyof Draft, label: string, placeholder: string) => (
    <TextField
      size="small"
      label={label}
      placeholder={placeholder}
      value={draft[key] as string}
      disabled={locked}
      onChange={(event) => set(key, event.target.value as never)}
      sx={{ width: 150 }}
      slotProps={{ inputLabel: { shrink: true } }}
    />
  );

  return (
    <Paper variant="outlined" sx={{ p: 2 }} data-testid="subscription-panel">
      <Stack spacing={1.5}>
        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          flexWrap="wrap"
          useFlexGap
        >
          <TextField
            size="small"
            label="node path"
            value={path}
            disabled={locked}
            onChange={(event) => setPath(event.target.value)}
            sx={{ flex: 1, minWidth: 260 }}
            slotProps={{ htmlInput: { style: { fontFamily: "monospace" } } }}
          />
          <TextField
            select
            size="small"
            label="view"
            value={mode}
            disabled={locked}
            onChange={(event) => setMode(event.target.value as PanelMode)}
            sx={{ width: 130 }}
          >
            {(["container", "array", "table", "generic"] as PanelMode[]).map(
              (value) => (
                <MenuItem key={value} value={value}>
                  {value}
                </MenuItem>
              ),
            )}
          </TextField>
          <TextField
            select
            size="small"
            label="transport"
            value={transport}
            disabled={locked}
            onChange={(event) => setTransport(event.target.value as Transport)}
            sx={{ width: 270 }}
          >
            {(Object.keys(TRANSPORT_LABELS) as Transport[]).map((value) => (
              <MenuItem key={value} value={value}>
                {TRANSPORT_LABELS[value]}
              </MenuItem>
            ))}
          </TextField>
          {locked ? (
            <Button
              variant="outlined"
              onClick={() => {
                log.pushNote("status", "unsubscribed");
                setActive(null);
              }}
            >
              Unsubscribe
            </Button>
          ) : (
            <Button variant="contained" onClick={subscribe}>
              Subscribe
            </Button>
          )}
          <Button color="inherit" onClick={onRemove}>
            Remove
          </Button>
        </Stack>

        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          flexWrap="wrap"
          useFlexGap
        >
          {field("start", "start (replay from)", "live only")}
          {field("reconnectDelay", "reconnect delay ms", "1000")}
          {field("maxReconnectDelay", "max delay ms", "30000")}
          {field("maxReconnectAttempts", "max attempts", "unlimited")}
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={draft.reconnect}
                disabled={locked}
                onChange={(event) => set("reconnect", event.target.checked)}
              />
            }
            label={<Typography variant="body2">auto-reconnect</Typography>}
          />
          {(mode === "array" || mode === "table") && (
            <FormControlLabel
              control={
                <Checkbox
                  size="small"
                  checked={draft.fetchData}
                  disabled={locked}
                  onChange={(event) => set("fetchData", event.target.checked)}
                />
              }
              label={
                <Typography
                  variant="body2"
                  title="Events carry no payload; fetch it from Tiled"
                >
                  fetch written data
                </Typography>
              }
            />
          )}
        </Stack>

        {active && (
          <Box key={generation}>
            <ActiveBody
              path={path}
              mode={mode}
              transport={transport}
              options={active}
              log={log}
              onSubscribeChild={onSubscribeChild}
            />
          </Box>
        )}

        <StreamLogView log={log} />
      </Stack>
    </Paper>
  );
}

interface BodyProps {
  path: string;
  mode: PanelMode;
  transport: Transport;
  options: Committed;
  log: StreamLog;
  onSubscribeChild: (path: string, mode: PanelMode) => void;
}

/** Subscribes once for the panel and hands events to the body for its mode. */
function ActiveBody({
  path,
  mode,
  transport,
  options,
  log,
  onSubscribeChild,
}: BodyProps) {
  const handlers = useRef<(event: TiledEvent) => void>(() => {});
  const result = useNodeEvents(path, {
    ...options.subscription,
    transport,
    onEvent: (event) => {
      log.pushEvent(event);
      handlers.current(event);
    },
    onStatus: (status) => log.pushNote("status", status),
    onError: (error) =>
      log.pushNote(
        "error",
        `${error.code !== undefined ? `(${error.code}) ` : ""}${error.message}`,
      ),
  });
  const register = (handler: (event: TiledEvent) => void) => {
    handlers.current = handler;
  };

  return (
    <Stack spacing={1}>
      <StatusLine result={result} log={log} />
      {mode === "container" && (
        <ContainerBody
          path={path}
          register={register}
          onSubscribeChild={onSubscribeChild}
        />
      )}
      {mode === "array" && (
        <ArrayBody
          path={path}
          register={register}
          fetchData={options.fetchData}
        />
      )}
      {mode === "table" && (
        <TableDataBody
          path={path}
          register={register}
          fetchData={options.fetchData}
        />
      )}
      {mode === "generic" && <GenericBody register={register} />}
    </Stack>
  );
}

type Register = (handler: (event: TiledEvent) => void) => void;

const STATUS_COLORS: Record<SubscriptionStatus, string> = {
  idle: "grey.400",
  connecting: "warning.light",
  reconnecting: "warning.main",
  connected: "success.main",
  error: "error.main",
};

function StatusLine({
  result,
  log,
}: {
  result: UseNodeEventsResult;
  log: StreamLog;
}) {
  return (
    <Stack spacing={0.5}>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
      >
        <Box
          sx={{
            width: 10,
            height: 10,
            borderRadius: "50%",
            bgcolor: STATUS_COLORS[result.status],
          }}
        />
        <Typography
          variant="body2"
          fontWeight={600}
          data-testid="subscription-status"
        >
          {result.status}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          last sequence {log.lastSequence ?? "-"}
          {log.lastSequence !== undefined &&
            ` · a reconnect resumes from start=${log.lastSequence + 1}`}
          {result.subscription &&
            ` · duplicates dropped ${result.subscription.getDroppedCount()}`}
        </Typography>
        <Box flexGrow={1} />
        <Button size="small" onClick={result.disconnect}>
          disconnect
        </Button>
        <Button size="small" onClick={result.reconnect}>
          reconnect
        </Button>
      </Stack>
      {result.error && (
        <Alert
          severity={result.status === "error" ? "error" : "warning"}
          sx={{ py: 0 }}
        >
          {result.error.code !== undefined && `(close ${result.error.code}) `}
          {result.error.message}
        </Alert>
      )}
    </Stack>
  );
}

interface ChildRow {
  key: string;
  structureFamily?: string;
  createdAt?: string;
  updatedAt?: string;
  metadataKeys: string[];
  exitStatus?: string;
}

function ContainerBody({
  path,
  register,
  onSubscribeChild,
}: {
  path: string;
  register: Register;
  onSubscribeChild: (path: string, mode: PanelMode) => void;
}) {
  const [children, setChildren] = useState<Record<string, ChildRow>>({});
  register((event) => {
    if (
      event.__typename !== "ChildCreated" &&
      event.__typename !== "ChildMetadataUpdated"
    )
      return;
    const message = event as ChildCreated | ChildMetadataUpdated;
    const stop = message.metadata?.stop as { exit_status?: string } | undefined;
    setChildren((current) => {
      const previous = current[message.key];
      const created = message.__typename === "ChildCreated";
      return {
        ...current,
        [message.key]: {
          key: message.key,
          structureFamily: created
            ? (message as ChildCreated).structureFamily
            : previous?.structureFamily,
          createdAt: created ? message.timestamp : previous?.createdAt,
          updatedAt: created ? previous?.updatedAt : message.timestamp,
          metadataKeys: Object.keys(message.metadata ?? {}),
          exitStatus: stop?.exit_status ?? previous?.exitStatus,
        },
      };
    });
  });
  const rows = Object.values(children);

  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        Direct children only. Data written further down does not show here:
        subscribe to that node.
      </Typography>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>key</TableCell>
            <TableCell>family</TableCell>
            <TableCell>created</TableCell>
            <TableCell>updated</TableCell>
            <TableCell>metadata</TableCell>
            <TableCell>stop</TableCell>
            <TableCell />
          </TableRow>
        </TableHead>
        <TableBody sx={{ "& td": { fontFamily: "monospace", fontSize: 12 } }}>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} sx={{ color: "text.disabled" }}>
                (no child events since subscribing)
              </TableCell>
            </TableRow>
          )}
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>{row.key}</TableCell>
              <TableCell>{row.structureFamily ?? "?"}</TableCell>
              <TableCell>{row.createdAt?.slice(11, 19) ?? "-"}</TableCell>
              <TableCell>{row.updatedAt?.slice(11, 19) ?? "-"}</TableCell>
              <TableCell>{row.metadataKeys.join(", ") || "-"}</TableCell>
              <TableCell>{row.exitStatus ?? "-"}</TableCell>
              <TableCell align="right">
                <Button
                  size="small"
                  onClick={() =>
                    onSubscribeChild(
                      path ? `${path}/${row.key}` : row.key,
                      modeForFamily(row.structureFamily),
                    )
                  }
                >
                  Subscribe
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}

/** Fetch the latest region an event points at; drops responses older than the newest request. */
function useLatestFetch<T>() {
  const [state, setState] = useState<{
    value?: T;
    error?: string;
    label?: string;
  }>({});
  const latest = useRef(0);
  const run = (label: string, load: () => Promise<T>) => {
    const id = ++latest.current;
    load().then(
      (value) => id === latest.current && setState({ value, label }),
      (error: Error) =>
        id === latest.current && setState({ error: error.message, label }),
    );
  };
  return [state, run] as const;
}

function ArrayBody({
  path,
  register,
  fetchData,
}: {
  path: string;
  register: Register;
  fetchData: boolean;
}) {
  const { tiledUrl } = useTiledStreamContext();
  const [latest, setLatest] = useState<StreamArrayData>();
  const [region, fetchRegion] = useLatestFetch<unknown>();
  register((event) => {
    if (event.__typename !== "StreamArrayData") return;
    setLatest(event);
    if (fetchData)
      fetchRegion(`#${event.sequence}`, () =>
        fetchArrayRegion(tiledUrl, path, event.offset, event.shape),
      );
  });

  if (!latest) return <Caption>waiting for array data…</Caption>;
  return (
    <Stack direction="row" spacing={2} alignItems="flex-start">
      {fetchData &&
        (region.error ? (
          <Alert severity="error">{region.error}</Alert>
        ) : region.value !== undefined ? (
          <ArrayPreview payload={region.value} />
        ) : (
          <Caption>fetching…</Caption>
        ))}
      <Box
        component="dl"
        sx={{
          m: 0,
          display: "grid",
          gridTemplateColumns: "auto auto",
          columnGap: 2,
          fontFamily: "monospace",
          fontSize: 12,
        }}
      >
        <dt>sequence</dt>
        <dd style={{ margin: 0 }}>{latest.sequence}</dd>
        <dt>shape</dt>
        <dd style={{ margin: 0 }}>[{latest.shape.join(", ")}]</dd>
        <dt>offset</dt>
        <dd style={{ margin: 0 }}>
          {latest.offset ? `[${latest.offset.join(", ")}]` : "null (full)"}
        </dd>
        <dt>shown</dt>
        <dd style={{ margin: 0 }}>{region.label ?? "-"}</dd>
      </Box>
    </Stack>
  );
}

function TableDataBody({
  path,
  register,
  fetchData,
}: {
  path: string;
  register: Register;
  fetchData: boolean;
}) {
  const { tiledUrl } = useTiledStreamContext();
  const [count, setCount] = useState(0);
  const [rows, fetchRows] = useLatestFetch<Record<string, unknown[]>>();
  register((event) => {
    if (event.__typename !== "StreamTableData") return;
    setCount((value) => value + 1);
    if (fetchData)
      fetchRows(
        `partition ${event.partition ?? 0} after #${event.sequence}`,
        () => fetchTablePartition(tiledUrl, path, event.partition ?? 0),
      );
  });

  const columns = rows.value ? Object.keys(rows.value) : [];
  const length = columns.length ? (rows.value?.[columns[0]]?.length ?? 0) : 0;
  const from = Math.max(0, length - 50);
  return (
    <Stack spacing={1}>
      <Caption>
        {count} table-data events
        {rows.label &&
          ` · showing ${rows.label} (${length} rows${length > 50 ? ", last 50" : ""})`}
      </Caption>
      {rows.error && <Alert severity="error">{rows.error}</Alert>}
      {columns.length > 0 && (
        <Box sx={{ maxHeight: 260, overflow: "auto" }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>#</TableCell>
                {columns.map((column) => (
                  <TableCell key={column}>{column}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody
              sx={{ "& td": { fontFamily: "monospace", fontSize: 12 } }}
            >
              {Array.from({ length: length - from }, (_, i) => from + i).map(
                (index) => (
                  <TableRow key={index}>
                    <TableCell sx={{ color: "text.disabled" }}>
                      {index}
                    </TableCell>
                    {columns.map((column) => (
                      <TableCell key={column}>
                        {formatCell(rows.value?.[column]?.[index])}
                      </TableCell>
                    ))}
                  </TableRow>
                ),
              )}
            </TableBody>
          </Table>
        </Box>
      )}
    </Stack>
  );
}

function GenericBody({ register }: { register: Register }) {
  const [last, setLast] = useState<TiledEvent>();
  register(setLast);
  return (
    <Box
      component="pre"
      sx={{ m: 0, maxHeight: 200, overflow: "auto", fontSize: 11 }}
    >
      {last ? JSON.stringify(last, null, 2) : "(no events yet)"}
    </Box>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return (
    <Typography variant="caption" color="text.secondary">
      {children}
    </Typography>
  );
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number")
    return Number.isInteger(value) ? String(value) : value.toPrecision(6);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
