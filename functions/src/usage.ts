// Usage analytics (first-party, admins only): the app's page-view pings and Admin → Usage. The
// per-callable counting is in core.ts (countCallable).
import { FieldValue } from 'firebase-admin/firestore';
import {
  accountRef, DAY, db, enforceRateLimit, fn, reported, requireActiveCaller, requireSuperAdmin, usageDayKey,
} from './core';
import { botLanguage } from './telegram';

// Page types, as the app sends them ("/events/[id]"): letters, digits and / [ ] - _ @ only.
const USAGE_PAGE = /^\/[a-z0-9/[\]_@-]{0,60}$/;

// Called by the app every half minute with the pages opened since: marks the student active today
// (once per day) and counts the page views.
export const logUsage = fn.https.onCall(reported('logUsage', async (data, context) => {
  const uid = await requireActiveCaller(context);
  await enforceRateLimit(uid, 'usage');
  if (context.auth?.token.role === 'SuperAdmin') return { ok: true };
  const pages = (Array.isArray(data?.pages) ? data.pages : []).slice(0, 40)
    .filter((p: unknown): p is string => typeof p === 'string' && USAGE_PAGE.test(p));
  const day = usageDayKey();
  const dailyRef = db.doc(`usageDaily/${day}`);
  const userRef = db.doc(`usageUsers/${uid}`);
  const counts: Record<string, number> = {};
  for (const p of pages) counts[p] = (counts[p] || 0) + 1;
  const views = Object.fromEntries(Object.entries(counts).map(([p, n]) => [p, FieldValue.increment(n)]));
  const language = botLanguage((await accountRef(uid).get()).data()?.language);
  await db.runTransaction(async (t) => {
    const user = (await t.get(userRef)).data();
    const firstToday = user?.lastActive !== day;
    t.set(dailyRef, {
      day,
      ...(pages.length ? { views, pageViews: FieldValue.increment(pages.length) } : {}),
      ...(firstToday ? { active: FieldValue.increment(1), languages: { [language]: FieldValue.increment(1) } } : {}),
    }, { merge: true });
    if (firstToday) t.set(userRef, { lastActive: day, ...(user?.firstSeen ? {} : { firstSeen: day }) }, { merge: true });
  });
  return { ok: true };
}));

export const adminUsageStats = fn.https.onCall(reported('adminUsageStats', async (data, context) => {
  await requireSuperAdmin(context);
  const days = [14, 30, 90].includes(data?.days) ? data.days : 30;
  const today = usageDayKey();
  const dayKeys = Array.from({ length: days }, (_, i) => usageDayKey(Date.now() - (days - 1 - i) * DAY));
  const [dailySnaps, wau, mau, accounts, named, profile60, ...milestoneCounts] = await Promise.all([
    db.getAll(...dayKeys.map((d) => db.doc(`usageDaily/${d}`))),
    db.collection('usageUsers').where('lastActive', '>=', dayKeys[Math.max(0, days - 7)]).count().get(),
    db.collection('usageUsers').where('lastActive', '>=', usageDayKey(Date.now() - 29 * DAY)).count().get(),
    db.collection('users').where('isDeleted', '==', false).count().get(),
    db.collection('users').where('username', '>', '').count().get(),
    db.collection('users').where('profileCompletion', '>=', 60).count().get(),
    ...['firstEvent', 'firstPost', 'firstProjectRequest', 'telegramStarted'].map((m) =>
      db.collection('usageUsers').where(`milestones.${m}`, '>', '').count().get()),
  ]);
  const series = dailySnaps.map((d, i) => {
    const v = d.data() || {};
    return { day: dayKeys[i], active: v.active || 0, pageViews: v.pageViews || 0, signUps: v.actions?.initAccount || 0 };
  });
  const sum = (field: 'views' | 'actions' | 'languages') => {
    const totals: Record<string, number> = {};
    for (const d of dailySnaps) for (const [k, n] of Object.entries((d.data()?.[field] || {}) as Record<string, number>)) totals[k] = (totals[k] || 0) + n;
    return Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count }));
  };
  const todayDoc = dailySnaps[dailySnaps.length - 1]?.data() || {};
  return {
    days,
    today,
    dau: todayDoc.active || 0,
    wau: wau.data().count,
    mau: mau.data().count,
    series,
    pages: sum('views').slice(0, 15),
    features: sum('actions').filter((a) => a.label !== 'initAccount').slice(0, 20),
    languages: sum('languages'),
    funnel: {
      accounts: accounts.data().count,
      withUsername: named.data().count,
      profile60: profile60.data().count,
      firstEvent: milestoneCounts[0].data().count,
      firstPost: milestoneCounts[1].data().count,
      firstProjectRequest: milestoneCounts[2].data().count,
      telegramStarted: milestoneCounts[3].data().count,
    },
  };
}));
