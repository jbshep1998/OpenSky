# OpenSky
<img width="2172" height="724" alt="OpenSky open-window calendar logo" src="https://github.com/user-attachments/assets/02481f6e-e7b1-4418-8ce7-6a9d387bf25a" />

A friendly family wall calendar and home dashboard for a Raspberry Pi touchscreen — the week ahead, shared lists,
timers, photos, weather and smart-home controls on one screen. Built on [MagicMirror²](https://magicmirror.builders/).

> **v2.5** — the newest release. **Documentation:** [cosmojm.github.io/OpenSky](https://cosmojm.github.io/OpenSky/) ·
> what changed: [CHANGELOG.md](CHANGELOG.md) · where it's heading: [PLAN.md](PLAN.md).

<!-- VIDEO: the newest video goes here (swap the id in both links: img.youtube.com/vi/<id>/… and watch?v=<id>) -->
**Watch the new video** — OpenSky 2.0: chores, meals, Food and more (YouTube):

[![My Raspberry Pi Family Calendar Does Chores Now - OpenSky 2.0, on YouTube](https://img.youtube.com/vi/uJPZPd_lAq4/maxresdefault.jpg)](https://www.youtube.com/watch?v=uJPZPd_lAq4)

The first video: [I Built My Family's Smart Calendar on a Raspberry Pi](https://www.youtube.com/watch?v=qnbN82BGLP4).

![The Home page: the week ahead, lists and a photo](docs/assets/screenshots/home.jpg)

<table><tr>
<td><img src="docs/assets/screenshots/calendar.jpg" alt="Calendar page"></td>
<td><img src="docs/assets/screenshots/lists.jpg" alt="Lists page"></td>
</tr><tr>
<td><img src="docs/assets/screenshots/chores.jpg" alt="Chores page: a column per person with stars and rewards"></td>
<td><img src="docs/assets/screenshots/meals.jpg" alt="Meals page: the week's meals"></td>
</tr><tr>
<td><img src="docs/assets/screenshots/food.jpg" alt="Food page: places to eat nearby"></td>
<td><img src="docs/assets/screenshots/agenda.jpg" alt="Agenda view of the calendar"></td>
</tr><tr>
<td><img src="docs/assets/screenshots/home-dark.jpg" alt="Home in the dark look"></td>
<td><img src="docs/assets/screenshots/settings.jpg" alt="Settings on the screen"></td>
</tr><tr>
<td><img src="docs/assets/screenshots/phone-setup-screen.jpg" alt="Set up from your phone: QR code and pairing code"></td>
<td></td>
</tr></table>
<p align="center"><img src="docs/assets/screenshots/phone-setup.jpg" alt="The phone setup page" width="260"></p>

<sub>Screenshots use a made-up family, made-up places and demo pictures (`node tools/harness.js tools/demo/screenshots.js`).</sub>

## What you get
- **Home:** the week ahead with everyone's events in their colors, weather, trash, recycling and yard-waste days, tonight's dinner, your lists and a photo.
- **Calendar:** month or agenda; tap to see, add, edit or delete events. Past events faded, greyed out or hidden — your pick.
- **People:** a circle for each person at the top — tap one to see just their calendars and lists.
- **Chores:** a column per person with today's chores, stars and a weekly reward.
- **Meals:** plan the week's meals; a saved meal's ingredients go on your grocery list in one tap.
- **Lists:** to-dos and groceries — kept on the Pi, in Todoist or Home Assistant. Check off with Undo.
- **Food:** places to eat near home — open now, takeout, favorites, "Surprise me".
- **Timer**, word game, holiday & birthday countdown, your team's game day, photos from your phone, a folder, a USB stick or Immich — and a **photo frame** when nobody's using it.
- Works with Google, iCloud, Fastmail, Nextcloud, Outlook / Microsoft 365 (editing needs an advanced setup) or any calendar link — or no account at all.
- **Light or dark** (or automatic at sunset), and in **English, Español, Français, Deutsch or Português (Brasil)** — translation fixes welcome.
- **Your own web pages** as pages — a Home Assistant dashboard, a camera, a school portal — with the on-screen
  keyboard typing into them.
- **Browser page:** any secure website on the screen, with an address box, bookmarks, text size and an optional PIN. It blocks the home network, insecure connections, downloads and pop-ups. Ads are allowed unless you tap **Block ads** on its start screen ([Browser page](https://cosmojm.github.io/OpenSky/configure.html#browser-page-any-website-with-bookmarks)).
- **Cameras:** a doorbell or another RTSP camera (UniFi Protect too) as a page, live only while you're looking, and it can pop up when the doorbell rings, with a chime through the Pi's speaker (the live view has no sound).
- **Set up from your phone:** scan the QR code on the screen; people, calendars, lists, photos and passwords in
  phone-friendly forms. Nothing to type on the screen.
- **Add-on — Music:** the screen becomes an AirPlay and Spotify speaker, with a Music page
  ([Music add-on](https://cosmojm.github.io/OpenSky/music.html)): `opensky addon music`.

## What's new in 2.x
- **2.5** — choose the cards on Home's right side: Lists, Photos, today's Chores, a Forecast, Up next or the week's Meals.
- **2.4** — pick your country's public holidays (or paste a holiday calendar link), show them as shaded days, and trash days follow them.
- **2.3** — scrolling works on touchscreens that act as a mouse (sliders worked, lists didn't scroll).
- **2.2** — past events: faded, greyed out (past days too, so today stands out) or hidden.
- **2.1** — recycling and yard waste set like the trash day; glass and cardboard weeks; the keyboard types into web pages.
- **2.0.1** — Food explains in plain words when places can't be loaded, and tries again by itself.
- **2.0** — people, chores, meals, Food, the agenda, the photo frame, the dark look and five languages.

Everything, release by release: [CHANGELOG.md](CHANGELOG.md). Update a screen with `opensky update`.

## Install
On a Raspberry Pi 4/5 with Raspberry Pi OS (64-bit, desktop) and a touchscreen:
```bash
git clone https://github.com/CosmoJM/OpenSky.git ~/OpenSky && cd ~/OpenSky && ./install.sh
```
Step by step: [Install](https://cosmojm.github.io/OpenSky/install.html) · settings: [Settings](https://cosmojm.github.io/OpenSky/configure.html) ·
Google Calendar with editing: [Google Calendar](https://cosmojm.github.io/OpenSky/google-calendar.html) ·
Outlook with editing (advanced): [Outlook Calendar](https://cosmojm.github.io/OpenSky/outlook-calendar.html) ·
help: [Troubleshooting](https://cosmojm.github.io/OpenSky/troubleshooting.html)

## Docs
- **For people:** the [documentation site](https://cosmojm.github.io/OpenSky/) (or browse [`docs/`](docs/README.md)).
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md).
- **For AI assistants:** start with [`AGENTS.md`](AGENTS.md).
