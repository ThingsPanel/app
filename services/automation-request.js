import {
  definitionToSceneForm,
  definitionToLinkageForm,
  sceneFormToDefinition,
  linkageFormToDefinition,
  sceneStepsBeyondForm,
  linkageBeyondForm,
} from "./automation-form.js";

const owner = "/automation-core/v1";
const ok = (data) => ({ code: 200, data });
const problem = (message) => ({ code: 409, message, msg: message });
const requestId = () =>
  "mobile-" +
  Date.now().toString(36) +
  "-" +
  Math.random().toString(36).slice(2);

export async function routeAutomationRequest(call, path, data, method) {
  // Old community servers predate the runtime endpoint. Only an explicit 404 selects the old API.
  let runtime;
  try {
    runtime = await call("/api/v1/automation/runtime", null, "GET");
  } catch (error) {
    if (error?.statusCode === 404) return call(path, data, method);
    throw error;
  }
  if (runtime?.code !== 200) return problem("无法确认自动化服务状态");
  if (runtime.data?.mode === "legacy") return call(path, data, method);
  if (runtime.data?.mode !== "native") return problem("未知的自动化服务状态");

  const [, , , collection, operation, tail] = path.split("/");
  const scene = collection === "scene";
  const kind = scene ? "scene" : "automation";
  const native = (url, fields, verb = "GET") => call(owner + url, fields, verb);
  const rulePath = (id) => "/rules/" + encodeURIComponent(id);
  const page = Math.max(1, Number(data.page) || 1);
  const limit = Math.max(1, Math.min(200, Number(data.page_size) || 10));
  const pagination = { limit, offset: (page - 1) * limit };
  const toForm = (rule) =>
    scene
      ? definitionToSceneForm(rule.definition, rule.name, rule.id)
      : definitionToLinkageForm(
          rule.definition,
          rule.name,
          rule.enabled,
          rule.id,
        );
  const mapForm = scene ? sceneFormToDefinition : linkageFormToDefinition;
  try {
    if (collection === "alarm" && operation === "config")
      return await mobileAlarmPolicy(native, data, method, tail);
    if (
      method === "GET" &&
      (!operation || operation === "list" || operation === "alarm")
    ) {
      const query = { ...pagination, kind };
      if (operation === "alarm") query.has_alarm_step = true;
      for (const key of ["device_id", "device_config_id", "name"])
        if (data[key]) query[key] = data[key];
      const result = await native("/rules", query);
      return ok({
        total: result.total,
        list: result.rules.map((row) => ({
          id: row.id,
          name: row.name,
          description: row.definition?.description || "",
          enabled: row.enabled ? "Y" : "N",
          created_at: row.created_at,
          version: row.version,
        })),
      });
    }
    if (operation === "log" && method === "GET") {
      const result = await native(
        rulePath(data.scene_automation_id || data.scene_id || data.id) +
          "/runs",
        pagination,
      );
      return ok({
        total: result.total,
        list: result.runs.map((r) => ({
          id: r.id,
          executed_at: r.started_at,
          detail: r.reason || r.status,
          execution_result:
            r.status === "succeeded"
              ? "S"
              : r.status === "failed"
                ? "F"
                : r.status,
        })),
      });
    }
    if (!operation && method === "POST") {
      const mapped = mapForm(data);
      if (mapped.issues.length)
        return problem(mapped.issues.map((i) => i.message).join("；"));
      return ok(
        await native(
          "/rules",
          {
            name: data.name,
            enabled: scene || data.enabled !== "N",
            definition: mapped.value,
            request_id: requestId(),
          },
          "POST",
        ),
      );
    }
    const id = tail || data.id || operation;
    if (!id) return problem("缺少规则编号");
    const target = rulePath(id);
    const current = await native(target);
    if (current.kind !== kind) return problem("规则类型不一致");
    if (operation === "detail" && method === "GET") {
      const form = toForm(current);
      form.advanced = Boolean(
        (scene ? sceneStepsBeyondForm(current.definition) : linkageBeyondForm(current.definition)).length ||
        current.definition.steps?.some((step) => step.guard)
      );
      if (scene) {
        const { actions, ...info } = form;
        return ok({ info: { ...info, id, version: current.version }, actions });
      }
      return ok({ ...form, id, version: current.version });
    }
    if (operation === "active" && scene && method === "POST") {
      const run = await native(
        target + "/run",
        { request_id: requestId() },
        "POST",
      );
      if (["failed", "rejected", "cancelled", "ignored"].includes(run.status))
        return problem(run.reason || "场景未执行");
      return ok(run);
    }
    if (operation === "switch" && !scene && method === "POST")
      return ok(
        await native(
          target + "/enabled",
          { enabled: !current.enabled, version: current.version },
          "POST",
        ),
      );
    if (method === "DELETE")
      return ok(await native(target, { version: current.version }, "DELETE"));
    if (method === "PUT") {
      if (data.version !== current.version)
        return problem("规则已更新，请重新打开后再保存");
      const original = current.definition;
      const previousForm = toForm(current);
      const input = data.metadata_only
        ? { ...previousForm, description: data.description ?? previousForm.description }
        : data;
      const sameInputs = ["actions", "trigger_condition_groups", "notification_device_ids"].every(
        (key) => JSON.stringify(input[key] ?? []) === JSON.stringify(previousForm[key] ?? []),
      );
      const mapped = mapForm(input);
      if (!sameInputs && mapped.issues.length)
        return problem(mapped.issues.map((i) => i.message).join("；"));
      const baseline = mapForm(previousForm).value;
      const definition = { ...original };
      for (const key of Object.keys(mapped.value)) {
        if (JSON.stringify(mapped.value[key]) === JSON.stringify(baseline[key]))
          continue;
        if (
          (["steps", "trigger", "targets", "trigger_scope"].includes(key)) &&
          ((scene
            ? sceneStepsBeyondForm(original)
            : linkageBeyondForm(original)
          ).length ||
            original.steps?.some((step) => step.guard))
        )
          return problem("这条规则含有高级条件或动作，请到网页编辑");
        definition[key] = mapped.value[key];
      }
      if (baseline.description !== mapped.value.description)
        definition.description = mapped.value.description;
      const preview = await native(
        target + "/change-preview",
        { definition },
        "POST",
      );
      if (!preview.token || !preview.scope || preview.issues?.length)
        return problem("规则校验未通过，请检查修改");
      if (
        (preview.requiresConfirmation ||
          preview.scope.deviceCount > 0 ||
          preview.bindingIssues?.length) &&
        !(await new Promise((resolve) =>
          uni.showModal({
            title: "确认修改规则",
            content: "影响设备数：" + preview.scope.deviceCount,
            success: (res) => resolve(res.confirm),
            fail: () => resolve(false),
          }),
        ))
      )
        return problem("已取消修改");
      let updated = await native(
        target,
        {
          name: data.name,
          definition,
          version: current.version,
          previewToken: preview.token,
        },
        "PUT",
      );
      if (!scene && data.enabled && updated.enabled !== (data.enabled !== "N"))
        updated = await native(
          target + "/enabled",
          { enabled: data.enabled !== "N", version: updated.version },
          "POST",
        );
      return ok(updated);
    }
    return problem("不支持的自动化操作");
  } catch (error) {
    return problem(
      error?.data?.message || error?.message || "操作结果未确认，请刷新后查看",
    );
  }
}

async function mobileAlarmPolicy(native, data, method, tail) {
  if (method === "GET") {
    const limit = Math.max(1, Math.min(200, Number(data.page_size) || 10));
    const result = await native("/rules", {
      kind: "alarm_policy",
      limit,
      offset: (Math.max(1, Number(data.page) || 1) - 1) * limit,
    });
    return ok({
      total: result.total,
      list: result.rules.map((r) => ({
        id: r.id,
        name: r.name,
        enabled: r.enabled ? "Y" : "N",
        version: r.version,
        alarm_level: r.definition.alarm?.level,
        notification_group_id:
          r.definition.alarm?.notify_alias_id ||
          r.definition.alarm?.notify_policy_id ||
          "",
        description: r.definition.description || "",
      })),
    });
  }
  if (method === "POST") {
    const definition = {
      kind: "alarm_policy",
      mode: "single",
      scope: "device",
      trigger: { groups: [], for: "0s" },
      freshness: { max_age: "10m", max_gap: "10m" },
      targets: {},
      steps: [],
      description: data.description || "",
      alarm: {
        key: requestId(),
        sources: ["event"],
        allowed_sources: ["automation"],
        level: data.alarm_level || "L",
        notify_use_default: false,
        notify_alias_id: data.notification_group_id || undefined,
      },
    };
    return ok(
      await native(
        "/rules",
        {
          name: data.name,
          enabled: data.enabled !== "N",
          definition,
          request_id: requestId(),
        },
        "POST",
      ),
    );
  }
  const id = tail || data.id || data.ID;
  if (!id) return problem("缺少告警配置编号");
  const target = "/rules/" + encodeURIComponent(id);
  const current = await native(target);
  if (current.kind !== "alarm_policy") return problem("告警策略不存在");
  if (data.version !== undefined && current.version !== data.version)
    return problem("告警策略已更新，请重新打开");
  if (method === "DELETE")
    return ok(await native(target, { version: current.version }, "DELETE"));
  if (method !== "PUT") return problem("不支持的告警操作");
  if (data.enabled && !data.name)
    return ok(
      await native(
        target + "/enabled",
        { enabled: data.enabled === "Y", version: current.version },
        "POST",
      ),
    );
  const definition = {
    ...current.definition,
    alarm: { ...current.definition.alarm },
  };
  if (data.description !== undefined) definition.description = data.description;
  if (data.alarm_level) definition.alarm.level = data.alarm_level;
  const selected =
    definition.alarm.notify_alias_id || definition.alarm.notify_policy_id || "";
  if (
    data.notification_group_id !== undefined &&
    selected !== data.notification_group_id
  ) {
    delete definition.alarm.notify_policy_id;
    delete definition.alarm.notify_revision;
    definition.alarm.notify_alias_id = data.notification_group_id || undefined;
    definition.alarm.notify_use_default = false;
  }
  const preview = await native(
    target + "/change-preview",
    { definition },
    "POST",
  );
  if (!preview.token || preview.issues?.length)
    return problem("告警配置校验失败");
  if (
    preview.requiresConfirmation ||
    preview.scope?.deviceCount > 0 ||
    preview.bindingIssues?.length
  ) {
    const confirmed = await new Promise((resolve) =>
      uni.showModal({
        title: "确认修改告警",
        content: "影响设备数：" + (preview.scope?.deviceCount ?? 0),
        success: (r) => resolve(r.confirm),
        fail: () => resolve(false),
      }),
    );
    if (!confirmed) return problem("已取消修改");
  }
  return ok(
    await native(
      target,
      {
        name: data.name ?? current.name,
        definition,
        version: current.version,
        previewToken: preview.token,
      },
      "PUT",
    ),
  );
}
