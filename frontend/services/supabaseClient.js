import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

export const SUPABASE_URL = 'https://xksslhedaammbvkseerm.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inhrc3NsaGVkYWFtbWJ2a3NlZXJtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc1NTYzNTcsImV4cCI6MjExMzEzMjM1N30.GoEltGLFJQvrMdhU4xAn3y87v4_LExJQDjkDUl8ojkA';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});
