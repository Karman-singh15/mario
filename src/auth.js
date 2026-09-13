// Who the progress belongs to.
//
// A save state is a moment in someone's run, not a property of the browser it
// was made in, so the rack is locked until there is an account to file it
// under. Clerk holds the accounts; this module is the whole of what the rest
// of the page knows about that.
//
// The publishable key is meant to ship in the bundle -- it identifies the
// Clerk instance, it does not authorise anything -- but it still comes from
// the environment so the same source can serve a test and a live instance.

// Clerk's UI is an order of magnitude larger than the emulator it sits beside,
// so it is imported where it is used rather than at the top of the file. That
// keeps it out of the first chunk: the console boots, and the account arrives
// a moment later without having held up a single frame.

const PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;

// Clerk draws its own modal, so hand it the page's palette and type rather
// than letting a second design system land on top of this one.
function appearanceFor(dark) {
  return {
    variables: {
      colorPrimary: dark ? '#E46488' : '#A32C4E',
      colorBackground: dark ? '#1B1C1F' : '#FFFFFF',
      colorText: dark ? '#EDEDE9' : '#17181B',
      colorTextSecondary: dark ? '#94969B' : '#6B6D72',
      colorInputBackground: dark ? '#141517' : '#FFFFFF',
      colorInputText: dark ? '#EDEDE9' : '#17181B',
      fontFamily: '"Outfit", ui-sans-serif, system-ui, -apple-system, sans-serif',
      borderRadius: '10px'
    }
  };
}

export class Auth {
  constructor() {
    this.clerk = null;
    this.user = null;
    this.listeners = new Set();

    // No key means no sign-in to offer. The page still plays; it just cannot
    // put a name to a save, and says so rather than failing at the click.
    this.configured = Boolean(PUBLISHABLE_KEY);
    this.ready = false;
    this.failed = false;
  }

  get signedIn() {
    return Boolean(this.user);
  }

  // What the snapshots are filed under.
  get userId() {
    return this.user ? this.user.id : null;
  }

  get displayName() {
    const u = this.user;
    if (!u) return null;
    return (
      u.fullName ||
      u.firstName ||
      u.username ||
      (u.primaryEmailAddress && u.primaryEmailAddress.emailAddress) ||
      'Signed in'
    );
  }

  onChange(fn) {
    this.listeners.add(fn);
  }

  announce() {
    for (const fn of this.listeners) fn(this);
  }

  async load() {
    if (!this.configured) {
      if (import.meta.env.DEV) {
        console.warn(
          '[auth] No VITE_CLERK_PUBLISHABLE_KEY set, so saving is unavailable. ' +
          'Put your Clerk publishable key in .env.local -- see .env.example.'
        );
      }
      this.announce();
      return;
    }

    try {
      const { Clerk } = await import('@clerk/clerk-js');
      const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      this.clerk = new Clerk(PUBLISHABLE_KEY);
      await this.clerk.load({ appearance: appearanceFor(dark) });

      this.ready = true;
      this.user = this.clerk.user || null;

      // Signing in, signing out and switching accounts all arrive here, so
      // the rack follows the account without the page reloading.
      this.clerk.addListener(({ user }) => {
        const next = user || null;
        const changed = (next && next.id) !== (this.user && this.user.id);
        this.user = next;
        if (changed || !next) this.announce();
      });
    } catch (e) {
      console.error('[auth] Clerk failed to load:', e);
      this.failed = true;
    }

    this.announce();
  }

  // The proof handed to Supabase on every request. Clerk keeps it short-lived
  // and refreshes it, so it is asked for per request rather than held onto.
  async token() {
    if (!this.clerk || !this.clerk.session) return null;
    try {
      return await this.clerk.session.getToken();
    } catch (e) {
      console.warn('[auth] Could not mint a session token:', e);
      return null;
    }
  }

  signIn() {
    if (this.clerk) this.clerk.openSignIn();
  }

  // Clerk's own account control: avatar, profile, sign out. Mounted only
  // while someone is signed in, and torn down when they leave.
  mountUserButton(el) {
    if (!this.clerk || el.dataset.mounted) return;
    this.clerk.mountUserButton(el);
    el.dataset.mounted = 'true';
  }

  unmountUserButton(el) {
    if (!this.clerk || !el.dataset.mounted) return;
    this.clerk.unmountUserButton(el);
    delete el.dataset.mounted;
  }
}
