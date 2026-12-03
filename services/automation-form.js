// Shared form mapping from ThingsPanel community frontend 9ce5c27c.
/**
 * 旧表单 ⇄ 新规则定义 的翻译。
 *
 * 页面（场景管理、场景编辑、场景联动、联动编辑）是围绕旧数据结构长出来的：
 * 一组「触发条件」（同组 AND、组间 OR）加一串「动作」。新引擎要的是
 * `definition`：目标集 + 触发组 + 步骤。两者的差别不是字段改名，而是
 * 「一条规则作用在哪些设备上」这件事从隐式变成了显式。
 *
 * 页面使用当前自动化引擎的契约。回归用例见 src/__tests__/automation/check-automation-mapping.ts。
 *
 * 转不了的情况一律返回 issue，不猜。猜出来的规则会安静地做错事，而报出来的
 * 问题用户当场就能改。
 */
// ---------------------------------------------------------------------------
// 旧结构
// ---------------------------------------------------------------------------
/** 旧动作类型，取值与 scene_action_info.action_type 一致。 */
export const LegacyActionType = {
    singleDevice: '10',
    deviceConfig: '11',
    activateScene: '20',
    raiseAlarm: '30',
    notify: 'notify',
    service: '40'
};
/** 旧触发条件类型，取值与 device_trigger_condition.trigger_condition_type 一致。 */
export const LegacyConditionType = {
    singleDevice: '10',
    deviceConfig: '11',
    timeRange: '22'
};
// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------
/** 新引擎的默认新鲜度窗口，与后端 legacy 映射保持一致。 */
const FRESHNESS = { max_age: '10m', max_gap: '10m' };
function issue(field, code, message) {
    return { field, code, message };
}
function text(value) {
    return typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value).trim();
}
// A minus sign may belong to either bound or its exponent.
const numberPattern = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.source;
const betweenPattern = new RegExp(`^\\s*(${numberPattern})\\s*-\\s*(${numberPattern})\\s*$`);
export function splitBetweenBounds(value) {
    return betweenPattern.exec(value)?.slice(1) ?? [];
}
function uniqueSorted(ids) {
    return Array.from(new Set(Array.from(ids).filter(Boolean))).sort();
}
/**
 * 把旧的动作参数类型折成新引擎的三种写法。
 *
 * 页面里同一个概念有三套写法：`telemetry`、`c_telemetry`、数据库里的 `TEL`。
 * 这里一次收干净，下游只认 `telemetry` / `attribute` / `command`。
 */
export function normaliseActionKind(raw) {
    switch (text(raw).toLowerCase()) {
        case 'telemetry':
        case 'c_telemetry':
        case 'tel':
            return 'telemetry';
        case 'attribute':
        case 'attributes':
        case 'c_attribute':
        case 'attr':
            return 'attribute';
        case 'command':
        case 'c_command':
        case 'cmd':
            return 'command';
        default:
            return null;
    }
}
/** Device writes carry a JSON field map; command owners receive the method separately. */
export function legacyActionValue(action) {
    const raw = action.action_value ?? '';
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        parsed = raw;
    }
    const obj = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : null;
    if (normaliseActionKind(action.action_param_type) === 'command') {
        const params = obj?.params;
        return typeof params === 'string' ? params : JSON.stringify(params ?? {});
    }
    const identifier = action.action_param ?? '';
    if (obj && Object.prototype.hasOwnProperty.call(obj, identifier))
        return JSON.stringify(obj);
    return JSON.stringify({ [identifier]: parsed });
}
function deviceActionForm(definition, step) {
    const kind = step.action ?? 'telemetry';
    const identifier = step.identifier ?? '';
    let type = kind === 'attribute' ? 'attributes' : kind;
    const raw = step.value ?? '';
    let payload;
    if (kind === 'command') {
        payload = JSON.stringify({ method: identifier, params: raw });
    }
    else {
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            parsed = raw;
        }
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const keys = Object.keys(parsed);
            if (keys.length !== 1 || keys[0] !== identifier)
                type = `c_${kind}`;
            payload = raw;
        }
        else {
            // Earlier editor versions stored the field value on its own.
            payload = JSON.stringify({ [identifier]: parsed });
        }
    }
    return {
        ...formActionTarget(definition, step),
        action_param_type: type,
        action_param: type.startsWith('c_') ? null : identifier,
        action_value: payload,
        ...(step.continue_on_failure ? { continue_on_failure: true } : {})
    };
}
/** 场景动作里代表「这一整类设备」的写法：新引擎用目标集展开，不写死 id。 */
const CONFIG_FANOUT_REF = 'target';
/** Restore the right editor after loading the selected device's model. */
export function restoreDeviceActionInput(action, groups) {
    const kind = normaliseActionKind(action.action_param_type);
    if (!kind || !action.action_param || !action.action_value || action.action_param_type?.startsWith('c_'))
        return {};
    const model = groups.find(group => group.data_source_type === action.action_param_type);
    const field = model?.options.find(option => option.key === action.action_param);
    const current = action.actionValue;
    if (field) {
        switch (field.data_type?.toLowerCase()) {
            case 'boolean':
                if (current === 'true' || current === 'false')
                    return { actionValue: current === 'true' };
                break;
            case 'number':
                if (typeof current === 'string' && current.trim() && Number.isFinite(Number(current))) {
                    return { actionValue: Number(current) };
                }
        }
        return {};
    }
    const customType = `c_${kind}`;
    if (!groups.some(group => group.data_source_type === customType))
        return {};
    let payload = action.action_value;
    if (kind === 'command') {
        if (typeof current !== 'string')
            return {};
        try {
            payload = JSON.stringify({ method: action.action_param, params: JSON.parse(current) });
        }
        catch {
            return {};
        }
    }
    return { action_param_type: customType, action_param: null, actionValue: payload };
}
function deviceActionStep(action, index, field, issues) {
    const label = `第 ${index + 1} 个动作`;
    const fail = (code, message) => {
        issues.push(issue(field, code, label + message));
        return undefined;
    };
    const target = text(action.action_target);
    if (!target)
        return fail('action_target_missing', '没有选择设备');
    const kind = normaliseActionKind(action.action_param_type);
    if (!kind)
        return fail('action_param_type_unknown', '请选择要下发的属性、遥测或命令');
    let identifier = text(action.action_param);
    let value;
    if (action.action_param_type?.startsWith('c_')) {
        let payload;
        try {
            payload = JSON.parse(action.action_value ?? '');
            if (!payload || typeof payload !== 'object' || Array.isArray(payload))
                throw new Error();
        }
        catch {
            return fail('custom_action_json', '的值需要填写 JSON 对象');
        }
        if (kind === 'command') {
            identifier = typeof payload.method === 'string' ? payload.method : '';
            if (!identifier.trim())
                return fail('command_method_missing', '的自定义命令缺少 method，请填写设备支持的命令名称');
            if (Object.keys(payload).some(key => key !== 'method' && key !== 'params')) {
                return fail('command_fields', '请把自定义命令的参数放在 params 中');
            }
            value = JSON.stringify(payload.params ?? {});
        }
        else {
            const keys = Object.keys(payload);
            if (!keys.length || keys.some(key => !key.trim()))
                return fail('custom_action_key', '请至少填写一个有效字段');
            identifier = '';
            value = JSON.stringify(payload);
        }
    }
    else {
        if (!identifier)
            return fail('action_param_missing', '没有选择要下发的数据或命令');
        value = legacyActionValue(action);
    }
    return {
        kind: 'action',
        device_ref: text(action.action_type) === LegacyActionType.deviceConfig ? CONFIG_FANOUT_REF : target,
        action: kind,
        ...(identifier ? { identifier } : {}),
        value,
        ...(action.continue_on_failure ? { continue_on_failure: true } : {})
    };
}
/**
 * 场景表单 → 规则定义。
 *
 * 场景在旧控制台里是一个按钮，所以新模型里没有触发组（trigger 为空），
 * 由「手动执行」入口跑。顺序就是用户排的顺序，不做排序。
 */
export function sceneFormToDefinition(form) {
    const issues = [];
    const steps = [];
    const deviceIDs = [];
    const configIDs = [];
    form.actions.forEach((action, index) => {
        const field = `actions[${index}]`;
        const target = text(action.action_target);
        switch (text(action.action_type)) {
            case LegacyActionType.singleDevice:
            case LegacyActionType.deviceConfig: {
                const step = deviceActionStep(action, index, field, issues);
                if (!step)
                    return;
                if (text(action.action_type) === LegacyActionType.deviceConfig)
                    configIDs.push(target);
                else
                    deviceIDs.push(target);
                steps.push(step);
                return;
            }
            case LegacyActionType.activateScene: {
                if (!target) {
                    issues.push(issue(field, 'activate_scene_missing', `第 ${index + 1} 个动作没有选择要激活的场景`));
                    return;
                }
                steps.push({ kind: 'activate_scene', value: target });
                return;
            }
            case LegacyActionType.notify:
                if (!target)
                    issues.push(issue(field, 'notification_policy_missing', '请选择通知策略'));
                else
                    steps.push({
                        kind: 'notify',
                        notification_policy_id: target,
                        value: action.action_value ?? '',
                        ...(action.notification_revision ? { notification_revision: action.notification_revision } : {}),
                        ...(action.continue_on_failure ? { continue_on_failure: true } : {})
                    });
                return;
            case LegacyActionType.raiseAlarm: {
                if (!target) {
                    issues.push(issue(field, 'alarm_policy_missing', `第 ${index + 1} 个动作没有选择要触发的告警`));
                    return;
                }
                steps.push({ kind: 'alarm', alarm_policy_id: target, device_ref: 'target', value: 'qualified' });
                return;
            }
            case LegacyActionType.service:
                issues.push(issue(field, 'service_action_unsupported', `第 ${index + 1} 个动作是「服务」（调用外部接口），本次没有承接方；请改用通知策略或外部执行器`));
                return;
            default:
                issues.push(issue(field, 'action_type_unknown', `第 ${index + 1} 个动作的类型无法识别`));
        }
    });
    if (!deviceIDs.length && !configIDs.length && steps.some(step => step.kind === 'notify')) {
        deviceIDs.push(...(form.notification_device_ids ?? []));
    }
    const uniqueDevices = uniqueSorted(deviceIDs);
    const uniqueConfigs = uniqueSorted(configIDs);
    if (form.actions.length === 0) {
        issues.push(issue('actions', 'empty_steps', '场景至少要有一个动作'));
    }
    if ((steps.length || !form.actions.length) && uniqueDevices.length === 0 && uniqueConfigs.length === 0) {
        issues.push(issue('actions', 'no_targets', '场景里没有任何动作指向设备'));
    }
    // 「整类设备」在新模型里就是整条规则的目标集，所以它不能和单台设备混在一起：
    // 混在一起时，属于整类设备的那个动作会连单台设备一起下发。
    if (uniqueConfigs.length > 0 && (uniqueDevices.length > 0 || uniqueConfigs.length > 1)) {
        issues.push(issue('actions', 'mixed_device_and_config_actions', '这个场景同时用了「单个设备」和「单类设备」的动作。新模型里一条场景只能有一种目标，请拆成两个场景'));
    }
    return {
        value: {
            kind: 'scene',
            mode: 'single',
            scope: 'rule',
            ...(text(form.description) ? { description: text(form.description) } : {}),
            trigger: { groups: [], for: '0s' },
            freshness: { ...FRESHNESS },
            targets: uniqueConfigs.length > 0 ? { device_config_ids: uniqueConfigs } : { device_ids: uniqueDevices },
            steps
        },
        issues
    };
}
function formActionTarget(definition, step) {
    const ref = text(step.device_ref);
    if (ref && ref !== CONFIG_FANOUT_REF && ref !== 'self') {
        return { action_type: LegacyActionType.singleDevice, action_target: ref };
    }
    const { device_ids: devices = [], device_config_ids: configs = [] } = definition.targets ?? {};
    if (configs.length === 1 && !devices.length) {
        return { action_type: LegacyActionType.deviceConfig, action_target: configs[0] };
    }
    return {
        action_type: LegacyActionType.singleDevice,
        action_target: devices.length === 1 && !configs.length ? devices[0] : ''
    };
}
function notificationAction(step) {
    return {
        action_type: LegacyActionType.notify,
        action_target: text(step.notification_policy_id),
        action_value: step.value ?? '',
        notification_revision: step.notification_revision,
        continue_on_failure: step.continue_on_failure
    };
}
/** 规则定义 → 场景表单，用于编辑页回显。 */
export function definitionToSceneForm(definition, name, id = '') {
    const actions = [];
    (definition.steps ?? []).forEach(step => {
        if (step.kind === 'action') {
            actions.push(deviceActionForm(definition, step));
            return;
        }
        if (step.kind === 'notify') {
            actions.push(notificationAction(step));
            return;
        }
        if (step.kind === 'activate_scene') {
            actions.push({
                action_type: LegacyActionType.activateScene,
                action_target: text(step.value),
                action_param_type: null,
                action_param: null,
                action_value: null
            });
            return;
        }
        if (step.kind === 'alarm') {
            actions.push({
                action_type: LegacyActionType.raiseAlarm,
                action_target: text(step.alarm_policy_id),
                action_param_type: null,
                action_param: null,
                action_value: null
            });
            return;
        }
        // 新模型里比旧场景多的步骤（等待、通知、分支）在旧表单里没有位置。
        // 打开这类场景时页面会提示「这条场景含有页面不支持编辑的步骤」，而不是
        // 悄悄把步骤丢掉再保存 —— 丢一次就等于删掉用户配的东西。
    });
    return {
        id,
        name,
        description: definition.description ?? '',
        ...(actions.some(action => action.action_type === LegacyActionType.notify) &&
            !actions.some(action => action.action_type === LegacyActionType.singleDevice || action.action_type === LegacyActionType.deviceConfig)
            ? { notification_device_ids: definition.targets?.device_ids ?? [] }
            : {}),
        actions
    };
}
/** 这条规则里是否有旧场景表单表达不了的步骤。 */
export function sceneStepsBeyondForm(definition) {
    const extra = [];
    (definition.steps ?? []).forEach((step, index) => {
        if (step.kind === 'action' ||
            step.kind === 'activate_scene' ||
            step.kind === 'alarm' ||
            (step.kind === 'notify' && !step.guard))
            return;
        extra.push(`第 ${index + 1} 步（${step.kind}）`);
    });
    return extra;
}
// ---------------------------------------------------------------------------
// 联动：触发条件组 + 动作
// ---------------------------------------------------------------------------
function conditionSignal(paramType) {
    switch (text(paramType).toLowerCase()) {
        case 'telemetry':
        case 'tel':
            return 'telemetry';
        case 'attribute':
        case 'attributes':
        case 'attr':
            return 'attribute';
        case 'event':
        case 'evt':
            return 'event';
        case 'status':
            return 'status';
        default:
            return null;
    }
}
function parseWindow(value) {
    const [days, start, end, ...rest] = value.split('|');
    const clock = /^([01]\d|2[0-3]):([0-5]\d):([0-5]\d)([+-])(\d{2}):([0-5]\d)$/;
    const a = clock.exec(start);
    const b = clock.exec(end);
    if (rest.length || !/^[1-7]+$/.test(days) || !a || !b || start.slice(8) !== end.slice(8))
        return null;
    const seconds = (m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    const offset = (Number(a[5]) * 60 + Number(a[6])) * (a[4] === '-' ? -1 : 1);
    if (Math.abs(offset) > 840 || seconds(a) === seconds(b))
        return null;
    return {
        weekdays: [...days].map(Number),
        start_second: seconds(a),
        end_second: seconds(b),
        utc_offset_minutes: offset
    };
}
function windowCondition(window) {
    const pad = (n) => String(Math.floor(n)).padStart(2, '0');
    const minutes = Math.abs(window.utc_offset_minutes);
    const offset = (window.utc_offset_minutes < 0 ? '-' : '+') + pad(minutes / 60) + ':' + pad(minutes % 60);
    const clock = (s) => [s / 3600, (s / 60) % 60, s % 60].map(pad).join(':') + offset;
    return {
        trigger_conditions_type: LegacyConditionType.timeRange,
        trigger_source: '',
        trigger_param: '',
        trigger_param_type: '',
        trigger_value: [window.weekdays.join(''), clock(window.start_second), clock(window.end_second)].join('|')
    };
}
function buildCondition(raw, index, groupIndex) {
    const field = `trigger_condition_groups[${groupIndex}][${index}]`;
    const type = text(raw.trigger_conditions_type);
    if (type !== LegacyConditionType.singleDevice && type !== LegacyConditionType.deviceConfig) {
        return { issue: issue(field, 'unknown_condition_type', `触发条件类型 ${type} 无法识别`) };
    }
    const source = text(raw.trigger_source);
    if (!source) {
        return { issue: issue(field, 'condition_source_missing', '触发条件没有选择设备或设备类型') };
    }
    const signal = conditionSignal(raw.trigger_param_type);
    if (!signal) {
        return { issue: issue(field, 'condition_signal_unknown', '触发条件的参数类型无法识别') };
    }
    const base = {
        source: type === LegacyConditionType.singleDevice ? 'device' : 'self',
        signal,
        key: '',
        operator: '',
        value: ''
    };
    if (base.source === 'device')
        base.device_id = source;
    if (signal === 'status') {
        const state = text(raw.trigger_param).toUpperCase();
        if (state === 'ON-LINE' || state === 'ONLINE') {
            base.key = 'online';
            base.operator = '=';
            base.value = '1';
            return { condition: base };
        }
        if (state === 'OFF-LINE' || state === 'OFFLINE') {
            base.key = 'online';
            base.operator = '=';
            base.value = '0';
            return { condition: base };
        }
        return {
            issue: issue(field, 'status_any_transition_unsupported', '状态条件用的是「全部」，也就是任意上下线都算；新模型没有这个条件，请改成明确的「在线」或「离线」')
        };
    }
    if (signal === 'event') {
        const value = text(raw.trigger_value);
        if (!text(raw.trigger_param)) {
            return { issue: issue(field, 'condition_param_missing', '事件条件没有选择事件') };
        }
        base.key = text(raw.trigger_param);
        base.operator = raw.trigger_operator || '=';
        base.value = value;
        if (value.startsWith('{')) {
            try {
                const spec = JSON.parse(value);
                if (spec.match_mode !== 'field' || !Array.isArray(spec.conditions))
                    throw new Error();
                const fields = spec.conditions.map((item) => {
                    const path = text(item.field);
                    const operator = item.operator;
                    if (!path || !['=', '!=', '>', '<', '>=', '<=', 'between', 'in', 'exists'].includes(operator))
                        throw new Error();
                    let expected = text(item.value);
                    if (operator === 'between') {
                        if (!Array.isArray(item.value) ||
                            item.value.length !== 2 ||
                            item.value.some(bound => !text(bound) || !Number.isFinite(Number(bound))) ||
                            !splitBetweenBounds(item.value.join('-')).length ||
                            Number(item.value[0]) > Number(item.value[1]))
                            throw new Error();
                        expected = item.value.join('-');
                    }
                    else if (operator === 'in') {
                        if (!Array.isArray(item.value) || !item.value.length)
                            throw new Error();
                        expected = item.value.join(',');
                    }
                    else if (operator === 'exists' && !['true', 'false'].includes(expected))
                        throw new Error();
                    return { path, operator, value: expected };
                });
                base.operator = 'exists';
                base.value = 'true';
                if (fields.length)
                    base.event_match = { fields };
            }
            catch {
                return { issue: issue(field, 'invalid_event_match', '请检查事件字段、比较符和比较值') };
            }
        }
        return { condition: base };
    }
    if (!text(raw.trigger_param)) {
        return { issue: issue(field, 'condition_param_missing', '触发条件没有选择数据/属性') };
    }
    const operator = text(raw.trigger_operator) || '=';
    if (!['=', '!=', '>', '<', '>=', '<=', 'between', 'in', 'exists'].includes(operator)) {
        return { issue: issue(field, 'operator_unsupported', `比较符「${operator}」新模型不支持`) };
    }
    base.key = text(raw.trigger_param);
    base.operator = operator;
    base.value = text(raw.trigger_value);
    return { condition: base };
}
function buildSteps(actions, fieldPrefix) {
    const steps = [];
    const deviceIDs = [];
    const configIDs = [];
    const issues = [];
    actions.forEach((action, index) => {
        const field = `${fieldPrefix}[${index}]`;
        const target = text(action.action_target);
        switch (text(action.action_type)) {
            case LegacyActionType.singleDevice:
            case LegacyActionType.deviceConfig: {
                const step = deviceActionStep(action, index, field, issues);
                if (!step)
                    return;
                if (text(action.action_type) === LegacyActionType.deviceConfig)
                    configIDs.push(target);
                else
                    deviceIDs.push(target);
                steps.push(step);
                return;
            }
            case LegacyActionType.activateScene:
                if (!target) {
                    issues.push(issue(field, 'activate_scene_missing', `第 ${index + 1} 个动作没有选择场景`));
                    return;
                }
                steps.push({ kind: 'activate_scene', value: target });
                return;
            case LegacyActionType.notify:
                if (!target)
                    issues.push(issue(field, 'notification_policy_missing', '请选择通知策略'));
                else
                    steps.push({
                        kind: 'notify',
                        notification_policy_id: target,
                        value: action.action_value ?? '',
                        ...(action.notification_revision ? { notification_revision: action.notification_revision } : {}),
                        ...(action.continue_on_failure ? { continue_on_failure: true } : {})
                    });
                return;
            case LegacyActionType.raiseAlarm:
                if (!target) {
                    issues.push(issue(field, 'alarm_policy_missing', `第 ${index + 1} 个动作没有选择告警`));
                    return;
                }
                steps.push({ kind: 'alarm', alarm_policy_id: target, device_ref: 'target', value: 'qualified' });
                return;
            case LegacyActionType.service:
                issues.push(issue(field, 'service_action_unsupported', `第 ${index + 1} 个动作是「服务」（调用外部接口），本次没有承接方；请改用通知策略或外部执行器`));
                return;
            default:
                issues.push(issue(field, 'action_type_unknown', `第 ${index + 1} 个动作的类型无法识别`));
        }
    });
    return { steps, deviceIDs, configIDs, issues };
}
/**
 * 联动表单 → 规则定义。
 *
 * 目标集的推导是整个翻译里唯一「不能猜」的地方，规则和后端 applyTargets 一致：
 *
 * - 触发条件全是「单类设备」：目标集就是这个设备类型，条件作用在「自己」身上，
 *   运行按设备隔离。这是旧控制台里「整类设备」的原意。
 * - 触发条件全是「单个设备」：目标集是所有被点名的设备（触发里的 + 动作里的），
 *   条件写死设备 id，动作写死各自的目标。
 * - 两者混用、或多个设备类型：新模型一条规则只能有一个目标集，报错让用户拆。
 */
export function linkageFormToDefinition(form) {
    const issues = [];
    const groups = [];
    const conditionDevices = [];
    const conditionConfigs = [];
    form.trigger_condition_groups.forEach((group, groupIndex) => {
        const conditions = [];
        const windows = [];
        group.forEach((raw, index) => {
            if (raw.trigger_conditions_type === LegacyConditionType.timeRange) {
                const window = parseWindow(text(raw.trigger_value));
                if (window)
                    windows.push(window);
                else
                    issues.push(issue(`trigger_condition_groups[${groupIndex}][${index}]`, 'invalid_time_window', '请选择星期和不同的起止时间'));
                return;
            }
            const built = buildCondition(raw, index, groupIndex);
            if (built.issue) {
                issues.push(built.issue);
                return;
            }
            if (!built.condition)
                return;
            conditions.push(built.condition);
            const type = text(raw.trigger_conditions_type);
            if (type === LegacyConditionType.deviceConfig)
                conditionConfigs.push(text(raw.trigger_source));
            else
                conditionDevices.push(text(raw.trigger_source));
        });
        // 整组都转不了就不留空组：空组会被当成「无条件通过」。
        if (conditions.length > 0)
            groups.push({ conditions, ...(windows.length ? { time_windows: windows } : {}) });
        else if (windows.length)
            issues.push(issue(`trigger_condition_groups[${groupIndex}]`, 'window_without_signal', '时间范围需要同组设备条件'));
    });
    if (groups.length === 0 && issues.length === 0) {
        issues.push(issue('trigger_condition_groups', 'empty_trigger', '联动至少要有一个触发条件'));
    }
    const actionPart = buildSteps(form.actions, 'actions');
    issues.push(...actionPart.issues);
    if (form.actions.length === 0) {
        issues.push(issue('actions', 'empty_steps', '联动至少要有一个动作'));
    }
    const uniqueCondDevices = uniqueSorted(conditionDevices);
    const uniqueCondConfigs = uniqueSorted(conditionConfigs);
    const uniqueActionDevices = uniqueSorted(actionPart.deviceIDs);
    const uniqueActionConfigs = uniqueSorted(actionPart.configIDs);
    let targets = {};
    let scope = 'device';
    if (uniqueCondConfigs.length === 1 && uniqueCondDevices.length) {
        for (const group of groups) {
            group.trigger_scope = group.conditions.some(c => c.source === 'self')
                ? { device_config_ids: uniqueCondConfigs }
                : { device_ids: uniqueSorted(group.conditions.map(c => text(c.device_id))) };
        }
    }
    if (uniqueCondConfigs.length > 1) {
        issues.push(issue('trigger_condition_groups', 'multiple_config_triggers', `触发条件引用了 ${uniqueCondConfigs.length} 个设备类型，一条联动只能有一个目标集`));
    }
    else if (uniqueCondConfigs.length === 1) {
        const only = uniqueCondConfigs[0];
        const mismatched = uniqueActionConfigs.filter(id => id !== only);
        if (mismatched.length > 0) {
            issues.push(issue('actions', 'action_config_differs_from_trigger', '动作作用的设备类型和触发条件的设备类型不是同一个；新模型里「整类设备动作」就是这条联动的目标集，两者必须一致'));
        }
        if (uniqueActionDevices.length && uniqueActionConfigs.length) {
            issues.push(issue('actions', 'mixed_device_and_config_actions', '同一条联动不能混合模板广播和点名设备动作，请拆成两条联动'));
        }
        targets = uniqueActionDevices.length ? { device_ids: uniqueActionDevices } : { device_config_ids: [only] };
        // 整类设备触发：一条规则，每台设备各自判定、各自执行。
        scope = 'device';
    }
    else {
        if (uniqueActionConfigs.length > 0) {
            issues.push(issue('actions', 'action_config_needs_config_trigger', '动作作用在整类设备上，但触发条件是单个设备。新模型里整类设备动作需要一个目标集，请改用设备类型触发'));
        }
        targets = { device_ids: uniqueActionDevices.length ? uniqueActionDevices : uniqueCondDevices };
        // 条件点名了具体设备：整条联动只跑一次，不按设备拆。
        scope = 'rule';
    }
    return {
        value: {
            kind: 'automation',
            trigger_scope: uniqueCondConfigs.length
                ? {
                    device_config_ids: uniqueCondConfigs,
                    ...(uniqueCondDevices.length ? { device_ids: uniqueCondDevices } : {})
                }
                : { device_ids: uniqueCondDevices },
            mode: 'single',
            scope,
            ...(text(form.description) ? { description: text(form.description) } : {}),
            trigger: { groups, for: '0s' },
            freshness: { ...FRESHNESS },
            targets,
            steps: actionPart.steps
        },
        issues
    };
}
/** 规则定义 → 联动表单，用于编辑页回显。 */
export function definitionToLinkageForm(definition, name, enabled, id = '') {
    const configID = definition.targets?.device_config_ids?.[0] ?? '';
    const subject = definition.trigger_scope;
    const triggerConfigID = subject ? subject.device_config_ids?.[0] : configID;
    const triggerDeviceID = subject?.device_ids?.length === 1 ? subject.device_ids[0] : '';
    const groups = (definition.trigger?.groups ?? []).map(group => (group.conditions ?? [])
        .map(condition => {
        const raw = {
            trigger_conditions_type: condition.source === 'self' && triggerConfigID
                ? LegacyConditionType.deviceConfig
                : LegacyConditionType.singleDevice,
            trigger_source: condition.source === 'self' ? triggerConfigID || triggerDeviceID : text(condition.device_id),
            trigger_param_type: condition.signal,
            trigger_param: condition.key,
            trigger_operator: condition.operator,
            trigger_value: condition.value
        };
        if (condition.signal === 'event' && condition.event_match) {
            raw.trigger_value = JSON.stringify({
                match_mode: 'field',
                conditions: condition.event_match.fields.map(({ path, operator, value }) => ({
                    field: path,
                    operator,
                    value: operator === 'between'
                        ? splitBetweenBounds(value)
                        : operator === 'in'
                            ? value.split(',')
                            : operator === 'exists'
                                ? value === 'true' || value === '1'
                                : value
                }))
            });
        }
        if (condition.signal === 'status') {
            raw.trigger_param = condition.value === '1' ? 'ON-LINE' : 'OFF-LINE';
            raw.trigger_param_type = 'status';
            raw.trigger_operator = null;
            raw.trigger_value = null;
        }
        return raw;
    })
        .concat((group.time_windows ?? []).map(windowCondition)));
    const actions = (definition.steps ?? []).flatMap(step => {
        if (step.kind === 'action') {
            return [deviceActionForm(definition, step)];
        }
        if (step.kind === 'notify')
            return [notificationAction(step)];
        if (step.kind === 'activate_scene') {
            return [
                {
                    action_type: LegacyActionType.activateScene,
                    action_target: text(step.value),
                    action_param_type: null,
                    action_param: null,
                    action_value: null
                }
            ];
        }
        if (step.kind === 'alarm') {
            return [
                {
                    action_type: LegacyActionType.raiseAlarm,
                    action_target: text(step.alarm_policy_id),
                    action_param_type: null,
                    action_param: null,
                    action_value: null
                }
            ];
        }
        return [];
    });
    return {
        id,
        name,
        description: definition.description ?? '',
        enabled: enabled ? 'Y' : 'N',
        trigger_condition_groups: groups,
        actions
    };
}
/** 这条联动里是否有旧表单表达不了的步骤或条件。 */
export function linkageBeyondForm(definition) {
    const extra = [];
    (definition.steps ?? []).forEach((step, index) => {
        if (step.kind === 'action' ||
            step.kind === 'activate_scene' ||
            step.kind === 'alarm' ||
            (step.kind === 'notify' && !step.guard))
            return;
        extra.push(`第 ${index + 1} 步（${step.kind}）`);
    });
    if (definition.recovery)
        extra.push('恢复条件');
    if ((definition.trigger?.for ?? '') !== '' && definition.trigger.for !== '0s') {
        extra.push(`持续时间（${definition.trigger.for}）`);
    }
    return extra;
}
