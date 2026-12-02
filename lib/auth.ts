const AUTH_MAX_ATTEMPTS = 5;
const AUTH_WINDOW_MS = 60_000;

const attempts: number[] = [];

/** What is wrong with an email, in words the person can act on, or null when it looks fine. */
export function emailProblem(email: string): string | null {
  const e = email.trim();
  if (/\s/.test(e)) return 'Emails can’t have spaces. Please remove them.';
  const at = e.indexOf('@');
  if (at === -1) return 'This email is missing an @, like name@example.com.';
  if (e.indexOf('@', at + 1) !== -1) return 'This email has more than one @.';
  if (at === 0) return 'Add your name before the @, like name@example.com.';
  if (!/^[^@.]+(\.[^@.]+)*\.[^@.]{2,}$/.test(e.slice(at + 1))) {
    return 'Check the part after the @. It should look like example.com.';
  }
  return null;
}

export function isValidEmail(email: string): boolean {
  return emailProblem(email) === null;
}

/** Seconds left on Supabase's per-user email cooldown, e.g. "you can only request this after 7 seconds". */
export function parseCooldownSeconds(msg: string): number | null {
  const m = msg.toLowerCase().match(/only request this after (\d+) seconds?/);
  return m ? Number(m[1]) : null;
}

export function sanitizeAuthError(msg: string): string {
  const lower = msg.toLowerCase();

  if (lower.includes('invalid login credentials')) {
    return 'Invalid email or password.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email before signing in.';
  }
  if (lower.includes('user already registered')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  const secs = parseCooldownSeconds(msg);
  if (secs !== null) {
    return `Please wait ${secs} second${secs === 1 ? '' : 's'} before asking again.`;
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (lower.includes('signup is not allowed')) {
    return 'Sign-up is currently disabled.';
  }
  if (lower.includes('password')) {
    return 'Password does not meet requirements.';
  }

  return 'Something went wrong. Please try again.';
}

export function validatePassword(pass: string): string | null {
  if (pass.length < 8) {
    return 'Password must be at least 8 characters.';
  }
  if (!/[A-Z]/.test(pass)) {
    return 'Password must contain at least one uppercase letter.';
  }
  if (!/[a-z]/.test(pass)) {
    return 'Password must contain at least one lowercase letter.';
  }
  if (!/[0-9]/.test(pass)) {
    return 'Password must contain at least one number.';
  }
  if (!/[^A-Za-z0-9]/.test(pass)) {
    return 'Password must contain at least one special character.';
  }

  return null;
}

export function isRateLimited(): boolean {
  const now = Date.now();
  // Remove expired attempts
  while (attempts.length > 0 && now - attempts[0] > AUTH_WINDOW_MS) {
    attempts.shift();
  }
  if (attempts.length >= AUTH_MAX_ATTEMPTS) {
    return true;
  }
  attempts.push(now);
  return false;
}

export function getAllowedEmails(): string[] {
  const raw = process.env.NEXT_PUBLIC_ALLOWED_EMAILS ?? '';
  return raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isSignupEnabled(): boolean {
  return process.env.NEXT_PUBLIC_SIGNUP_ENABLED === 'true';
}
