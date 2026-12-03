import { NodeSubscription } from "./NodeSubscription";
import type { EventSink, EventTransport } from "./transports";
import type { SubscriptionStatus, TiledEvent } from "./types";

/** A transport whose streams the test drives by hand. */
function fakeTransport() {
  const opened: {
    node: string;
    start?: number;
    sink: EventSink;
    closed: boolean;
  }[] = [];
  const transport: EventTransport = {
    kind: "glazed",
    subscribe(node, start, sink) {
      const entry = { node, start, sink, closed: false };
      opened.push(entry);
      return () => {
        entry.closed = true;
      };
    },
    dispose() {},
  };
  return { transport, opened, last: () => opened[opened.length - 1] };
}

const schema: TiledEvent = { __typename: "ContainerSchema", version: 1 };
const child = (sequence: number): TiledEvent => ({
  __typename: "ChildCreated",
  sequence,
  timestamp: "t",
  key: `k${sequence}`,
  structureFamily: "container",
  specs: [],
  metadata: {},
});

function record(subscription: NodeSubscription) {
  const events: TiledEvent[] = [];
  const statuses: SubscriptionStatus[] = [];
  const errors: string[] = [];
  subscription.onEvent((e) => events.push(e));
  subscription.onStatus((s) => statuses.push(s));
  subscription.onError((e) => errors.push(e.message));
  return { events, statuses, errors };
}

describe("NodeSubscription", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("goes connected on the first event and passes the requested start", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "a/b", { start: 0 });
    const seen = record(sub);
    sub.connect();
    expect(fake.last().start).toBe(0);
    expect(sub.getStatus()).toBe("connecting");
    fake.last().sink.next(schema);
    fake.last().sink.next(child(1));
    expect(seen.statuses).toEqual(["connecting", "connected"]);
    expect(seen.events).toHaveLength(2);
    expect(sub.getLastSequence()).toBe(1);
  });

  it("resumes from last + 1 after a drop and drops replayed duplicates", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "n", {
      reconnectDelay: 100,
    });
    const seen = record(sub);
    sub.connect();
    fake.last().sink.next(schema);
    fake.last().sink.next(child(4));
    fake.last().sink.next(child(5));
    fake.last().sink.error({ message: "socket closed" }, true);
    expect(sub.getStatus()).toBe("reconnecting");

    vi.advanceTimersByTime(100);
    expect(fake.opened).toHaveLength(2);
    expect(fake.last().start).toBe(6);
    fake.last().sink.next(schema);
    fake.last().sink.next(child(6));
    fake.last().sink.next(child(6)); // delivered twice
    fake.last().sink.next(child(7));

    const sequences = seen.events.flatMap((e) =>
      "sequence" in e ? [e.sequence] : [],
    );
    expect(sequences).toEqual([4, 5, 6, 7]);
    expect(sub.getDroppedCount()).toBe(1);
    expect(sub.getStatus()).toBe("connected");
  });

  it("starts a new epoch when the server's sequence has restarted", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "n", {
      reconnectDelay: 1,
    });
    const seen = record(sub);
    sub.connect();
    fake.last().sink.next(schema);
    fake.last().sink.next(child(10));
    fake.last().sink.complete();
    vi.advanceTimersByTime(1);
    expect(fake.last().start).toBe(11);
    fake.last().sink.next(schema);
    fake.last().sink.next(child(1)); // Tiled restarted with a memory cache
    expect(sub.getLastSequence()).toBe(1);
    expect(seen.events.at(-1)).toMatchObject({ sequence: 1 });
  });

  it("backs off exponentially and gives up after maxReconnectAttempts", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "n", {
      reconnectDelay: 100,
      maxReconnectAttempts: 2,
    });
    const seen = record(sub);
    sub.connect();
    fake.last().sink.error({ message: "down" }, true);
    vi.advanceTimersByTime(99);
    expect(fake.opened).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(fake.opened).toHaveLength(2);
    fake.last().sink.error({ message: "down" }, true);
    vi.advanceTimersByTime(200);
    expect(fake.opened).toHaveLength(3);
    fake.last().sink.error({ message: "down" }, true);
    expect(sub.getStatus()).toBe("error");
    expect(seen.errors.at(-1)).toMatch(/gave up after 2/);
  });

  it("does not retry an error the transport says is permanent", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "n");
    sub.connect();
    fake.last().sink.error({ message: "HTTP error: 400 Bad Request" }, false);
    vi.advanceTimersByTime(60_000);
    expect(fake.opened).toHaveLength(1);
    expect(sub.getStatus()).toBe("error");
  });

  it("reports a stream that ends before any event as an error", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "n");
    const seen = record(sub);
    sub.connect();
    fake.last().sink.complete();
    expect(sub.getStatus()).toBe("error");
    expect(seen.errors[0]).toMatch(/before any event/);
  });

  it("stays idle when the transport completes the stream it was asked to close", () => {
    // graphql-ws calls `complete` from inside unsubscribe
    const fake = fakeTransport();
    const original = fake.transport.subscribe;
    fake.transport.subscribe = (node, start, sink) => {
      const close = original(node, start, sink);
      return () => {
        close();
        sink.complete();
      };
    };
    const sub = new NodeSubscription(fake.transport, "n", {
      reconnectDelay: 10,
    });
    sub.connect();
    fake.last().sink.next(schema);
    sub.disconnect();
    vi.advanceTimersByTime(1_000);
    expect(sub.getStatus()).toBe("idle");
    expect(fake.opened).toHaveLength(1);
  });

  it("disconnect closes the stream and cancels a pending retry", () => {
    const fake = fakeTransport();
    const sub = new NodeSubscription(fake.transport, "n", {
      reconnectDelay: 10,
    });
    sub.connect();
    fake.last().sink.next(schema);
    sub.disconnect();
    expect(fake.last().closed).toBe(true);
    expect(sub.getStatus()).toBe("idle");

    sub.connect();
    fake.last().sink.error({ message: "x" }, true);
    sub.disconnect();
    vi.advanceTimersByTime(1_000);
    expect(fake.opened).toHaveLength(2);
  });
});
