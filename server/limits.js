// Your limits: what the free and paid plans behind Petalship allow, and how much of them is used.
// Only the Claude figure is measured (Claude Code reports it while it works). The codespace figure
// is this session's running time, and the monthly allowance comes from GitHub's published free
// quota. The Supabase and Vercel lines are their published free-plan limits, not measurements.
// Checked against each company's own pages on Nov 29, 2026.
import fs from 'node:fs';
import os from 'node:os';

// How long this codespace has been on: the age of the container's first process, which starts when
// the codespace starts or wakes up. The machine underneath can be older, so its own uptime is only a
// fallback. Linux counts process start in ticks (100 a second) since the machine booted.
export function sessionSeconds(stat = null, uptime = os.uptime()) {
  try {
    const text = stat ?? fs.readFileSync('/proc/1/stat', 'utf8');
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
    const startTicks = Number(fields[19]);
    if (Number.isFinite(startTicks) && startTicks >= 0) return Math.max(0, uptime - startTicks / 100);
  } catch { /* not Linux, or not allowed */ }
  return uptime;
}

export const FREE_LIMITS = {
  // GitHub Free: 120 compute units a month; a machine uses one unit per core per hour.
  codespaceUnitsPerMonth: 120,
  codespaceIdleMinutes: 30,
  supabase: { activeProjects: 2, databaseMb: 500, pausedAfterDays: 7 },
  vercel: { dataTransferGb: 100 },
};

export function limitsInfo({ plan = null, codespace = false, cores = 2, uptimeSec = 0 } = {}) {
  const c = Math.max(2, Math.round(Number(cores) || 2));
  return {
    claude: plan,
    codespace: codespace
      ? {
        cores: c,
        hoursPerMonth: Math.floor(FREE_LIMITS.codespaceUnitsPerMonth / c),
        onForMinutes: Math.max(0, Math.round((Number(uptimeSec) || 0) / 60)),
        idleMinutes: FREE_LIMITS.codespaceIdleMinutes,
      }
      : null,
    supabase: FREE_LIMITS.supabase,
    vercel: FREE_LIMITS.vercel,
  };
}
