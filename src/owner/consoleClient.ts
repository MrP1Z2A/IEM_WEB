import { createClient } from '@supabase/supabase-js';
import { effectiveKey, effectiveUrl } from '../sms/supabaseClient';

/**
 * The Owner and Finance consoles use their own login, stored under a separate
 * key. Signing in or out of a console never touches the school app's login
 * in the same browser (and the other way round).
 */
export const consoleSupabase = createClient(effectiveUrl, effectiveKey, {
  auth: {
    storageKey: 'iem-console-auth',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});
