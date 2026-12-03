/**
 * The few Tiled reads the stream UI needs, made through the UI's proxy so the session cookie
 * authenticates them. glazed's events say *that* data was written, and where; these fetch it.
 */

export interface TiledChild {
  key: string;
  structureFamily: string | null;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText} from ${url}`);
  }
  return (await response.json()) as T;
}

/**
 * `{base}/{route}/{path}`. The slash after the route is kept even for the root (empty path):
 * without it Tiled redirects to its own absolute URL, which is not the proxy's.
 */
export const join = (base: string, route: string, path: string) =>
  `${base.replace(/\/$/, "")}/${route}/${path.replace(/^\/+|\/+$/g, "")}`;

/** The children of a container, newest last, up to `limit`. */
export async function listChildren(
  tiledUrl: string,
  path: string,
  limit = 100,
): Promise<{ children: TiledChild[]; count: number }> {
  const params = new URLSearchParams({
    "page[limit]": String(limit),
    fields: "structure_family",
  });
  const body = await getJson<{
    data: { id: string; attributes: { structure_family: string | null } }[];
    meta: { count: number };
  }>(`${join(tiledUrl, "search", path)}?${params}`);
  return {
    children: body.data.map((d) => ({
      key: d.id,
      structureFamily: d.attributes.structure_family,
    })),
    count: body.meta.count,
  };
}

export async function getStructureFamily(
  tiledUrl: string,
  path: string,
): Promise<string> {
  if (!path) return "container";
  const body = await getJson<{
    data: { attributes: { structure_family: string } };
  }>(join(tiledUrl, "metadata", path));
  return body.data.attributes.structure_family;
}

/** The region `[offset, offset + shape)` of an array, as nested lists. */
export function fetchArrayRegion(
  tiledUrl: string,
  path: string,
  offset: number[] | null,
  shape: number[],
): Promise<unknown> {
  const origin = offset ?? shape.map(() => 0);
  const slice = shape.map((n, i) => `${origin[i]}:${origin[i] + n}`).join(",");
  return getJson(`${join(tiledUrl, "array/full", path)}?slice=${slice}`);
}

/** One partition of a table, as `{column: values}`. */
export function fetchTablePartition(
  tiledUrl: string,
  path: string,
  partition: number,
): Promise<Record<string, unknown[]>> {
  return getJson(
    `${join(tiledUrl, "table/partition", path)}?partition=${partition}`,
  );
}
