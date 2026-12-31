<p align="center"><img src="brand/icon.png" width="96" alt=""></p>
<h1 align="center">Magpie</h1>
<p align="center">Every inbox. One login.<br>A fast, free, keyboard-first email client for all your accounts, on the web and the desktop, with a connector for AI agents.</p>

<p align="center"><img src="brand/screenshot.png" width="900" alt="The inbox: profiles on the left, tabs for important mail, other mail and news on top"></p>

## What it does

- **All your accounts behind one master login.** Gmail, Outlook, iCloud, Zoho, Yahoo, Fastmail and anything else that speaks IMAP.
- **Profiles.** Keep work and private mail apart, or see everything together. Switch with <kbd>Ctrl</kbd> <kbd>1</kbd> to <kbd>9</kbd>.
- **Fast.** Mail is kept encrypted on your device, so opening, moving and searching do not wait for a server. With 20,000 messages a key press shows in about 5 ms, a conversation in 16 ms and search results in 11 ms (measured on a MacBook).
- **Keyboard first.** <kbd>⌘</kbd> <kbd>K</kbd> does everything, <kbd>?</kbd> lists the rest. Undo works on every action, including Send.
- **Reminders, scheduled sending, snippets, unsubscribe, tabs** for important mail, other mail and newsletters.
- **AI help, when you ask for it.** Sum up a conversation, draft a reply in your own tone, ask a question about your mail.
- **Agents.** Claude, ChatGPT, Cursor, or anything that speaks MCP, OpenAPI or plain HTTP. Each agent gets its own key, and you choose its profiles and whether it may send.
- **Verified senders.** A check mark when the sender's domain and logo hold up, and a gold one for well-known companies on [a list kept in this repository](shared/known.ts).
- Works offline. Dark by default, light if you prefer.

## How your mail is protected

- Your master password never leaves your device. It makes a key (Argon2id) that encrypts a vault holding your accounts, settings and agents. The server stores the encrypted vault and cannot open it.
- A **recovery key** is shown once when you start. Without it and without the password, nobody can open the vault, including whoever runs the server.
- "Continue with Google" replaces typing your email. It does not replace the master password.
- To reach your mail, the server connects to your provider with the login your device sends along with each request. It uses it for that request and does not store or log it.
- **AI help sends the messages it needs to Google's Gemini**, only when you ask, and only after you agree once. With a key on Google's free tier, [Google uses what is sent to improve its products](https://aistudio.google.com/docs/pricing). With a paid key it does not. Use a paid key for real mail.
- An agent you connect can read what you allow it to read. That goes to the company behind the agent.
- Pictures and logos of senders are looked up by the server, so your address is not shown to them. Pictures of people can be turned off in Settings.

## Run it

You need Node 24 or newer.

```bash
npm install
npm run build
npm start
```

It opens at http://localhost:4180 and keeps its data in `./data`. For work on the code, run `npm run dev:api` and `npm run dev` side by side.

### On Vercel with Neon

1. Make a Postgres database at [neon.tech](https://neon.tech) and copy its **pooled** address.
2. Import this repository at [vercel.com/new](https://vercel.com/new).
3. Add `DATABASE_URL` and `MAGPIE_SECRET` (`openssl rand -base64 32`). The other settings are in [.env.example](.env.example).
4. Deploy. The build creates and updates the tables by itself.

The function runs in Frankfurt (`fra1`). Set `MAGPIE_REGION` to [the region](https://vercel.com/docs/regions) closest to your database.

### Desktop

```bash
npm run build && node scripts/desktop.ts
cd desktop && npm install && npm run dist
```

The desktop app talks to your mail provider directly and needs no server. It can sync with one if you want the same vault on the web.

## Connect Google and Microsoft

Without this, Gmail works with an [app password](https://myaccount.google.com/apppasswords). Outlook and Microsoft 365 always need it.

**Google**, at [console.cloud.google.com](https://console.cloud.google.com/apis/credentials):

1. Make a project and turn on the **Gmail API**.
2. Fill in the consent screen. Add the scope `https://mail.google.com/` and yourself as a test user.
3. Create an OAuth client of type **Web application** with both redirect addresses:
   - `https://YOUR-ADDRESS/api/auth/callback/google` for "Continue with Google"
   - `https://YOUR-ADDRESS/api/oauth/callback/google` for connecting Gmail
4. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

While the project is in "Testing", Google ends each Gmail connection after 7 days. Full Gmail access is a [restricted scope](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification): opening the app to the public needs Google's review.

**Microsoft**, at [entra.microsoft.com](https://entra.microsoft.com) under App registrations:

1. Register an app for accounts in any organization and personal accounts, with the **Web** redirect address `https://YOUR-ADDRESS/api/oauth/callback/microsoft`.
2. Add the delegated permissions `IMAP.AccessAsUser.All`, `SMTP.Send` and `offline_access`.
3. Make a client secret and set `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET`.

**iCloud** needs an [app-specific password](https://support.apple.com/102654). **Zoho** needs IMAP turned on in its settings.

For desktop builds, use a Google client of type **Desktop app**, and a Microsoft client with the "Mobile and desktop" redirect address `http://localhost/api/oauth/callback/microsoft`. Set the `*_DESKTOP_*` values before building.

## Connect an agent

Open **Settings → Agents**. There are ready-made steps for the common ones. In short:

| Your agent speaks | Use |
| --- | --- |
| MCP with sign-in | `https://YOUR-ADDRESS/mcp` |
| MCP with a key | the same address with the header `Authorization: Bearer <key>` |
| OpenAPI | `https://YOUR-ADDRESS/openapi.json` |
| Plain HTTP | `POST https://YOUR-ADDRESS/api/tools/<tool>` |

Tools: `list_accounts`, `list_mail`, `search_mail`, `read_conversation`, `get_attachment`, `find_person`, `create_draft`, `send_email`, `organize_mail`, `remind_me`.

## How it is built

TypeScript throughout. React and Vite in the browser, one [Hono](https://hono.dev) app as the server, [Drizzle](https://orm.drizzle.team) with Postgres or SQLite, [Better Auth](https://better-auth.com) for sessions and Google, [ImapFlow](https://imapflow.com) and Nodemailer for mail, Electron for the desktop.

| Folder | What is in it |
| --- | --- |
| `src` | The app people see |
| `server` | Mail, sign-in, vault storage, agents, AI help |
| `shared` | Encryption, the vault and its merging, types |
| `desktop` | The Electron shell, which runs the same server inside the app |
| `drizzle` | Database migrations. After a change to `server/db`, run `npm run db:generate` |

`npm run check` checks types. `npm test` runs the tests. They use a small mail server that stays on your machine:

```bash
docker run -d --name mail-test -e USER_PASSWORD=magpie-test -p 127.0.0.1:41993:31993 dovecot/dovecot
```

## Licence

[MIT](LICENSE)
