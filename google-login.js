// Log in with Google using Google's own button (Google Identity Services).
// The login happens on this page: Google hands us an ID token and Supabase checks it
// (signInWithIdToken), so Google shows the app's domain to the user instead of the
// Supabase project address.
//
// Google's button opens a popup. In the app opened from the iPhone home screen the popup does not
// come back, so there it goes to Google and back instead: Google posts the token to /auth/google
// (worker.js), which hands it to this page in the URL fragment (takeGoogleRedirectCredential).
//
// The old button (a redirect through Supabase, signInWithGoogle) stays as the fallback:
// when GOOGLE_CLIENT_ID is empty, when Google's script cannot be loaded (blocked, offline),
// and after a failed login through /auth/google.

const GOOGLE_SCRIPT_URL = 'https://accounts.google.com/gsi/client';
// Where Google draws its button, per login screen mode
const GOOGLE_BUTTON_SLOTS = { login: 'googleLoginSlot', signup: 'googleSignupSlot' };
const GOOGLE_BUTTON_MAX_WIDTH = 400; // Google's limit
// The nonce of a login that went to Google and comes back through /auth/google
const GOOGLE_REDIRECT_NONCE_KEY = 'smarthost.googleRedirectNonce';

let googleButtonReady = false;
let googleButtonDisabled = false;

// Read when the page loads, before a new login stores a new nonce
let googleRedirectCredential = (() => {
    const token = authLinkParams.get('google_credential');
    if (!token) return null;
    const nonce = localStorage.getItem(GOOGLE_REDIRECT_NONCE_KEY);
    localStorage.removeItem(GOOGLE_REDIRECT_NONCE_KEY);
    return { token, nonce };
})();

function isIosHomeScreenApp() {
    return window.navigator.standalone === true;
}

function wantsGoogleButton() {
    return GOOGLE_LOGIN_ENABLED
        && typeof GOOGLE_CLIENT_ID === 'string' && GOOGLE_CLIENT_ID !== ''
        && !!(window.crypto && window.crypto.subtle);
}

// Google's button while it loads, or the old button if it cannot be used
function showGoogleButtonKind(useGoogleButton) {
    document.querySelectorAll('.google-fallback').forEach(button => { button.hidden = useGoogleButton; });
    Object.values(GOOGLE_BUTTON_SLOTS).forEach(slotId => {
        document.getElementById(slotId).hidden = !useGoogleButton;
    });
}

function loadGoogleScript() {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = GOOGLE_SCRIPT_URL;
        script.async = true;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
    });
}

function randomNonce() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// onCredential(idToken, nonce) is called after the user picks a Google account.
// Returns false when the old button is used instead.
async function initGoogleButton(onCredential) {
    if (!GOOGLE_LOGIN_ENABLED) return false;
    if (!wantsGoogleButton()) {
        showGoogleButtonKind(false);
        return false;
    }
    showGoogleButtonKind(true);
    try {
        await loadGoogleScript();
        if (!(window.google && google.accounts && google.accounts.id)) throw new Error('Google script not available');
        // Google puts the hashed nonce into the ID token; Supabase checks it against the plain one
        const nonce = randomNonce();
        const options = {
            client_id: GOOGLE_CLIENT_ID,
            nonce: await sha256Hex(nonce)
        };
        if (isIosHomeScreenApp()) {
            // Kept for the page that loads when Google sends the user back
            localStorage.setItem(GOOGLE_REDIRECT_NONCE_KEY, nonce);
            options.ux_mode = 'redirect';
            options.login_uri = window.location.origin + '/auth/google';
        } else {
            options.ux_mode = 'popup';
            options.callback = response => onCredential(response.credential, nonce);
        }
        google.accounts.id.initialize(options);
    } catch (error) {
        console.warn('Google button unavailable, using the redirect login', error);
        showGoogleButtonKind(false);
        return false;
    }
    if (googleButtonDisabled) return false;
    googleButtonReady = true;
    renderGoogleButtons();
    window.addEventListener('resize', () => renderGoogleButtons());
    return true;
}

// Google draws a fixed-width button, so it is drawn once its form is visible
// and again when the available width changes
function renderGoogleButtons() {
    if (!googleButtonReady) return;
    Object.entries(GOOGLE_BUTTON_SLOTS).forEach(([mode, slotId]) => {
        const slot = document.getElementById(slotId);
        const width = Math.min(GOOGLE_BUTTON_MAX_WIDTH, Math.floor(slot.clientWidth));
        if (!width || slot.dataset.width === String(width)) return;
        slot.dataset.width = String(width);
        slot.innerHTML = '';
        google.accounts.id.renderButton(slot, {
            type: 'standard',
            theme: 'outline',
            size: 'large',
            shape: 'pill',
            text: mode === 'signup' ? 'signup_with' : 'continue_with',
            logo_alignment: 'left',
            locale: 'en',
            width
        });
    });
}

// After the redirect login: { token, nonce } from the address (#google_credential=...), else null.
// Removes the token from the address bar and the nonce from storage, so it is used once.
function takeGoogleRedirectCredential() {
    const credential = googleRedirectCredential;
    googleRedirectCredential = null;
    if (credential) history.replaceState(null, '', APP_URL);
    return credential;
}

// The old button for the rest of this visit (the redirect login failed here)
function useOldGoogleButton() {
    googleButtonDisabled = true;
    showGoogleButtonKind(false);
}
