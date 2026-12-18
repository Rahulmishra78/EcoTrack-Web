-- Supabase PostgreSQL Migration & Row Level Security for Personal Daily Emission Targets
-- Compatible with existing EcoTrack profiles and emission_logs tables.

CREATE TABLE IF NOT EXISTS public.daily_emission_targets (
    user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    daily_target_kg DOUBLE PRECISION NOT NULL CHECK (daily_target_kg > 0 AND daily_target_kg <= 10000),
    warning_threshold_pct DOUBLE PRECISION NOT NULL DEFAULT 70.0 CHECK (warning_threshold_pct >= 10 AND warning_threshold_pct < 100),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.daily_emission_targets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own daily emission target" ON public.daily_emission_targets;
CREATE POLICY "Users can view own daily emission target"
    ON public.daily_emission_targets
    FOR SELECT
    TO authenticated
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own daily emission target" ON public.daily_emission_targets;
CREATE POLICY "Users can insert own daily emission target"
    ON public.daily_emission_targets
    FOR INSERT
    TO authenticated
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own daily emission target" ON public.daily_emission_targets;
CREATE POLICY "Users can update own daily emission target"
    ON public.daily_emission_targets
    FOR UPDATE
    TO authenticated
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own daily emission target" ON public.daily_emission_targets;
CREATE POLICY "Users can delete own daily emission target"
    ON public.daily_emission_targets
    FOR DELETE
    TO authenticated
    USING (auth.uid() = user_id);
