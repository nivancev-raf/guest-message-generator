// PWA (Progressive Web App): service worker and "Add to Home Screen"
//
// The app is installed from the browser. Android (Chrome, Edge, Samsung Internet) offers its
// own install dialog, which our Install button opens. iPhone has no such dialog: people add
// the app through Safari's Share menu, so there the sheet shows the three steps instead.
//
// When it shows:
// - the install sheet once after logging in, again 7 days after "Not now", 3 times at most
// - on iPhone, a small tip on the login screen: an app added to the Home Screen does not
//   share Safari's login, so installing first saves logging in twice
// - Profile > App while the app is not installed
// Never in the installed app, and never on a computer.

let deferredPrompt = null; // Android's install dialog, kept until our button opens it
let installSheetReturnFocus = null;
let installPromptTimer = null;
let installPromptWaiting = false; // logged in on Android, its install dialog not offered yet

const INSTALL_STATE_KEY = 'smarthost.installPrompt'; // { shown, last } of the sheet after login
const INSTALL_TIP_KEY = 'smarthost.installTipHidden'; // login tip closed
const INSTALLED_KEY = 'smarthost.installed'; // this browser installed the app
const INSTALL_PROMPT_DELAY_MS = 2000;
const INSTALL_PROMPT_GAP_MS = 7 * 24 * 60 * 60 * 1000;
const INSTALL_PROMPT_MAX = 3;

// Android fires this before the page is ready, so listen from the start
window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault(); // no mini-infobar: our button opens the dialog
    deferredPrompt = event;
    renderInstallSection();
    // Offered only after the user's data loaded: the sheet can still show now
    if (installPromptWaiting) scheduleInstallPrompt();
});

window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    storageSet(INSTALLED_KEY, '1');
    closeInstallSheet();
    renderInstallSection();
    renderInstallTip();
    showToast('SmartHost is on your home screen');
});

function storageGet(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function storageSet(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // private mode: the sheet may show again, nothing else breaks
    }
}

function isStandaloneApp() {
    return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
}

// iPadOS reports itself as a Mac; touch tells them apart
function isIos() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isAndroid() {
    return /Android/i.test(navigator.userAgent);
}

// A phone or tablet browser where the app is not installed yet
function canOfferInstall() {
    return (isIos() || isAndroid()) && !isStandaloneApp() && storageGet(INSTALLED_KEY) !== '1';
}

// --- Install sheet ---

// 'prompt': Android with its install dialog ready, 'ios' / 'android': the steps to do it by hand
function installMode() {
    if (isIos()) return 'ios';
    return deferredPrompt ? 'prompt' : 'android';
}

function openInstallSheet() {
    const mode = installMode();
    const sheet = document.getElementById('installSheet');
    const button = document.getElementById('installSheetBtn');

    document.getElementById('installText').textContent = mode === 'prompt'
        ? 'Open it with one tap from your home screen.'
        : 'Add it to your home screen in 3 steps:';
    document.getElementById('installStepsIos').hidden = mode !== 'ios';
    document.getElementById('installStepsAndroid').hidden = mode !== 'android';
    // An <svg> has no .hidden property: set the attribute itself
    document.getElementById('installSheetIcon').toggleAttribute('hidden', mode !== 'prompt');
    document.getElementById('installSheetLabel').textContent = mode === 'prompt' ? 'Install app' : 'Got it';
    document.getElementById('installLaterBtn').hidden = mode !== 'prompt';
    button.dataset.mode = mode;

    installSheetReturnFocus = document.activeElement;
    document.getElementById('installBackdrop').classList.add('is-open');
    sheet.classList.add('is-open');
    sheet.setAttribute('aria-hidden', 'false');
    setTimeout(() => button.focus({ preventScroll: true }), motionDelay(80));
}

function closeInstallSheet() {
    const sheet = document.getElementById('installSheet');
    if (!sheet || !sheet.classList.contains('is-open')) return;
    document.getElementById('installBackdrop').classList.remove('is-open');
    sheet.classList.remove('is-open');
    sheet.setAttribute('aria-hidden', 'true');
    if (installSheetReturnFocus && installSheetReturnFocus.focus) installSheetReturnFocus.focus({ preventScroll: true });
}

async function handleInstallSheetButton(event) {
    if (event.currentTarget.dataset.mode !== 'prompt' || !deferredPrompt) {
        closeInstallSheet();
        return;
    }
    const prompt = deferredPrompt;
    deferredPrompt = null; // the dialog can be opened once
    closeInstallSheet();
    try {
        await prompt.prompt();
        await prompt.userChoice; // accepted: 'appinstalled' follows
    } catch (error) {
        console.error('Opening the install dialog failed', error);
    }
    renderInstallSection();
}

// --- After logging in ---

function installPromptState() {
    try {
        const state = JSON.parse(storageGet(INSTALL_STATE_KEY));
        return { shown: Number(state && state.shown) || 0, last: Number(state && state.last) || 0 };
    } catch {
        return { shown: 0, last: 0 };
    }
}

function isAnySheetOpen() {
    return !!document.querySelector('.sheet.is-open');
}

// Called once the user's data is loaded
function scheduleInstallPrompt() {
    clearTimeout(installPromptTimer);
    installPromptWaiting = false;
    renderInstallSection();
    if (!canOfferInstall()) return;
    // Android shows the sheet only with its own dialog ready (there is none when the app is
    // already installed); the steps for doing it by hand stay in Profile
    if (isAndroid() && !deferredPrompt) {
        installPromptWaiting = true;
        return;
    }
    const state = installPromptState();
    if (state.shown >= INSTALL_PROMPT_MAX || Date.now() - state.last < INSTALL_PROMPT_GAP_MS) return;

    installPromptTimer = setTimeout(() => {
        if (!currentUser || isAnySheetOpen() || !canOfferInstall()) return;
        if (installMode() === 'android') return; // the dialog went away meanwhile
        storageSet(INSTALL_STATE_KEY, JSON.stringify({ shown: state.shown + 1, last: Date.now() }));
        openInstallSheet();
    }, INSTALL_PROMPT_DELAY_MS);
}

function cancelInstallPrompt() {
    clearTimeout(installPromptTimer);
    installPromptWaiting = false;
    closeInstallSheet();
}

// --- Profile > App ---

function renderInstallSection() {
    const section = document.getElementById('installSection');
    if (!section) return;
    section.hidden = !canOfferInstall();
    document.getElementById('installProfileBtn').textContent = installMode() === 'prompt' ? 'Install' : 'How to install';
}

// --- iPhone tip on the login screen ---

function renderInstallTip() {
    const tip = document.getElementById('installTip');
    if (tip) tip.hidden = !(isIos() && canOfferInstall() && storageGet(INSTALL_TIP_KEY) !== '1');
}

function hideInstallTip() {
    storageSet(INSTALL_TIP_KEY, '1');
    renderInstallTip();
}

function initializePWA() {
    document.getElementById('installSheetBtn').addEventListener('click', handleInstallSheetButton);
    document.getElementById('installLaterBtn').addEventListener('click', closeInstallSheet);
    document.getElementById('installBackdrop').addEventListener('click', closeInstallSheet);
    document.getElementById('installProfileBtn').addEventListener('click', openInstallSheet);
    document.getElementById('installTipHowBtn').addEventListener('click', openInstallSheet);
    document.getElementById('installTipCloseBtn').addEventListener('click', hideInstallTip);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeInstallSheet();
    });
    renderInstallTip();
    renderInstallSection();

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            navigator.serviceWorker.register('sw.js').catch(error => {
                console.log('ServiceWorker registration failed: ', error);
            });
        });
    }
}
