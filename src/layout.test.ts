import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { d3dagLayout } from "./d3dag.ts";
import { graphKey, layoutInWorker, Layouts, sortedGraph } from "./layout.ts";
import type { Box, Graph, Layout } from "./layout.ts";
import { buildPlanState } from "./plan.ts";
import { layoutSubDag, orderedGroups } from "./subdag.ts";

const root = join(import.meta.dirname, "..");

function boxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
  eps = 1e-6,
): boolean {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return dx < (a.w + b.w) / 2 - eps && dy < (a.h + b.h) / 2 - eps;
}

function assertCleanGeometry(graph: Graph, layout: Omit<Layout, "key">): void {
  const entries = Object.entries(layout.boxes);
  assert.equal(entries.length, graph.nodes.length);

  // Zero macro-box overlaps.
  for (let i = 0; i < entries.length; i++) {
    const [idA, a] = entries[i];
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.y), `${idA} has non-finite coords`);
    for (let j = i + 1; j < entries.length; j++) {
      const [idB, b] = entries[j];
      assert.equal(boxesOverlap(a, b), false, `macro boxes overlap: ${idA} and ${idB}`);
    }
  }

  // Zero band overlaps and zero boxes escaping their phase band.
  if (layout.bands && layout.bands.length > 0) {
    const bandById = new Map(layout.bands.map((b) => [b.id, b]));
    for (let i = 1; i < layout.bands.length; i++) {
      const prev = layout.bands[i - 1];
      const cur = layout.bands[i];
      assert.ok(
        prev.y + prev.h <= cur.y + 1e-6,
        `bands overlap: ${prev.id} (${prev.y + prev.h}) > ${cur.id} (${cur.y})`,
      );
    }
    for (const node of graph.nodes) {
      if (!node.group) continue;
      const band = bandById.get(node.group);
      assert.ok(band, `missing band for group ${node.group}`);
      const box = layout.boxes[node.id];
      const top = box.y - box.h / 2;
      const bot = box.y + box.h / 2;
      assert.ok(
        top >= band.y + band.headerH - 1e-6,
        `node ${node.id} intrudes into band ${band.id} header (${top} < ${band.y + band.headerH})`,
      );
      assert.ok(
        bot <= band.y + band.h + 1e-6,
        `node ${node.id} escapes band ${band.id} bottom (${bot} > ${band.y + band.h})`,
      );
    }
  }

  // Zero sub-node overlaps and zero parent/viewport clipping.
  if (layout.sublayouts) {
    for (const [parentId, sl] of Object.entries(layout.sublayouts)) {
      const parentBox = layout.boxes[parentId];
      assert.ok(parentBox, `missing parent box for sublayout ${parentId}`);
      assert.ok(
        sl.padX * 2 + sl.w <= parentBox.w + 1e-6,
        `sublayout ${parentId} wider than parent box`,
      );
      assert.ok(
        sl.headerH + sl.padTop + sl.h + sl.padBot <= parentBox.h + 1e-6,
        `sublayout ${parentId} taller than parent box`,
      );
      const subEntries = Object.entries(sl.boxes);
      for (let i = 0; i < subEntries.length; i++) {
        const [sidA, a] = subEntries[i];
        assert.ok(a.x - a.w / 2 >= -1e-6, `${parentId}/${sidA} clips left`);
        assert.ok(a.x + a.w / 2 <= sl.w + 1e-6, `${parentId}/${sidA} clips right`);
        assert.ok(a.y - a.h / 2 >= -1e-6, `${parentId}/${sidA} clips top`);
        assert.ok(a.y + a.h / 2 <= sl.h + 1e-6, `${parentId}/${sidA} clips bottom`);
        for (let j = i + 1; j < subEntries.length; j++) {
          const [sidB, b] = subEntries[j];
          assert.equal(boxesOverlap(a, b), false, `sub-nodes overlap in ${parentId}: ${sidA} and ${sidB}`);
        }
      }
      for (const e of sl.edges) {
        assert.ok(e.points.length >= 2, `sub-edge ${parentId}:${e.from}->${e.to} has < 2 points`);
        for (const pt of e.points) {
          assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
        }
      }
    }
  }
}

describe("graph canonicalization and hashing", () => {
  it("produces identical keys regardless of node or edge input order", () => {
    const g1: Graph = {
      groupOrder: ["R0", "R1"],
      nodes: [
        {
          id: "R1-01",
          w: 320,
          h: 112,
          group: "R1",
          headerH: 92,
          subdag: {
            nodes: [
              { id: "b", w: 136, h: 50 },
              { id: "a", w: 136, h: 50 },
            ],
            edges: [["a", "b"]],
          },
        },
        { id: "R0-01", w: 320, h: 112, group: "R0" },
      ],
      edges: [["R0-01", "R1-01"]],
    };
    const g2: Graph = {
      groupOrder: ["R0", "R1"],
      nodes: [
        { id: "R0-01", w: 320, h: 112, group: "R0" },
        {
          id: "R1-01",
          w: 320,
          h: 112,
          group: "R1",
          headerH: 92,
          subdag: {
            nodes: [
              { id: "a", w: 136, h: 50 },
              { id: "b", w: 136, h: 50 },
            ],
            edges: [["a", "b"]],
          },
        },
      ],
      edges: [["R0-01", "R1-01"]],
    };
    assert.deepEqual(sortedGraph(g1), sortedGraph(g2));
    assert.equal(graphKey(g1), graphKey(g2));
  });
});

describe("orderedGroups and layoutSubDag", () => {
  it("respects explicit groupOrder before natural fallback", () => {
    const nodes: Box[] = [
      { id: "a", w: 100, h: 40, group: "ALPHA" },
      { id: "b", w: 100, h: 40, group: "R10" },
      { id: "c", w: 100, h: 40, group: "R2" },
      { id: "d", w: 100, h: 40, group: "CORE" },
    ];
    assert.deepEqual(orderedGroups(nodes, ["CORE", "ALPHA"]), ["CORE", "ALPHA", "R2", "R10"]);
    assert.deepEqual(orderedGroups(nodes), ["ALPHA", "CORE", "R2", "R10"]);
  });

  it("handles empty, skip-layer, and cyclic sub-DAGs cleanly", () => {
    const empty = layoutSubDag({ nodes: [], edges: [] }, 320, 92);
    assert.equal(empty.outerW, 320);
    assert.equal(empty.outerH, 92);

    // Diamond with a skip-layer edge (a -> d bypasses b/c) and a back-edge (d -> a).
    const res = layoutSubDag(
      {
        nodes: [
          { id: "a", w: 136, h: 50 },
          { id: "b", w: 136, h: 50 },
          { id: "c", w: 136, h: 50 },
          { id: "d", w: 136, h: 50 },
          { id: "iso", w: 136, h: 50 },
        ],
        edges: [
          ["a", "b"],
          ["a", "c"],
          ["b", "d"],
          ["c", "d"],
          ["a", "d"],
          ["d", "a"],
        ],
      },
      340,
      92,
    );
    assert.ok(res.outerW >= 340);
    assert.ok(res.outerH > 92);
    const entries = Object.entries(res.sublayout.boxes);
    assert.equal(entries.length, 5);
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        assert.equal(boxesOverlap(entries[i][1], entries[j][1]), false);
      }
    }
    // Skip-layer edge a -> d gets intermediate lane waypoints (> 2 points).
    const skip = res.sublayout.edges.find((e) => e.from === "a" && e.to === "d");
    assert.ok(skip && skip.points.length >= 4);
  });
});

describe("d3dagLayout and layoutInWorker", () => {
  const sampleMd = readFileSync(join(root, "examples/sample_plan_dag.md"), "utf8");
  const sampleState = buildPlanState(sampleMd);

  function sampleGraph(compound: boolean): Graph {
    return {
      groupOrder: sampleState.summary.phaseOrder,
      nodes: sampleState.nodes.map((n): Box => {
        const box: Box = { id: n.id, w: 320, h: 112, group: n.phase };
        if (compound && n.subnodes.length > 0) {
          box.w = 340;
          box.headerH = 92;
          box.subdag = {
            nodes: n.subnodes.map((s) => ({ id: s.id, w: 136, h: 50 })),
            edges: n.subedges.map((e): [string, string] => [e.from, e.to]),
          };
        }
        return box;
      }),
      edges: sampleState.nodes.flatMap((n) => n.needs.map((p): [string, string] => [p, n.id])),
    };
  }

  it("lays out sample_plan_dag.md in compound and compact modes with zero overlaps or clipping", () => {
    const cg = sampleGraph(true);
    const cl = d3dagLayout(cg);
    assertCleanGeometry(cg, cl);
    assert.deepEqual(
      cl.bands?.map((b) => b.id),
      ["P0", "P1", "P2"],
    );
    assert.equal(Object.keys(cl.sublayouts ?? {}).length, 5);

    const fg = sampleGraph(false);
    const fl = d3dagLayout(fg);
    assertCleanGeometry(fg, fl);
    assert.deepEqual(
      fl.bands?.map((b) => b.id),
      ["P0", "P1", "P2"],
    );
    assert.equal(fl.sublayouts, undefined);
  });

  it("handles flat graphs with cycles, self-loops, and custom phase order safely", () => {
    const g: Graph = {
      groupOrder: ["CORE", "SVC"],
      nodes: [
        { id: "CORE-1", w: 200, h: 80, group: "CORE" },
        { id: "CORE-2", w: 200, h: 80, group: "CORE" },
        { id: "SVC-1", w: 200, h: 80, group: "SVC" },
      ],
      edges: [
        ["CORE-1", "CORE-2"],
        ["CORE-2", "CORE-1"],
        ["CORE-1", "CORE-1"],
        ["CORE-2", "SVC-1"],
      ],
    };
    const l = d3dagLayout(g);
    assertCleanGeometry(g, l);
    assert.deepEqual(
      l.bands?.map((b) => b.id),
      ["CORE", "SVC"],
    );
    assert.equal(l.edges.length, 4);
  });

  it("executes layout in worker thread and manages async Layouts cache + errors", async () => {
    const cg = sampleGraph(true);
    const workerLayout = await layoutInWorker(cg);
    assertCleanGeometry(cg, workerLayout);

    let savedCalls = 0;
    const manager = new Layouts(
      async (g, prev) => layoutInWorker(g, prev),
      {},
      () => {
        savedCalls++;
      },
    );
    const first = manager.request("compound", cg);
    assert.equal(first.fresh, false);
    assert.equal(first.layout, null);

    const deadline = Date.now() + 10_000;
    while (!manager.status("compound").fresh && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(manager.status("compound").fresh, true);
    assert.equal(savedCalls, 1);

    const cached = manager.request("compound", cg);
    assert.equal(cached.fresh, true);
    assert.ok(cached.layout);

    // Error state handling.
    const failing = new Layouts(async () => {
      throw new Error("boom");
    });
    failing.request("bad", cg);
    const failDeadline = Date.now() + 2_000;
    while (!failing.status("bad").failed && Date.now() < failDeadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const errRes = failing.request("bad", cg);
    assert.equal(errRes.fresh, false);
    assert.ok(errRes.error);
  });
});
