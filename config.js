// Log in with Google: true once the Google provider is set up in Supabase
// (Authentication -> Sign In / Providers -> Google). false hides the Google buttons.
const GOOGLE_LOGIN_ENABLED = true;
// Web client ID from Google Cloud Console (Clients -> Web client), e.g. 1234-abc.apps.googleusercontent.com.
// Public, safe to publish. Set: Google's own button, and Google shows this app's domain.
// Empty: the old button, where Google shows the Supabase project address.
// The same ID must be in Supabase -> Authentication -> Providers -> Google -> Client IDs.
const GOOGLE_CLIENT_ID = '462065967976-gjue4s21b5937g26gbdhmtghrkk6mua1.apps.googleusercontent.com';

// Supabase project configuration
// SUPABASE_ANON_KEY holds the Publishable key (sb_publishable_...) or the legacy anon key.
// The URL and this key are safe to publish: they only identify the project.
// Access to data is protected by login + Row Level Security policies (supabase/schema.sql).
const SUPABASE_URL = 'https://jcwgqflphmbvhvfpzuqi.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_2Rf5PCPV6EAqaxzcpePYEw_tyS7t3e2';

// Payments (Polar). The payment page and the subscription page are opened by the
// polar-checkout Edge Function, which holds the Polar keys; nothing secret goes here.
// false: payments are off, nobody is blocked after the trial and no trial banner shows.
const PAYMENTS_ENABLED = false;
// Testing payments on the live site while PAYMENTS_ENABLED is false (e.g. with Polar's sandbox):
// they are on for accounts logged in with these emails, and in any browser opened once with
// ?payments=test (?payments=off turns that off again). Everyone else is not affected.
const PAYMENTS_TEST_EMAILS = ['smarthost.guestmessages@gmail.com'];
const PLAN_NAME = 'SmartHost Monthly';
const PLAN_PRICE = '€5';
const TRIAL_DAYS = 7;

// Contact support (Profile). true: an in-app form, sent by the support-message Edge Function
// (needs RESEND_API_KEY in Supabase). false: the Contact support row opens the mail app instead.
const SUPPORT_FORM_ENABLED = false;
const SUPPORT_EMAIL = 'support@guestmessage.app';
