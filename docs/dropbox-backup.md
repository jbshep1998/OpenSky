# Back up to Dropbox

OpenSky can copy its nightly backup to your own Dropbox. Then a copy is safe even if the Pi's SD card fails, and you
don't need a USB stick or a network folder.

Setup needs a Dropbox app of your own. It's free and you only do it once, about 5 minutes. OpenSky can only see its
own folder in your Dropbox, nothing else.

The same connection can also feed the photo slideshow: see [Photos from Dropbox](configure.md#photos-from-dropbox).

## 1. Make a Dropbox app (on a computer)
1. Open **<https://www.dropbox.com/developers/apps/create>** and sign in.
2. Choose **Scoped access**, then **App folder**. Give it a name nobody else has used, like `OpenSky Smith family`
   (the name can't contain the word "Dropbox") → **Create app**.
3. **Permissions** tab: tick **files.content.write** and **files.content.read** → **Submit**.
   (OpenSky also asks for **files.metadata.read**. If it isn't ticked, tick it too.)
4. **Settings** tab: copy the **App key**. The App secret isn't needed.

## 2. Connect (on your phone)
1. On the screen: **Settings → Set up from your phone**, and open the page on your phone (or the same page from a
   computer on your Wi-Fi).
2. **Backup → Connect Dropbox**.
3. Paste the **App key** → **Next**.
4. Tap **Allow OpenSky in Dropbox** and allow it. Dropbox shows a code.
5. Copy the code, come back to the page, paste it → **Connect**.
6. Tap **Save**, then **Back up now** to check that it works.

Once Dropbox is connected it's one of the places under **Automatic backups**. Pick it there (or
`"destination": "dropbox"` in [configure](configure.md)). Only one place is used at a time.

## Where the files go
In your Dropbox, inside the app's folder:
`Apps/<your app name>/OpenSky-backups/opensky-backup-YYYY-MM-DD.json`

There is one file a day, and the newest ones are kept (the **Keep** setting, 14 by default). Older ones are deleted.
Dropbox may keep deleted files recoverable for a while, depending on your Dropbox plan.

## Restore
1. **Backup → Restore from Dropbox**.
2. Pick the day → **Restore** → **Finish**. The screen restarts with that day's settings and lists.

The current files on the Pi are kept as `.bak` copies, so a restore can be undone by hand.

**On a new Pi:** install OpenSky, open phone setup, **Connect Dropbox** with the same App key (so it's the same
folder), then **Restore from Dropbox** and **Finish**.

## Privacy
- The app only has access to its own folder. It can't see or change anything else in your Dropbox.
- Passwords and keys are left out of a Dropbox backup, unless **Include passwords & keys** is on. If it's on, the
  file in Dropbox holds them **unencrypted**, so anyone who can open your Dropbox can read them. Leave it off, or
  protect your Dropbox account with two-step verification.
- The Dropbox sign-in (the App key and a refresh token) is stored only in `secrets.json` on the Pi. It's never put
  in a backup.

## Disconnect
On the phone page: **Backup → Disconnect Dropbox**. Backups already in Dropbox stay there; new ones stop until you
choose another place. If the slideshow uses Dropbox, it needs the connection too. You can also remove OpenSky's access from the connected apps in your Dropbox account settings.

## Problems
The messages are the ones OpenSky shows on the phone or the screen.

| Message | What to do |
|---|---|
| "That doesn't look like an App key — it's about 15 letters and numbers, on your app's Settings tab" | Copy the **App key** from the app's Settings tab (not the App secret, not the app's name). |
| "Open the Dropbox link first, then paste the code it shows" | Tap **Allow OpenSky in Dropbox** first, then paste the code. If it's been more than an hour, start again from **Next**. |
| "Paste the code Dropbox shows" | The code box is empty. Paste the code. |
| "Dropbox didn't accept that code — open the link again and paste the new code" | A code can be used only once. Tap **Allow OpenSky in Dropbox** again and paste the new code. |
| "Dropbox didn't give a lasting sign-in — open the link again" | Same as above: open the link again and paste the new code. |
| "Dropbox needs more permissions: tick files.metadata.read, files.content.write and files.content.read on your app's Permissions tab, press Submit, then connect again" | Tick the permissions on the app's Permissions tab, press **Submit**, then **Connect Dropbox** again. |
| "Dropbox isn't connected — connect it from phone setup → Backup" | Connect Dropbox again. |
| "The Dropbox sign-in has ended — connect it again from phone setup → Backup" | OpenSky's access was removed in Dropbox, or the app was deleted. Connect again with the same App key. |
| "Can't reach Dropbox. Check the internet and try again." | Check the Pi's internet connection, then try again. |
| "Dropbox is busy — try again in a few minutes" | Dropbox is busy. Wait a few minutes, then **Back up now**. |
| "Your Dropbox is full — make some room, then try again" | Free up space in Dropbox (or get more space), then try again. |
| "That backup isn't in Dropbox any more" | The file was deleted. Pick another day under **Restore from Dropbox**. |
| "No backups in Dropbox yet" | Nothing has been backed up to Dropbox yet. Use **Back up now** first. |
| "That isn't an OpenSky backup file" | The file isn't an OpenSky backup. Pick one from the list. |
| "Dropbox sign-in failed (…)" or "Dropbox error (…)" | Try again later. The text in brackets is Dropbox's own code. |
| In the logs: "Dropbox: old backups not removed (…)" | Today's backup is saved. Old ones that couldn't be deleted are tried again the next night. |
