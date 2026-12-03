import type { EventTransport } from "./transports";
import {
  sequenceOf,
  type SubscriptionError,
  type SubscriptionStatus,
  type TiledEvent,
} from "./types";

export interface NodeSubscriptionOptions {
  /** Replay from this sequence on the first connection. Default: live events only. */
  start?: number;
  /** Resubscribe after the stream drops. Default true. */
  reconnect?: boolean;
  /** First retry delay in ms, doubled per attempt. Default 1000. */
  reconnectDelay?: number;
  /** Longest retry delay in ms. Default 30000. */
  maxReconnectDelay?: number;
  /** Give up after this many attempts in a row. Default: never. */
  maxReconnectAttempts?: number;
}

type Listener<T> = (value: T) => void;

/**
 * A subscription to one node's events that survives dropped connections.
 *
 * On a reconnect it resubscribes with `start = last + 1`, so every event is delivered once, in
 * order, provided the streaming cache still holds it. Anything at or below the last sequence is
 * dropped as a duplicate, except when the first sequenced event after a reconnect is lower than
 * what was asked for: then the server's sequence has restarted (Tiled restarted with a memory
 * cache) and the subscription starts a new epoch.
 */
export class NodeSubscription {
  private status: SubscriptionStatus = "idle";
  private lastSequence: number | undefined;
  private requestedStart: number | undefined;
  private sawSequenceThisConnection = false;
  private attempts = 0;
  private dropped = 0;
  private close: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly eventListeners = new Set<Listener<TiledEvent>>();
  private readonly statusListeners = new Set<Listener<SubscriptionStatus>>();
  private readonly errorListeners = new Set<Listener<SubscriptionError>>();

  constructor(
    private readonly transport: EventTransport,
    readonly node: string,
    private readonly options: NodeSubscriptionOptions = {},
  ) {}

  onEvent(listener: Listener<TiledEvent>) {
    return listen(this.eventListeners, listener);
  }
  onStatus(listener: Listener<SubscriptionStatus>) {
    return listen(this.statusListeners, listener);
  }
  onError(listener: Listener<SubscriptionError>) {
    return listen(this.errorListeners, listener);
  }

  getStatus() {
    return this.status;
  }
  /** The highest sequence delivered, or undefined before the first sequenced event. */
  getLastSequence() {
    return this.lastSequence;
  }
  /** Events dropped as duplicates of ones already delivered. */
  getDroppedCount() {
    return this.dropped;
  }

  connect() {
    if (this.close) return;
    this.open(
      this.lastSequence !== undefined
        ? this.lastSequence + 1
        : this.options.start,
    );
  }

  /** Close the stream and stop retrying. `connect()` resumes from the last sequence. */
  disconnect() {
    this.clearTimer();
    this.closeStream();
    this.setStatus("idle");
  }

  /** Close and immediately resubscribe from the last sequence. */
  reconnect() {
    this.disconnect();
    this.attempts = 0;
    this.connect();
  }

  private open(start: number | undefined) {
    this.requestedStart = start;
    this.sawSequenceThisConnection = false;
    this.setStatus(this.attempts > 0 ? "reconnecting" : "connecting");
    let connected = false;
    // Set once this stream is over, by either side. Some transports (graphql-ws) call `complete`
    // when we unsubscribe; that must not look like the server ending the stream.
    let finished = false;
    const unsubscribe = this.transport.subscribe(this.node, start, {
      next: (event) => {
        if (finished) return;
        if (!connected) {
          connected = true;
          this.attempts = 0;
          this.setStatus("connected");
        }
        this.deliver(event);
      },
      error: (error, retry) => {
        if (finished) return;
        finished = true;
        this.close = null;
        emit(this.errorListeners, error);
        if (retry) this.scheduleRetry();
        else this.setStatus("error");
      },
      complete: () => {
        if (finished) return;
        finished = true;
        this.close = null;
        if (!connected) {
          // glazed ends the stream quietly when Tiled closes the socket during its handshake,
          // e.g. because it refused the credentials.
          emit(this.errorListeners, {
            message:
              "the stream ended before any event arrived (credentials or path refused?)",
          });
          this.setStatus("error");
        } else {
          this.scheduleRetry();
        }
      },
    });
    this.close = () => {
      finished = true;
      unsubscribe();
    };
    // The transport may already have failed synchronously
    if (finished) this.close = null;
  }

  private deliver(event: TiledEvent) {
    const sequence = sequenceOf(event);
    if (sequence !== undefined) {
      const first = !this.sawSequenceThisConnection;
      this.sawSequenceThisConnection = true;
      const restarted =
        first &&
        this.requestedStart !== undefined &&
        sequence < this.requestedStart;
      if (
        !restarted &&
        this.lastSequence !== undefined &&
        sequence <= this.lastSequence
      ) {
        this.dropped += 1;
        return;
      }
      this.lastSequence = sequence;
    }
    emit(this.eventListeners, event);
  }

  private scheduleRetry() {
    const {
      reconnect = true,
      reconnectDelay = 1_000,
      maxReconnectDelay = 30_000,
      maxReconnectAttempts,
    } = this.options;
    if (!reconnect) return this.setStatus("error");
    if (
      maxReconnectAttempts !== undefined &&
      this.attempts >= maxReconnectAttempts
    ) {
      emit(this.errorListeners, {
        message: `gave up after ${this.attempts} reconnect attempts`,
      });
      return this.setStatus("error");
    }
    const delay = Math.min(
      reconnectDelay * 2 ** this.attempts,
      maxReconnectDelay,
    );
    this.attempts += 1;
    this.setStatus("reconnecting");
    this.timer = setTimeout(() => {
      this.timer = null;
      this.connect();
    }, delay);
  }

  private closeStream() {
    const close = this.close;
    this.close = null;
    close?.();
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private setStatus(status: SubscriptionStatus) {
    if (status === this.status) return;
    this.status = status;
    emit(this.statusListeners, status);
  }
}

function listen<T>(set: Set<Listener<T>>, listener: Listener<T>) {
  set.add(listener);
  return () => void set.delete(listener);
}

function emit<T>(set: Set<Listener<T>>, value: T) {
  for (const listener of set) listener(value);
}
