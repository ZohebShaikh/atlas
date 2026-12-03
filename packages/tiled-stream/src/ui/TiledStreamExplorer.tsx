import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  Link,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import {
  TiledStreamProvider,
  useTiledStreamContext,
  type TiledStreamConfig,
} from "../hooks";
import {
  getStructureFamily,
  listChildren,
  type TiledChild,
} from "../tiledRest";
import type { Transport } from "../types";
import {
  SubscriptionPanel,
  TRANSPORT_LABELS,
  modeForFamily,
  type PanelMode,
} from "./SubscriptionPanel";

interface PanelEntry {
  id: number;
  path: string;
  mode: PanelMode;
  transport: Transport;
}

/**
 * A page for subscribing to live Tiled events from behind oauth2-proxy: browse to a node, add
 * subscriptions, and watch each one's events, status and reconnects.
 */
export function TiledStreamExplorer({
  config,
}: {
  config?: TiledStreamConfig;
}) {
  return (
    <TiledStreamProvider config={config}>
      <ExplorerBody />
    </TiledStreamProvider>
  );
}

function ExplorerBody() {
  const [path, setPath] = useState("");
  const [transport, setTransport] = useState<Transport>("glazed");
  const [panels, setPanels] = useState<PanelEntry[]>([]);
  const [nextId, setNextId] = useState(1);

  const addPanel = useCallback(
    (
      panelPath: string,
      mode: PanelMode,
      panelTransport: Transport = transport,
    ) => {
      setPanels((current) => [
        { id: nextId, path: panelPath, mode, transport: panelTransport },
        ...current,
      ]);
      setNextId((value) => value + 1);
    },
    [nextId, transport],
  );

  return (
    <Box
      sx={{
        display: "grid",
        gap: 2,
        p: 2,
        gridTemplateColumns: { xs: "1fr", lg: "minmax(320px, 420px) 1fr" },
        alignItems: "start",
      }}
    >
      <Stack spacing={2}>
        <NodeBrowser
          path={path}
          onPathChange={setPath}
          transport={transport}
          onTransportChange={setTransport}
          onSubscribe={addPanel}
        />
        <ThingsToTry />
      </Stack>

      <Stack spacing={2}>
        <Typography variant="h6">
          Subscriptions{panels.length > 0 && ` (${panels.length})`}
        </Typography>
        {panels.length === 0 && (
          <Paper variant="outlined" sx={{ p: 2, borderStyle: "dashed" }}>
            <Typography variant="body2" color="text.secondary">
              Pick a node and press <b>Subscribe</b>. Every glazed subscription
              shares one websocket; each direct Tiled subscription opens its
              own.
            </Typography>
          </Paper>
        )}
        {panels.map((panel) => (
          <SubscriptionPanel
            key={panel.id}
            initialPath={panel.path}
            initialMode={panel.mode}
            initialTransport={panel.transport}
            onSubscribeChild={(childPath, mode) =>
              addPanel(childPath, mode, panel.transport)
            }
            onRemove={() =>
              setPanels((current) => current.filter((p) => p.id !== panel.id))
            }
          />
        ))}
      </Stack>
    </Box>
  );
}

function NodeBrowser({
  path,
  onPathChange,
  transport,
  onTransportChange,
  onSubscribe,
}: {
  path: string;
  onPathChange: (path: string) => void;
  transport: Transport;
  onTransportChange: (transport: Transport) => void;
  onSubscribe: (path: string, mode: PanelMode) => void;
}) {
  const { tiledUrl } = useTiledStreamContext();
  const [draft, setDraft] = useState(path);
  const [children, setChildren] = useState<TiledChild[]>([]);
  const [count, setCount] = useState(0);
  const [family, setFamily] = useState<string>();
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => setDraft(path), [path]);

  useEffect(() => {
    let cancelled = false;
    setError(undefined);
    getStructureFamily(tiledUrl, path)
      .then(async (value) => {
        if (cancelled) return;
        setFamily(value);
        if (value !== "container") return setChildren([]);
        const result = await listChildren(tiledUrl, path);
        if (cancelled) return;
        setChildren(result.children);
        setCount(result.count);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, [tiledUrl, path, refresh]);

  const segments = path.split("/").filter(Boolean);

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="h6">Node</Typography>
        <TextField
          select
          size="small"
          label="transport for new subscriptions"
          value={transport}
          onChange={(event) =>
            onTransportChange(event.target.value as Transport)
          }
        >
          {(Object.keys(TRANSPORT_LABELS) as Transport[]).map((value) => (
            <MenuItem key={value} value={value}>
              {TRANSPORT_LABELS[value]}
            </MenuItem>
          ))}
        </TextField>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onPathChange(draft.replace(/^\/+|\/+$/g, ""));
          }}
        >
          <TextField
            size="small"
            fullWidth
            label="path (empty is the root)"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            slotProps={{ htmlInput: { style: { fontFamily: "monospace" } } }}
          />
        </form>
        <Breadcrumbs maxItems={6} sx={{ fontSize: 13 }}>
          <Link component="button" onClick={() => onPathChange("")}>
            root
          </Link>
          {segments.map((segment, i) => (
            <Link
              key={i}
              component="button"
              onClick={() => onPathChange(segments.slice(0, i + 1).join("/"))}
            >
              {segment}
            </Link>
          ))}
        </Breadcrumbs>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="body2" color="text.secondary" flexGrow={1}>
            {path || "/"} is {family ?? "…"}
            {family === "container" && ` · ${count} children`}
          </Typography>
          <Button size="small" onClick={() => setRefresh((v) => v + 1)}>
            Refresh
          </Button>
          <Button
            size="small"
            variant="contained"
            disabled={!family}
            onClick={() => onSubscribe(path, modeForFamily(family))}
          >
            Subscribe
          </Button>
        </Stack>
        {error && <Alert severity="error">{error}</Alert>}
        {children.length > 0 && (
          <List
            dense
            sx={{
              maxHeight: 320,
              overflow: "auto",
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
            }}
          >
            {children.map((child) => (
              <ListItemButton
                key={child.key}
                onClick={() =>
                  onPathChange(path ? `${path}/${child.key}` : child.key)
                }
              >
                <ListItemText
                  primary={child.key}
                  secondary={child.structureFamily}
                  slotProps={{
                    primary: { fontFamily: "monospace", fontSize: 13 },
                  }}
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </Stack>
    </Paper>
  );
}

function ThingsToTry() {
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="subtitle2" gutterBottom>
        Things to try
      </Typography>
      <Box
        component="ul"
        sx={{ pl: 2, m: 0, "& li": { mb: 0.75 }, typography: "body2" }}
      >
        <li>
          Subscribe to a visit container, then start a scan. Each run appears as
          a child; press its <b>Subscribe</b> to follow it, then its{" "}
          <code>primary</code> table and detector array.
        </li>
        <li>
          Press <b>disconnect</b>, let a few events happen, then{" "}
          <b>reconnect</b>. The missed events replay once, from{" "}
          <code>start = last + 1</code>.
        </li>
        <li>
          Subscribe with <b>start = 0</b> to replay everything the streaming
          cache still holds.
        </li>
        <li>
          Subscribe to the same node with the <b>Tiled websocket</b> transport.
          Behind oauth2-proxy it fails (close 1006): the proxy adds{" "}
          <code>Authorization: Bearer</code>, which Tiled's websocket rejects
          with HTTP 400. glazed turns that header into the first-frame auth
          message Tiled does accept.
        </li>
        <li>
          Restart glazed or Tiled while subscribed: the panel backs off and
          resumes.
        </li>
      </Box>
    </Paper>
  );
}
