# Mail Finder + Attachment Downloader

Finds mails in your Gmail and downloads all their attachments in one click.
It has read-only access, so it cannot send, change or delete mail.

## Deploy steps

1. Sign in to the Gmail account you want to search and open <https://script.google.com> → **New project**.
2. **Project Settings** (gear) → tick **Show "appsscript.json" manifest file in editor**.
3. In the editor, replace the contents of `appsscript.json` and `Code.gs` with the files here.
4. **+ → HTML**, name it `Index`, and paste `Index.html`.
5. Choose the function `getAccount`, click **Run**, and allow the permission.
   For your own script Google may say "Google hasn't verified this app": **Advanced → Go to project**.
6. **Deploy → New deployment → Web app**. Execute as **Me**, access **Only myself**. Copy the URL and bookmark it.

After any code change: **Deploy → Manage deployments → Edit → New version**.

> Keep access on **Only myself**. Anyone else who can open the link would see your mail.
> A colleague who wants the tool should make their own copy in their own account.

## Use

- **Find & download all** searches and saves the attachments straight away. The period starts at the last 7 days.
- **Only find** shows the list first, so you can untick files or download one at a time.
- Several files come as a ZIP, named `date_sender_filename`. Large downloads are split into parts of about 15 MB;
  allow "multiple downloads" if the browser asks.
- The search box also takes Gmail search words, such as `label:circulars` or `is:unread`.

Limits: 1,000 mails per search; Spam and Trash are not searched; files sent as Google Drive links are not
attachments, so they are not downloaded; tiny signature images are left out (the app shows how many).
