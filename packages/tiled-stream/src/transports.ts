import { createClient, type Client } from "graphql-ws";
import type { SubscriptionError, TiledEvent, Transport } from "./types";

export interface EventSink {
  next: (event: TiledEvent) => void;
  /** The stream ended with an error. `retry` says whether trying again might work. */
  error: (error: SubscriptionError, retry: boolean) => void;
  /** The server ended the stream. */
  complete: () => void;
}

/** Opens one stream of a node's events. Returns a function that closes it. */
export interface EventTransport {
  readonly kind: Transport;
  subscribe(
    node: string,
    start: number | undefined,
    sink: EventSink,
  ): () => void;
  dispose(): void;
}

/** Relative URL to an absolute ws:// or wss:// URL on the current origin. */
export function toWebSocketUrl(url: string): string {
  const absolute = new URL(url, window.location.href);
  absolute.protocol = absolute.protocol === "https:" ? "wss:" : "ws:";
  return absolute.toString();
}

// #region glazed

export const NODE_EVENTS = `
subscription NodeEvents($node: String!, $start: Int) {
  nodeEvents(node: $node, start: $start) {
    __typename
    ... on ContainerSchema { version }
    ... on ArraySchema { version dataType { kind itemsize endianness } }
    ... on TableSchema { version }
    ... on ChildCreated { sequence timestamp key structureFamily specs metadata }
    ... on ChildMetadataUpdated { sequence timestamp key specs metadata }
    ... on StreamArrayData { sequence timestamp mimetype shape offset block }
    ... on ArrayRef { sequence timestamp shape uri patch }
    ... on StreamTableData { sequence timestamp mimetype partition append }
  }
}`;

/**
 * Subscribes through glazed's GraphQL `nodeEvents` subscription.
 *
 * Behind oauth2-proxy the browser has only a session cookie. The proxy turns it into an
 * `Authorization: Bearer` header on the websocket upgrade; glazed passes that token on to Tiled as
 * a first-frame auth message, which is the only form of bearer token Tiled's websocket accepts.
 *
 * Every subscription shares one socket. Retrying is left to {@link NodeSubscription}, so that it
 * can resubscribe from the last sequence it delivered rather than from now.
 */
export function createGlazedTransport(
  url: string,
  client?: Client,
): EventTransport {
  const ws =
    client ??
    createClient({
      url: toWebSocketUrl(url),
      lazy: true,
      retryAttempts: 0,
      // Keep the socket open briefly between unsubscribe and resubscribe
      lazyCloseTimeout: 3_000,
    });
  return {
    kind: "glazed",
    subscribe(node, start, sink) {
      return ws.subscribe<{ nodeEvents: TiledEvent }>(
        { query: NODE_EVENTS, variables: { node, start: start ?? null } },
        {
          next(result) {
            if (result.errors?.length) {
              // glazed reports an upstream failure (Tiled refused or dropped the socket) as a
              // GraphQL error, after which the subscription is over.
              const message = result.errors
                .map((error) => error.message)
                .join("; ");
              // A 4xx on glazed's upgrade to Tiled will not go away by retrying.
              sink.error({ message }, !/HTTP error: 4\d\d/.test(message));
              return;
            }
            if (result.data?.nodeEvents) sink.next(result.data.nodeEvents);
          },
          error(error) {
            if (error instanceof CloseEvent) {
              sink.error(
                {
                  code: error.code,
                  message: `glazed socket closed (${error.code}${error.reason ? `: ${error.reason}` : ""})`,
                },
                error.code !== 4401 && error.code !== 4403,
              );
            } else if (Array.isArray(error)) {
              sink.error(
                { message: error.map((e) => e.message).join("; ") },
                false,
              );
            } else {
              sink.error(
                { message: String((error as Error)?.message ?? error) },
                true,
              );
            }
          },
          complete: sink.complete,
        },
      );
    },
    dispose() {
      if (!client) void ws.dispose();
    },
  };
}

// #endregion

// #region direct Tiled

/**
 * Subscribes to Tiled's own websocket, `/stream/single/{path}`, from the browser.
 *
 * Through the atlas oauth2-proxy this fails: the proxy adds `Authorization: Bearer`, which Tiled's
 * websocket endpoint rejects with HTTP 400 (it only accepts `Apikey` as a header, and a bearer token
 * only as `?access_token=` or a first frame). The browser sees close 1006. It works against a Tiled
 * that allows anonymous reads, or once Tiled accepts bearer headers on websockets.
 */
export function createTiledTransport(baseUrl: string): EventTransport {
  return {
    kind: "tiled",
    subscribe(node, start, sink) {
      const url = new URL(
        toWebSocketUrl(`${baseUrl.replace(/\/$/, "")}/stream/single/${node}`),
      );
      url.searchParams.set("envelope_format", "json");
      if (start !== undefined) url.searchParams.set("start", String(start));
      const socket = new WebSocket(url);
      let closedByUs = false;
      let opened = false;
      socket.onopen = () => {
        opened = true;
      };
      socket.onmessage = (message) => {
        try {
          sink.next(fromTiledMessage(JSON.parse(message.data as string)));
        } catch (error) {
          sink.error(
            { message: `unreadable message: ${String(error)}` },
            false,
          );
        }
      };
      socket.onclose = (event) => {
        if (closedByUs) return;
        if (event.code === 1000) return sink.complete();
        const auth = event.code === 4001 || event.code === 4003;
        sink.error(
          {
            code: event.code,
            message: !opened
              ? `Tiled refused the websocket handshake (close ${event.code}). Behind oauth2-proxy this is HTTP 400: Tiled rejects the Authorization: Bearer header the proxy adds.`
              : `Tiled closed the websocket (${event.code}${event.reason ? `: ${event.reason}` : ""})`,
          },
          // A refused handshake (an HTTP error on the upgrade) will not succeed on retry.
          opened && !auth,
        );
      };
      return () => {
        closedByUs = true;
        socket.close();
      };
    },
    dispose() {},
  };
}

const TYPENAMES: Record<string, TiledEvent["__typename"]> = {
  "container-schema": "ContainerSchema",
  "array-schema": "ArraySchema",
  "table-schema": "TableSchema",
  "container-child-created": "ChildCreated",
  "container-child-metadata-updated": "ChildMetadataUpdated",
  "array-data": "StreamArrayData",
  "array-ref": "ArrayRef",
  "table-data": "StreamTableData",
};

/** A raw Tiled message, as glazed would have returned it (payload dropped, keys camelCased). */
export function fromTiledMessage(raw: Record<string, unknown>): TiledEvent {
  const __typename = TYPENAMES[raw.type as string];
  if (!__typename) throw new Error(`unknown message type ${String(raw.type)}`);
  const event: Record<string, unknown> = { __typename };
  for (const [key, value] of Object.entries(raw)) {
    if (key === "type" || key === "payload") continue;
    event[key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
  }
  return event as unknown as TiledEvent;
}

// #endregion
