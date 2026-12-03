# @atlas/tiled-stream

Live Tiled events in atlas UIs, which sit behind oauth2-proxy and only have a session cookie.

## Why glazed, not Tiled's websocket

oauth2-proxy adds `Authorization: Bearer <token>` to every request it proxies. Tiled's websocket
endpoint (`/api/v1/stream/single/{path}`, tiled 0.2.18) accepts credentials only as:

- an `Authorization: Apikey …` header (any other scheme is rejected with **HTTP 400**),
- `?access_token=` (broken under `ProxiedOIDCAuthenticator`: HTTP 500), or
- a first message `{"type": "auth", "access_token": …}` once the socket is open.

So a browser behind the proxy cannot open Tiled's websocket at all, and has no token to send in a
first message anyway. glazed's `nodeEvents` GraphQL subscription can: glazed receives the proxy's
bearer header and passes the token on to Tiled as the first-message auth.

## Use

The app's chart needs an upstream for glazed, with websockets on:

```yaml
upstreams:
  - id: glazed
    path: /api/glazed/
    rewriteTarget: /
    ws: true
    target:
      service: { name: glazed, port: 8000 }
```

```tsx
import { TiledStreamProvider, useNodeEvents } from "@atlas/tiled-stream";

<TiledStreamProvider
  config={{ glazedUrl: "/api/glazed/subscribe", tiledUrl: "/api/data" }}
>
  <RunWatcher path="b01-1/cm12345/cm12345-1" />
</TiledStreamProvider>;

function RunWatcher({ path }: { path: string }) {
  const { status, error } = useNodeEvents(path, {
    onEvent: (event) => {
      if (event.__typename === "ChildCreated")
        console.log("new run", event.key);
    },
  });
  // ...
}
```

`TiledStreamExplorer` is a ready-made page (node browser, subscription panels, event logs, array
and table previews), modelled on finch's TiledWebsocket harness.

- Events carry no payload (glazed drops it): fetch the data with `fetchArrayRegion` /
  `fetchTablePartition`, which go through `/api/data` with the session cookie.
- `NodeSubscription` reconnects with backoff and resumes from `start = last + 1`, so events missed
  while disconnected are replayed once; duplicates are dropped.
- All glazed subscriptions share one websocket.
