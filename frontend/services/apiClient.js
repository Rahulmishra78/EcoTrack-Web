// Unified Supabase backend adapter for EcoTrack Web.
// Connects directly to Supabase Auth, Postgres (RLS + triggers), Private Storage, and Edge Functions.
// Shares the exact same Supabase project and data model with EcoTrack-Mobile.

import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from './supabaseClient.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_WARNING_THRESHOLD_PCT = 70.0;
const EXCEEDED_THRESHOLD_PCT = 100.0;
const MAX_EVIDENCE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EVIDENCE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/plain',
]);

const CATEGORY_SUGGESTIONS = {
  electricity:
    'Consider shifting high-draw appliances off peak or raising cooling setpoints; actual savings depend on household usage and grid mix.',
  petrol:
    'Consider combining short errands or using shared public transit for remaining trips today; actual emissions depend on distance and vehicle efficiency.',
  diesel:
    'Consider minimizing engine idling or opting for rail/bus alternatives where practical; actual emissions depend on trip distance and vehicle load.',
  public_transport:
    'Shared bus and rail trips typically have lower per-passenger-km intensity than solo fuel travel; continue bundling trips where practical.',
};

const BUDGET_STATUS_MESSAGES = {
  within_target: 'Your estimated emissions are within your daily target.',
  approaching_target: 'You are approaching your daily emission target.',
  target_exceeded: 'Your daily emission target has been exceeded.',
};

export function localTodayIso(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function validateIsoDate(value) {
  const clean = String(value || '').trim();
  if (!ISO_DATE_RE.test(clean)) {
    throw new Error('Date must be in YYYY-MM-DD format.');
  }
  const [y, m, d] = clean.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new Error('Date is not a valid calendar date.');
  }
  return clean;
}

function validateQuantity(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw new Error('Quantity is required.');
  const num = Number(s);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error('Quantity must be strictly greater than zero.');
  }
  if (num > 1_000_000) {
    throw new Error('Quantity exceeds maximum single-entry limit (1,000,000).');
  }
  return Math.round(num * 1_000_000) / 1_000_000;
}

function addDaysIso(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function isoWeekBucket(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function computePeriodBounds(period, todayIso, customStart, customEnd) {
  if (period === 'all') return { start: null, end: null, prevStart: null, prevEnd: null };
  if (period === '7d') {
    const start = addDaysIso(todayIso, -6);
    const prevEnd = addDaysIso(start, -1);
    const prevStart = addDaysIso(prevEnd, -6);
    return { start, end: todayIso, prevStart, prevEnd };
  }
  if (period === '30d') {
    const start = addDaysIso(todayIso, -29);
    const prevEnd = addDaysIso(start, -1);
    const prevStart = addDaysIso(prevEnd, -29);
    return { start, end: todayIso, prevStart, prevEnd };
  }
  if (period === 'this_month') {
    const [y, m] = todayIso.split('-').map(Number);
    const start = `${y}-${String(m).padStart(2, '0')}-01`;
    const prevEndDt = new Date(Date.UTC(y, m - 1, 0));
    const py = prevEndDt.getUTCFullYear();
    const pm = String(prevEndDt.getUTCMonth() + 1).padStart(2, '0');
    const pd = String(prevEndDt.getUTCDate()).padStart(2, '0');
    return { start, end: todayIso, prevStart: `${py}-${pm}-01`, prevEnd: `${py}-${pm}-${pd}` };
  }
  if (period === 'this_year') {
    const year = Number(todayIso.slice(0, 4));
    return {
      start: `${year}-01-01`,
      end: todayIso,
      prevStart: `${year - 1}-01-01`,
      prevEnd: `${year - 1}-12-31`,
    };
  }
  if (customStart && customEnd && ISO_DATE_RE.test(customStart) && ISO_DATE_RE.test(customEnd)) {
    const s = customStart <= customEnd ? customStart : customEnd;
    const e = customStart <= customEnd ? customEnd : customStart;
    return { start: s, end: e, prevStart: null, prevEnd: null };
  }
  return { start: addDaysIso(todayIso, -29), end: todayIso, prevStart: null, prevEnd: null };
}

function aggregateLogs(logs, granularity) {
  const categoryTotals = { electricity: 0, petrol: 0, diesel: 0, public_transport: 0 };
  const counts = {};
  const seriesMap = new Map();
  let total = 0;

  for (const row of logs) {
    const kg = Number(row.co2e_kg || 0);
    if (!Number.isFinite(kg)) continue;
    total += kg;
    if (row.activity_type in categoryTotals) {
      categoryTotals[row.activity_type] += kg;
    }
    counts[row.activity_type] = (counts[row.activity_type] || 0) + 1;
    const d = String(row.activity_date || '');
    const bucket =
      granularity === 'daily' ? d : granularity === 'weekly' ? isoWeekBucket(d) : d.slice(0, 7);
    const cur = seriesMap.get(bucket) || { co2e_kg: 0, count: 0 };
    cur.co2e_kg += kg;
    cur.count += 1;
    seriesMap.set(bucket, cur);
  }

  const breakdown = Object.entries(counts)
    .map(([activity_type, count]) => {
      const catKg = categoryTotals[activity_type] || 0;
      return {
        activity_type,
        co2e_kg: Math.round(catKg * 1000) / 1000,
        count,
        share_pct: total > 0 ? Math.round((catKg / total) * 1000) / 10 : 0,
      };
    })
    .sort((a, b) => b.co2e_kg - a.co2e_kg);

  const series = [...seriesMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, val]) => ({
      period,
      co2e_kg: Math.round(val.co2e_kg * 1000) / 1000,
      count: val.count,
    }));

  return {
    total_co2e_kg: Math.round(total * 1000) / 1000,
    entry_count: logs.length,
    categoryTotals: {
      electricity: Math.round(categoryTotals.electricity * 1000) / 1000,
      petrol: Math.round(categoryTotals.petrol * 1000) / 1000,
      diesel: Math.round(categoryTotals.diesel * 1000) / 1000,
      public_transport: Math.round(categoryTotals.public_transport * 1000) / 1000,
    },
    breakdown,
    series,
  };
}

function buildPreviousComparison(allLogs, currentTotal, prevStart, prevEnd) {
  if (!prevStart || !prevEnd) return null;
  const prevLogs = allLogs.filter((l) => l.activity_date >= prevStart && l.activity_date <= prevEnd);
  if (prevLogs.length === 0) return null;
  const prevTotal = prevLogs.reduce((acc, r) => acc + Number(r.co2e_kg || 0), 0);
  const deltaKg = Math.round((currentTotal - prevTotal) * 1000) / 1000;
  const deltaPct =
    prevTotal > 0 ? Math.round(((currentTotal - prevTotal) / prevTotal) * 1000) / 10 : null;
  return {
    previous_start: prevStart,
    previous_end: prevEnd,
    previous_total_kg: Math.round(prevTotal * 1000) / 1000,
    delta_kg: deltaKg,
    delta_pct: deltaPct,
  };
}

function evaluateDailyBudget(allLogs, localDate, targetRow) {
  const cleanDate = validateIsoDate(localDate || localTodayIso());
  const todayLogs = allLogs.filter((r) => String(r.activity_date) === cleanDate);

  let dailyRaw = 0;
  const byCat = {};
  for (const row of todayLogs) {
    const kg = Number(row.co2e_kg || 0);
    if (!Number.isFinite(kg) || kg < 0) continue;
    dailyRaw += kg;
    if (row.activity_type) byCat[row.activity_type] = (byCat[row.activity_type] || 0) + kg;
  }
  const dailyEmissionsKg = Math.round(dailyRaw * 1000) / 1000;

  let largestContributor = null;
  const catEntries = Object.entries(byCat);
  if (catEntries.length > 0 && dailyEmissionsKg > 0) {
    catEntries.sort((a, b) => b[1] - a[1]);
    const [topCat, topKg] = catEntries[0];
    largestContributor = {
      activity_type: topCat,
      co2e_kg: Math.round(topKg * 1000) / 1000,
      share_pct: Math.round((topKg / dailyRaw) * 1000) / 10,
      suggestion:
        CATEGORY_SUGGESTIONS[topCat] ||
        'Review today’s activity entries in Activity History to spot major drivers.',
    };
  }

  const targetConfigured = targetRow !== null && Number(targetRow?.daily_target_kg || 0) > 0;
  if (!targetConfigured) {
    return {
      local_date: cleanDate,
      target_configured: false,
      daily_target_kg: null,
      warning_threshold_pct: DEFAULT_WARNING_THRESHOLD_PCT,
      daily_emissions_kg: dailyEmissionsKg,
      today_entry_count: todayLogs.length,
      remaining_budget_kg: null,
      excess_kg: 0.0,
      usage_pct: null,
      status: 'unconfigured',
      status_color: 'neutral',
      status_label: 'Target Not Set',
      warning_message:
        'Set a personal daily emission target to monitor your daily budget and smart alerts.',
      largest_contributor: largestContributor,
      updated_at: null,
    };
  }

  const targetKg = Number(targetRow.daily_target_kg);
  const rawWarn = Number(targetRow.warning_threshold_pct ?? DEFAULT_WARNING_THRESHOLD_PCT);
  const warnPct =
    Number.isFinite(rawWarn) && rawWarn >= 10 && rawWarn < 100
      ? rawWarn
      : DEFAULT_WARNING_THRESHOLD_PCT;

  const usagePct = Math.round((dailyRaw / targetKg) * 10000) / 100;
  const remainingKg = Math.round((targetKg - dailyRaw) * 1000) / 1000;
  const excessKg = Math.round(Math.max(0, dailyRaw - targetKg) * 1000) / 1000;

  let status = 'target_exceeded';
  let statusColor = 'red';
  let statusLabel = 'Target Exceeded';
  if (usagePct < warnPct) {
    status = 'within_target';
    statusColor = 'green';
    statusLabel = 'Within Target';
  } else if (usagePct <= EXCEEDED_THRESHOLD_PCT) {
    status = 'approaching_target';
    statusColor = 'yellow';
    statusLabel = 'Approaching Target';
  }

  return {
    local_date: cleanDate,
    target_configured: true,
    daily_target_kg: Math.round(targetKg * 1000) / 1000,
    warning_threshold_pct: warnPct,
    daily_emissions_kg: dailyEmissionsKg,
    today_entry_count: todayLogs.length,
    remaining_budget_kg: remainingKg,
    excess_kg: excessKg,
    usage_pct: usagePct,
    status,
    status_color: statusColor,
    status_label: statusLabel,
    warning_message: BUDGET_STATUS_MESSAGES[status],
    largest_contributor: largestContributor,
    updated_at: targetRow.updated_at || null,
  };
}

async function requireSessionUser() {
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();
  if (error || !session?.user) {
    throw new Error('Authentication required. Please sign in first.');
  }
  return session.user;
}

async function fetchProfile(userId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, display_name, role, community_id, is_demo, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function invokeEdgeFunction(name, body = undefined, method = 'POST') {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${session?.access_token || SUPABASE_ANON_KEY}`,
  };
  const init = { method, headers: { ...headers } };
  if (body !== undefined && method !== 'GET') {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const resp = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, init);
  let data = {};
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  if (!resp.ok) {
    throw new Error(data.error || `Edge Function ${name} failed (${resp.status}).`);
  }
  return data;
}

export const dataClient = {
  async getHealth() {
    return { status: 'ok', gemini_configured: false, demo_mode_available: true, backend: 'supabase' };
  },

  async getMe() {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return { user: null };
    const user = await fetchProfile(session.user.id);
    return { user };
  },

  async login(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: String(email || '').trim().toLowerCase(),
      password: String(password || ''),
    });
    if (error) throw new Error(error.message);
    if (!data.user) throw new Error('Authentication did not return a user session.');
    const user = await fetchProfile(data.user.id);
    if (!user) throw new Error('Profile record missing for authenticated user.');
    return { user };
  },

  async register({ display_name, email, password, community_id }) {
    const cleanName = String(display_name || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (cleanName.length < 2) throw new Error('Display name must be at least 2 characters.');
    if (String(password || '').length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password,
      options: {
        data: {
          display_name: cleanName,
          community_id: community_id || null,
        },
      },
    });
    if (error) throw new Error(error.message);
    if (!data.session || !data.user) {
      throw new Error('Account created! Please check your email to confirm before signing in.');
    }
    const user = await fetchProfile(data.user.id);
    return { user };
  },

  async logout() {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(error.message);
    return { ok: true };
  },

  async updateProfile({ display_name, community_id }) {
    const authUser = await requireSessionUser();
    const cleanName = String(display_name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 80) {
      throw new Error('Display name must be between 2 and 80 characters.');
    }
    const { data, error } = await supabase
      .from('profiles')
      .update({
        display_name: cleanName,
        community_id: community_id || null,
      })
      .eq('id', authUser.id)
      .select('id, email, display_name, role, community_id, is_demo, created_at')
      .single();
    if (error) throw new Error(error.message);
    return { user: data };
  },

  async listFactors() {
    const { data, error } = await supabase
      .from('emission_factors')
      .select('*')
      .eq('active', true)
      .order('activity_type', { ascending: true })
      .order('id', { ascending: true });
    if (error) throw new Error(error.message);
    return { factors: data || [] };
  },

  async previewActivity({ factor_id, unit, quantity, activity_date }) {
    const cleanQty = validateQuantity(quantity);
    const cleanDate = validateIsoDate(activity_date);
    const cleanUnit = String(unit || '').trim();
    const { data: factor, error } = await supabase
      .from('emission_factors')
      .select('*')
      .eq('id', factor_id)
      .eq('active', true)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!factor) throw new Error('Selected emission factor was not found or is inactive.');
    if (cleanUnit !== factor.activity_unit) {
      throw new Error(`Incompatible unit "${cleanUnit}". ${factor.label} requires ${factor.activity_unit}.`);
    }
    if (cleanDate < factor.valid_from || cleanDate > factor.valid_to) {
      throw new Error(
        `Activity date ${cleanDate} falls outside factor validity (${factor.valid_from} to ${factor.valid_to}).`
      );
    }
    const rawKg = cleanQty * Number(factor.factor_value);
    return {
      quantity: cleanQty,
      unit: cleanUnit,
      activity_date: cleanDate,
      estimated_co2e_kg: Math.round(rawKg * 1_000_000) / 1_000_000,
      estimated_co2e_display: Math.round(rawKg * 100) / 100,
      factor,
      classification: 'estimated_co2e',
    };
  },

  async createActivity({ factor_id, unit, quantity, activity_date, notes, source_type = 'manual' }) {
    const authUser = await requireSessionUser();
    const cleanQty = validateQuantity(quantity);
    const cleanDate = validateIsoDate(activity_date);
    const cleanUnit = String(unit || '').trim();
    const cleanNotes = String(notes || '').trim().slice(0, 300);

    const { data, error } = await supabase
      .from('emission_logs')
      .insert({
        user_id: authUser.id,
        factor_id,
        unit: cleanUnit,
        quantity: cleanQty,
        activity_date: cleanDate,
        source_type,
        notes: cleanNotes,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error(
          'A duplicate activity record with identical category, quantity, date, and notes already exists.'
        );
      }
      throw new Error(error.message);
    }
    return { activity: data };
  },

  async updateActivity(id, { quantity, activity_date, notes }) {
    const authUser = await requireSessionUser();
    const cleanQty = validateQuantity(quantity);
    const cleanDate = validateIsoDate(activity_date);
    const cleanNotes = String(notes || '').trim().slice(0, 300);

    const { data, error } = await supabase
      .from('emission_logs')
      .update({
        quantity: cleanQty,
        activity_date: cleanDate,
        notes: cleanNotes,
      })
      .eq('id', id)
      .eq('user_id', authUser.id)
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('Another record already has these exact values on this date.');
      }
      throw new Error(error.message);
    }
    return { activity: data };
  },

  async listActivities(queryString = '') {
    const authUser = await requireSessionUser();
    const params = new URLSearchParams(queryString);
    const category = params.get('category');
    const startDate = params.get('start_date');
    const endDate = params.get('end_date');

    let q = supabase
      .from('emission_logs')
      .select('*')
      .eq('user_id', authUser.id)
      .order('activity_date', { ascending: false })
      .order('created_at', { ascending: false });

    if (category && category !== 'all') q = q.eq('activity_type', category);
    if (startDate) q = q.gte('activity_date', startDate);
    if (endDate) q = q.lte('activity_date', endDate);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return { activities: data || [] };
  },

  async deleteActivity(id) {
    const authUser = await requireSessionUser();
    const { error } = await supabase
      .from('emission_logs')
      .delete()
      .eq('id', id)
      .eq('user_id', authUser.id);
    if (error) throw new Error(error.message);
    return { deleted: true };
  },

  async getDashboard(
    period = '30d',
    granularity = 'monthly',
    startDate = '',
    endDate = '',
    localDate = localTodayIso()
  ) {
    const authUser = await requireSessionUser();
    const todayIso = validateIsoDate(localDate || localTodayIso());

    const [logsRes, targetRes, evRes, rewRes] = await Promise.all([
      supabase
        .from('emission_logs')
        .select('*')
        .eq('user_id', authUser.id)
        .order('activity_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('daily_emission_targets')
        .select('daily_target_kg, warning_threshold_pct, updated_at')
        .eq('user_id', authUser.id)
        .maybeSingle(),
      supabase.from('evidence').select('review_status').eq('user_id', authUser.id),
      supabase.from('reward_transactions').select('points_delta').eq('user_id', authUser.id),
    ]);

    if (logsRes.error) throw new Error(logsRes.error.message);
    if (targetRes.error) throw new Error(targetRes.error.message);
    if (evRes.error) throw new Error(evRes.error.message);
    if (rewRes.error) throw new Error(rewRes.error.message);

    const allLogs = logsRes.data || [];
    const bounds = computePeriodBounds(period, todayIso, startDate, endDate);
    const periodLogs = allLogs.filter((l) => {
      if (bounds.start && l.activity_date < bounds.start) return false;
      if (bounds.end && l.activity_date > bounds.end) return false;
      return true;
    });

    const agg = aggregateLogs(periodLogs, granularity);
    const prev = buildPreviousComparison(allLogs, agg.total_co2e_kg, bounds.prevStart, bounds.prevEnd);
    const dailyBudget = evaluateDailyBudget(allLogs, todayIso, targetRes.data || null);

    const evRows = evRes.data || [];
    const verifiedCount = evRows.filter((e) => e.review_status === 'approved').length;
    const pendingCount = evRows.filter((e) => e.review_status === 'pending').length;
    const balance = (rewRes.data || []).reduce((acc, r) => acc + Number(r.points_delta || 0), 0);

    return {
      period,
      period_start: bounds.start,
      period_end: bounds.end,
      previous_period: prev,
      daily_budget: dailyBudget,
      category_totals: agg.categoryTotals,
      estimated_emissions: {
        total_co2e_kg: agg.total_co2e_kg,
        entry_count: agg.entry_count,
        granularity,
        category_breakdown: agg.breakdown,
        series: agg.series,
      },
      verified_activities_count: verifiedCount,
      pending_evidence_count: pendingCount,
      reward_points_balance: balance,
      recent_logs: allLogs.slice(0, 6),
    };
  },

  async getDailyBudget(localDate = localTodayIso()) {
    const authUser = await requireSessionUser();
    const cleanDate = validateIsoDate(localDate || localTodayIso());
    const [logsRes, targetRes] = await Promise.all([
      supabase
        .from('emission_logs')
        .select('*')
        .eq('user_id', authUser.id)
        .eq('activity_date', cleanDate),
      supabase
        .from('daily_emission_targets')
        .select('daily_target_kg, warning_threshold_pct, updated_at')
        .eq('user_id', authUser.id)
        .maybeSingle(),
    ]);
    if (logsRes.error) throw new Error(logsRes.error.message);
    if (targetRes.error) throw new Error(targetRes.error.message);
    return {
      daily_budget: evaluateDailyBudget(logsRes.data || [], cleanDate, targetRes.data || null),
    };
  },

  async saveDailyBudget({ daily_target_kg, warning_threshold_pct, local_date = localTodayIso() }) {
    const authUser = await requireSessionUser();
    const targetKg = Number(daily_target_kg);
    if (!Number.isFinite(targetKg) || targetKg <= 0 || targetKg > 10_000) {
      throw new Error('Daily emission target must be between 0.1 and 10,000 kg CO2e.');
    }
    const warnPct =
      warning_threshold_pct === undefined || warning_threshold_pct === null
        ? DEFAULT_WARNING_THRESHOLD_PCT
        : Number(warning_threshold_pct);
    if (!Number.isFinite(warnPct) || warnPct < 10 || warnPct >= 100) {
      throw new Error('Warning threshold percentage must be between 10 and 99.');
    }

    const { error } = await supabase.from('daily_emission_targets').upsert(
      {
        user_id: authUser.id,
        daily_target_kg: Math.round(targetKg * 1000) / 1000,
        warning_threshold_pct: Math.round(warnPct * 10) / 10,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' }
    );
    if (error) throw new Error(error.message);
    return this.getDailyBudget(local_date);
  },

  async listCommunities() {
    return invokeEdgeFunction('community-leaderboard', undefined, 'GET');
  },

  async joinCommunity(community_id) {
    const authUser = await requireSessionUser();
    const { data, error } = await supabase
      .from('profiles')
      .update({ community_id: community_id || null })
      .eq('id', authUser.id)
      .select('id, email, display_name, role, community_id, is_demo, created_at')
      .single();
    if (error) throw new Error(error.message);
    return { user: data };
  },

  async listChallenges() {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const { data: challenges, error: chErr } = await supabase
      .from('challenges')
      .select('*')
      .eq('active', true)
      .order('start_at', { ascending: false });
    if (chErr) throw new Error(chErr.message);

    if (!session?.user) {
      return {
        challenges: (challenges || []).map((c) => ({ ...c, participation: null, my_evidence: [] })),
      };
    }

    const [ucRes, evRes] = await Promise.all([
      supabase.from('user_challenges').select('*').eq('user_id', session.user.id),
      supabase
        .from('evidence')
        .select('*')
        .eq('user_id', session.user.id)
        .order('submitted_at', { ascending: false }),
    ]);
    if (ucRes.error) throw new Error(ucRes.error.message);
    if (evRes.error) throw new Error(evRes.error.message);

    const ucByChal = new Map((ucRes.data || []).map((u) => [u.challenge_id, u]));
    const evByChal = new Map();
    for (const ev of evRes.data || []) {
      const list = evByChal.get(ev.challenge_id) || [];
      list.push(ev);
      evByChal.set(ev.challenge_id, list);
    }

    return {
      challenges: (challenges || []).map((c) => ({
        ...c,
        participation: ucByChal.get(c.id) || null,
        my_evidence: evByChal.get(c.id) || [],
      })),
    };
  },

  async joinChallenge(challengeId) {
    const authUser = await requireSessionUser();
    const { data: existing } = await supabase
      .from('user_challenges')
      .select('*')
      .eq('user_id', authUser.id)
      .eq('challenge_id', challengeId)
      .maybeSingle();
    if (existing) return { participation: existing };

    const { data, error } = await supabase
      .from('user_challenges')
      .insert({
        user_id: authUser.id,
        challenge_id: challengeId,
        status: 'joined',
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return { participation: data };
  },

  async submitEvidence(challengeId, file, note) {
    const authUser = await requireSessionUser();
    if (!file) throw new Error('Please choose an evidence file to upload.');
    if (file.size > MAX_EVIDENCE_BYTES) {
      throw new Error('File exceeds 5 MB upload limit.');
    }
    const mime = file.type || 'application/octet-stream';
    if (!ALLOWED_EVIDENCE_TYPES.has(mime)) {
      throw new Error('Unsupported file type. Allowed: PNG, JPG, WEBP, PDF, or TXT.');
    }
    const cleanNote = String(note || '').trim().slice(0, 500);
    if (cleanNote.length < 3) {
      throw new Error('Please enter a short description of your evidence (at least 3 characters).');
    }

    const safeName = String(file.name || 'proof').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${authUser.id}/${challengeId}/${Date.now()}_${safeName}`;

    const { error: upErr } = await supabase.storage
      .from('evidence-files')
      .upload(storagePath, file, { contentType: mime, upsert: false });
    if (upErr) throw new Error(upErr.message);

    const { data: ev, error: evErr } = await supabase
      .from('evidence')
      .insert({
        user_id: authUser.id,
        challenge_id: challengeId,
        file_name: file.name,
        mime_type: mime,
        file_size: file.size,
        storage_path: storagePath,
        note: cleanNote,
        review_status: 'pending',
      })
      .select('*')
      .single();

    if (evErr) {
      await supabase.storage.from('evidence-files').remove([storagePath]);
      throw new Error(evErr.message);
    }

    await supabase
      .from('user_challenges')
      .update({ status: 'submitted' })
      .eq('user_id', authUser.id)
      .eq('challenge_id', challengeId)
      .in('status', ['joined', 'submitted']);

    return { evidence: ev };
  },

  async openEvidenceFile(storagePath) {
    await requireSessionUser();
    const { data, error } = await supabase.storage
      .from('evidence-files')
      .createSignedUrl(storagePath, 120);
    if (error || !data?.signedUrl) {
      throw new Error(error?.message || 'Could not generate signed file URL.');
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
    return data.signedUrl;
  },

  async getRewards() {
    const authUser = await requireSessionUser();
    const { data, error } = await supabase
      .from('reward_transactions')
      .select('*')
      .eq('user_id', authUser.id)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    const transactions = data || [];
    const balance = transactions.reduce((acc, r) => acc + Number(r.points_delta || 0), 0);
    return { balance, transactions };
  },

  async getAssistantHistory() {
    const authUser = await requireSessionUser();
    const { data, error } = await supabase
      .from('ai_recommendations')
      .select('id, prompt, response_text, provider, data_snapshot, created_at')
      .eq('user_id', authUser.id)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error) throw new Error(error.message);
    return { history: data || [], gemini_configured: false };
  },

  async askAssistant(prompt) {
    await requireSessionUser();
    return invokeEdgeFunction('sustainability-assistant', { prompt });
  },

  async getAdminQueue(status = 'pending') {
    await requireSessionUser();
    let evQuery = supabase
      .from('evidence')
      .select('*')
      .order('submitted_at', { ascending: false });
    if (status && status !== 'all') {
      evQuery = evQuery.eq('review_status', status);
    }

    const [evRes, chRes, profRes, commRes] = await Promise.all([
      evQuery,
      supabase.from('challenges').select('id, title, rules, points'),
      supabase.from('profiles').select('id, display_name, community_id'),
      supabase.from('communities').select('id, name'),
    ]);

    if (evRes.error) throw new Error(evRes.error.message);
    if (chRes.error) throw new Error(chRes.error.message);
    if (profRes.error) throw new Error(profRes.error.message);
    if (commRes.error) throw new Error(commRes.error.message);

    const chMap = new Map((chRes.data || []).map((c) => [c.id, c]));
    const profMap = new Map((profRes.data || []).map((p) => [p.id, p]));
    const commMap = new Map((commRes.data || []).map((c) => [c.id, c]));

    const queue = (evRes.data || []).map((item) => {
      const ch = chMap.get(item.challenge_id);
      const citizen = profMap.get(item.user_id);
      const comm = citizen?.community_id ? commMap.get(citizen.community_id) : null;
      const reviewer = item.reviewed_by ? profMap.get(item.reviewed_by) : null;
      return {
        ...item,
        challenge_title: ch?.title || item.challenge_id,
        challenge_rules: ch?.rules || '',
        challenge_points: ch?.points || 0,
        citizen_name: citizen?.display_name || item.user_id,
        community_name: comm?.name || '',
        reviewer_name: reviewer?.display_name || null,
      };
    });

    return { queue };
  },

  async getAdminChallenges() {
    await requireSessionUser();
    const { data, error } = await supabase
      .from('challenges')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return { challenges: data || [] };
  },

  async getAdminAuditLogs() {
    await requireSessionUser();
    const [logsRes, profRes] = await Promise.all([
      supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase.from('profiles').select('id, display_name, role'),
    ]);
    if (logsRes.error) throw new Error(logsRes.error.message);
    if (profRes.error) throw new Error(profRes.error.message);

    const profMap = new Map((profRes.data || []).map((p) => [p.id, p]));
    const audit_logs = (logsRes.data || []).map((l) => {
      const actor = profMap.get(l.actor_id);
      return {
        ...l,
        actor_name: actor?.display_name || l.actor_id,
        actor_role: actor?.role || '',
      };
    });
    return { audit_logs };
  },

  async reviewEvidence(id, { decision, review_note }) {
    await requireSessionUser();
    return invokeEdgeFunction('review-evidence', {
      evidence_id: id,
      decision,
      review_note,
    });
  },

  async createChallenge(body) {
    await requireSessionUser();
    const id = `chal-${Date.now()}`;
    const { data, error } = await supabase
      .from('challenges')
      .insert({
        id,
        title: String(body.title || '').trim(),
        description: String(body.description || '').trim(),
        rules: String(body.rules || '').trim(),
        category: String(body.category || 'electricity').trim(),
        points: Number(body.points || 0),
        start_at: body.start_at,
        end_at: body.end_at,
        active: true,
        is_demo: false,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return { challenge: data };
  },

  async toggleChallenge(id, active) {
    await requireSessionUser();
    const { data, error } = await supabase
      .from('challenges')
      .update({ active: Boolean(active) })
      .eq('id', id)
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return { challenge: data };
  },

  async createCommunity(body) {
    await requireSessionUser();
    const cleanName = String(body.name || '').trim();
    const slug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32);
    const id = `comm-${slug || Date.now()}`;
    const { data, error } = await supabase
      .from('communities')
      .insert({
        id,
        name: cleanName,
        locality: String(body.locality || '').trim(),
        description: String(body.description || '').trim(),
        is_demo: false,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message);
    return { community: data };
  },
};
