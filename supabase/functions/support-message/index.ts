// App -> support email: Profile -> Contact support sends its message here.
//
//   POST { "subject": "...", "message": "..." }  with the user's Supabase login
//   (supabase.functions.invoke sends it)  ->  { "id": 42, "reference": "SH-0042" }
//
// The sender is taken from the login, never from the request. The message is saved in
// public.support_messages first, then emailed to SUPPORT_TO through Resend with Reply-To set
// to the user's address, so a plain "Reply" in the inbox answers them.
//
// Secrets (Supabase Dashboard -> Edge Functions -> Secrets):
//   RESEND_API_KEY   API key from resend.com (the guestmessage.app domain verified there)
//   SUPPORT_TO       optional, default support@guestmessage.app
//   SUPPORT_FROM     optional, default "SmartHost Support <support@guestmessage.app>"
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import { createClient } from 'npm:@supabase/supabase-js@2';

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const SUPPORT_TO = Deno.env.get('SUPPORT_TO') ?? 'support@guestmessage.app';
const SUPPORT_FROM = Deno.env.get('SUPPORT_FROM') ?? 'SmartHost Support <support@guestmessage.app>';

const MAX_SUBJECT = 120;
const MAX_MESSAGE = 2000;
const MAX_PER_HOUR = 5;

const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    { auth: { persistSession: false } }
);

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function reply(status: number, body: Record<string, unknown>): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
    });
}

// One line, no control characters (an email subject must not carry line breaks)
function oneLine(value: unknown): string {
    // deno-lint-ignore no-control-regex
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
}

function text(value: unknown): string {
    // deno-lint-ignore no-control-regex
    return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
}

Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' });

    const token = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: auth, error: authError } = await supabase.auth.getUser(token);
    const user = auth?.user;
    if (authError || !user || !user.email) return reply(401, { error: 'not_logged_in' });

    let body: Record<string, unknown> = {};
    try {
        body = await request.json();
    } catch {
        // empty body: fails the checks below
    }
    const subject = oneLine(body.subject);
    const message = text(body.message);
    if (!subject || !message) return reply(400, { error: 'missing_fields' });
    if (subject.length > MAX_SUBJECT || message.length > MAX_MESSAGE) return reply(400, { error: 'too_long' });

    // A few messages an hour per account is plenty; more is a stuck button or spam
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error: countError } = await supabase
        .from('support_messages')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .gte('created_at', hourAgo);
    if (countError) {
        console.error('Counting messages failed', countError);
        return reply(500, { error: 'database' });
    }
    if ((count ?? 0) >= MAX_PER_HOUR) return reply(429, { error: 'too_many' });

    const { data: saved, error: saveError } = await supabase
        .from('support_messages')
        .insert({ user_id: user.id, email: user.email, subject, message })
        .select('id')
        .single();
    if (saveError || !saved) {
        console.error('Saving the message failed', saveError);
        return reply(500, { error: 'database' });
    }
    const reference = `SH-${String(saved.id).padStart(4, '0')}`;

    const { data: profile } = await supabase
        .from('profiles')
        .select('display_name')
        .eq('id', user.id)
        .maybeSingle();
    const name = oneLine(profile?.display_name) || user.email;

    let sent = false;
    if (!RESEND_API_KEY) {
        console.error('RESEND_API_KEY is not set');
    } else {
        try {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    from: SUPPORT_FROM,
                    to: [SUPPORT_TO],
                    reply_to: user.email,
                    subject: `[${reference}] ${subject}`,
                    text: `${message}\n\n--\nFrom: ${name} <${user.email}>\nAccount: ${user.id}\nRequest: ${reference}\n`
                })
            });
            sent = response.ok;
            if (!sent) console.error('Resend refused the email', response.status, await response.text());
        } catch (error) {
            console.error('Sending the email failed', error);
        }
    }

    await supabase.from('support_messages').update({ status: sent ? 'sent' : 'failed' }).eq('id', saved.id);
    if (!sent) return reply(502, { error: 'email_failed', reference });
    return reply(200, { id: saved.id, reference });
});
