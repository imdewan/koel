/**
 * How to get what a mail provider wants, one short step at a time, each with a small drawing of the page it is about.
 * The names between stars are the ones on the provider's own page. Checked against their help pages in January 2027.
 */

/** One line of a drawn page. A number is a line of no interest, that many tenths wide. */
export type Line = number | { t: string; as?: "row" | "button" | "switch" | "check" | "field" | "code"; v?: string; /** This is the one to press. */ on?: true };
export type Shot = { bar: string; title?: string; lines: Line[] };
export type Step = { text: string; shot?: Shot; link?: [label: string, href: string] };
export type Guide = { title: string; steps: Step[]; note?: string };

const copy = (bar: string, code: string, title = "Your app password"): Shot => ({ bar, title, lines: [{ t: code, as: "code", on: true }, 7] });
const YAHOO_NOTE = "Not there? It only shows up in a browser you have used with this account for a few days, and not for every account.";

export const GUIDES: Record<string, Guide> = {
  gmail: {
    title: "Google needs a password made just for Koel",
    steps: [
      { text: "In your Google Account, open *Security* and turn on *2-Step Verification*, if it is off.", link: ["Open Security", "https://myaccount.google.com/security"], shot: { bar: "myaccount.google.com", title: "How you sign in to Google", lines: [{ t: "2-Step Verification", v: "On", on: true }, 6, 4] } },
      { text: "Open *App passwords*, type Koel as the name and press *Create*.", link: ["Open App passwords", "https://myaccount.google.com/apppasswords"], shot: { bar: "myaccount.google.com/apppasswords", title: "App passwords", lines: [{ t: "App name", as: "field", v: "Koel" }, { t: "Create", as: "button", on: true }] } },
      { text: "Copy the 16 letters Google shows and paste them below. The spaces do not matter.", shot: copy("myaccount.google.com/apppasswords", "abcd efgh ijkl mnop") },
    ],
    note: "Not there? Google hides App passwords when Advanced Protection is on, when only security keys are set up, and in some work and school accounts.",
  },
  icloud: {
    title: "iCloud needs a password made just for Koel",
    steps: [
      { text: "Sign in to your Apple Account and open *Sign-In and Security*.", link: ["Open Apple Account", "https://account.apple.com/account/manage"], shot: { bar: "account.apple.com", lines: [5, { t: "Sign-In and Security", on: true }, 6, 4] } },
      { text: "Press *App-Specific Passwords*.", shot: { bar: "account.apple.com", title: "Sign-In and Security", lines: [6, 4, { t: "App-Specific Passwords", on: true }] } },
      { text: "Press *Generate an app-specific password* and name it Koel.", shot: { bar: "account.apple.com", title: "App-Specific Passwords", lines: [{ t: "Generate an app-specific password", as: "button", on: true }, { t: "Name", as: "field", v: "Koel" }] } },
      { text: "Copy the password Apple shows and paste it below.", shot: copy("account.apple.com", "abcd-efgh-ijkl-mnop", "Your app-specific password") },
    ],
    note: "Your Apple Account needs two-factor authentication for this. If you ever change your Apple password, all of these end and you make a new one.",
  },
  yahoo: {
    title: "Yahoo needs a password made just for Koel",
    steps: [
      { text: "Open your Account Security page. Under *External connections*, press *Create app password*.", link: ["Open Account Security", "https://login.yahoo.com/account/security"], shot: { bar: "login.yahoo.com", title: "External connections", lines: [7, { t: "Create app password", on: true }, 4] } },
      { text: "Type Koel as the name and press *Generate password*.", shot: { bar: "login.yahoo.com", title: "Create app password", lines: [{ t: "App name", as: "field", v: "Koel" }, { t: "Generate password", as: "button", on: true }] } },
      { text: "Copy the password and paste it below.", shot: copy("login.yahoo.com", "abcdefghijklmnop") },
    ],
    note: YAHOO_NOTE,
  },
  aol: {
    title: "AOL needs a password made just for Koel",
    steps: [
      { text: "Open your Account Security page and press *Generate app password*.", link: ["Open Account Security", "https://login.aol.com/account/security"], shot: { bar: "login.aol.com", title: "Account Security", lines: [7, 5, { t: "Generate app password", on: true }] } },
      { text: "Press *Get Started*, type Koel as the name and press *Generate password*.", shot: { bar: "login.aol.com", title: "Generate app password", lines: [{ t: "App name", as: "field", v: "Koel" }, { t: "Generate password", as: "button", on: true }] } },
      { text: "Copy the password and paste it below.", shot: copy("login.aol.com", "abcdefghijklmnop") },
    ],
    note: YAHOO_NOTE,
  },
  fastmail: {
    title: "Fastmail needs a password made just for Koel",
    steps: [
      { text: "In Fastmail, open *Settings*, then *Privacy & Security*. Under Connected apps & API tokens, press *Manage app passwords and access*.", link: ["Open Fastmail", "https://app.fastmail.com/settings/security"], shot: { bar: "app.fastmail.com", title: "Connected apps & API tokens", lines: [6, { t: "Manage app passwords and access", as: "button", on: true }] } },
      { text: "Press *New app password*, pick *Custom* and name it Koel. The access it offers first includes mail.", shot: { bar: "app.fastmail.com", title: "New app password", lines: [{ t: "Name", as: "field", v: "Koel" }, { t: "Access", as: "field", v: "Mail, Contacts & Calendars" }, { t: "Generate password", as: "button", on: true }] } },
      { text: "Press *Generate password*, copy it and paste it below.", shot: copy("app.fastmail.com", "abcd efgh ijkl mnop") },
    ],
    note: "Fastmail's Basic plan does not let other apps in.",
  },
  zoho: {
    title: "Zoho has to let Koel in first",
    steps: [
      { text: "In Zoho Mail, open *Settings*, then *Mail Accounts*, and press your address. Tick *IMAP Access* and press *Save*.", link: ["Open Zoho Mail", "https://mail.zoho.com"], shot: { bar: "mail.zoho.com", title: "Mail Accounts", lines: [6, { t: "IMAP Access", as: "check", on: true }, { t: "Save", as: "button" }] } },
      { text: "Only if you sign in with a second step: in Zoho Accounts, open *Security*, then *App passwords*, press *Generate New Password* and name it Koel.", link: ["Open Zoho Accounts", "https://accounts.zoho.com/home#security/app_password"], shot: { bar: "accounts.zoho.com", title: "App passwords", lines: [5, { t: "Generate New Password", as: "button", on: true }] } },
      { text: "Paste that password below. Without a second step, your normal password works.", shot: copy("accounts.zoho.com", "abcd efgh ijkl") },
    ],
    note: "Zoho does not offer IMAP on new free plans.",
  },
  yandex: {
    title: "Yandex needs a password made just for Koel",
    steps: [
      { text: "In Yandex Mail's settings, open *Email clients*. Turn on access *via IMAP* and *App passwords and OAuth tokens*, then save.", link: ["Open Yandex Mail", "https://mail.yandex.com"], shot: { bar: "mail.yandex.com", title: "Email clients", lines: [{ t: "From the server via IMAP", as: "check", on: true }, { t: "App passwords and OAuth tokens", as: "check", on: true }] } },
      { text: "In Yandex ID, open *App passwords*, choose *Mail* and name it Koel.", link: ["Open App passwords", "https://id.yandex.com/security/app-passwords"], shot: { bar: "id.yandex.com", title: "App passwords", lines: [{ t: "Mail", on: true }, 5, 4] } },
      { text: "Copy the password and paste it below. Yandex shows it only once.", shot: copy("id.yandex.com", "abcdefghijklmnop") },
    ],
  },
  gmx: {
    title: "GMX has to let Koel in first",
    steps: [
      { text: "In GMX, open *Email*, then *Settings*, then *POP3 & IMAP*. Tick the box that turns them on and press *Save*.", link: ["Open GMX", "https://www.gmx.com"], shot: { bar: "gmx.com", title: "POP3 & IMAP", lines: [{ t: "Access via POP3 and IMAP", as: "check", on: true }, { t: "Save", as: "button" }] } },
      { text: "Then type your normal GMX password below." },
    ],
  },
  proton: {
    title: "Proton lets apps in through its Bridge",
    steps: [
      { text: "Install Proton Mail Bridge and sign in to it. It needs a paid Proton plan.", link: ["Get Bridge", "https://proton.me/mail/bridge"], shot: { bar: "Proton Mail Bridge", lines: [{ t: "Sign in", as: "button", on: true }, 5] } },
      { text: "In Bridge, pick your address and open *Mailbox details*.", shot: { bar: "Proton Mail Bridge", lines: [6, { t: "Mailbox details", on: true }, 4] } },
      { text: "Copy the password under *IMAP* and paste it below. It is not your Proton password.", shot: { bar: "Proton Mail Bridge", title: "IMAP", lines: [6, { t: "Password", as: "field", v: "••••••••••••", on: true }] } },
    ],
  },
  /** Any other provider. What these are called differs, where they live hardly does. */
  other: {
    title: "When your password is not accepted",
    steps: [
      { text: "On your provider's website, look in the email settings for *IMAP* and turn it on.", shot: { bar: "your provider", title: "Email settings", lines: [6, { t: "IMAP access", as: "switch", on: true }, 4] } },
      { text: "If you sign in there with a second step, open the security settings and look for *App passwords*. Some call them app-specific or device passwords.", shot: { bar: "your provider", title: "Security", lines: [5, { t: "App passwords", on: true }, 6] } },
      { text: "Make one named Koel, copy it, and paste it here instead of your normal password.", shot: copy("your provider", "abcd efgh ijkl mnop") },
    ],
  },
  /** A Microsoft sign-in that worked, for a mailbox that stays shut. */
  outlook: {
    title: "Turn on IMAP in Outlook",
    steps: [
      { text: "In Outlook on the web, open *Settings*, then *Mail*, then *Forwarding and IMAP*.", link: ["Open that page", "https://go.microsoft.com/fwlink/?linkid=875424"], shot: { bar: "outlook.live.com", title: "Settings, Mail", lines: [5, { t: "Forwarding and IMAP", on: true }, 4] } },
      { text: "Turn on *Let devices and apps use IMAP* and press *Save*.", shot: { bar: "outlook.live.com", title: "POP and IMAP", lines: [{ t: "Let devices and apps use IMAP", as: "switch", on: true }, { t: "Save", as: "button" }] } },
      { text: "Come back here and press Try again. It can take Outlook a few minutes." },
    ],
  },
};

/** Where an @icloud.com address is written down, for people who sign in to Apple with another one. */
export const ICLOUD_ADDRESS: { id: string; name: string; steps: Step[] }[] = [
  {
    id: "web", name: "On the web", steps: [
      { text: "Sign in at icloud.com/mail. If it offers *Create Email Address*, you do not have one yet, and can make it there.", link: ["Open iCloud Mail", "https://www.icloud.com/mail"], shot: { bar: "icloud.com/mail", lines: [{ t: "Create Email Address", as: "button" }, 6, 4] } },
      { text: "Otherwise, press the cog above your mailboxes and choose *Settings*. Your address is in the list, and ends in @icloud.com.", shot: { bar: "icloud.com/mail", title: "Settings", lines: [5, { t: "name@icloud.com", on: true }, 4] } },
    ],
  },
  {
    id: "phone", name: "iPhone", steps: [
      { text: "In the Mail app, start a new email and tap the line *Cc/Bcc, From*.", shot: { bar: "Mail", title: "New Message", lines: [{ t: "To:" }, { t: "Cc/Bcc, From:", on: true }, { t: "Subject:" }] } },
      { text: "Tap *From*. Your address is in the list, and ends in @icloud.com.", shot: { bar: "Mail", title: "From", lines: [{ t: "name@icloud.com", on: true }, 6] } },
    ],
  },
  {
    id: "mac", name: "Mac", steps: [
      { text: "In the Mail app, open *Settings* from the Mail menu and press *Accounts*.", shot: { bar: "Mail", title: "Settings", lines: [4, { t: "Accounts", on: true }, 5] } },
      { text: "Choose *iCloud*. Your address is under Account Information.", shot: { bar: "Mail", title: "Account Information", lines: [{ t: "Email Address", as: "field", v: "name@icloud.com", on: true }, 5] } },
    ],
  },
];
