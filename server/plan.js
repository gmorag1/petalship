// Plan meter: how close you are to your Claude plan's usage limit. Claude Code reports this in its
// own output as a "rate_limit_event" while it works: whether you're fine, getting close, or at the
// limit, and when the limit resets. Some versions also give how much is used; the meter shows a bar
// only then. The builder never asks Anthropic for this separately and never stores more than that.
import fs from 'node:fs';
import path from 'node:path';

const WINDOWS = { five_hour: '5-hour', seven_day: 'weekly', seven_day_opus: 'weekly', seven_day_sonnet: 'weekly' };
let file = null;
let latest = null;

export function setPlanFile(dataDir) {
  file = path.join(dataDir, 'plan.json');
  try { latest = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { latest = null; }
}

export function normalizePlan(info, now = Date.now()) {
  if (!info || typeof info !== 'object') return null;
  const status = ['allowed', 'allowed_warning', 'rejected'].includes(info.status) ? info.status : null;
  if (!status) return null;
  const at = Number(info.resetsAt);
  const resetsAt = Number.isFinite(at) && at > 0 ? (at < 1e12 ? at * 1000 : at) : null;
  const type = String(info.rateLimitType || '');
  let used = Number.isFinite(info.utilization) ? info.utilization : null;
  const win = info.unifiedWindows && typeof info.unifiedWindows === 'object' ? info.unifiedWindows[type || 'five_hour'] : null;
  if (used === null && win && Number.isFinite(win.utilization)) used = win.utilization;
  return {
    status,
    window: WINDOWS[type] || (type ? 'plan' : '5-hour'),
    resetsAt,
    used: used === null ? null : Math.max(0, Math.round(used * 1000) / 1000),
    extra: Boolean(info.isUsingOverage),
    at: now,
  };
}

export function recordPlan(info) {
  const plan = normalizePlan(info);
  if (!plan) return null;
  latest = plan;
  if (file) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(plan));
      fs.renameSync(`${file}.tmp`, file);
    } catch { /* the meter is a nice-to-have */ }
  }
  return plan;
}

// Once the limit has reset, the old reading says nothing, so it is dropped.
export function currentPlan(now = Date.now()) {
  if (!latest) return null;
  if (latest.resetsAt && latest.resetsAt < now) return null;
  if (!latest.resetsAt && now - latest.at > 5 * 60 * 60 * 1000) return null;
  return latest;
}

// How much of the plan's limit one change used: the reading after it minus the reading before it,
// when both are in the same window (the limit didn't reset in between). Null when unknown.
export function planShare(before, after = currentPlan()) {
  if (!before || !after || !Number.isFinite(before.used) || !Number.isFinite(after.used)) return null;
  if (before.window !== after.window) return null;
  if (before.resetsAt && after.resetsAt && Math.abs(before.resetsAt - after.resetsAt) > 2 * 60 * 1000) return null;
  const used = Math.round(Math.max(0, after.used - before.used) * 1000) / 1000;
  return { used, window: after.window };
}
