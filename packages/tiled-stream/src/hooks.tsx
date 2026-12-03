import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  NodeSubscription,
  type NodeSubscriptionOptions,
} from "./NodeSubscription";
import {
  createGlazedTransport,
  createTiledTransport,
  type EventTransport,
} from "./transports";
import type {
  SubscriptionError,
  SubscriptionStatus,
  TiledEvent,
  Transport,
} from "./types";

export interface TiledStreamConfig {
  /** glazed's websocket endpoint. Default `/api/glazed/subscribe`. */
  glazedUrl?: string;
  /** Tiled's `/api/v1`, as the UI's proxy exposes it. Default `/api/data`. */
  tiledUrl?: string;
}

interface TiledStreamContextValue {
  transports: Record<Transport, EventTransport>;
  tiledUrl: string;
}

const TiledStreamContext = createContext<TiledStreamContextValue | null>(null);

/** Provides the transports subscriptions use. glazed's socket is shared by every subscription. */
export function TiledStreamProvider({
  config = {},
  children,
}: {
  config?: TiledStreamConfig;
  children: ReactNode;
}) {
  const { glazedUrl = "/api/glazed/subscribe", tiledUrl = "/api/data" } =
    config;
  const transports = useMemo(
    () => ({
      glazed: createGlazedTransport(glazedUrl),
      tiled: createTiledTransport(tiledUrl),
    }),
    [glazedUrl, tiledUrl],
  );
  useEffect(
    () => () => Object.values(transports).forEach((t) => t.dispose()),
    [transports],
  );
  const value = useMemo(
    () => ({ transports, tiledUrl }),
    [transports, tiledUrl],
  );
  return (
    <TiledStreamContext.Provider value={value}>
      {children}
    </TiledStreamContext.Provider>
  );
}

export function useTiledStreamContext(): TiledStreamContextValue {
  const context = useContext(TiledStreamContext);
  if (!context)
    throw new Error("useNodeEvents needs a <TiledStreamProvider> above it");
  return context;
}

export interface UseNodeEventsOptions extends NodeSubscriptionOptions {
  transport?: Transport;
  /** Subscribe only while true. Default true. */
  enabled?: boolean;
  /**
   * Called for every event, in order. Prefer this to keeping events in state: a fast stream would
   * otherwise re-render once per event.
   */
  onEvent?: (event: TiledEvent) => void;
  onStatus?: (status: SubscriptionStatus) => void;
  onError?: (error: SubscriptionError) => void;
}

export interface UseNodeEventsResult {
  status: SubscriptionStatus;
  error?: SubscriptionError;
  /** Read from the subscription when the status changes, not on every event. */
  lastSequence?: number;
  subscription: NodeSubscription | null;
  disconnect: () => void;
  reconnect: () => void;
}

/**
 * Live events for one Tiled node, through glazed (default) or Tiled directly.
 *
 * The subscription is re-created when the node, transport or a reconnect option changes; the
 * callbacks may change freely.
 */
export function useNodeEvents(
  node: string,
  options: UseNodeEventsOptions = {},
): UseNodeEventsResult {
  const { transports } = useTiledStreamContext();
  const {
    transport = "glazed",
    enabled = true,
    start,
    reconnect,
    reconnectDelay,
    maxReconnectDelay,
    maxReconnectAttempts,
  } = options;
  const callbacks = useRef(options);
  callbacks.current = options;

  const [subscription, setSubscription] = useState<NodeSubscription | null>(
    null,
  );
  const [status, setStatus] = useState<SubscriptionStatus>("idle");
  const [error, setError] = useState<SubscriptionError>();

  useEffect(() => {
    if (!enabled) return;
    const next = new NodeSubscription(transports[transport], node, {
      start,
      reconnect,
      reconnectDelay,
      maxReconnectDelay,
      maxReconnectAttempts,
    });
    const offs = [
      next.onEvent((event) => callbacks.current.onEvent?.(event)),
      next.onStatus((value) => {
        setStatus(value);
        if (value === "connected") setError(undefined);
        callbacks.current.onStatus?.(value);
      }),
      next.onError((value) => {
        setError(value);
        callbacks.current.onError?.(value);
      }),
    ];
    setSubscription(next);
    next.connect();
    return () => {
      offs.forEach((off) => off());
      next.disconnect();
      setSubscription(null);
      setStatus("idle");
    };
  }, [
    transports,
    transport,
    node,
    enabled,
    start,
    reconnect,
    reconnectDelay,
    maxReconnectDelay,
    maxReconnectAttempts,
  ]);

  return {
    status,
    error,
    lastSequence: subscription?.getLastSequence(),
    subscription,
    disconnect: () => subscription?.disconnect(),
    reconnect: () => {
      setError(undefined);
      subscription?.reconnect();
    },
  };
}
