import assert from "node:assert/strict";
import { test } from "node:test";
import { routeAutomationRequest } from "../services/automation-request.js";

const rule = {
  id: "fan",
  kind: "scene",
  enabled: true,
  name: "开风机",
  version: 4,
  definition: {
    kind: "scene",
    trigger: { kind: "manual" },
    steps: [],
    targets: { device_ids: ["fan-device"] },
  },
};
const runtime = "/api/v1/automation/runtime";

test("one mobile activation goes to the native scene once", async () => {
  const calls = [];
  const result = await routeAutomationRequest(
    async (path, body, method) => {
      calls.push([path, method]);
      if (path === runtime) return { code: 200, data: { mode: "native" } };
      if (path.endsWith("/run")) {
        assert.ok(body.request_id);
        return { id: "run-1", status: "accepted" };
      }
      return rule;
    },
    "/api/v1/scene/active/fan",
    {},
    "POST",
  );
  assert.equal(result.data.id, "run-1");
  assert.deepEqual(calls, [
    [runtime, "GET"],
    ["/automation-core/v1/rules/fan", "GET"],
    ["/automation-core/v1/rules/fan/run", "POST"],
  ]);
});

test("read-only failure and stale mobile edits never write a rule", async () => {
  for (const failMode of [true, false]) {
    const writes = [];
    const result = await routeAutomationRequest(
      async (path, body, method) => {
        if (method !== "GET") writes.push(path);
        if (path === runtime)
          return failMode
            ? { code: 503 }
            : { code: 200, data: { mode: "native" } };
        return rule;
      },
      "/api/v1/scene",
      { id: "fan", version: 3, name: "test" },
      "PUT",
    );
    assert.equal(result.code, 409);
    assert.deepEqual(writes, []);
  }
});

test("the legacy server keeps its original API and native device lists preserve their filter", async () => {
  const calls = [];
  const call = async (path, data, method) => {
    calls.push([path, data, method]);
    if (path === runtime) return { code: 200, data: { mode: "legacy" } };
    return { code: 200, data: { active: true } };
  };
  assert.equal(
    (await routeAutomationRequest(call, "/api/v1/scene/active/fan", {}, "POST"))
      .data.active,
    true,
  );
  assert.equal(calls.length, 2);
  let filter;
  const result = await routeAutomationRequest(
    async (path, data) => {
      if (path === runtime) return { code: 200, data: { mode: "native" } };
      filter = data;
      return { total: 0, rules: [] };
    },
    "/api/v1/scene_automations/list",
    { device_id: "d", page: 2, page_size: 10 },
    "GET",
  );
  assert.equal(result.code, 200);
  assert.equal(filter.device_id, "d");
  assert.equal(filter.offset, 10);
});

test("device alarm tab requests linked automations and keeps the device constraint", async () => {
  let query;
  await routeAutomationRequest(
    async (path, body) => {
      if (path === runtime) return { code: 200, data: { mode: "native" } };
      query = body;
      return { total: 0, rules: [] };
    },
    "/api/v1/scene_automations/alarm",
    { device_id: "thermometer" },
    "GET",
  );
  assert.equal(query.kind, "automation");
  assert.equal(query.has_alarm_step, true);
  assert.equal(query.device_id, "thermometer");
});
test("renaming a scene preserves web-only steps and the preview token", async () => {
  const definition = {
    kind: "scene",
    mode: "single",
    scope: "device",
    targets: { device_ids: ["fan"] },
    steps: [{ kind: "wait", wait: "3s" }],
  };
  let save;
  const call = async (path, data, method) => {
    if (path === runtime) return { code: 200, data: { mode: "native" } };
    if (path.endsWith("/change-preview"))
      return { token: "preview", scope: { deviceCount: 0 } };
    if (method === "PUT") {
      save = data;
      return { ...rule, name: data.name, version: 5 };
    }
    return { ...rule, definition };
  };
  const loaded = await routeAutomationRequest(
    call,
    "/api/v1/scene/detail/fan",
    {},
    "GET",
  );
  assert.equal(loaded.data.info.advanced, true);
  const result = await routeAutomationRequest(
    call,
    "/api/v1/scene",
    { ...loaded.data.info, metadata_only: true, name: "冷却风机" },
    "PUT",
  );
  assert.equal(result.code, 200);
  assert.deepEqual(save.definition, definition);
  assert.equal(save.previewToken, "preview");
  assert.equal(save.version, 4);
});
