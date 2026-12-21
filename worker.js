// Cloudflare Worker. The app's files are served as static assets without running this code;
// wrangler.jsonc runs it only for /auth/google.
//
// /auth/google receives Google's sign-in in redirect mode (google-login.js uses it in the app
// opened from the iPhone home screen, where Google's popup does not come back). Google POSTs the
// ID token here; the Worker hands it to the page in the URL fragment (never sent to a server),
// and the page logs in with Supabase (signInWithIdToken) and removes it from the address bar.

export default {
    async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/auth/google') return handleGoogleRedirect(request, url);
        return new Response('Not found', { status: 404 });
    }
};

async function handleGoogleRedirect(request, url) {
    if (request.method !== 'POST') return backToApp(url, '');

    let form;
    try {
        form = await request.formData();
    } catch {
        return backToApp(url, 'error_description=' + encodeURIComponent('Google login failed. Please try again.'));
    }
    const credential = form.get('credential');
    if (typeof credential !== 'string' || credential === '') {
        return backToApp(url, 'error_description=' + encodeURIComponent('Google login failed. Please try again.'));
    }

    // Google's double-submit check: the same value in a cookie and in the form. The cookie is not
    // always sent with Google's cross-site POST, so a missing cookie is allowed; the nonce in the
    // ID token (checked by Supabase against the one this browser stored) still ties the token to
    // this browser.
    const cookieToken = readCookie(request.headers.get('Cookie'), 'g_csrf_token');
    if (cookieToken && cookieToken !== form.get('g_csrf_token')) {
        return backToApp(url, 'error_description=' + encodeURIComponent('Google login failed (security check). Please try again.'));
    }

    return backToApp(url, 'google_credential=' + encodeURIComponent(credential));
}

function backToApp(url, fragment) {
    const target = new URL('/', url);
    if (fragment) target.hash = fragment;
    return new Response(null, {
        status: 303,
        headers: {
            Location: target.toString(),
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer'
        }
    });
}

function readCookie(header, name) {
    if (!header) return null;
    for (const part of header.split(';')) {
        const [key, ...value] = part.trim().split('=');
        if (key === name) return value.join('=');
    }
    return null;
}
