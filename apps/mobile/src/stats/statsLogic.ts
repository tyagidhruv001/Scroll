import type { ReadingStats } from '@scroll/contracts';

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createEmptyStats(todayDate = getLocalDateKey()): ReadingStats {
  return {
    todayDate,
    slidesReadToday: 0,
    totalSlidesRead: 0,
    streakDays: 0,
    lastActiveDate: null,
  };
}

function daysBetween(fromDate: string, toDate: string): number {
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) {
    return Number.POSITIVE_INFINITY;
  }
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((toUtc - fromUtc) / (24 * 60 * 60 * 1000));
}

/**
 * Normalizes stats for the current local day so stale daily counters reset cleanly.
 */
export function normalizeStatsForDate(
  stats: ReadingStats,
  todayDate = getLocalDateKey(),
): ReadingStats {
  const isToday = stats.todayDate === todayDate;
  const gap = stats.lastActiveDate ? daysBetween(stats.lastActiveDate, todayDate) : Number.POSITIVE_INFINITY;
  return {
    todayDate,
    slidesReadToday: isToday ? stats.slidesReadToday : 0,
    totalSlidesRead: stats.totalSlidesRead,
    streakDays: gap <= 1 ? stats.streakDays : 0,
    lastActiveDate: stats.lastActiveDate,
  };
}

/**
 * Records viewing one new slide and advances daily streak deterministically.
 */
export function recordSlideReadStats(
  stats: ReadingStats,
  todayDate = getLocalDateKey(),
): ReadingStats {
  const base = normalizeStatsForDate(stats, todayDate);
  let nextStreak = base.streakDays;

  if (!base.lastActiveDate) {
    nextStreak = 1;
  } else {
    const gap = daysBetween(base.lastActiveDate, todayDate);
    if (gap === 1) {
      nextStreak = Math.max(1, base.streakDays + 1);
    } else if (gap === 0) {
      nextStreak = Math.max(1, base.streakDays);
    } else {
      nextStreak = 1;
    }
  }

  return {
    todayDate,
    slidesReadToday: base.slidesReadToday + 1,
    totalSlidesRead: base.totalSlidesRead + 1,
    streakDays: nextStreak,
    lastActiveDate: todayDate,
  };
}

export function getGoalProgressRatio(slidesReadToday: number, dailyGoal: number): number {
  if (dailyGoal <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, slidesReadToday / dailyGoal));
}
