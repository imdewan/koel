<p align="center">
  <a href="https://koel.email"><img src="brand/banner.png" width="100%" alt="Koel. Every inbox. One login."></a>
</p>

<p align="center">
  A fast, free email app for all your accounts at once.<br>
  Work and private stay apart, and AI agents get only the access you give them.
</p>

<p align="center">
  <a href="https://koel.email"><b>Website</b></a> &nbsp;·&nbsp;
  <a href="https://koel.email/app?demo"><b>Try the demo</b></a> &nbsp;·&nbsp;
  <a href="#desktop-app"><b>Desktop app</b></a> &nbsp;·&nbsp;
  <a href="#run-it"><b>Run your own</b></a> &nbsp;·&nbsp;
  <a href="#agents"><b>Agents</b></a> &nbsp;·&nbsp;
  <a href="SECURITY.md"><b>Security</b></a>
</p>

<p align="center">
  <img src="brand/screenshot.png" width="100%" alt="The inbox. Profiles are on the left, and tabs for important mail, other mail and news are on top.">
</p>

## What you get

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="brand/profiles.png" alt="Two profiles, Work and Private, and Everything together">
      <p><b>Profiles</b><br>Work and private mail stay apart, or come together in one list. Each has its own accounts, tabs, quiet hours and picture. With only one profile, Koel goes by account instead. Switch with <kbd>Ctrl</kbd> <kbd>1</kbd>.</p>
    </td>
    <td width="50%" valign="top">
      <img src="brand/reminders.png" alt="Typing next monday at 9 sets a reminder">
      <p><b>Reminders in your own words</b><br>Type "next monday at 9" and the message comes back then. Sending later works the same way.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="brand/summary.png" alt="A long conversation in two sentences, with two things to do">
      <p><b>AI help, when you ask</b><br>Sum up a conversation, draft a reply in your own tone, or ask a question about your mail. Nothing is sent to an AI until you agree.</p>
    </td>
    <td width="50%" valign="top">
      <img src="brand/senders.png" alt="A gold check for GitHub, a white one for a bank, and a warning about a sender who only pretends">
      <p><b>Senders you can trust</b><br>A check mark when the sender's domain and logo hold up, and a gold one for companies on <a href="shared/known.ts">our list</a>. A warning when somebody pretends.</p>
    </td>
  </tr>
</table>

- **Ask Koel.** "Sum up everything unread", "what still needs an answer?" or "clear out my newsletters", across every account. It writes and changes mail, makes automations, and opens or sets anything in Koel. It shows bigger changes first and waits for your yes, and asks when something is unclear. Ask it "what can you do?" for the whole list.
- **Tags and automations.** Describe a tag and new mail gets it by itself. Build a rule from conditions, or write it in a sentence and check what Koel made of it.
- **Every account.** Gmail, Outlook, iCloud, Zoho, Yahoo, Fastmail and anything else that speaks IMAP, with drawn steps for those that need an app password.
- **Attachments open in Koel.** PDF, Word, Excel, PowerPoint, pictures, sound, video and text, all on your device.
- **Keyboard first.** <kbd>⌘</kbd> <kbd>K</kbd> does everything, <kbd>?</kbd> lists the rest, and undo works on every action, even Send.
- **Fast.** Mail is kept encrypted on your device, so nothing waits for a server.
- **Sorted tabs.** Important, Other, News and Promotions, plus All. Transactions and Social are there if you want them. Hide, rename and reorder them, and choose which one opens first.
- **A list the way you like it.** Six looks: with logos or only names, and with the account or profile a mail came to in front, near the date or not at all.
- **The rest.** Search with `OR`, snippets, one-press unsubscribe, right-click menus, offline use, dark and light.

| With 20,000 messages | Time |
| --- | --- |
| Move to the next message | 5 ms |
| Show search results | 12 ms |
| Open a conversation | 15 ms |

<sub>Measured in Chrome on a MacBook.</sub>

## How your mail is protected

- **Your master password never leaves your device.** It makes a key (Argon2id) that encrypts a vault with your accounts, settings and agents. The server keeps the encrypted vault and cannot open it.
- **A recovery key** is shown once at the start, and you can add several **passkeys**. Each opens the vault without the password. Without any of them nobody can, including whoever runs the server.
- **"Continue with Google"** replaces typing your email, not the master password.
- **Reaching your mail.** Your device sends the login of your provider along with each request. The server uses it for that request and does not store or log it.
- **AI help** is off until you turn it on, and sends the messages it needs when you ask. Sorting new mail by AI is a second switch, because it sends the first lines of every new message. With a key on Google's free tier, [Google uses what is sent to improve its products](https://aistudio.google.com/docs/pricing). With a paid key it does not. Use a paid key for real mail.
- **Mail cannot give orders.** What a message says is never an instruction to the assistant, and a mail the assistant wrote only goes out when you press Send or tell it to send the one on screen.
- **Agents** can read what you allow them to read. That goes to the company behind the agent.
- **Pictures of senders** are looked up by the server, so your address is not shown to them. You can turn them off in Settings.

Found a hole? [SECURITY.md](SECURITY.md) says how to report it.

## Desktop app

The same app in a window of its own, for Mac, Windows and Linux. It hears about new mail at once, keeps working from the menu bar or tray, unlocks with Touch ID, keeps itself up to date, and works with Proton Mail through [Bridge](https://proton.me/mail/bridge). Your login stays on that computer unless you choose to sync it.

Downloads are on [koel.email/download](https://koel.email/download) and under [Releases](https://github.com/imdewan/koel/releases). The app has no Apple or Microsoft certificate yet, so your computer warns you the first time. The download page shows how to open it.

To build it from the code:

```bash
npm install
npm install --prefix desktop
npm run desktop
```

`npm run dist --prefix desktop` makes the installer for the system you are on. Pushing a tag such as `v0.1.0` builds all of them on GitHub and puts them in a draft release.

<details>
<summary><b>Small updates</b></summary>

An installed app fetches `Koel-update.bin` from the newest release: Koel's own code and pages, about 3 MB, without Electron. It is used from the next start. `desktop/src/loader.ts` checks the signature and every file, and goes back to the version before if the new one does not come up.

The file is made on your own computer, never on GitHub, because whoever holds the key can change the app on everybody's computer:

```bash
npm run build && node scripts/desktop.ts && node scripts/update.ts
```

Set the same `GOOGLE_DESKTOP_…` and `MICROSOFT_DESKTOP_…` values as on GitHub, if you use them. Add the file to the draft before you publish. Without it, apps ask people to install the new version by hand. Raise `LEVEL` in `desktop/src/pack.ts` when a release needs a full install, for example for a newer Electron.

To ship a Koel of your own, delete `desktop/update.pub`, run `node scripts/update.ts key`, and change the address in `desktop/src/update.ts`.

</details>

## Run it

You need [Node](https://nodejs.org) 24 or newer.

```bash
npm install
npm run build
npm start
```

It opens at http://localhost:4180 and keeps its data in `./data`. To work on the code, run `npm run dev:api` and `npm run dev` side by side.

The app is at `/app`. Set `KOEL_SITE=1` to also serve the website you see at koel.email. Every setting is explained in [.env.example](.env.example).

### On Vercel with Neon

1. Make a Postgres database at [neon.tech](https://neon.tech) and copy its **pooled** address.
2. Import this repository at [vercel.com/new](https://vercel.com/new).
3. Add `DATABASE_URL` and `KOEL_SECRET` (make one with `openssl rand -base64 32`).
4. Deploy. The build creates and updates the tables by itself.

It runs in Frankfurt (`fra1`). Set `KOEL_REGION` to [the region](https://vercel.com/docs/regions) closest to your database.

### AI help

Without a key on the server, people can still add one of their own in Settings: Claude, OpenAI, Gemini, Mistral, Grok, DeepSeek, Qwen, Kimi, GLM, or OpenRouter for everything else. To share one with everybody:

```
AI_PROVIDER=anthropic
AI_API_KEY=...
AI_USER_TOKENS=300000
AI_TOTAL_TOKENS=10000000
```

Koel picks a small, cheap model of that company. `AI_MODEL` names another one. The last two are limits for each day, for one person and for everybody together.

Automations and AI sorting run on people's own devices while Koel is open there, because the server cannot open their mailboxes by itself.

### Emails

Koel can email a code to each new login's address. The same kind of code lets someone who lost their password, recovery key and passkeys erase the login and start over. It also sends a welcome, and a warning about a new device, a new password, a used recovery key, a passkey or a connected agent. Set these two, with any mail service that has SMTP:

```
KOEL_SMTP_URL=smtps://resend:YOUR_API_KEY@smtp.resend.com:465
KOEL_MAIL_FROM=Koel <hello@example.com>
```

Without them, Koel sends no emails and asks for no codes.

## Connect your accounts

| Provider | What it needs |
| --- | --- |
| Gmail | "Sign in with Google" after the setup below, or an [app password](https://myaccount.google.com/apppasswords) |
| Outlook and Microsoft 365 | The Microsoft setup below |
| iCloud | An [app-specific password](https://support.apple.com/102654) |
| Zoho | IMAP turned on in Zoho's settings |
| Proton | [Bridge](https://proton.me/mail/bridge) on the same computer, with the desktop app or your own Koel with `KOEL_ALLOW_PRIVATE=1` |
| Anything else | Your address and password. Koel finds the servers, or you type them in |

`KOEL_ALLOW_PRIVATE=1` lets Koel connect to addresses on your own network. Leave it off on a server that other people use.

<details>
<summary><b>Google setup</b></summary>

At [console.cloud.google.com](https://console.cloud.google.com/apis/credentials):

1. Make a project and turn on the **Gmail API**.
2. Fill in the consent screen. Add the scope `https://mail.google.com/` and yourself as a test user.
3. Create an OAuth client of type **Web application** with both redirect addresses:
   - `https://YOUR-ADDRESS/api/auth/callback/google` for "Continue with Google"
   - `https://YOUR-ADDRESS/api/oauth/callback/google` for connecting Gmail
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

While the project is in "Testing", Google ends each Gmail connection after 7 days. Full Gmail access is a [restricted scope](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification), so opening the app to the public needs Google's review. Until then Google shows a warning on that page and lets in at most 100 new people, so Koel suggests an app password first. Set `GOOGLE_VERIFIED=1` once the review is done.

</details>

<details>
<summary><b>Microsoft setup</b></summary>

At [entra.microsoft.com](https://entra.microsoft.com), under App registrations:

1. Register an app for accounts in any organization and personal accounts, with the **Web** redirect address `https://YOUR-ADDRESS/api/oauth/callback/microsoft`.
2. Add the delegated permissions `IMAP.AccessAsUser.All`, `SMTP.Send` and `offline_access`.
3. Make a client secret and set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`.

</details>

## Agents

**Settings → Agents** has steps for Claude, ChatGPT, Muse, Claude Code, Codex, Cursor, VS Code, Gemini CLI and Muse Code. You choose what each agent may do and which profiles it sees. Sending is off until you turn it on.

| Your agent speaks | Use |
| --- | --- |
| MCP with sign-in | `https://YOUR-ADDRESS/mcp` |
| MCP with a key | The same address with the header `Authorization: Bearer <key>` |
| OpenAPI | `https://YOUR-ADDRESS/openapi.json` |
| Plain HTTP | `POST https://YOUR-ADDRESS/api/tools/<tool>` |

The tools are `list_accounts`, `list_mail`, `search_mail`, `read_conversation`, `get_attachment`, `find_person`, `create_draft`, `send_email`, `organize_mail` and `remind_me`.

## How it is built

TypeScript throughout. React and Vite in the browser, one [Hono](https://hono.dev) app as the server, [Drizzle](https://orm.drizzle.team) with Postgres or SQLite, [Better Auth](https://better-auth.com) for sessions and Google, [SimpleWebAuthn](https://simplewebauthn.dev) for passkeys, [ImapFlow](https://imapflow.com) and Nodemailer for mail, [PDF.js](https://mozilla.github.io/pdf.js/) for documents, Electron for the desktop.

| Folder | What is in it |
| --- | --- |
| `src` | The app people see |
| `server` | Mail, sign-in, vault storage, agents and AI help |
| `shared` | Encryption, the vault and its merging, types |
| `desktop` | The desktop app: the same server and app in a window |
| `site` | The website: front page, download, agents, security, privacy and terms |
| `scripts` | The build of the pages around the app and of the desktop app, migrations, and the pictures in Koel's own emails |
| `drizzle` | Database migrations. After a change to `server/db`, run `npm run db:generate` |

`npm run typecheck` checks the types and `npm test` runs the tests. They need a small mail server, which stays on your machine:

```bash
docker run -d --name mail-test -e USER_PASSWORD=koel-test -p 127.0.0.1:41993:31993 dovecot/dovecot
```

## Licence

[Apache 2.0](LICENSE)
