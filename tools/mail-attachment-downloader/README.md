# Mail Finder + Attachment Downloader

Finds mails in up to 5 Gmail accounts and downloads all their attachments in one click.
It has read-only access, so it cannot send, change or delete mail.

## Deploy steps

1. Sign in to your main Gmail account and open <https://script.google.com> → **New project**.
2. **Project Settings** (gear) → tick **Show "appsscript.json" manifest file in editor**.
3. In the editor, replace the contents of `appsscript.json` and `Code.gs` with the files here.
4. **+ → HTML**, name it `Index`, and paste `Index.html`.
5. Choose the function `getAccounts`, click **Run**, and allow the permission.
   For your own script Google may say "Google hasn't verified this app": **Advanced → Go to project**.
6. **Deploy → New deployment → Web app**. Execute as **Me**, access **Only myself**. Copy the URL and bookmark it.

After any code change: **Deploy → Manage deployments → Edit → New version**.

> Keep access on **Only myself**. Anyone else who can open the link would see your mail.
> A colleague who wants the tool should make their own copy in their own account.

## Add more accounts (up to 5)

The main account works straight away. The other accounts need this one-time setup, about 10 minutes, done from the main account:

1. Open the app and click **+ Add account**. It shows your **redirect address**. Copy it.
2. Open <https://console.cloud.google.com> → create a new project, e.g. `Mail Finder`.
3. **APIs & Services → Library** → search **Gmail API** → **Enable**.
4. **APIs & Services → OAuth consent screen**: app name `Mail Finder`, your email, audience **External**.
5. **Audience → Publish app** (to "In production"). If it stays in "Testing", Google ends every sign-in after 7 days.
6. **Clients → Create client → Web application**. Under **Authorised redirect URIs** paste the address from step 1. Create.
7. Copy the client ID and client secret. In Apps Script: **Project Settings → Script properties**, add
   `CLIENT_ID` and `CLIENT_SECRET`. Do not put them in the code or share them.
8. In the app click **+ Add account**, open the sign-in link, choose the account and allow it. Repeat for each account.
   At "Google hasn't verified this app", choose **Advanced → Go to Mail Finder**.

Only connect accounts you are allowed to use. An office (Google Workspace) admin may block the sign-in.
**Remove** disconnects an account and cancels its permission. No mail is deleted.

## Use

- Tick the accounts to search. With more than one connected, each ZIP has a folder per account.
- **Find & download all** searches and saves the attachments straight away. The period starts at the last 7 days.
- **Only find** shows the list first, so you can untick files or download one at a time.
- Several files come as a ZIP, named `date_sender_filename`. Large downloads are split into parts of about 15 MB;
  allow "multiple downloads" if the browser asks.
- The search box also takes Gmail search words, such as `label:circulars` or `is:unread`.

Limits: 1,000 mails per account per search; Spam and Trash are not searched; files sent as Google Drive links are not
attachments, so they are not downloaded; tiny signature images are left out (the app shows how many).
