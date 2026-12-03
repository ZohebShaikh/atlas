/**
 * Live events for one Tiled node, as glazed's `nodeEvents` subscription returns them.
 *
 * Every (re)connection starts with one `*Schema` event, which has no sequence. After that every
 * event carries the node's `sequence`, which increases by one per change and can be passed back
 * as `start` to replay what was missed.
 */
export type TiledEvent =
  | ContainerSchema
  | ArraySchema
  | TableSchema
  | ChildCreated
  | ChildMetadataUpdated
  | StreamArrayData
  | ArrayRef
  | StreamTableData;

export type TiledEventType = TiledEvent["__typename"];

export interface DataType {
  kind: string;
  itemsize: number;
  endianness: string;
}

export interface ContainerSchema {
  __typename: "ContainerSchema";
  version: number;
}

export interface ArraySchema {
  __typename: "ArraySchema";
  version: number;
  dataType: DataType;
}

export interface TableSchema {
  __typename: "TableSchema";
  version: number;
}

export interface ChildCreated {
  __typename: "ChildCreated";
  sequence: number;
  timestamp: string;
  key: string;
  structureFamily: string;
  specs: unknown;
  metadata: Record<string, unknown>;
}

export interface ChildMetadataUpdated {
  __typename: "ChildMetadataUpdated";
  sequence: number;
  timestamp: string;
  key: string;
  specs: unknown;
  metadata: Record<string, unknown>;
}

/** Data written to an array. glazed does not forward the payload: fetch it from Tiled. */
export interface StreamArrayData {
  __typename: "StreamArrayData";
  sequence: number;
  timestamp: string;
  mimetype: string;
  shape: number[];
  /** Where the write starts; null for a write of the whole array. */
  offset: number[] | null;
  block: number[] | null;
}

export interface ArrayRef {
  __typename: "ArrayRef";
  sequence: number;
  timestamp: string;
  shape: number[];
  uri: string | null;
  patch: unknown;
}

/** Rows written to a table. glazed does not forward the payload: fetch it from Tiled. */
export interface StreamTableData {
  __typename: "StreamTableData";
  sequence: number;
  timestamp: string;
  mimetype: string | null;
  partition: number | null;
  append: boolean;
}

export type SchemaEvent = ContainerSchema | ArraySchema | TableSchema;

export function isSchemaEvent(event: TiledEvent): event is SchemaEvent {
  return event.__typename.endsWith("Schema");
}

/** The node's sequence number of an event, or undefined for a schema event. */
export function sequenceOf(event: TiledEvent): number | undefined {
  return isSchemaEvent(event) ? undefined : event.sequence;
}

/**
 * - `idle`: not subscribed.
 * - `connecting`: opening the socket, or waiting for the first (schema) event.
 * - `connected`: the schema event arrived, so the server has accepted the subscription.
 * - `reconnecting`: the connection dropped; waiting to resubscribe from the last sequence.
 * - `error`: gave up (an error that retrying will not fix, or too many attempts).
 */
export type SubscriptionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface SubscriptionError {
  message: string;
  /** Websocket close code, when the socket closed. */
  code?: number;
}

/** How to reach the node's live events. */
export type Transport = "glazed" | "tiled";
