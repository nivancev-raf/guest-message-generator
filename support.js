// Contact support (Profile -> Contact support): a subject and a message, sent by the
// support-message Edge Function to the support inbox, then a "Message sent" confirmation.
// With SUPPORT_FORM_ENABLED false the Profile row opens the mail app instead.

const SUPPORT_MAX_MESSAGE = 2000;
let supportSending = false;
let supportSent = false;

function supportMailto() {
    return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('SmartHost support')}`;
}

function openContactSupport() {
    if (!SUPPORT_FORM_ENABLED) {
        window.location.href = supportMailto();
        return;
    }
    showView('support');
}

function setSupportError(message) {
    const error = document.getElementById('supportError');
    error.textContent = message || '';
    error.style.display = message ? 'block' : 'none';
}

function updateSupportCount() {
    const length = document.getElementById('supportMessage').value.length;
    document.getElementById('supportCount').textContent = `${length} / ${SUPPORT_MAX_MESSAGE}`;
}

function showSupportState(sent) {
    supportSent = sent;
    document.getElementById('supportForm').hidden = sent;
    document.getElementById('supportSent').hidden = !sent;
    setTopbar(sent ? 'Message sent' : 'Contact support', 'HELP', 'support');
}

// Opening the screen: an empty form, unless a message is half written
function enterSupportView() {
    const email = currentUser ? currentUser.email : '';
    document.querySelectorAll('#viewSupport .support-user-email').forEach(element => {
        element.textContent = email;
    });
    if (supportSent) {
        document.getElementById('supportForm').reset();
        updateSupportCount();
    }
    showSupportState(false);
    setSupportError('');
    ['supportSubject', 'supportMessage'].forEach(id => document.getElementById(id).classList.remove('required'));
}

function supportHasDraft() {
    return !supportSent && (document.getElementById('supportSubject').value.trim() || document.getElementById('supportMessage').value.trim());
}

// Error code from the function ('too_many', 'email_failed', ...)
async function supportErrorCode(error) {
    try {
        const body = await error.context.json();
        return body && body.error;
    } catch {
        return null;
    }
}

async function sendSupportMessage(event) {
    event.preventDefault();
    if (supportSending) return;

    const subjectInput = document.getElementById('supportSubject');
    const messageInput = document.getElementById('supportMessage');
    const subject = subjectInput.value.trim();
    const message = messageInput.value.trim();
    subjectInput.classList.toggle('required', !subject);
    messageInput.classList.toggle('required', !message);
    if (!subject || !message) {
        setSupportError(!subject && !message ? 'Write a subject and a message.' : !subject ? 'Write a subject.' : 'Write a message.');
        (!subject ? subjectInput : messageInput).focus();
        return;
    }
    setSupportError('');

    const button = document.getElementById('supportSendBtn');
    supportSending = true;
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
        const { data, error } = await supabaseClient.functions.invoke('support-message', {
            body: { subject, message }
        });
        if (error) throw error;

        document.getElementById('supportSentSubject').textContent = subject;
        document.getElementById('supportSentReference').textContent = `#${data.reference}`;
        showSupportState(true);
        document.getElementById('viewSupport').scrollTop = 0;
        document.getElementById('supportSentTitle').focus({ preventScroll: true });
    } catch (error) {
        console.error('Sending the support message failed', error);
        const code = await supportErrorCode(error);
        setSupportError(code === 'too_many'
            ? 'You sent several messages in the last hour. Please wait a little, or email us.'
            : `Your message could not be sent. Try again, or email us at ${SUPPORT_EMAIL}.`);
    } finally {
        supportSending = false;
        button.disabled = false;
        button.textContent = 'Send message';
    }
}

function initSupport() {
    document.getElementById('contactSupportBtn').addEventListener('click', openContactSupport);
    document.getElementById('supportForm').addEventListener('submit', sendSupportMessage);
    document.getElementById('supportMessage').addEventListener('input', updateSupportCount);
    ['supportSubject', 'supportMessage'].forEach(id => {
        document.getElementById(id).addEventListener('input', event => {
            event.target.classList.remove('required');
            setSupportError('');
        });
    });
    document.getElementById('supportDoneBtn').addEventListener('click', () => showView('profile'));
    document.querySelectorAll('#viewSupport .support-mail-link').forEach(link => {
        link.textContent = SUPPORT_EMAIL;
        link.href = supportMailto();
    });
    registerViewHooks('support', {
        enter: enterSupportView,
        canLeave: () => {
            if (!supportHasDraft()) return true;
            if (!confirm('Discard your message?')) return false;
            document.getElementById('supportForm').reset();
            updateSupportCount();
            return true;
        }
    });
}
