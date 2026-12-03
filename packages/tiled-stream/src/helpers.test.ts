import { fromTiledMessage } from "./transports";
import { summarize } from "./useStreamLog";
import { toGrid } from "./ui/ArrayPreview";
import { join } from "./tiledRest";

describe("fromTiledMessage", () => {
  it("maps a raw Tiled message to glazed's event shape", () => {
    expect(
      fromTiledMessage({
        type: "array-data",
        sequence: 2,
        timestamp: "t",
        mimetype: "application/json",
        shape: [1, 4],
        offset: [3, 0],
        block: null,
        payload: [[1, 2, 3, 4]],
      }),
    ).toEqual({
      __typename: "StreamArrayData",
      sequence: 2,
      timestamp: "t",
      mimetype: "application/json",
      shape: [1, 4],
      offset: [3, 0],
      block: null,
    });
  });

  it("camelCases keys", () => {
    expect(
      fromTiledMessage({
        type: "container-child-created",
        structure_family: "table",
        key: "p",
      }),
    ).toMatchObject({ __typename: "ChildCreated", structureFamily: "table" });
  });

  it("rejects an unknown type", () => {
    expect(() => fromTiledMessage({ type: "nope" })).toThrow(
      /unknown message type/,
    );
  });
});

describe("summarize", () => {
  it("describes array writes", () => {
    expect(
      summarize({
        __typename: "StreamArrayData",
        sequence: 1,
        timestamp: "t",
        mimetype: "m",
        shape: [1, 16, 16],
        offset: [2, 0, 0],
        block: null,
      }),
    ).toBe("shape [1, 16, 16] at offset [2, 0, 0]");
  });

  it("describes a run finishing", () => {
    expect(
      summarize({
        __typename: "ChildMetadataUpdated",
        sequence: 3,
        timestamp: "t",
        key: "run-1",
        specs: [],
        metadata: { start: {}, stop: {} },
      }),
    ).toBe("run-1 · metadata keys: start, stop");
  });
});

describe("toGrid", () => {
  it("squeezes leading length-1 dimensions", () => {
    expect(
      toGrid([
        [
          [1, 2],
          [3, 4],
        ],
      ]),
    ).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("treats a 1-D array as one row", () => {
    expect(toGrid([1, 2, 3])).toEqual([[1, 2, 3]]);
  });

  it("refuses ragged or non-numeric data", () => {
    expect(toGrid([[1, 2], [3]])).toBeNull();
    expect(toGrid([["a"]])).toBeNull();
    expect(toGrid([])).toBeNull();
  });
});

describe("join", () => {
  it("keeps the route's trailing slash for the root", () => {
    expect(join("/api/data", "search", "")).toBe("/api/data/search/");
  });
  it("joins a nested path without doubling slashes", () => {
    expect(join("/api/data/", "array/full", "/a/b/")).toBe(
      "/api/data/array/full/a/b",
    );
  });
});
