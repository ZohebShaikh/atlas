import { useState } from "react";
import {
  Box,
  Button,
  Chip,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { StreamLog, StreamLogEntry } from "../useStreamLog";

const KIND_COLORS: Record<string, string> = {
  status: "text.secondary",
  error: "error.main",
};

/**
 * A subscription's event log: per-type counts, a filter, a pause switch, and rows that expand to
 * the full event. Pausing freezes the view; events keep being counted underneath.
 */
export function StreamLogView({ log }: { log: StreamLog }) {
  const [filter, setFilter] = useState("all");
  const [paused, setPaused] = useState<StreamLogEntry[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  const source = paused ?? log.entries;
  const shown =
    filter === "all" ? source : source.filter((entry) => entry.kind === filter);
  const kinds = Object.keys(log.counts).sort();

  return (
    <Stack spacing={1}>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
      >
        <Typography variant="body2" fontWeight={600}>
          {log.total.toLocaleString()} events
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {log.rate.toFixed(1)}/s
        </Typography>
        {kinds.map((kind) => (
          <Chip
            key={kind}
            size="small"
            variant="outlined"
            label={`${kind} ×${log.counts[kind]}`}
          />
        ))}
        <Box flexGrow={1} />
        <TextField
          select
          size="small"
          label="show"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          sx={{ minWidth: 160 }}
        >
          {["all", ...kinds, "status", "error"].map((kind) => (
            <MenuItem key={kind} value={kind}>
              {kind}
            </MenuItem>
          ))}
        </TextField>
        <Button
          size="small"
          onClick={() => setPaused((current) => (current ? null : log.entries))}
        >
          {paused ? "Resume view" : "Pause view"}
        </Button>
        <Button
          size="small"
          onClick={() => {
            log.clear();
            setPaused(null);
          }}
        >
          Clear
        </Button>
      </Stack>

      <Box
        component="ol"
        data-testid="stream-log"
        sx={{
          m: 0,
          p: 0,
          listStyle: "none",
          maxHeight: 280,
          overflow: "auto",
          border: 1,
          borderColor: "divider",
          borderRadius: 1,
          fontFamily: "monospace",
          fontSize: 12,
        }}
      >
        {shown.length === 0 && (
          <Box component="li" sx={{ px: 1, py: 0.5, color: "text.disabled" }}>
            (nothing yet)
          </Box>
        )}
        {shown.map((entry) => (
          <Box
            component="li"
            key={entry.id}
            sx={{
              borderBottom: 1,
              borderColor: "divider",
              "&:last-child": { borderBottom: 0 },
            }}
          >
            <Box
              onClick={() =>
                entry.detail !== undefined &&
                setOpenId(openId === entry.id ? null : entry.id)
              }
              sx={{
                display: "flex",
                gap: 1,
                px: 1,
                py: 0.25,
                cursor: entry.detail !== undefined ? "pointer" : "default",
                "&:hover": { bgcolor: "action.hover" },
              }}
            >
              <Box
                component="span"
                sx={{ color: "text.disabled", flexShrink: 0 }}
              >
                {new Date(entry.receivedAt).toLocaleTimeString()}
              </Box>
              <Box
                component="span"
                sx={{
                  width: 40,
                  textAlign: "right",
                  color: "text.secondary",
                  flexShrink: 0,
                }}
              >
                {entry.sequence !== undefined ? `#${entry.sequence}` : ""}
              </Box>
              <Box
                component="span"
                sx={{
                  fontWeight: 600,
                  flexShrink: 0,
                  color: KIND_COLORS[entry.kind] ?? "primary.main",
                }}
              >
                {entry.kind}
              </Box>
              <Box
                component="span"
                sx={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {entry.summary}
              </Box>
            </Box>
            {openId === entry.id && (
              <Box
                component="pre"
                sx={{
                  m: 0,
                  px: 1,
                  pb: 1,
                  maxHeight: 240,
                  overflow: "auto",
                  fontSize: 11,
                }}
              >
                {JSON.stringify(entry.detail, null, 2)}
              </Box>
            )}
          </Box>
        ))}
      </Box>
    </Stack>
  );
}
